'use client';

import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CheckCircle2 } from 'lucide-react';
import { MOTION_EASING, MOTION_SPRING } from '@/styles/motion';

/** Approaching deadline amber label + subtle progress indicator (only within 2h of dueAt) */
export function ApproachingDeadlineBar({
  dueAtIso,
  createdAtIso,
}: {
  dueAtIso: string;
  createdAtIso: string;
}) {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  if (now === null) return null;
  const dueMs = new Date(dueAtIso).getTime();
  const startMs = new Date(createdAtIso).getTime();
  const remainingMs = dueMs - now;
  const twoHoursMs = 2 * 3_600_000;

  if (remainingMs <= 0 || remainingMs > twoHoursMs) return null;

  const totalSpan = Math.max(twoHoursMs, dueMs - startMs);
  const progress = Math.min(100, Math.max(12, Math.round(((totalSpan - remainingMs) / totalSpan) * 100)));
  const totalMin = Math.max(1, Math.ceil(remainingMs / 60_000));
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  const label = hrs >= 1 ? `Due in ${hrs}h ${mins}m` : `Due in ${mins}m`;

  return (
    <div aria-label={label} className="space-y-1">
      <p className="text-[11px] font-medium tabular-nums text-[var(--status-approval)]">
        {label}
      </p>
      <div className="h-[2px] w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
        <div
          className="h-full rounded-full transition-[width] duration-700"
          style={{
            width: `${progress}%`,
            backgroundColor: 'var(--status-approval)',
          }}
        />
      </div>
    </div>
  );
}

/** Restrained verification stamp shown after server-confirmed peer sign-off */
export function VerificationStamp({ visible }: { visible: boolean }) {
  const reducedMotion = useReducedMotion();
  return (
    <AnimatePresence>
      {visible && (
        <motion.span
          initial={
            reducedMotion
              ? { opacity: 0 }
              : { opacity: 0, transform: 'scale(1.18) rotate(-4deg)' }
          }
          animate={{ opacity: 1, transform: 'scale(1) rotate(0deg)' }}
          exit={{ opacity: 0 }}
          transition={MOTION_SPRING.expressive}
          className="inline-flex items-center gap-1 rounded-[var(--radius-control)] border px-2 py-0.5 text-[11.5px] font-semibold"
          style={{
            borderColor: 'var(--status-completed)',
            backgroundColor: 'var(--status-completed-soft)',
            color: 'var(--status-completed)',
          }}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>Verified</span>
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** Curved trajectory arc communicating task ownership transfer toward recipient's avatar */
export function AssignmentArcOverlay({
  arc,
}: {
  arc: { fromX: number; fromY: number; toX: number; toY: number; key: number } | null;
}) {
  const reducedMotion = useReducedMotion();
  if (!arc || reducedMotion) return null;

  const midX = (arc.fromX + arc.toX) / 2;
  const midY = Math.min(arc.fromY, arc.toY) - 68;
  const pathD = `M ${arc.fromX} ${arc.fromY} Q ${midX} ${midY} ${arc.toX} ${arc.toY}`;

  return (
    <svg
      key={arc.key}
      className="pointer-events-none fixed inset-0 z-50 h-full w-full"
      aria-hidden="true"
    >
      <motion.path
        d={pathD}
        fill="none"
        stroke="var(--status-progress)"
        strokeWidth="2"
        strokeLinecap="round"
        initial={{ pathLength: 0, opacity: 0.9 }}
        animate={{ pathLength: 1, opacity: 0 }}
        transition={{ duration: 0.55, ease: MOTION_EASING.entrance }}
      />
      <motion.circle
        cx={arc.toX}
        cy={arc.toY}
        r="6"
        fill="var(--status-progress)"
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: [0.6, 1.4, 2], opacity: [0, 0.5, 0] }}
        transition={{ duration: 0.55, delay: 0.25 }}
      />
    </svg>
  );
}
