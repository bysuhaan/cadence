'use client';

import React from 'react';
import type { TimeDebtSummary } from '@tracker/shared';
import { OdometerNumber } from '@/components/motion/OdometerNumber';

function fmtMin(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function TimeDebtPanel({ debt }: { debt: TimeDebtSummary }) {
  const cards = [
    {
      title: 'Deadline debt',
      hint: 'Elapsed past task deadlines',
      minutes: debt.deadlineDebtMinutes,
      color: 'var(--status-overdue)',
    },
    {
      title: 'Estimation overrun',
      hint: 'Actual work exceeding original estimate',
      minutes: debt.estimationDebtMinutes,
      color: 'var(--status-approval)',
    },
    {
      title: 'Carryover workload',
      hint: 'Remaining work from prior days',
      minutes: debt.carryoverDebtMinutes,
      color: 'var(--status-progress)',
    },
  ];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[20px] font-semibold tracking-[-0.015em]">Time debt breakdown</h2>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Tracked independently so deadline slippage, estimation drift, and carryover never mask each other.
          </p>
        </div>
        <span className="tabular-nums text-[12.5px] font-medium text-[var(--status-completed)]">
          Recovered today: {fmtMin(debt.recoveredDebtMinutes)}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {cards.map((c) => (
          <div
            key={c.title}
            className="glass-primary p-5"
          >
            <p className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
              {c.title}
            </p>
            <div className="mt-2" style={{ color: c.minutes > 0 ? c.color : 'var(--text-primary)' }}>
              <OdometerNumber
                value={fmtMin(c.minutes)}
                numericValue={c.minutes}
                className="text-[28px] font-semibold tracking-[-0.02em]"
              />
            </div>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">{c.hint}</p>
          </div>
        ))}
      </div>

      {debt.topContributors.length > 0 && (
        <div className="glass-primary divide-y divide-[var(--hairline)] overflow-hidden">
          <div className="px-4 py-2 text-[11.5px] font-medium uppercase tracking-[0.05em] text-[var(--text-tertiary)]">
            Highest contributing tasks
          </div>
          {debt.topContributors.map((item) => (
            <div
              key={item.taskId}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[13px]"
            >
              <span className="font-medium text-[var(--text-primary)]">{item.title}</span>
              <span className="tabular-nums text-[12px] text-[var(--text-secondary)]">
                {item.deadlineDebtMinutes > 0 && `Deadline ${fmtMin(item.deadlineDebtMinutes)} · `}
                {item.estimationDebtMinutes > 0 && `Overrun ${fmtMin(item.estimationDebtMinutes)} · `}
                {item.carryoverDebtMinutes > 0 && `Carryover ${fmtMin(item.carryoverDebtMinutes)}`}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
