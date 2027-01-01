'use client';

import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Clock, Minus, Plus, Sparkles } from 'lucide-react';
import {
  formatMinutesCompact,
  type EstimationInsight,
} from '@tracker/shared';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { MOTION_SPRING } from '@/styles/motion';
import { ThemedSelect } from '@/components/ui/ThemedSelect';

const PRESET_DURATIONS = [15, 30, 45, 60, 120] as const;

interface TaskDurationControlProps {
  minutes: number | null;
  onChange: (nextMinutes: number) => void;
  estimationHint?: EstimationInsight | null;
}

export function parseNaturalDuration(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const compound = s.match(/^(\d+)\s*h(?:ours?|rs?)?\s*(\d+)\s*m?(?:ins?|inutes?)?$/);
  if (compound) {
    return Math.max(5, Math.min(1440, Number(compound[1]) * 60 + Number(compound[2])));
  }
  const hoursOnly = s.match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)$/);
  if (hoursOnly) {
    return Math.max(5, Math.min(1440, Math.round(Number(hoursOnly[1]) * 60)));
  }
  const minsOnly = s.match(/^(\d+)\s*(m|min|mins|minute|minutes)?$/);
  if (minsOnly) {
    return Math.max(5, Math.min(1440, Number(minsOnly[1])));
  }
  return null;
}

export function TaskDurationControl({
  minutes,
  onChange,
  estimationHint,
}: TaskDurationControlProps) {
  const reducedMotion = useReducedMotion();
  const [customExpanded, setCustomExpanded] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [showDetails, setShowDetails] = useState(false);

  const hasValue = minutes !== null && Number.isFinite(minutes);
  const safeMinutes = hasValue ? minutes : 0;
  const isPreset =
    hasValue &&
    PRESET_DURATIONS.includes(minutes as (typeof PRESET_DURATIONS)[number]);

  const hrs = Math.floor(safeMinutes / 60);
  const mins = safeMinutes % 60;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-1">
          {PRESET_DURATIONS.map((val) => {
            const active = minutes === val && !customExpanded;
            return (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setCustomExpanded(false);
                  onChange(val);
                }}
                className="relative flex h-7 items-center rounded-[9px] px-2.5 text-[12.5px] font-medium transition-colors"
                style={{
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                {active && (
                  <motion.span
                    layoutId="duration-preset-pill"
                    transition={reducedMotion ? { duration: 0 } : MOTION_SPRING.snappy}
                    className="absolute inset-0 rounded-[9px] bg-[var(--surface-primary)] shadow-xs"
                  />
                )}
                <span className="relative z-10 tabular-nums">
                  {formatMinutesCompact(val)}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setCustomExpanded((v) => !v)}
            className="relative flex h-7 items-center rounded-[9px] px-2.5 text-[12.5px] font-medium transition-colors"
            style={{
              color:
                customExpanded || (hasValue && !isPreset)
                  ? 'var(--text-primary)'
                  : 'var(--text-secondary)',
            }}
          >
            {(customExpanded || (hasValue && !isPreset)) && (
              <motion.span
                layoutId="duration-preset-pill"
                transition={reducedMotion ? { duration: 0 } : MOTION_SPRING.snappy}
                className="absolute inset-0 rounded-[9px] bg-[var(--surface-primary)] shadow-xs"
              />
            )}
            <span className="relative z-10">
              {hasValue && !isPreset && !customExpanded ? formatMinutesCompact(minutes) : 'Custom'}
            </span>
          </button>
        </div>

        <div className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-secondary)]">
          <Clock className="h-3.5 w-3.5" />
          {hasValue ? (
            <OdometerNumber
              value={formatMinutesCompact(minutes)}
              numericValue={minutes}
              durationMs={200}
              className="text-[13.5px] font-semibold text-[var(--text-primary)]"
            />
          ) : (
            <span className="text-[12.5px] font-medium text-[var(--status-approval)]">
              Select duration
            </span>
          )}
        </div>
      </div>

      {/* Expandable Custom Scroll Steppers + Natural Entry */}
      <AnimatePresence initial={false}>
        {customExpanded && (
          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={MOTION_SPRING.snappy}
            className="overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease 15 minutes"
                  onClick={() => onChange(Math.max(5, safeMinutes - 15))}
                  className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] hover:border-[var(--border-hover)]"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <div className="flex items-center gap-1.5 tabular-nums text-[12.5px] font-medium">
                  <ThemedSelect
                    ariaLabel="Hours"
                    size="sm"
                    value={String(hrs)}
                    onChange={(v) => onChange(Math.max(5, Number(v) * 60 + mins))}
                    className="min-w-[68px]"
                    options={[0, 1, 2, 3, 4, 5, 6, 8, 12].map((h) => ({
                      value: String(h),
                      label: `${h}h`,
                    }))}
                  />
                  <ThemedSelect
                    ariaLabel="Minutes"
                    size="sm"
                    value={String(mins)}
                    onChange={(v) => onChange(Math.max(5, hrs * 60 + Number(v)))}
                    className="min-w-[74px]"
                    options={[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => ({
                      value: String(m),
                      label: `${String(m).padStart(2, '0')}m`,
                    }))}
                  />
                </div>
                <button
                  type="button"
                  aria-label="Increase 15 minutes"
                  onClick={() => onChange(Math.min(1440, (hasValue ? safeMinutes : 0) + 15))}
                  className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] hover:border-[var(--border-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customInput}
                  onChange={(e) => {
                    const next = e.target.value;
                    setCustomInput(next);
                    const val = parseNaturalDuration(next);
                    if (val) onChange(val);
                  }}
                  onBlur={() => {
                    const val = parseNaturalDuration(customInput);
                    if (val) {
                      onChange(val);
                      setCustomInput('');
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const val = parseNaturalDuration(customInput);
                      if (val) {
                        onChange(val);
                        setCustomInput('');
                      }
                    }
                  }}
                  placeholder='e.g. "2h 45m"'
                  aria-label="Custom duration"
                  className="h-7 w-28 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 text-[12px] outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const val = parseNaturalDuration(customInput);
                    if (val) {
                      onChange(val);
                      setCustomInput('');
                    }
                  }}
                  className="h-7 rounded-[8px] bg-[var(--action-primary)] px-2.5 text-[11.5px] font-medium text-[var(--action-primary-fg)]"
                >
                  Set
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Historical Estimation Guidance (only when reliable sampleSize >= 3) */}
      {estimationHint &&
        estimationHint.reliable &&
        estimationHint.suggestedMinutes && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-[12px]">
            <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--status-approval)]" />
              <span>
                Similar tasks usually take{' '}
                <strong className="font-medium text-[var(--text-primary)]">
                  {formatMinutesCompact(estimationHint.suggestedMinutes)}
                </strong>
                .
              </span>
              <button
                type="button"
                onClick={() => setShowDetails((v) => !v)}
                className="underline decoration-dotted underline-offset-2 hover:text-[var(--text-primary)]"
              >
                {estimationHint.sampleSize} samples
              </button>
            </div>

            <button
              type="button"
              onClick={() => onChange(estimationHint.suggestedMinutes!)}
              className="rounded-[8px] bg-[var(--action-primary)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--action-primary-fg)]"
            >
              Use {formatMinutesCompact(estimationHint.suggestedMinutes)}
            </button>

            {showDetails && (
              <p className="w-full text-[11.5px] text-[var(--text-tertiary)]">
                {estimationHint.message}
              </p>
            )}
          </div>
        )}
    </div>
  );
}
