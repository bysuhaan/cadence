'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_MARKETPLACE_CATEGORIES, RESOURCE_TYPES } from '@tracker/shared';
import { LoaderCircle, ShieldCheck, X } from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { ThemedSelect } from '@/components/ui/ThemedSelect';

interface PromoteToMarketplaceModalProps {
  open: boolean;
  file: { id: string; originalName: string } | null;
  onClose: () => void;
  onPromoted: (resourceId: string) => void;
}

export function PromoteToMarketplaceModal({
  open,
  file,
  onClose,
  onPromoted,
}: PromoteToMarketplaceModalProps) {
  const [title, setTitle] = useState(file?.originalName.replace(/\.[^.]+$/, '') || '');
  const [shortDescription, setShortDescription] = useState('');
  const [categorySlug, setCategorySlug] = useState('resources');
  const [resourceType, setResourceType] = useState<(typeof RESOURCE_TYPES)[number]>('resource');
  const [versionLabel, setVersionLabel] = useState('1.0.0');
  const [audienceScope, setAudienceScope] = useState<'workspace' | 'private'>('workspace');
  const [confirmAudience, setConfirmAudience] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open || !file || typeof document === 'undefined') return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmAudience) {
      setError('Confirm the audience before creating a permanent Marketplace copy.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ resource: { id: string } }>(
        `/api/files/${file.id}/promote-to-marketplace`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim() || file.originalName,
            shortDescription,
            categorySlug,
            resourceType,
            versionLabel,
            audienceScope,
            confirmAudience: true,
          }),
        }
      );
      onPromoted(res.resource.id);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-4"
      style={{ background: 'rgba(18, 22, 30, 0.28)', backdropFilter: 'blur(14px)' }}
      onClick={() => !busy && onClose()}
    >
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] rounded-[24px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-6 text-[var(--text-primary)] shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[16px] font-semibold">Promote to Marketplace</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 hover:bg-[var(--surface-secondary)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-4 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-[12.5px] text-[var(--text-secondary)]">
          Creates an independent <strong>permanent</strong> copy of <strong>{file.originalName}</strong> in
          Marketplace. The original temporary transfer keeps its 7-day expiry unchanged.
        </p>

        <div className="space-y-3">
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Resource title"
            className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13.5px] outline-none"
          />
          <input
            type="text"
            value={shortDescription}
            onChange={(e) => setShortDescription(e.target.value)}
            placeholder="Concise description"
            className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13.5px] outline-none"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <ThemedSelect
              value={categorySlug}
              onChange={setCategorySlug}
              options={DEFAULT_MARKETPLACE_CATEGORIES.map((c) => ({ value: c.slug, label: c.label }))}
              ariaLabel="Category"
            />
            <ThemedSelect
              value={resourceType}
              onChange={(val) => setResourceType(val as (typeof RESOURCE_TYPES)[number])}
              options={RESOURCE_TYPES.map((t) => ({
                value: t,
                label: t.charAt(0).toUpperCase() + t.slice(1),
              }))}
              ariaLabel="Resource type"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="text"
              value={versionLabel}
              onChange={(e) => setVersionLabel(e.target.value)}
              placeholder="1.0.0"
              className="h-10 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13px] outline-none"
            />
            <ThemedSelect
              value={audienceScope}
              onChange={(val) => setAudienceScope(val as 'workspace' | 'private')}
              searchable={false}
              options={[
                { value: 'workspace', label: 'Team (all 3 members)' },
                { value: 'private', label: 'Private (only me)' },
              ]}
              ariaLabel="Audience"
            />
          </div>
          <label className="flex cursor-pointer items-start gap-2 pt-1 text-[12.5px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={confirmAudience}
              onChange={(e) => setConfirmAudience(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[var(--action-primary)]"
            />
            <span>I confirm I have permission to store this permanently for the selected audience.</span>
          </label>
          {error && <p className="text-[12.5px] text-[var(--status-overdue)]">{error}</p>}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-[11px] border border-[var(--border-subtle)] px-4 text-[13px] font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-[11px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
          >
            {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            <span>Promote permanently</span>
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
