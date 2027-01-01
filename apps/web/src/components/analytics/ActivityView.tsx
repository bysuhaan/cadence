'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Shield, ZoomIn, ZoomOut } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import {
  CommitmentHeatmap,
  type HeatmapCell,
} from '@/components/analytics/CommitmentHeatmap';
import type {
  ActivitySegmentItem,
  TimelineEntryItem,
} from '@/components/timeline/DailyTimelineView';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { formatCompactDuration } from '@/lib/time';

interface DaySummaryDTO {
  completedCount: number;
  committedCount: number;
  totalSessionSec: number;
  productiveSec: number;
  distractedSec: number;
  idleSec: number;
  neutralSec: number;
  unverifiedSec: number;
  trackingCoveragePct: number | null;
  focusScore: number | null;
  focusStatus: string;
  appBreakdown: Array<{ appName: string; seconds: number; category: string }>;
}

interface TimelineDayResponse {
  date: string;
  summary?: DaySummaryDTO;
  entries: TimelineEntryItem[];
  activitySegments: ActivitySegmentItem[];
}

const KIND_COLOR: Record<string, string> = {
  session: 'var(--status-progress)',
  productive: 'var(--status-productive)',
  neutral: 'var(--status-progress)',
  distracting: 'var(--status-distracted)',
  idle: 'var(--status-idle)',
  unverified: 'var(--status-approval)',
  break: 'var(--border-hover)',
  blocker: 'var(--status-overdue)',
  untracked: 'var(--surface-secondary)',
};

