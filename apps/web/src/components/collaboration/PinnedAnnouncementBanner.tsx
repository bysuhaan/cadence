'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Pin,
  PinOff,
  Plus,
  Video,
  X,
} from 'lucide-react';
import {
  detectMeetingLink,
  type PinExpiryMode,
} from '@tracker/shared';
import { apiFetch } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { OriginAwareDrawer } from '@/components/motion/OriginAwareDrawer';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import type { PinnedAnnouncementDTO } from './types';

interface PinnedAnnouncementBannerProps {
  compact?: boolean;
  showAllMode?: boolean;
  hideWhenEmpty?: boolean;
}

const EXPIRY_OPTIONS: Array<{ value: PinExpiryMode; label: string }> = [
  { value: 'manual', label: 'Until manually unpinned' },
  { value: 'end_of_day', label: 'End of today' },
  { value: 'tomorrow', label: 'End of tomorrow' },
  { value: 'one_week', label: 'One week' },
  { value: 'custom', label: 'Custom date' },
];

export function PinnedAnnouncementBanner({
  compact = false,
  showAllMode = false,
  hideWhenEmpty = false,
}: PinnedAnnouncementBannerProps) {
  const {
    pinnedAnnouncements,
    setPinnedAnnouncements,
    refreshPins,
    pushToast,
    connectionMode,
  } = useWorkspace();

  const [allDrawerOpen, setAllDrawerOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Compose state
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [meetingAt, setMeetingAt] = useState('');
  const [expiryMode, setExpiryMode] = useState<PinExpiryMode>('manual');
  const [customExpiry, setCustomExpiry] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const visiblePins = useMemo(
    () =>
      showAllMode
        ? pinnedAnnouncements
        : pinnedAnnouncements.filter((p) => !p.isDismissedByMe),
    [pinnedAnnouncements, showAllMode]
  );

  const primaryPin = visiblePins[0] ?? null;
  const detectedLink = useMemo(() => detectMeetingLink(linkUrl || body), [linkUrl, body]);

  const handleCopy = async (pin: PinnedAnnouncementDTO) => {
    const url = pin.linkUrl;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(pin.id);
      window.setTimeout(() => setCopiedId(null), 1600);
      pushToast({ type: 'copied', title: 'Link copied', subtitle: url });
    } catch {
      pushToast({ type: 'error', title: 'Unable to copy link', subtitle: url });
    }
  };

  const handleAcknowledge = async (pinId: string) => {
    setBusyId(pinId);
    try {
      if (connectionMode === 'live') {
        await apiFetch(`/api/pins/${pinId}/acknowledge`, { method: 'POST', body: '{}' });
        await refreshPins();
      } else {
        setPinnedAnnouncements((prev) =>
          prev.map((p) => (p.id === pinId ? { ...p, isAcknowledgedByMe: true } : p))
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDismissPersonal = async (pinId: string) => {
    setBusyId(pinId);
    try {
      if (connectionMode === 'live') {
        await apiFetch(`/api/pins/${pinId}/dismiss`, { method: 'POST', body: '{}' });
        await refreshPins();
      } else {
        setPinnedAnnouncements((prev) =>
          prev.map((p) => (p.id === pinId ? { ...p, isDismissedByMe: true } : p))
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleUnpinGlobal = async (pinId: string) => {
    setBusyId(pinId);
    try {
      if (connectionMode === 'live') {
        await apiFetch(`/api/pins/${pinId}/unpin`, { method: 'POST', body: '{}' });
        await refreshPins();
        pushToast({ type: 'pin', title: 'Announcement unpinned for everyone' });
      } else {
        setPinnedAnnouncements((prev) => prev.filter((p) => p.id !== pinId));
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleCreatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!title.trim()) {
      setFormError('Give the announcement a short title.');
      return;
    }
    if (linkUrl.trim()) {
      try {
        new URL(linkUrl.trim());
      } catch {
        setFormError('Link URL must start with https:// or http://');
        return;
      }
    }
    if (connectionMode !== 'live') {
      setFormError('Pinning shared announcements requires a live authenticated session.');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/pins', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          body: body.trim(),
          linkUrl: linkUrl.trim() || null,
          meetingAt: meetingAt ? new Date(meetingAt).toISOString() : null,
          expiryMode,
          expiresAt:
            expiryMode === 'custom' && customExpiry
              ? new Date(customExpiry).toISOString()
              : null,
        }),
      });
      await refreshPins();
      setTitle('');
      setBody('');
      setLinkUrl('');
      setMeetingAt('');
      setExpiryMode('manual');
      setCustomExpiry('');
      setComposeOpen(false);
      pushToast({ type: 'pin', title: 'Pinned for everyone', subtitle: title.trim() });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create pinned announcement.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderPinCard = (pin: PinnedAnnouncementDTO, inList = false) => {
    const isMeeting =
      pin.meetingType === 'google_meet' ||
      pin.meetingType === 'zoom' ||
      pin.meetingType === 'teams' ||
      pin.meetingType === 'slack';

    return (
      <div
        key={pin.id}
        className={
          inList
            ? 'rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4'
            : 'glass-interactive space-y-2.5 p-4'
        }
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--status-approval)]">
              <Pin className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                Pinned · {pin.authorName}
                {pin.meetingAt
                  ? ` · ${new Date(pin.meetingAt).toLocaleString([], {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}`
                  : ''}
              </span>
            </div>
            <p className="mt-1 text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              {pin.title}
            </p>
            {pin.body && (
              <p className="mt-0.5 line-clamp-3 text-[12.5px] text-[var(--text-secondary)]">
                {pin.body}
              </p>
            )}
          </div>
          {!showAllMode && (
            <button
              type="button"
              disabled={busyId === pin.id}
              onClick={() => void handleDismissPersonal(pin.id)}
              title="Dismiss for me only"
              aria-label="Dismiss pinned announcement for me"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {pin.linkUrl && (
            <>
              <a
                href={pin.linkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)] transition-opacity hover:opacity-90"
              >
                {isMeeting ? <Video className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />}
                <span>{pin.actionLabel || (isMeeting ? 'Join meeting' : 'Open link')}</span>
              </a>
              <button
                type="button"
                onClick={() => void handleCopy(pin)}
                className="inline-flex h-8 items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {copiedId === pin.id ? (
                  <Check className="h-3.5 w-3.5 text-[var(--status-completed)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedId === pin.id ? 'Copied' : 'Copy'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            disabled={busyId === pin.id || pin.isAcknowledgedByMe}
            onClick={() => void handleAcknowledge(pin.id)}
            className="inline-flex h-8 items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12px] font-medium transition-colors disabled:opacity-75"
            style={{
              color: pin.isAcknowledgedByMe
                ? 'var(--status-completed)'
                : 'var(--text-secondary)',
            }}
          >
            <Check className="h-3.5 w-3.5" />
            <span>
              {pin.isAcknowledgedByMe
                ? `Acknowledged (${pin.acknowledgedBy.length})`
                : 'Acknowledge'}
            </span>
          </button>

          <button
            type="button"
            disabled={busyId === pin.id}
            onClick={() => void handleUnpinGlobal(pin.id)}
            className="inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[12px] font-medium text-[var(--text-tertiary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--status-overdue)]"
          >
            <PinOff className="h-3.5 w-3.5" />
            <span>Unpin</span>
          </button>
        </div>
      </div>
    );
  };

  if (showAllMode) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[18px] font-semibold tracking-[-0.015em]">Pinned announcements</h2>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              Shared meeting links, deadlines, and instructions synced live to all three members.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setComposeOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-3.5 text-[13px] font-medium text-[var(--action-primary-fg)]"
          >
            <Plus className="h-4 w-4" />
            <span>Pin announcement</span>
          </button>
        </div>

        {visiblePins.length === 0 ? (
          <div className="glass-primary p-8 text-center text-[13.5px] text-[var(--text-tertiary)]">
            No active pinned announcements. Pin a Google Meet link, resource, or note for everyone.
          </div>
        ) : (
          <div className="space-y-3">{visiblePins.map((pin) => renderPinCard(pin, true))}</div>
        )}

        <OriginAwareDrawer
          open={composeOpen}
          onClose={() => setComposeOpen(false)}
          originRect={null}
          title="Pin announcement"
          subtitle="Visible immediately on everyone’s My Day and Team workspace."
          maxWidthClass="max-w-md"
        >
          <form onSubmit={handleCreatePin} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Team meeting — Product review"
                className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13.5px] outline-none focus:border-[var(--status-progress)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Message
              </label>
              <textarea
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Agenda, instructions, or context…"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-[13px] outline-none focus:border-[var(--status-progress)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Meeting or resource link (optional)
              </label>
              <input
                type="url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://meet.google.com/..."
                className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13px] outline-none focus:border-[var(--status-progress)]"
              />
              {detectedLink && (
                <p className="mt-1 text-[11.5px] text-[var(--status-progress)]">
                  Detected {detectedLink.providerLabel} — shows &ldquo;{detectedLink.actionLabel}&rdquo;
                </p>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                  Meeting date &amp; time
                </label>
                <input
                  type="datetime-local"
                  value={meetingAt}
                  onChange={(e) => setMeetingAt(e.target.value)}
                  className="h-9 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12.5px] outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                  Expires
                </label>
                <ThemedSelect
                  ariaLabel="Pin expiry"
                  value={expiryMode}
                  onChange={(v) => setExpiryMode(v as PinExpiryMode)}
                  size="sm"
                  className="w-full"
                  options={EXPIRY_OPTIONS}
                />
              </div>
            </div>
            {expiryMode === 'custom' && (
              <input
                type="datetime-local"
                value={customExpiry}
                onChange={(e) => setCustomExpiry(e.target.value)}
                className="h-9 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12.5px] outline-none"
              />
            )}
            {formError && (
              <p className="rounded-[10px] bg-[var(--status-overdue-soft)] px-3 py-2 text-[12px] text-[var(--status-overdue)]">
                {formError}
              </p>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="h-10 w-full rounded-[12px] bg-[var(--action-primary)] text-[13.5px] font-medium text-[var(--action-primary-fg)] disabled:opacity-45"
            >
              {submitting ? 'Pinning…' : 'Pin for everyone'}
            </button>
          </form>
        </OriginAwareDrawer>
      </div>
    );
  }

  if (hideWhenEmpty && !primaryPin && !composeOpen && !allDrawerOpen) {
    return null;
  }

  return (
    <div className="space-y-2">
      {primaryPin ? (
        <>
          {renderPinCard(primaryPin)}
          <div className="flex items-center justify-between px-1 text-[12px] text-[var(--text-tertiary)]">
            {visiblePins.length > 1 ? (
              <button
                type="button"
                onClick={() => setAllDrawerOpen(true)}
                className="font-medium text-[var(--status-progress)] hover:underline"
              >
                View all pinned ({visiblePins.length})
              </button>
            ) : (
              <span />
            )}
            {!compact && (
              <button
                type="button"
                onClick={() => setComposeOpen(true)}
                className="font-medium hover:text-[var(--text-primary)]"
              >
                + Pin announcement
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between rounded-[14px] bg-[var(--glass-interactive-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <Pin className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
            <span>No pinned announcements</span>
          </span>
          <button
            type="button"
            onClick={() => setComposeOpen(true)}
            className="font-medium text-[var(--status-progress)] hover:underline"
          >
            Pin note
          </button>
        </div>
      )}

      <OriginAwareDrawer
        open={allDrawerOpen}
        onClose={() => setAllDrawerOpen(false)}
        originRect={null}
        title="All pinned announcements"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3">{visiblePins.map((pin) => renderPinCard(pin, true))}</div>
      </OriginAwareDrawer>

      <OriginAwareDrawer
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        originRect={null}
        title="Pin announcement"
        subtitle="Visible immediately to all three teammates."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreatePin} className="space-y-3.5">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g. Team meeting — Product review)"
            className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13.5px] outline-none"
          />
          <textarea
            rows={2}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Details, agenda, or note…"
            className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-[13px] outline-none"
          />
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="Optional Google Meet / Zoom / resource URL"
            className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13px] outline-none"
          />
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              type="datetime-local"
              value={meetingAt}
              onChange={(e) => setMeetingAt(e.target.value)}
              className="h-9 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12.5px] outline-none"
            />
            <ThemedSelect
              ariaLabel="Pin expiry"
              value={expiryMode}
              onChange={(v) => setExpiryMode(v as PinExpiryMode)}
              size="sm"
              className="w-full"
              options={EXPIRY_OPTIONS}
            />
          </div>
          {formError && (
            <p className="rounded-[10px] bg-[var(--status-overdue-soft)] px-3 py-2 text-[12px] text-[var(--status-overdue)]">
              {formError}
            </p>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="h-10 w-full rounded-[12px] bg-[var(--action-primary)] text-[13.5px] font-medium text-[var(--action-primary-fg)] disabled:opacity-45"
          >
            {submitting ? 'Pinning…' : 'Pin for everyone'}
          </button>
        </form>
      </OriginAwareDrawer>
    </div>
  );
}
