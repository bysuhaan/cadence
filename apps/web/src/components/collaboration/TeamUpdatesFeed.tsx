'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  CornerDownRight,
  MessageSquare,
  Pin,
  Send,
  Trash2,
} from 'lucide-react';
import type { TeamUpdateType, UpdateReactionEmoji } from '@tracker/shared';
import { apiFetch } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import {
  AttachmentCollection,
  type AttachmentEntry,
} from '@/components/attachments/AttachmentCollection';
import { formatRelativeShort, type TeamUpdateDTO } from './types';

const UPDATE_TYPES: Array<{ value: TeamUpdateType; label: string; color: string }> = [
  { value: 'progress', label: 'Progress', color: 'var(--status-progress)' },
  { value: 'completed', label: 'Completed', color: 'var(--status-completed)' },
  { value: 'blocked', label: 'Blocked', color: 'var(--status-overdue)' },
  { value: 'need_help', label: 'Need help', color: 'var(--status-approval)' },
  { value: 'announcement', label: 'Announcement', color: 'var(--action-primary)' },
  { value: 'general', label: 'General', color: 'var(--text-secondary)' },
];

const REACTION_EMOJIS: UpdateReactionEmoji[] = ['👍', '🙌', '👀', '🔥', '✅'];

interface TeamUpdatesFeedProps {
  compact?: boolean;
  maxItems?: number;
  defaultTaskId?: string | null;
  hideComposer?: boolean;
  onUpdatePosted?: (u: TeamUpdateDTO) => void;
}