export function ActivityView({
  onOpenReceiptDate,
}: {
  onOpenReceiptDate?: (date: string) => void;
}) {
  const {
    connectionMode,
    heatmapCells,
    heatmapRange,
    setHeatmapRange,
  } = useWorkspace();

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [customCells, setCustomCells] = useState<HeatmapCell[] | null>(null);
  const [dayData, setDayData] = useState<TimelineDayResponse | null>(null);
  const [dayLoading, setDayLoading] = useState(false);
  const [zoom, setZoom] = useState<1 | 2 | 4>(1);
  const [filterApp, setFilterApp] = useState('all');
  const [showPrivacy, setShowPrivacy] = useState(false);

  const loadDay = useCallback(
    async (dateStr: string) => {
      if (connectionMode !== 'live') return;
      setDayLoading(true);
      try {
        const res = await apiFetch<TimelineDayResponse>(`/api/timeline?date=${dateStr}`);
        setDayData(res);
      } catch {
        setDayData({ date: dateStr, entries: [], activitySegments: [] });
      } finally {
        setDayLoading(false);
      }
    },
    [connectionMode]
  );

  useEffect(() => {
    void loadDay(selectedDate);
  }, [selectedDate, loadDay]);

  const handleCustomRange = async (startDate: string, endDate: string) => {
    if (connectionMode !== 'live') return;
    const res = await apiFetch<{ cells: HeatmapCell[] }>(
      `/api/heatmap?startDate=${startDate}&endDate=${endDate}`
    );
    setCustomCells(res.cells ?? []);
  };

  const shiftDate = (delta: number) => {
    const d = new Date(`${selectedDate}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    const next = d.toISOString().slice(0, 10);
    if (next <= todayIso) setSelectedDate(next);
  };

  const displayCells = customCells ?? heatmapCells;
  const segments = dayData?.activitySegments ?? [];
  const entries = dayData?.entries ?? [];
  const summary = dayData?.summary;

  const uniqueApps = Array.from(new Set(segments.map((s) => s.appName))).slice(0, 20);
  const filteredSegments =
    filterApp === 'all' ? segments : segments.filter((s) => s.appName === filterApp);

  // Horizontal time-axis bounds (09:00–18:00 minimum or expanded to actual activity)
  const { axisStartHour, axisEndHour } = useMemo(() => {
    if (entries.length === 0) return { axisStartHour: 9, axisEndHour: 18 };
    let minH = 23;
    let maxH = 0;
    for (const e of entries) {
      minH = Math.min(minH, new Date(e.startedAt).getHours());
      maxH = Math.max(maxH, new Date(e.endedAt).getHours() + 1);
    }
    return {
      axisStartHour: Math.max(0, Math.min(minH, 9)),
      axisEndHour: Math.min(24, Math.max(maxH, minH + 2, 18)),
    };
  }, [entries]);

  const totalAxisMs = Math.max(1, (axisEndHour - axisStartHour) * 3_600_000);
  const dayStartLocalMs = useMemo(() => {
    const d = new Date(`${selectedDate}T00:00:00`);
    d.setHours(axisStartHour, 0, 0, 0);
    return d.getTime();
  }, [selectedDate, axisStartHour]);

  const hourTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let h = axisStartHour; h <= axisEndHour; h += 1) {
      ticks.push(h);
    }
    return ticks;
  }, [axisStartHour, axisEndHour]);

  return (
    <div className="space-y-6">
      {/* Top: Real Calendar Heatmap */}
      <CommitmentHeatmap
        cells={displayCells}
        range={heatmapRange}
        onChangeRange={(r) => {
          setCustomCells(null);
          setHeatmapRange(r);
        }}
        selectedDate={selectedDate}
        onSelectDate={(d) => {
          setFilterApp('all');
          setSelectedDate(d);
        }}
        onCustomRange={handleCustomRange}
        onOpenReceipt={onOpenReceiptDate}
      />

      {/* Middle: Selected Day Summary */}
      <section className="glass-primary space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              aria-label="Previous day"
              className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <h3 className="text-[17px] font-semibold tracking-[-0.015em]">
              {new Date(`${selectedDate}T00:00:00.000Z`).toLocaleDateString([], {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                timeZone: 'UTC',
              })}
            </h3>
            <button
              type="button"
              disabled={selectedDate >= todayIso}
              onClick={() => shiftDate(1)}
              aria-label="Next day"
              className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {uniqueApps.length > 0 && (
              <ThemedSelect
                ariaLabel="Filter by application"
                size="sm"
                value={filterApp}
                onChange={setFilterApp}
                className="min-w-[130px]"
                options={[
                  { value: 'all', label: 'All apps' },
                  ...uniqueApps.map((app) => ({ value: app, label: app })),
                ]}
              />
            )}
            <div className="inline-flex items-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => (z === 4 ? 2 : 1))}
                aria-label="Zoom out"
                className="p-1.5 text-[var(--text-secondary)]"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="tabular-nums px-1.5 text-[11.5px] font-medium">{zoom}×</span>
              <button
                type="button"
                onClick={() => setZoom((z) => (z === 1 ? 2 : 4))}
                aria-label="Zoom in"
                className="p-1.5 text-[var(--text-secondary)]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowPrivacy((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)]"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>What&apos;s collected</span>
            </button>
          </div>
        </div>

        {showPrivacy && (
          <div className="grid grid-cols-1 gap-4 rounded-[14px] bg-[var(--surface-secondary)] p-4 text-[12.5px] sm:grid-cols-2">
            <div>
              <p className="font-semibold text-[var(--text-primary)]">Never collected</p>
              <p className="mt-1 text-[var(--text-secondary)]">
                Keystrokes, automatic screenshots, clipboard, passwords, raw window titles, cursor coordinates, or URL paths/query strings.
              </p>
            </div>
            <div>
              <p className="font-semibold text-[var(--text-primary)]">Time outside active tasks</p>
              <p className="mt-1 text-[var(--text-secondary)]">
                Always stays untracked — never assumed idle or distracted.
              </p>
            </div>
          </div>
        )}

        {dayLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="skeleton h-16 rounded-[14px]" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-[14px] bg-[var(--surface-secondary)] p-3">
              <p className="text-[11.5px] text-[var(--text-tertiary)]">Productive</p>
              <p className="mt-0.5 tabular-nums text-[18px] font-semibold text-[var(--status-productive)]">
                {formatCompactDuration(summary?.productiveSec ?? 0)}
              </p>
            </div>
            <div className="rounded-[14px] bg-[var(--surface-secondary)] p-3">
              <p className="text-[11.5px] text-[var(--text-tertiary)]">Distracted</p>
              <p className="mt-0.5 tabular-nums text-[18px] font-semibold text-[var(--status-distracted)]">
                {formatCompactDuration(summary?.distractedSec ?? 0)}
              </p>
            </div>
            <div className="rounded-[14px] bg-[var(--surface-secondary)] p-3">
              <p className="text-[11.5px] text-[var(--text-tertiary)]">Idle</p>
              <p className="mt-0.5 tabular-nums text-[18px] font-semibold text-[var(--text-secondary)]">
                {formatCompactDuration(summary?.idleSec ?? 0)}
              </p>
            </div>
            <div className="rounded-[14px] bg-[var(--surface-secondary)] p-3">
              <p className="text-[11.5px] text-[var(--text-tertiary)]">Unverified</p>
              <p className="mt-0.5 tabular-nums text-[18px] font-semibold text-[var(--status-approval)]">
                {formatCompactDuration(summary?.unverifiedSec ?? 0)}
              </p>
            </div>
            <div className="rounded-[14px] bg-[var(--surface-secondary)] p-3">
              <p className="text-[11.5px] text-[var(--text-tertiary)]">Completed</p>
              <p className="mt-0.5 tabular-nums text-[18px] font-semibold">
                {summary?.completedCount ?? 0}
                {summary && summary.committedCount > 0 ? `/${summary.committedCount}` : ''}
              </p>
            </div>
            <div className="rounded-[14px] bg-[var(--surface-secondary)] p-3">
              <p className="text-[11.5px] text-[var(--text-tertiary)]">Coverage</p>
              <p className="mt-0.5 tabular-nums text-[18px] font-semibold">
                {summary?.trackingCoveragePct !== null && summary?.trackingCoveragePct !== undefined
                  ? `${summary.trackingCoveragePct}%`
                  : '—'}
              </p>
            </div>
          </div>
        )}

        {/* Bottom: Proportional Horizontal Time-Axis Timeline */}
        <div className="overflow-x-auto pt-2">
          <div style={{ minWidth: `${zoom * 100}%` }} className="space-y-2">
            {/* Hour Axis */}
            <div className="flex justify-between text-[10.5px] font-medium tabular-nums text-[var(--text-tertiary)]">
              {hourTicks.map((h) => (
                <span key={h}>{String(h).padStart(2, '0')}:00</span>
              ))}
            </div>

            {dayLoading ? (
              <div className="skeleton h-12 w-full rounded-[12px]" />
            ) : entries.length === 0 ? (
              <div className="rounded-[12px] bg-[var(--surface-secondary)] px-4 py-8 text-center text-[13px] text-[var(--text-tertiary)]">
                No active task sessions recorded on this day — time outside sessions stays untracked.
              </div>
            ) : (
              <div className="relative h-12 w-full overflow-hidden rounded-[12px] bg-[var(--surface-secondary)]">
                {entries.map((entry) => {
                  const sMs = new Date(entry.startedAt).getTime();
                  const eMs = new Date(entry.endedAt).getTime();
                  const leftPct = Math.max(
                    0,
                    Math.min(100, ((sMs - dayStartLocalMs) / totalAxisMs) * 100)
                  );
                  const widthPct = Math.max(
                    1.2,
                    Math.min(100 - leftPct, ((eMs - sMs) / totalAxisMs) * 100)
                  );
                  return (
                    <div
                      key={entry.id}
                      title={`${entry.label} (${formatCompactDuration(
                        Math.max(0, Math.round((eMs - sMs) / 1000))
                      )})`}
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        backgroundColor: KIND_COLOR[entry.kind] ?? 'var(--status-progress)',
                        color: entry.kind === 'untracked' ? 'var(--text-secondary)' : '#ffffff',
                      }}
                      className="absolute top-1.5 bottom-1.5 flex items-center truncate rounded-[7px] px-2 text-[11px] font-medium"
                    >
                      <span className="truncate">{entry.label}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {filteredSegments.length > 0 && (
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
                {filteredSegments.map((seg) => (
                  <div
                    key={seg.id}
                    style={{
                      flexGrow: Math.max(1, seg.durationSec),
                      backgroundColor: KIND_COLOR[seg.category] ?? 'var(--status-progress)',
                    }}
                    title={`${seg.appName}${seg.domain ? ` (${seg.domain})` : ''} — ${formatCompactDuration(seg.durationSec)}`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Chronological Session & App List */}
        {entries.length > 0 && (
          <div className="divide-y divide-[var(--hairline)] border-t border-[var(--hairline)] pt-2">
            {entries.map((entry) => {
              const durSec = Math.max(
                0,
                Math.round(
                  (new Date(entry.endedAt).getTime() - new Date(entry.startedAt).getTime()) /
                    1000
                )
              );
              return (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]"
                >
                  <div className="flex items-center gap-3">
                    <span className="w-[144px] shrink-0 whitespace-nowrap tabular-nums text-[12px] text-[var(--text-tertiary)]">
                      {new Date(entry.startedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      –
                      {new Date(entry.endedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: KIND_COLOR[entry.kind] ?? 'var(--status-progress)' }}
                    />
                    <span className="font-medium text-[var(--text-primary)]">{entry.label}</span>
                  </div>
                  <span className="tabular-nums text-[12px] text-[var(--text-secondary)]">
                    {formatCompactDuration(durSec)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
