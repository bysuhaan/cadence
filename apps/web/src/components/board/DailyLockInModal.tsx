'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import { calculateDailyCapacity, type CapacityReport } from '@tracker/shared';
import type { TaskItem } from '@/lib/types';
import { OriginAwareDrawer, type OriginRect } from '@/components/motion/OriginAwareDrawer';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { AnimatedLockButton } from '@/components/motion/AnimatedLockButton';
import { CapacityWidget } from '@/components/planning/CapacityWidget';
import { formatDueReadable } from '@/lib/time';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { MOTION_SPRING } from '@/styles/motion';

interface DailyLockInModalProps {
  open: boolean;
  originRect: OriginRect | null;
  candidates: TaskItem[];
  currentCommittedTasks?: TaskItem[];
  alreadyCommittedCount: number;
  dailyCap: number;
  availableMinutesToday?: number;
  onClose: () => void;
  onLockIn: (taskIds: string[], acceptedOverload?: boolean) => Promise<void>;
}

export function DailyLockInModal({
  open,
  originRect,
  candidates,
  currentCommittedTasks = [],
  alreadyCommittedCount,
  dailyCap,
  availableMinutesToday = 450,
  onClose,
  onLockIn,
}: DailyLockInModalProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [locked, setLocked] = useState(false);
  const [acceptedRisk, setAcceptedRisk] = useState(false);

  const { syncStatus } = useWorkspace();
  const prototype = syncStatus === 'prototype';
  const [liveCapacity, setLiveCapacity] = useState<CapacityReport | null>(null);
  const [capacityError, setCapacityError] = useState<string | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);
  const [locking, setLocking] = useState(false);
  const lockPending = useRef(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || prototype) return;
    const controller = new AbortController();
    setLiveCapacity(null);
    setCapacityError(null);
    apiFetch<{ report: CapacityReport }>('/api/capacity', { signal: controller.signal })
      .then(({ report }) => setLiveCapacity(report))
      .catch((error) => { if (!controller.signal.aborted) setCapacityError(apiErrorMessage(error)); });
    return () => controller.abort();
  }, [open, prototype, retry]);

  const remainingSlots = Math.max(0, dailyCap - alreadyCommittedCount);
  const totalSelected = alreadyCommittedCount + selected.length;
  const selectedTasks = candidates.filter((t) => selected.includes(t.id));
  const totalWorkloadMin = selectedTasks.reduce((sum, t) => sum + t.expectedMinutes, 0);

  const capacityReport = useMemo(
    () =>
      calculateDailyCapacity(
        {
          workStartHour: 9,
          workStartMinute: 0,
          workEndHour: 18,
          workEndMinute: 0,
          breakMinutes: 60,
          workingDays: [1, 2, 3, 4, 5],
          isWorkingDayToday: true,
          isApprovedLeaveToday: false,
          overrideAvailableMinutes: liveCapacity?.availableMinutes ?? availableMinutesToday,
        },
        [...currentCommittedTasks, ...selectedTasks].map((t) => ({
          id: t.id,
          title: t.title,
          expectedMinutes: t.expectedMinutes,
          actualSeconds: t.actualSeconds,
          category: t.category ?? 'general',
          status: t.status,
        }))
      ),
    [availableMinutesToday, liveCapacity, currentCommittedTasks, selectedTasks]
  );

  const toggleTask = (id: string) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= remainingSlots) return prev;
      return [...prev, id];
    });
  };

  const handleLock = async () => {
    if (!selected.length || lockPending.current || (!prototype && !liveCapacity)) return;
    lockPending.current = true;
    setLocking(true);
    setLockError(null);
    try {
      await onLockIn(selected, acceptedRisk);
      setLocked(true);
      setTimeout(() => {
        setLocked(false);
        setSelected([]);
        setAcceptedRisk(false);
        onClose();
      }, 600);
    } catch (error) {
      setLockError(apiErrorMessage(error));
    } finally {
      lockPending.current = false;
      setLocking(false);
    }
  };

  return (
    <OriginAwareDrawer
      open={open}
      onClose={onClose}
      originRect={originRect}
      title="Daily Lock-In"
      subtitle="Select realistic commitments for today. Quality over backlog bloat."
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-5">
        {/* Segmented Slot Meter */}
        <div className="rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-4">
          <div className="flex items-baseline justify-between">
            <div>
              <p className="text-[12px] font-medium text-[var(--text-secondary)]">
                Commitment slots
              </p>
              <p className="mt-0.5 text-[12.5px] text-[var(--text-tertiary)]">
                {totalWorkloadMin > 0
                  ? `Adding ${(totalWorkloadMin / 60).toFixed(1)}h expected focus`
                  : `${remainingSlots} slots remaining today`}
              </p>
            </div>
            <div className="flex items-baseline gap-1 text-[24px] font-semibold">
              <OdometerNumber value={`${totalSelected}/${dailyCap}`} numericValue={totalSelected} />
            </div>
          </div>

          <div className="mt-3 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${dailyCap}, 1fr)` }}>
            {Array.from({ length: dailyCap }).map((_, idx) => {
              const filled = idx < totalSelected;
              const isExisting = idx < alreadyCommittedCount;
              return (
                <motion.div
                  key={idx}
                  animate={{
                    backgroundColor: filled
                      ? isExisting
                        ? 'var(--text-tertiary)'
                        : 'var(--action-primary)'
                      : 'var(--border-subtle)',
                    transform: filled ? 'scaleY(1)' : 'scaleY(0.85)',
                  }}
                  transition={MOTION_SPRING.snappy}
                  className="h-2 rounded-full"
                />
              );
            })}
          </div>
        </div>

        {/* Intelligent Capacity Bar */}
        {capacityError && <p role="alert" className="text-sm">{capacityError} <button type="button" onClick={() => setRetry((value) => value + 1)}>Retry</button></p>}
        {!prototype && !liveCapacity && !capacityError && <p role="status" className="text-sm">Loading capacity…</p>}
        {lockError && <p role="alert" className="text-sm">{lockError}</p>}
        {(prototype || liveCapacity) && <CapacityWidget
          report={capacityReport}
          onMoveOneToUpcoming={() => {
            if (selected.length > 0) setSelected((prev) => prev.slice(0, -1));
          }}
          onAcceptOverload={() => setAcceptedRisk(true)}
        />}

        {/* Candidate List */}
        <div className="divide-y overflow-hidden rounded-[var(--radius-task)] border bg-[var(--surface-primary)]">
          {candidates.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13.5px] text-[var(--text-tertiary)]">
              No backlog or upcoming tasks waiting to be locked in.
            </p>
          ) : (
            candidates.map((task) => {
              const isSelected = selected.includes(task.id);
              const disabled = !isSelected && selected.length >= remainingSlots;
              return (
                <button
                  key={task.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleTask(task.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/60 disabled:opacity-45"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-medium text-[var(--text-primary)]">
                      {task.title}
                    </p>
                    <p className="mt-0.5 tabular-nums text-[12px] text-[var(--text-secondary)]">
                      Due {formatDueReadable(new Date(task.dueAt))} · {task.expectedMinutes}m est.
                    </p>
                  </div>

                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors"
                    style={{
                      backgroundColor: isSelected ? 'var(--action-primary)' : 'transparent',
                      borderColor: isSelected ? 'var(--action-primary)' : 'var(--border-hover)',
                      color: 'var(--action-primary-fg)',
                    }}
                  >
                    {isSelected && <Check className="h-3.5 w-3.5" strokeWidth={2.5} />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="h-11 rounded-[var(--radius-button)] border px-4 text-[13.5px] font-medium text-[var(--text-secondary)]"
          >
            Cancel
          </button>
          <AnimatedLockButton
            locked={locked}
            disabled={locking || (!prototype && !liveCapacity) || selected.length === 0}
            label={`Lock in ${selected.length || ''} task${selected.length === 1 ? '' : 's'}`}
            onLock={handleLock}
          />
        </div>
      </div>
    </OriginAwareDrawer>
  );
}
