'use client';

import React, { useState } from 'react';
import type { BlockerCategory } from '@tracker/shared';
import type { MemberProfile, TaskItem } from '@/lib/types';
import { OriginAwareDrawer, type OriginRect } from '@/components/motion/OriginAwareDrawer';
import { ThemedSelect } from '@/components/ui/ThemedSelect';

const BLOCKER_CATEGORIES: Array<{ value: BlockerCategory; label: string }> = [
  { value: 'waiting_teammate', label: 'Waiting for teammate' },
  { value: 'external_dependency', label: 'Waiting for external dependency' },
  { value: 'technical_issue', label: 'Technical issue' },
  { value: 'missing_info', label: 'Missing information' },
  { value: 'access_permission', label: 'Access or permission issue' },
  { value: 'interruption', label: 'Unexpected interruption' },
  { value: 'other', label: 'Other' },
];

interface DeclareBlockerSheetProps {
  open: boolean;
  originRect: OriginRect | null;
  task: TaskItem | null;
  members: MemberProfile[];
  currentUserId: string;
  onClose: () => void;
  onSubmit: (payload: {
    taskId: string;
    category: BlockerCategory;
    reason: string;
    responsibleUserId: string | null;
    requiredAction: string;
    canPartiallyContinue: boolean;
  }) => Promise<void>;
}

export function DeclareBlockerSheet({
  open,
  originRect,
  task,
  members,
  currentUserId,
  onClose,
  onSubmit,
}: DeclareBlockerSheetProps) {
  const [category, setCategory] = useState<BlockerCategory>('waiting_teammate');
  const [responsibleUserId, setResponsibleUserId] = useState<string>('');
  const [reason, setReason] = useState('');
  const [requiredAction, setRequiredAction] = useState('');
  const [canPartiallyContinue, setCanPartiallyContinue] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!task) return null;

  const peers = members.filter((m) => m.id !== currentUserId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3 || requiredAction.trim().length < 2) {
      setError('Describe what is blocked and the action needed to unblock.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        taskId: task.id,
        category,
        reason: reason.trim(),
        responsibleUserId: responsibleUserId || null,
        requiredAction: requiredAction.trim(),
        canPartiallyContinue,
      });
      setReason('');
      setRequiredAction('');
      onClose();
    } catch (err: unknown) {
      setError((err as Error)?.message || 'Failed to declare blocker');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <OriginAwareDrawer
      open={open}
      onClose={onClose}
      originRect={originRect}
      title="Declare blocker"
      subtitle={task.title}
      variant="sheet"
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-[12.5px] font-medium text-[var(--text-secondary)]">
              Category
            </label>
            <ThemedSelect
              ariaLabel="Blocker category"
              value={category}
              onChange={(v) => setCategory(v as BlockerCategory)}
              className="mt-1 w-full"
              options={BLOCKER_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
            />
          </div>

          <div>
            <label className="block text-[12.5px] font-medium text-[var(--text-secondary)]">
              Responsible teammate (if any)
            </label>
            <ThemedSelect
              ariaLabel="Responsible teammate"
              value={responsibleUserId}
              onChange={(v) => setResponsibleUserId(v)}
              className="mt-1 w-full"
              options={[
                { value: '', label: 'External / Not teammate-specific' },
                ...peers.map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          </div>
        </div>

        <div>
          <label className="block text-[12.5px] font-medium text-[var(--text-secondary)]">
            What is blocking progress?
          </label>
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Missing staging database credentials…"
            className="mt-1 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3.5 py-2 text-[14px]"
          />
        </div>

        <div>
          <label className="block text-[12.5px] font-medium text-[var(--text-secondary)]">
            Action required to unblock
          </label>
          <input
            type="text"
            value={requiredAction}
            onChange={(e) => setRequiredAction(e.target.value)}
            placeholder="Share read-only Postgres URI in 1Password"
            className="mt-1 h-11 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3.5 text-[14px]"
          />
        </div>

        <label className="flex items-center justify-between rounded-[var(--radius-control)] border bg-[var(--surface-secondary)] px-3.5 py-2.5 text-[13px]">
          <span>Partial work can continue on this task</span>
          <input
            type="checkbox"
            checked={canPartiallyContinue}
            onChange={(e) => setCanPartiallyContinue(e.target.checked)}
            className="h-4 w-4 accent-[var(--action-primary)]"
          />
        </label>

        <p className="text-[12px] text-[var(--text-tertiary)]">
          Declaring a blocker notifies the responsible teammate and logs blocked time separately without silently erasing deadlines. You can keep working on another task while blocked.
        </p>

        {error && <p className="text-[13px] font-medium text-[var(--status-overdue)]">{error}</p>}

        <div className="sticky bottom-0 -mx-6 flex items-center justify-end gap-2.5 border-t bg-[var(--surface-primary)] px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-[var(--radius-button)] border px-4 text-[13.5px] font-medium text-[var(--text-secondary)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="h-10 rounded-[var(--radius-button)] bg-[var(--action-primary)] px-5 text-[13.5px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
          >
            {submitting ? 'Declaring…' : 'Declare blocker'}
          </button>
        </div>
      </form>
    </OriginAwareDrawer>
  );
}
