'use client';

import React, { useMemo, useState } from 'react';
import { Clock, ShieldAlert } from 'lucide-react';
import type { RescheduleDTO, TaskItem } from '@/lib/types';
import { formatDueReadable, parseNaturalDueTime } from '@/lib/time';
import { OriginAwareDrawer, type OriginRect } from '@/components/motion/OriginAwareDrawer';
import { TimeWheelPicker, type TimePreset } from './TimeWheelPicker';
import { ReasonField } from '@/components/ui/ReasonField';

interface RequestMoreTimeSheetProps {
  open: boolean;
  originRect: OriginRect | null;
  task: TaskItem | null;
  history?: RescheduleDTO[];
  onClose: () => void;
  onSubmit: (taskId: string, newDueIso: string, reason: string) => Promise<void>;
}

export function RequestMoreTimeSheet({
  open,
  originRect,
  task,
  history = [],
  onClose,
  onSubmit,
}: RequestMoreTimeSheetProps) {
  const [preset, setPreset] = useState<TimePreset>({ id: '30m', label: '+30 minutes', addMinutes: 30 });
  const [customText, setCustomText] = useState('+3h');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const baseDate = useMemo(() => {
    if (!task) return new Date();
    return new Date(Math.max(Date.now(), new Date(task.dueAt).getTime()));
  }, [task]);

  const resolvedDue = useMemo(() => {
    if (preset.addMinutes !== null) {
      return new Date(baseDate.getTime() + preset.addMinutes * 60_000);
    }
    const parsed = parseNaturalDueTime(customText, baseDate);
    return parsed ? parsed.date : new Date(baseDate.getTime() + 60 * 60_000);
  }, [preset, customText, baseDate]);

  if (!task) return null;

  const requiresPeerApproval = task.slipCount >= 1;
  const diffMin = Math.max(1, Math.round((resolvedDue.getTime() - new Date(task.dueAt).getTime()) / 60_000));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError('A brief, honest reason is required.');
      return;
    }
    if (resolvedDue.getTime() <= Date.now()) {
      setError('Requested deadline must be in the future.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(task.id, resolvedDue.toISOString(), reason.trim());
      setReason('');
      onClose();
    } catch (err: unknown) {
      setError((err as Error)?.message || 'Failed to submit reschedule request');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <OriginAwareDrawer
      open={open}
      onClose={onClose}
      originRect={originRect}
      title="Request more time"
      subtitle={task.title}
      variant="sheet"
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Current vs Additional Summary */}
        <div className="grid grid-cols-3 gap-3 rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-3.5 text-[12.5px]">
          <div>
            <span className="text-[var(--text-tertiary)]">Current due</span>
            <p className="mt-0.5 font-medium text-[var(--text-primary)]">
              {formatDueReadable(new Date(task.dueAt))}
            </p>
          </div>
          <div>
            <span className="text-[var(--text-tertiary)]">Added time</span>
            <p className="mt-0.5 tabular-nums font-medium text-[var(--text-primary)]">
              +{diffMin}m
            </p>
          </div>
          <div>
            <span className="text-[var(--text-tertiary)]">Previous delays</span>
            <p className="mt-0.5 tabular-nums font-medium text-[var(--text-primary)]">
              {task.slipCount}×
            </p>
          </div>
        </div>

        {/* Accountability Notice */}
        <div
          className="flex items-start gap-2.5 rounded-[var(--radius-control)] border px-3.5 py-2.5 text-[12.5px]"
          style={{
            backgroundColor: requiresPeerApproval
              ? 'var(--status-approval-soft)'
              : 'var(--surface-secondary)',
            borderColor: requiresPeerApproval
              ? 'var(--status-approval)'
              : 'var(--border-subtle)',
            color: requiresPeerApproval ? 'var(--status-approval)' : 'var(--text-secondary)',
          }}
        >
          {requiresPeerApproval ? (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <Clock className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <p>
            {requiresPeerApproval
              ? 'This task has already slipped once. Your original deadline stays visible until a teammate approves this extension.'
              : 'First reschedule: updates immediately, records Slip #1 publicly, and notifies your teammates.'}
          </p>
        </div>

        <TimeWheelPicker
          currentDueIso={task.dueAt}
          selectedPresetId={preset.id}
          onSelectPreset={setPreset}
          customText={customText}
          onChangeCustomText={setCustomText}
          resolvedDue={resolvedDue}
        />

        <ReasonField
          label="Reason (visible to all 3 teammates)"
          required
          suggestions={[
            'Underestimated complexity',
            'Waiting on teammate review',
            'Unexpected production issue',
            'Scope changed',
          ]}
          value={reason}
          onChange={setReason}
          placeholder="What changed or blocked completion?"
        />

        {history.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <p className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
              Deadline history
            </p>
            <ol className="relative space-y-3 border-l pl-4 text-[12.5px]">
              {history.map((h) => (
                <li key={h.id} className="relative">
                  <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-[var(--border-hover)]" />
                  <p className="font-medium text-[var(--text-primary)]">
                    Slip #{h.slipNumber} · {formatDueReadable(new Date(h.oldDueAt))} →{' '}
                    {formatDueReadable(new Date(h.newDueAt))}
                  </p>
                  <p className="text-[var(--text-secondary)]">“{h.reason}”</p>
                </li>
              ))}
            </ol>
          </div>
        )}

        {error && (
          <p className="text-[13px] font-medium text-[var(--status-overdue)]">{error}</p>
        )}

        <div className="sticky bottom-0 -mx-6 flex items-center justify-end gap-2.5 border-t bg-[var(--surface-primary)] px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-[var(--radius-button)] border px-4 text-[13.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="h-10 rounded-[var(--radius-button)] bg-[var(--action-primary)] px-5 text-[13.5px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
          >
            {submitting
              ? 'Submitting…'
              : requiresPeerApproval
                ? 'Request peer approval'
                : 'Confirm reschedule'}
          </button>
        </div>
      </form>
    </OriginAwareDrawer>
  );
}
