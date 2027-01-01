'use client';

import React from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import type { CapacityReport } from '@tracker/shared';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { MOTION_EASING } from '@/styles/motion';

function fmtMin(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

interface CapacityWidgetProps {
  report: CapacityReport;
  onMoveOneToUpcoming?: () => void;
  onAcceptOverload?: () => void;
  compact?: boolean;
}

export function CapacityWidget({
  report,
  onMoveOneToUpcoming,
  onAcceptOverload,
  compact = false,
}: CapacityWidgetProps) {
  const totalRatio =
    report.availableMinutes > 0
      ? Math.min(100, Math.round((report.committedWorkloadMinutes / report.availableMinutes) * 100))
      : 100;
  const adjustedExtraRatio =
    report.availableMinutes > 0
      ? Math.min(
          100 - totalRatio,
          Math.max(
            0,
            Math.round(
              ((report.historicallyAdjustedMinutes - report.committedWorkloadMinutes) /
                report.availableMinutes) *
                100
            )
          )
        )
      : 0;

  const stateMeta = {
    comfortable: {
      label: 'Comfortable',
      color: 'var(--status-productive)',
      soft: 'var(--status-productive-soft)',
      icon: CheckCircle2,
    },
    tight: {
      label: 'Tight schedule',
      color: 'var(--status-approval)',
      soft: 'var(--status-approval-soft)',
      icon: Clock,
    },
    overcommitted: {
      label: 'Overcommitted',
      color: 'var(--status-overdue)',
      soft: 'var(--status-overdue-soft)',
      icon: AlertTriangle,
    },
  }[report.state];

  const Icon = stateMeta.icon;

  return (
    <div className="rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[12px] font-medium text-[var(--text-secondary)]">
            Daily workload capacity
          </p>
          <p className="mt-0.5 tabular-nums text-[13px] text-[var(--text-primary)]">
            Available <strong>{fmtMin(report.availableMinutes)}</strong> · Committed{' '}
            <strong>{fmtMin(report.committedWorkloadMinutes)}</strong>
            {report.historicallyAdjustedMinutes !== report.committedWorkloadMinutes && (
              <span className="text-[var(--text-secondary)]">
                {' '}
                (adj. {fmtMin(report.historicallyAdjustedMinutes)})
              </span>
            )}
          </p>
        </div>

        <span
          className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 py-1 text-[12px] font-medium"
          style={{ backgroundColor: stateMeta.soft, color: stateMeta.color }}
        >
          <Icon className="h-3.5 w-3.5" />
          <span>{stateMeta.label}</span>
        </span>
      </div>

      {/* Animated Segmented Capacity Bar */}
      <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-primary)]">
        <motion.div
          initial={false}
          animate={{ width: `${totalRatio}%` }}
          transition={{ duration: 0.35, ease: MOTION_EASING.entrance }}
          className="h-full"
          style={{ backgroundColor: stateMeta.color }}
        />
        {adjustedExtraRatio > 0 && (
          <motion.div
            initial={false}
            animate={{ width: `${adjustedExtraRatio}%` }}
            transition={{ duration: 0.35, ease: MOTION_EASING.entrance }}
            className="h-full opacity-45"
            style={{ backgroundColor: stateMeta.color }}
            title="Historical estimation adjustment buffer"
          />
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
        {report.exceededMinutes > 0 ? (
          <span className="tabular-nums font-medium text-[var(--status-overdue)]">
            Capacity exceeded by{' '}
            <OdometerNumber value={fmtMin(report.exceededMinutes)} numericValue={report.exceededMinutes} />
          </span>
        ) : (
          <span className="tabular-nums">
            Buffer remaining: <OdometerNumber value={fmtMin(report.bufferMinutes)} numericValue={report.bufferMinutes} />
          </span>
        )}

        {report.predictedCompletionIso && (
          <span className="tabular-nums text-[var(--text-tertiary)]">
            Est. finish{' '}
            {new Date(report.predictedCompletionIso).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            })}
          </span>
        )}
      </div>

      {!compact && report.state === 'overcommitted' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
          {onMoveOneToUpcoming && (
            <button
              type="button"
              onClick={onMoveOneToUpcoming}
              className="h-8 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 text-[12px] font-medium hover:bg-[var(--border-subtle)]"
            >
              Move lowest priority to Upcoming
            </button>
          )}
          {onAcceptOverload && (
            <button
              type="button"
              onClick={onAcceptOverload}
              className="h-8 rounded-[var(--radius-control)] px-3 text-[12px] font-medium text-[var(--status-approval)] hover:bg-[var(--status-approval-soft)]"
            >
              Accept overload risk
            </button>
          )}
        </div>
      )}
    </div>
  );
}
