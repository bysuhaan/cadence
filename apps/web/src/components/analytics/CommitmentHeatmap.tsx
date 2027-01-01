'use client';

import React, { useMemo, useState } from 'react';
import { AnimatedSegmentedControl } from '@/components/motion/AnimatedSegmentedControl';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { useTheme } from '@/components/shell/ThemeProvider';

export interface HeatmapCell {
  date: string;
  dayType:
    | 'approved_leave'
    | 'weekend'
    | 'delivered'
    | 'partial'
    | 'missed'
    | 'no_commitments'
    | 'untracked'
    | 'future';
  committedCount: number;
  completedCount: number;
  onTimeCount: number;
  slipsCount: number;
  productiveMinutes: number;
  distractedMinutes?: number;
  idleMinutes?: number;
  neutralMinutes?: number;
  unverifiedMinutes?: number;
  trackingCoveragePct?: number | null;
  focusPct: number | null;
  reliabilityScore?: number | null;
}

export type HeatmapMetric =
  | 'fulfilment'
  | 'productive'
  | 'focus'
  | 'completed'
  | 'ontime'
  | 'slips'
  | 'reliability';

interface CommitmentHeatmapProps {
  cells: HeatmapCell[];
  range: '30' | '90' | '365';
  onChangeRange: (r: '30' | '90' | '365') => void;
  selectedDate?: string;
  onSelectDate?: (date: string) => void;
  onCustomRange?: (startDate: string, endDate: string) => void;
  onOpenReceipt?: (date: string) => void;
}

const LIGHT_POS_SCALE = ['#E5EAE6', '#C6E4D2', '#89C7A5', '#499B70', '#216746'];
const DARK_POS_SCALE = ['#222724', '#1E3F2F', '#295F45', '#3B8A62', '#52B783'];
const LIGHT_NEG_SCALE = ['#ECEAE7', '#F6D7CE', '#EDAFA0', '#DF7D66', '#B94832'];
const DARK_NEG_SCALE = ['#262321', '#4A2B24', '#6E382B', '#9D4C38', '#C86248'];

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function mondayIndex(isoDate: string): number {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  return (d.getUTCDay() + 6) % 7; // Mon=0 ... Sun=6
}

function getIntensityLevel(cell: HeatmapCell, metric: HeatmapMetric): number {
  if (metric === 'slips') {
    if (cell.slipsCount <= 0) return 0;
    if (cell.slipsCount === 1) return 1;
    if (cell.slipsCount === 2) return 2;
    if (cell.slipsCount === 3) return 3;
    return 4;
  }
  if (metric === 'productive') {
    const m = cell.productiveMinutes;
    if (m <= 0) return 0;
    if (m < 45) return 1;
    if (m < 120) return 2;
    if (m < 240) return 3;
    return 4;
  }
  if (metric === 'focus') {
    if (cell.focusPct === null) return 0;
    if (cell.focusPct < 25) return 1;
    if (cell.focusPct < 55) return 2;
    if (cell.focusPct < 80) return 3;
    return 4;
  }
  if (metric === 'completed') {
    if (cell.completedCount <= 0) return 0;
    if (cell.completedCount === 1) return 1;
    if (cell.completedCount === 2) return 2;
    if (cell.completedCount <= 4) return 3;
    return 4;
  }
  if (metric === 'ontime') {
    if (cell.completedCount <= 0) return 0;
    const ratio = cell.onTimeCount / cell.completedCount;
    if (ratio === 0) return 1;
    if (ratio < 0.5) return 2;
    if (ratio < 1) return 3;
    return 4;
  }
  if (metric === 'reliability') {
    const s = cell.reliabilityScore ?? null;
    if (s === null) return 0;
    if (s < 30) return 1;
    if (s < 55) return 2;
    if (s < 80) return 3;
    return 4;
  }
  // fulfilment
  if (cell.committedCount === 0) return 0;
  const ratio = cell.completedCount / cell.committedCount;
  if (ratio === 0) return 0;
  if (ratio < 0.4) return 1;
  if (ratio < 0.75) return 2;
  if (ratio < 1) return 3;
  return 4;
}

