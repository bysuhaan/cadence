'use client';

import React from 'react';
import { motion } from 'motion/react';
import { parseNaturalDueTime, formatDueReadable } from '@/lib/time';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { MOTION_SPRING } from '@/styles/motion';

export interface TimePreset {
  id: string;
  label: string;
  addMinutes: number | null;
}

const PRESETS: TimePreset[] = [
  { id: '15m', label: '+15 minutes', addMinutes: 15 },
  { id: '30m', label: '+30 minutes', addMinutes: 30 },
  { id: '1h', label: '+1 hour', addMinutes: 60 },
  { id: '2h', label: '+2 hours', addMinutes: 120 },
  { id: 'custom', label: 'Custom time', addMinutes: null },
];

interface TimeWheelPickerProps {
  currentDueIso: string;
  selectedPresetId: string;
  onSelectPreset: (preset: TimePreset) => void;
  customText: string;
  onChangeCustomText: (val: string) => void;
  resolvedDue: Date;
}

export function TimeWheelPicker({
  currentDueIso,
  selectedPresetId,
  onSelectPreset,
  customText,
  onChangeCustomText,
  resolvedDue,
}: TimeWheelPickerProps) {
  const parsedCustom =
    selectedPresetId === 'custom'
      ? parseNaturalDueTime(customText, new Date(Math.max(Date.now(), new Date(currentDueIso).getTime())))
      : null;

  const displayTime = resolvedDue.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  return (
    <div className="space-y-4">
      {/* Vertical Magnetic Snapping Wheel */}
      <div
        role="listbox"
        aria-label="Additional time options"
        className="relative rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-2"
      >
        <div className="flex flex-col gap-1">
          {PRESETS.map((preset, idx) => {
            const activeIndex = PRESETS.findIndex((p) => p.id === selectedPresetId);
            const distance = Math.abs(idx - activeIndex);
            const isSelected = idx === activeIndex;
            const scale = isSelected ? 1 : Math.max(0.92, 1 - distance * 0.04);
            const opacity = isSelected ? 1 : Math.max(0.42, 1 - distance * 0.28);

            return (
              <motion.button
                key={preset.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => onSelectPreset(preset)}
                animate={{
                  transform: `scale(${scale})`,
                  opacity,
                }}
                transition={MOTION_SPRING.snappy}
                className="relative flex h-10 items-center justify-between rounded-[var(--radius-control)] px-3.5 text-left text-[14px] font-medium transition-colors"
                style={{
                  backgroundColor: isSelected ? 'var(--surface-primary)' : 'transparent',
                  color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: isSelected ? 'var(--shadow-subtle)' : 'none',
                }}
              >
                <span>{preset.label}</span>
                {preset.addMinutes !== null && (
                  <span className="tabular-nums text-[12px] text-[var(--text-tertiary)]">
                    +{preset.addMinutes}m
                  </span>
                )}
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Postel's Law Natural Date/Time Input when Custom is chosen */}
      {selectedPresetId === 'custom' && (
        <div className="space-y-1.5">
          <label className="block text-[12.5px] font-medium text-[var(--text-secondary)]">
            Enter date or offset (e.g. <code className="font-mono">+3h</code>,{' '}
            <code className="font-mono">today 9:30pm</code>,{' '}
            <code className="font-mono">tomorrow 10am</code>)
          </label>
          <input
            type="text"
            value={customText}
            onChange={(e) => onChangeCustomText(e.target.value)}
            placeholder="tomorrow 6pm"
            className="h-11 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]"
          />
          <p className="text-[12px] text-[var(--text-secondary)]">
            {parsedCustom
              ? `Interpreted as: ${parsedCustom.interpretedLabel}`
              : 'Enter a valid future time or relative offset.'}
          </p>
        </div>
      )}

      {/* Rolling Resulting Deadline Preview */}
      <div className="flex items-center justify-between rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] px-4 py-3">
        <div>
          <p className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
            Requested deadline
          </p>
          <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
            {formatDueReadable(resolvedDue)}
          </p>
        </div>
        <OdometerNumber
          value={displayTime}
          numericValue={resolvedDue.getTime()}
          durationMs={260}
          className="text-[24px] font-medium tracking-[-0.02em] text-[var(--text-primary)]"
        />
      </div>
    </div>
  );
}
