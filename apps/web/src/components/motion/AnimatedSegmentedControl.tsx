'use client';

import React from 'react';
import { ElasticNavigationPill } from '@/components/motion/PhysicsPrimitives';

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  badge?: number;
}

interface AnimatedSegmentedControlProps<T extends string> {
  layoutGroupId: string;
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

export function AnimatedSegmentedControl<T extends string>({
  layoutGroupId,
  options,
  value,
  onChange,
}: AnimatedSegmentedControlProps<T>) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );

  return (
    <div
      role="tablist"
      className="glass-interactive inline-flex max-w-full items-center gap-1 overflow-x-auto whitespace-nowrap rounded-[14px] p-1"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className="relative flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium transition-colors"
            style={{
              color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            {active && (
              <ElasticNavigationPill
                layoutId={layoutGroupId}
                activeIndex={activeIdx}
                className="glass-interactive absolute inset-0 rounded-[10px]"
              />
            )}
            <span className="relative z-10 inline-block transition-transform duration-[80ms] active:scale-[0.97]">
              {opt.label}
            </span>
            {opt.badge !== undefined && opt.badge > 0 && (
              <span className="relative z-10 tabular-nums rounded-full bg-[var(--status-overdue-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--status-overdue)]">
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