export function TeamUpdatesFeed({
  compact = false,
  maxItems,
  defaultTaskId = null,
  hideComposer = false,
  onUpdatePosted,
}: TeamUpdatesFeedProps) {
  const {
    teamUpdates,
    refreshUpdates,
    refreshPins,
    board,
    currentUserId,
    connectionMode,
    pushToast,
  } = useWorkspace();

  const [updateType, setUpdateType] = useState<TeamUpdateType>('progress');
  const [body, setBody] = useState('');
  const [taskId, setTaskId] = useState<string>(defaultTaskId ?? '');
  const [pinIt, setPinIt] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentEntry[]>([]);
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);

  const [replyOpenId, setReplyOpenId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [composerExpanded, setComposerExpanded] = useState(!compact);

  const allTasks = useMemo(
    () =>
      board.columns.flatMap((c) => [
        ...c.overdue,
        ...c.inProgress,
        ...c.committedToday,
        ...c.pendingSignoff,
        ...c.doneToday,
      ]),
    [board]
  );

  const visibleUpdates = maxItems ? teamUpdates.slice(0, maxItems) : teamUpdates;

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setPostError(null);
    if (!body.trim()) {
      setPostError('Write a brief update first.');
      return;
    }
    if (connectionMode !== 'live') {
      setPostError('Posting updates requires an active signed-in connection.');
      return;
    }
    setPosting(true);
    try {
      const attachmentFileIds = attachments
        .map((a) => a.fileId)
        .filter((id): id is string => Boolean(id));
      const res = await apiFetch<{ update: TeamUpdateDTO }>('/api/updates', {
        method: 'POST',
        body: JSON.stringify({
          updateType,
          body: body.trim(),
          taskId: taskId || null,
          pinAsAnnouncement: pinIt,
          attachmentFileIds: attachmentFileIds.length > 0 ? attachmentFileIds : undefined,
        }),
      });
      setBody('');
      setPinIt(false);
      setAttachments([]);
      if (!defaultTaskId) setTaskId('');
      await refreshUpdates();
      if (pinIt) await refreshPins();
      pushToast({
        type: 'update',
        title: pinIt ? 'Update posted & pinned' : 'Update shared with team',
        subtitle: body.trim().slice(0, 72),
      });
      if (res.update && onUpdatePosted) onUpdatePosted(res.update);
    } catch (err) {
      setPostError(err instanceof Error ? err.message : 'Unable to post update.');
    } finally {
      setPosting(false);
    }
  };

  const handleReply = async (updateId: string) => {
    if (!replyText.trim()) return;
    await apiFetch(`/api/updates/${updateId}/replies`, {
      method: 'POST',
      body: JSON.stringify({ body: replyText.trim() }),
    });
    setReplyText('');
    setReplyOpenId(null);
    await refreshUpdates();
  };

  const handleReact = async (updateId: string, emoji: UpdateReactionEmoji) => {
    await apiFetch(`/api/updates/${updateId}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
    await refreshUpdates();
  };

  const handleAck = async (updateId: string) => {
    await apiFetch(`/api/updates/${updateId}/acknowledge`, { method: 'POST', body: '{}' });
    await refreshUpdates();
  };

  const handlePinExisting = async (updateId: string) => {
    await apiFetch(`/api/updates/${updateId}/pin`, { method: 'POST', body: '{}' });
    await Promise.all([refreshUpdates(), refreshPins()]);
    pushToast({ type: 'pin', title: 'Update pinned for everyone' });
  };

  const handleDelete = async (updateId: string) => {
    await apiFetch(`/api/updates/${updateId}`, { method: 'DELETE' });
    await refreshUpdates();
  };

  return (
    <div className="space-y-4">
      {!hideComposer && (
        compact && !composerExpanded && !body.trim() ? (
          <button
            type="button"
            onClick={() => setComposerExpanded(true)}
            className="w-full rounded-[12px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3.5 py-2.5 text-left text-[13px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
          >
            What&apos;s your update?
          </button>
        ) : (
        <form onSubmit={handlePost} className={compact ? 'space-y-2.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-primary)]/70 p-3' : 'glass-primary space-y-3 p-4'}>
          <textarea
            rows={compact ? 2 : 3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="What's your update?"
            className="w-full resize-none rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 py-2 text-[13.5px] leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--status-progress)]"
          />

          <AttachmentCollection
            items={attachments}
            onChange={setAttachments}
            purpose="update"
            compact
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {UPDATE_TYPES.map((t) => {
              const active = updateType === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setUpdateType(t.value)}
                  className="h-7 rounded-[9px] border px-2.5 text-[11.5px] font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--action-primary)' : 'var(--surface-secondary)',
                    borderColor: active ? 'var(--action-primary)' : 'transparent',
                    color: active ? 'var(--action-primary-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] pt-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <ThemedSelect
                ariaLabel="Attach task"
                value={taskId}
                onChange={setTaskId}
                size="sm"
                searchable={allTasks.length > 5}
                className="max-w-[210px]"
                placeholder="Link task…"
                options={[
                  { value: '', label: 'No linked task' },
                  ...allTasks.slice(0, 30).map((t) => ({ value: t.id, label: t.title })),
                ]}
              />

              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={pinIt}
                  onChange={(e) => setPinIt(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[var(--action-primary)]"
                />
                <span>Pin</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              {compact && (
                <button
                  type="button"
                  onClick={() => {
                    setBody('');
                    setComposerExpanded(false);
                  }}
                  className="h-8 rounded-[10px] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={posting || !body.trim()}
                className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-medium text-[var(--action-primary-fg)] disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{posting ? 'Posting…' : 'Post update'}</span>
              </button>
            </div>
          </div>

          {postError && (
            <p className="text-[12px] text-[var(--status-overdue)]">{postError}</p>
          )}
        </form>
        )
      )}

      {visibleUpdates.length === 0 ? (
        <div className={compact ? 'py-2 text-[12.5px] font-medium text-[var(--text-secondary)]' : 'glass-primary p-8 text-center text-[13.5px] text-[var(--text-secondary)]'}>
          {compact ? 'No updates yet.' : 'No team updates yet. Share progress, blockers, or quick context here.'}
        </div>
      ) : (
        <div className={compact ? 'divide-y divide-[var(--hairline)]' : 'glass-primary divide-y divide-[var(--hairline)] overflow-hidden'}>
          {visibleUpdates.map((u) => {
            const typeMeta = UPDATE_TYPES.find((t) => t.value === u.updateType) ?? UPDATE_TYPES[5];
            return (
              <article
                key={u.id}
                className={compact ? 'py-3 first:pt-1 last:pb-1' : 'p-4 sm:p-5'}
              >
                <div className="flex items-start gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[11px] font-semibold text-[var(--text-primary)]">
                    {u.authorName.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {u.authorName}
                        </span>
                        <span className="text-[var(--text-tertiary)]">·</span>
                        <span className="text-[var(--text-tertiary)]">
                          {formatRelativeShort(u.createdAt)}
                        </span>
                        <span
                          className="rounded-full bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] font-medium"
                          style={{ color: typeMeta.color }}
                        >
                          {typeMeta.label}
                        </span>
                        {u.isPinned && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--status-approval)]">
                            <Pin className="h-3 w-3" /> Pinned
                          </span>
                        )}
                      </div>

                      {!compact && (
                        <div className="flex items-center gap-1">
                          {!u.isPinned && (
                            <button
                              type="button"
                              onClick={() => void handlePinExisting(u.id)}
                              title="Pin this update"
                              className="rounded-[8px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                            >
                              <Pin className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {u.authorId === currentUserId && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(u.id)}
                              title="Delete update"
                              className="rounded-[8px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--status-overdue)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-[var(--text-primary)]">
                      {u.body}
                    </p>

                    {u.taskTitle && (
                      <p className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)]">
                        <CornerDownRight className="h-3 w-3 text-[var(--text-tertiary)]" />
                        <span>{u.taskTitle}</span>
                      </p>
                    )}

                    {!compact && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {REACTION_EMOJIS.map((em) => {
                          const rx = u.reactions.find((r) => r.emoji === em);
                          return (
                            <button
                              key={em}
                              type="button"
                              onClick={() => void handleReact(u.id, em)}
                              className="inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[11.5px] transition-colors"
                              style={{
                                backgroundColor: rx?.reactedByMe
                                  ? 'var(--status-progress-soft)'
                                  : 'transparent',
                                borderColor: rx?.reactedByMe
                                  ? 'var(--status-progress)'
                                  : 'var(--border-subtle)',
                              }}
                            >
                              <span>{em}</span>
                              {rx && rx.count > 0 && (
                                <span className="tabular-nums text-[var(--text-secondary)]">
                                  {rx.count}
                                </span>
                              )}
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => void handleAck(u.id)}
                          className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--border-subtle)] px-2 text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          style={{
                            color: u.isAcknowledgedByMe
                              ? 'var(--status-completed)'
                              : undefined,
                          }}
                        >
                          <Check className="h-3 w-3" />
                          <span>
                            {u.isAcknowledgedByMe
                              ? `Seen (${u.acknowledgedBy.length})`
                              : 'Ack'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setReplyOpenId((prev) => (prev === u.id ? null : u.id))
                          }
                          className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>Reply{u.replies.length > 0 ? ` (${u.replies.length})` : ''}</span>
                        </button>
                      </div>
                    )}

                    {u.replies.length > 0 && (
                      <div className="mt-2 space-y-1.5 border-l-2 border-[var(--hairline)] pl-3">
                        {u.replies.map((r) => (
                          <div key={r.id} className="text-[12.5px]">
                            <span className="font-semibold text-[var(--text-primary)]">
                              {r.authorName}
                            </span>{' '}
                            <span className="text-[var(--text-secondary)]">{r.body}</span>
                            <span className="ml-1.5 text-[11px] text-[var(--text-tertiary)]">
                              {formatRelativeShort(r.createdAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {replyOpenId === u.id && (
                      <div className="mt-2 flex items-center gap-2">
                        <input
                          type="text"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleReply(u.id);
                            }
                          }}
                          placeholder="Write a quick reply…"
                          className="h-8 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12.5px] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleReply(u.id)}
                          className="h-8 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                        >
                          Send
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
