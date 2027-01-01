'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, Send, Upload, Users, X } from 'lucide-react';
import { formatBytesCompact } from '@tracker/shared';
import type { MemberProfile, TaskItem } from '@/lib/types';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { lockPageScroll } from '@/lib/scrollLock';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { PageDropOverlay, usePageFileDrop } from '@/components/ui/PageDropOverlay';

interface SendFilesModalProps {
  open: boolean;
  onClose: () => void;
  onSent: () => void;
  members: MemberProfile[];
  currentUserId: string;
  tasks?: TaskItem[];
  defaultTaskId?: string | null;
  defaultTitle?: string;
}

interface PendingUpload {
  localId: string;
  file: File;
  progress: number;
  status: 'queued' | 'uploading' | 'done' | 'error';
  fileId?: string;
  error?: string;
}

export function SendFilesModal({
  open,
  onClose,
  onSent,
  members,
  currentUserId,
  tasks = [],
  defaultTaskId = null,
  defaultTitle = '',
}: SendFilesModalProps) {
  const [title, setTitle] = useState(defaultTitle);
  const [note, setNote] = useState('');
  const [audienceScope, setAudienceScope] = useState<'workspace' | 'private'>('workspace');
  const [recipientIds, setRecipientIds] = useState<string[]>([]);
  const [taskId, setTaskId] = useState<string>(defaultTaskId || '');
  const [items, setItems] = useState<PendingUpload[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle);
    setTaskId(defaultTaskId || '');
    setError(null);
    const unlock = lockPageScroll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unlock();
    };
  }, [open, defaultTaskId, defaultTitle]);

  const appendFiles = (list: File[]) => {
    if (list.length === 0) return;
    setItems((prev) => [
      ...prev,
      ...list.map((f) => ({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file: f,
        progress: 0,
        status: 'queued' as const,
      })),
    ]);
    if (!title && list[0]) {
      setTitle(list[0].name.replace(/\.[^.]+$/, ''));
    }
  };

  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length > 0) appendFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const pageDrop = usePageFileDrop({
    enabled: open && !sending,
    priority: 120,
    onDrop: (files) => appendFiles(files),
  });

  if (!open || typeof document === 'undefined') return null;

  const peers = members.filter((m) => m.id !== currentUserId);
  const totalBytes = items.reduce((s, it) => s + it.file.size, 0);

  const uploadOne = (entry: PendingUpload): Promise<string> =>
    new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('purpose', 'transfer');
      form.append('audienceScope', audienceScope);
      form.append('file', entry.file);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/files/upload');
      xhr.withCredentials = true;
      const token = window.localStorage.getItem('tracker_token');
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable) return;
        const pct = Math.round((ev.loaded / ev.total) * 100);
        setItems((prev) =>
          prev.map((it) => (it.localId === entry.localId ? { ...it, status: 'uploading', progress: pct } : it))
        );
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300 && data.file?.id) {
            setItems((prev) =>
              prev.map((it) =>
                it.localId === entry.localId
                  ? { ...it, status: 'done', progress: 100, fileId: data.file.id }
                  : it
              )
            );
            resolve(data.file.id);
          } else {
            const msg = data.message || 'Upload failed';
            setItems((prev) =>
              prev.map((it) => (it.localId === entry.localId ? { ...it, status: 'error', error: msg } : it))
            );
            reject(new Error(msg));
          }
        } catch {
          reject(new Error('Upload failed'));
        }
      };
      xhr.onerror = () => reject(new Error('Network error'));
      xhr.send(form);
    });

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    if (items.length === 0) {
      setError('Add at least one file or paste a screenshot.');
      return;
    }
    if (audienceScope === 'private' && recipientIds.length === 0) {
      setError('Choose at least one recipient or select Everyone.');
      return;
    }

    setSending(true);
    setError(null);
    try {
      const uploadedIds: string[] = [];
      for (const it of items) {
        if (it.fileId) {
          uploadedIds.push(it.fileId);
        } else {
          const id = await uploadOne(it);
          uploadedIds.push(id);
        }
      }
      await apiFetch('/api/files/transfers', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim() || 'Shared files',
          note: note.trim() || null,
          audienceScope,
          recipientIds: audienceScope === 'private' ? recipientIds : [],
          taskId: taskId || null,
          fileIds: uploadedIds,
        }),
      });
      setItems([]);
      setNote('');
      setTitle('');
      onSent();
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4"
      style={{ background: 'rgba(18, 22, 30, 0.28)', backdropFilter: 'blur(14px)' }}
      onClick={() => !sending && onClose()}
    >
      <form
        onSubmit={handleSend}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] overflow-hidden rounded-[26px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-6 py-4">
          <h2 className="text-[16px] font-semibold">Send files</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[68vh] space-y-4 overflow-y-auto px-6 py-5">
          <div>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Transfer title"
              className="w-full border-0 bg-transparent text-[18px] font-semibold outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAudienceScope('workspace')}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                audienceScope === 'workspace'
                  ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--surface-primary)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]'
              }`}
            >
              <Users className="h-3.5 w-3.5" /> Everyone
            </button>
            {peers.map((p) => {
              const selected = audienceScope === 'private' && recipientIds.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setAudienceScope('private');
                    setRecipientIds((prev) =>
                      prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                    );
                  }}
                  className={`rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                    selected
                      ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--surface-primary)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>

          {tasks.length > 0 && (
            <ThemedSelect
              value={taskId}
              onChange={setTaskId}
              options={[
                { value: '', label: 'No linked task' },
                ...tasks.map((t) => ({ value: t.id, label: t.title })),
              ]}
              ariaLabel="Linked task"
              className="w-full"
            />
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12.5px] text-[var(--text-secondary)]">
              <span>
                Attachments ({items.length}) · {formatBytesCompact(totalBytes)}
              </span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:underline"
              >
                <Upload className="h-3.5 w-3.5" /> Add files
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  appendFiles(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
            </div>

            {items.length > 0 ? (
              <div className="max-h-[180px] divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-[14px] border border-[var(--border-subtle)]">
                {items.map((it) => (
                  <div key={it.localId} className="flex items-center justify-between gap-3 px-3 py-2 text-[12.5px]">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{it.file.name}</p>
                      <p className="text-[11px] text-[var(--text-tertiary)] tabular-nums">
                        {formatBytesCompact(it.file.size)}
                        {it.status === 'uploading' && ` · ${it.progress}%`}
                        {it.status === 'done' && ' · Ready'}
                        {it.status === 'error' && ` · ${it.error}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => setItems((prev) => prev.filter((x) => x.localId !== it.localId))}
                      className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                      aria-label="Remove file"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12.5px] text-[var(--text-tertiary)]">
                Drop files anywhere on this dialog, paste screenshots (Ctrl+V), or click Add files.
              </p>
            )}
          </div>

          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="Optional note…"
            className="w-full resize-none rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-[13px] outline-none placeholder:text-[var(--text-tertiary)]"
          />

          {error && <p className="text-[12.5px] font-medium text-[var(--status-overdue)]">{error}</p>}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-6 py-3.5">
          <span className="text-[12px] text-[var(--text-tertiary)]">Expires automatically after 7 days</span>
          <button
            type="submit"
            disabled={sending || items.length === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-[11px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
          >
            {sending ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>{items.length <= 1 ? 'Send file' : `Send ${items.length} files`}</span>
          </button>
        </div>
      </form>
      <PageDropOverlay
        visible={pageDrop.isDragging}
        dragOffset={pageDrop.dragOffset}
        title="Drop to add files"
        subtitle="Release anywhere on the page · Expires automatically after 7 days"
      />
    </div>,
    document.body
  );
}