export function CommitmentHeatmap({
  cells,
  range,
  onChangeRange,
  selectedDate,
  onSelectDate,
  onCustomRange,
  onOpenReceipt,
}: CommitmentHeatmapProps) {
  const { theme } = useTheme();
  const [metric, setMetric] = useState<HeatmapMetric>('fulfilment');
  const [hoveredCell, setHoveredCell] = useState<HeatmapCell | null>(null);
  const [showCustom, setShowCustom] = useState(false);
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const isNegativeMetric = metric === 'slips';
  const scale = isNegativeMetric
    ? theme === 'dark'
      ? DARK_NEG_SCALE
      : LIGHT_NEG_SCALE
    : theme === 'dark'
      ? DARK_POS_SCALE
      : LIGHT_POS_SCALE;

  // Build aligned 7-row × N-week calendar grid with leading & trailing placeholders
  const { gridColumns, monthLabels } = useMemo(() => {
    if (cells.length === 0) return { gridColumns: [] as Array<Array<HeatmapCell | null>>, monthLabels: [] as Array<{ colIdx: number; label: string }> };

    const leadPad = mondayIndex(cells[0].date);
    const padded: Array<HeatmapCell | null> = Array.from({ length: leadPad }, () => null);
    for (const c of cells) padded.push(c);
    while (padded.length % 7 !== 0) padded.push(null);

    const cols: Array<Array<HeatmapCell | null>> = [];
    for (let i = 0; i < padded.length; i += 7) {
      cols.push(padded.slice(i, i + 7));
    }

    const months: Array<{ colIdx: number; label: string }> = [];
    let lastMonth = '';
    cols.forEach((col, colIdx) => {
      const firstReal = col.find((c): c is HeatmapCell => c !== null);
      if (!firstReal) return;
      const d = new Date(`${firstReal.date}T00:00:00.000Z`);
      const mLabel = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
      if (mLabel !== lastMonth) {
        months.push({ colIdx, label: mLabel });
        lastMonth = mLabel;
      }
    });

    return { gridColumns: cols, monthLabels: months };
  }, [cells]);

  const activeTooltip = hoveredCell ?? cells.find((c) => c.date === selectedDate) ?? null;

  return (
    <section className="glass-primary space-y-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-semibold tracking-[-0.015em]">Activity calendar</h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
            {isNegativeMetric
              ? 'Higher intensity indicates more deadline slips on that day.'
              : 'Click any day to inspect its timeline, apps, and verified focus breakdown.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ThemedSelect
            ariaLabel="Heatmap metric"
            size="sm"
            value={metric}
            onChange={(v) => setMetric(v as HeatmapMetric)}
            className="min-w-[168px]"
            options={[
              { value: 'fulfilment', label: 'Commitment fulfilment' },
              { value: 'productive', label: 'Productive hours' },
              { value: 'focus', label: 'Focus score %' },
              { value: 'completed', label: 'Tasks completed' },
              { value: 'ontime', label: 'On-time delivery' },
              { value: 'slips', label: 'Deadline slips (negative)' },
              { value: 'reliability', label: 'Reliability score' },
            ]}
          />

          <AnimatedSegmentedControl
            layoutGroupId="heatmap-range"
            value={showCustom ? 'custom' : range}
            onChange={(val) => {
              if (val === 'custom') {
                setShowCustom(true);
              } else {
                setShowCustom(false);
                onChangeRange(val as '30' | '90' | '365');
              }
            }}
            options={[
              { value: '30', label: '30d' },
              { value: '90', label: '90d' },
              { value: '365', label: '1y' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
        </div>
      </div>

      {showCustom && onCustomRange && (
        <div className="flex flex-wrap items-center gap-2 rounded-[12px] bg-[var(--surface-secondary)] p-2.5 text-[12.5px]">
          <input
            type="date"
            value={customStart}
            onChange={(e) => setCustomStart(e.target.value)}
            className="h-8 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2"
          />
          <span className="text-[var(--text-tertiary)]">to</span>
          <input
            type="date"
            value={customEnd}
            onChange={(e) => setCustomEnd(e.target.value)}
            className="h-8 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2"
          />
          <button
            type="button"
            disabled={!customStart || !customEnd}
            onClick={() => onCustomRange(customStart, customEnd)}
            className="h-8 rounded-[8px] bg-[var(--action-primary)] px-3 font-medium text-[var(--action-primary-fg)] disabled:opacity-40"
          >
            Apply
          </button>
        </div>
      )}

      {/* Real GitHub-Style 7-Row × N-Week Calendar Grid */}
      <div className="overflow-x-auto pb-2">
        <div className="inline-flex flex-col gap-1.5">
          {/* Month labels aligned to exact week columns */}
          <div className="flex pl-9">
            <div
              className="grid gap-[4px]"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, gridColumns.length)}, 14px)`,
              }}
            >
              {gridColumns.map((_, colIdx) => {
                const label = monthLabels.find((m) => m.colIdx === colIdx)?.label ?? '';
                return (
                  <span
                    key={colIdx}
                    className="whitespace-nowrap text-[10.5px] font-medium text-[var(--text-tertiary)]"
                  >
                    {label}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="flex items-start gap-2">
            {/* Weekday labels (7 rows) */}
            <div className="grid w-7 shrink-0 grid-rows-7 gap-[4px] text-right text-[10px] font-medium text-[var(--text-tertiary)]">
              {WEEKDAY_LABELS.map((day, idx) => (
                <span key={day} className="flex h-[14px] items-center justify-end leading-none">
                  {idx % 2 === 0 ? day : ''}
                </span>
              ))}
            </div>

            {/* 7-row × N-column Calendar Matrix */}
            <div
              className="grid grid-flow-col grid-rows-7 gap-[4px]"
              role="grid"
              aria-label="Contribution calendar heatmap"
            >
              {gridColumns.flatMap((col, colIdx) =>
                col.map((cell, rowIdx) => {
                  if (!cell) {
                    return (
                      <div
                        key={`pad-${colIdx}-${rowIdx}`}
                        className="h-[14px] w-[14px]"
                        aria-hidden="true"
                      />
                    );
                  }

                  const level = getIntensityLevel(cell, metric);
                  let bg = scale[level];
                  let border = '1px solid transparent';
                  let opacity = 1;

                  if (cell.dayType === 'future') {
                    bg = 'transparent';
                    border = '1px dashed var(--border-subtle)';
                    opacity = 0.5;
                  } else if (cell.dayType === 'approved_leave') {
                    bg = 'var(--status-progress-soft)';
                    border = '1px dashed var(--status-progress)';
                  } else if (cell.dayType === 'untracked' && metric !== 'productive' && metric !== 'slips') {
                    bg = scale[0];
                    border = '1px dotted var(--border-hover)';
                  } else if (cell.dayType === 'missed' && metric === 'fulfilment') {
                    bg = theme === 'dark' ? '#4F2A25' : '#F4D1CB';
                  }

                  const isToday = cell.date === todayIso;
                  const isSelected = cell.date === selectedDate;

                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => onSelectDate?.(cell.date)}
                      onMouseEnter={() => setHoveredCell(cell)}
                      onMouseLeave={() => setHoveredCell(null)}
                      onFocus={() => setHoveredCell(cell)}
                      aria-label={`${cell.date}: ${cell.completedCount}/${cell.committedCount} tasks, ${cell.productiveMinutes}m productive`}
                      className="h-[14px] w-[14px] rounded-[3px] transition-transform hover:scale-125 focus-visible:scale-125"
                      style={{
                        backgroundColor: bg,
                        border: isSelected
                          ? '2px solid var(--text-primary)'
                          : isToday
                            ? '1.5px solid var(--status-progress)'
                            : border,
                        opacity,
                      }}
                    />
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Legend + Tooltip Readout */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3 text-[11.5px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span>{isNegativeMetric ? 'None' : 'Less'}</span>
            {scale.map((c, idx) => (
              <span
                key={idx}
                className="h-[12px] w-[12px] rounded-[3px]"
                style={{ backgroundColor: c }}
              />
            ))}
            <span>{isNegativeMetric ? 'More slips' : 'More'}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="h-[12px] w-[12px] rounded-[3px] border border-dashed"
              style={{
                backgroundColor: 'var(--status-progress-soft)',
                borderColor: 'var(--status-progress)',
              }}
            />
            Leave
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="h-[12px] w-[12px] rounded-[3px] border border-dotted border-[var(--border-hover)]"
              style={{ backgroundColor: scale[0] }}
            />
            Missing tracking
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="h-[12px] w-[12px] rounded-[3px]"
              style={{ backgroundColor: theme === 'dark' ? '#4F2A25' : '#F4D1CB' }}
            />
            Missed
          </span>
        </div>

        {activeTooltip && (
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <strong className="text-[var(--text-primary)]">
              {new Date(`${activeTooltip.date}T00:00:00.000Z`).toLocaleDateString([], {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
              })}
            </strong>
            <span className="tabular-nums">
              {activeTooltip.completedCount} of {activeTooltip.committedCount} tasks ·{' '}
              {activeTooltip.productiveMinutes}m productive
              {activeTooltip.focusPct !== null
                ? ` · ${activeTooltip.focusPct}% focus`
                : ' · unverified'}
              {activeTooltip.slipsCount > 0 ? ` · ${activeTooltip.slipsCount} slip` : ''}
            </span>
            {onOpenReceipt && (
              <button
                type="button"
                onClick={() => onOpenReceipt(activeTooltip.date)}
                className="font-medium text-[var(--status-progress)] hover:underline"
              >
                Receipt →
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
