'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, LoaderCircle, MessageSquare, Plus, Send } from 'lucide-react';
import { DEFAULT_MARKETPLACE_CATEGORIES } from '@tracker/shared';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { ThemedSelect } from '@/components/ui/ThemedSelect';

interface MarketplaceRequestItem {
  id: string;
  title: string;
  description: string;
  requesterId: string;
  requesterName: string;
  assignedTo: string | null;
  assigneeName: string | null;
  categorySlug: string;
  priority: string;
  status: string;
  linkedResourceId: string | null;
  convertedTaskId: string | null;
  comments: Array<{ id: string; authorName: string; body: string; createdAt: string }>;
  createdAt: string;
}

export function RequestBoard({ onConverted }: { onConverted?: (taskId: string) => void }) {
  const [requests, setRequests] = useState<MarketplaceRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categorySlug, setCategorySlug] = useState('ai_skills');
  const [priority, setPriority] = useState<'normal' | 'high' | 'urgent'>('normal');
  const [busy, setBusy] = useState(false);
  const [commentText, setCommentText] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ requests: MarketplaceRequestItem[] }>('/api/marketplace/requests');
      setRequests(res.requests);
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;
    setBusy(true);
    try {
      await apiFetch('/api/marketplace/requests', {
        method: 'POST',
        body: JSON.stringify({ title, description, categorySlug, priority }),
      });
      setTitle('');
      setDescription('');
      setShowCreate(false);
      await load();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleClaim = async (id: string) => {
    await apiFetch(`/api/marketplace/requests/${id}/claim`, { method: 'POST', body: '{}' });
    await load();
  };

  const handleConvert = async (req: MarketplaceRequestItem) => {
    if (!window.confirm(`Convert "${req.title}" into an accountability task on your board?`)) return;
    const res = await apiFetch<{ task: { id: string } }>(`/api/marketplace/requests/${req.id}/convert-to-task`, {
      method: 'POST',
      body: JSON.stringify({ confirm: true }),
    });
    onConverted?.(res.task.id);
    await load();
  };

  const handleComment = async (id: string) => {
    const body = (commentText[id] || '').trim();
    if (!body) return;
    await apiFetch(`/api/marketplace/requests/${id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
    setCommentText((prev) => ({ ...prev, [id]: '' }));
    await load();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-[13px] text-[var(--text-secondary)]">
          Request new AI skills, prompts, tools, or tutorials from your teammates.
        </p>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex h-9 items-center gap-1.5 rounded-[11px] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
        >
          <Plus className="h-3.5 w-3.5" /> New request
        </button>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="glass-primary space-y-3 rounded-[20px] p-5">
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What should we build or curate?"
            className="h-10 w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13.5px] outline-none"
          />
          <textarea
            required
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the use case, inputs, and expected outcome…"
            className="w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-[13px] outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <ThemedSelect
              value={categorySlug}
              onChange={setCategorySlug}
              size="sm"
              options={DEFAULT_MARKETPLACE_CATEGORIES.map((c) => ({ value: c.slug, label: c.label }))}
              ariaLabel="Request category"
              className="w-[175px]"
            />
            <ThemedSelect
              value={priority}
              onChange={(val) => setPriority(val as 'normal' | 'high' | 'urgent')}
              size="sm"
              searchable={false}
              options={[
                { value: 'normal', label: 'Normal' },
                { value: 'high', label: 'High' },
                { value: 'urgent', label: 'Urgent' },
              ]}
              ariaLabel="Request priority"
              className="w-[120px]"
            />
            <button
              type="submit"
              disabled={busy}
              className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-4 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
            >
              {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Post request
            </button>
          </div>
        </form>
      )}

      {error && <p className="text-[12.5px] text-[var(--status-overdue)]">{error}</p>}

      {loading ? (
        <div className="glass-primary rounded-[20px] p-8 text-center text-[13px] text-[var(--text-secondary)]">
          Loading requests…
        </div>
      ) : requests.length === 0 ? (
        <div className="glass-primary rounded-[20px] p-12 text-center text-[13px] text-[var(--text-tertiary)]">
          No open requests yet.
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((r) => (
            <div key={r.id} className="glass-primary space-y-3 rounded-[20px] p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[15px] font-semibold">{r.title}</h3>
                    <span className="rounded-full bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] font-medium capitalize text-[var(--text-secondary)]">
                      {r.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">
                    Requested by {r.requesterName} · {r.categorySlug.replace(/_/g, ' ')} · {r.priority}
                    {r.assigneeName ? ` · Claimed by ${r.assigneeName}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {r.status === 'requested' && (
                    <button
                      type="button"
                      onClick={() => void handleClaim(r.id)}
                      className="h-8 rounded-[9px] border border-[var(--border-subtle)] px-3 text-[12px] font-medium hover:bg-[var(--surface-secondary)]"
                    >
                      Claim
                    </button>
                  )}
                  {!r.convertedTaskId && (
                    <button
                      type="button"
                      onClick={() => void handleConvert(r)}
                      className="h-8 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                    >
                      Convert to task
                    </button>
                  )}
                  {r.convertedTaskId && (
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--status-productive)]">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Task linked
                    </span>
                  )}
                </div>
              </div>
              <p className="text-[13px] text-[var(--text-secondary)]">{r.description}</p>

              {r.comments.length > 0 && (
                <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-[12.5px]">
                  {r.comments.map((c) => (
                    <div key={c.id} className="text-[var(--text-secondary)]">
                      <strong className="text-[var(--text-primary)]">{c.authorName}:</strong> {c.body}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <MessageSquare className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                <input
                  type="text"
                  value={commentText[r.id] || ''}
                  onChange={(e) => setCommentText((prev) => ({ ...prev, [r.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleComment(r.id);
                    }
                  }}
                  placeholder="Add a comment…"
                  className="h-8 flex-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12.5px] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleComment(r.id)}
                  className="h-8 rounded-[9px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium"
                >
                  Reply
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
