'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Bell, Check, HelpCircle, Monitor, Globe, WifiOff } from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import type { CompanionConnectionState, MemberProfile, TeamTrackingOverall, UserTrackingSummary } from '@/lib/types';

function formatStateLabel(state: CompanionConnectionState): string {
  switch (state) {
    case 'connected':
      return 'Connected';
    case 'reconnecting':
      return 'Reconnecting';
    case 'disconnected':
      return 'Disconnected';
    case 'revoked':
      return 'Revoked';
    case 'never_paired':
    default:
      return 'Not paired';
  }
}

function formatStateColor(state: CompanionConnectionState): string {
  if (state === 'connected') return 'var(--status-completed)';
  if (state === 'reconnecting') return 'var(--text-secondary)';
  if (state === 'revoked' || state === 'never_paired' || state === 'disconnected') return 'var(--status-overdue)';
  return 'var(--text-secondary)';
}

function formatLastVerified(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

function overallMeta(overall: TeamTrackingOverall, missing: Array<'desktop' | 'extension'>): {
  label: string;
  tooltip: string;
  ringClass: string;
  dotColor: string;
} {
  switch (overall) {
    case 'both_connected':
      return {
        label: 'Both companions connected',
        tooltip: 'Both companions connected',
        ringClass: 'tracking-ring-both',
        dotColor: '#22a06b',
      };
    case 'partial': {
      const missingText =
        missing[0] === 'desktop' ? 'Focus Island missing' : 'Extension missing';
      return {
        label: `Partially connected · ${missingText}`,
        tooltip: missingText,
        ringClass: 'tracking-ring-partial',
        dotColor: '#d98220',
      };
    }
    case 'reconnecting':
      return {
        label: 'Temporarily reconnecting',
        tooltip: 'Temporarily reconnecting',
        ringClass: 'tracking-ring-reconnecting',
        dotColor: '#7a8394',
      };
    case 'leave':
      return {
        label: 'Approved leave',
        tooltip: 'On approved leave',
        ringClass: 'tracking-ring-leave',
        dotColor: '#8d96a6',
      };
    case 'unknown':
      return {
        label: 'Connection status unknown',
        tooltip: 'Server unreachable — status unknown',
        ringClass: 'tracking-ring-unknown',
        dotColor: '#8d96a6',
      };
    case 'unavailable':
    default:
      return {
        label: 'Tracking unavailable',
        tooltip: 'Tracking unavailable',
        ringClass: 'tracking-ring-unavailable',
        dotColor: '#d94438',
      };
  }
}

interface TrackingAvatarProps {
  member: Pick<MemberProfile, 'id' | 'name' | 'displayName' | 'avatarInitials' | 'trackingStatus'>;
  trackingStatus?: UserTrackingSummary | null;
  currentUserId?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  strongGlow?: boolean;
  interactive?: boolean;
  backendReachable?: boolean;
  onOpenSetup?: () => void;
  onReminderSent?: (msg: string) => void;
}

const SIZE_MAP = {
  xs: { box: 'h-6 w-6 text-[9.5px]', dot: 'h-2.5 w-2.5 -bottom-0.5 -right-0.5' },
  sm: { box: 'h-8 w-8 text-[11px]', dot: 'h-3 w-3 -bottom-0.5 -right-0.5' },
  md: { box: 'h-10 w-10 text-[12.5px]', dot: 'h-3.5 w-3.5 -bottom-0.5 -right-0.5' },
  lg: { box: 'h-12 w-12 text-[14px]', dot: 'h-4 w-4 -bottom-0.5 -right-0.5' },
};

export function TrackingAvatar({
  member,
  trackingStatus: statusOverride,
  currentUserId,
  size = 'md',
  strongGlow = true,
  interactive = true,
  backendReachable = true,
  onOpenSetup,
  onReminderSent,
}: TrackingAvatarProps) {
  const status = statusOverride ?? member.trackingStatus ?? null;
  const overall: TeamTrackingOverall = !backendReachable
    ? 'unknown'
    : status?.overall ?? 'unavailable';
  const missing = status?.missing ?? ['desktop', 'extension'];
  const meta = overallMeta(overall, missing);
  const initials = (
    member.avatarInitials ||
    (member.displayName || member.name || 'TM').slice(0, 2)
  ).toUpperCase();
  const displayName = member.displayName || member.name;
  const isSelf = Boolean(currentUserId && member.id === currentUserId);

  const [open, setOpen] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [remindFeedback, setRemindFeedback] = useState<string | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const el = triggerRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = 280;
      const left = Math.max(12, Math.min(window.innerWidth - width - 12, r.left - width / 2 + r.width / 2));
      const spaceBelow = window.innerHeight - r.bottom;
      const top = spaceBelow > 250 ? r.bottom + 8 : Math.max(12, r.top - 240);
      setPopoverPos({ top, left });
    };
    updatePos();
    const onDown = (e: MouseEvent) => {
      if (
        !triggerRef.current?.contains(e.target as Node) &&
        !popoverRef.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
    };
  }, [open]);

  const handleSendReminder = async () => {
    setReminding(true);
    setRemindFeedback(null);
    try {
      await apiFetch('/api/tracking/reminders', {
        method: 'POST',
        body: JSON.stringify({ recipientId: member.id }),
      });
      const msg = `Reminder sent to ${displayName}.`;
      setRemindFeedback(msg);
      onReminderSent?.(msg);
    } catch (err) {
      setRemindFeedback(apiErrorMessage(err));
    } finally {
      setReminding(false);
    }
  };

  const dims = SIZE_MAP[size];
  const ringClass = strongGlow
    ? meta.ringClass
    : overall === 'unavailable'
      ? 'ring-2 ring-[var(--status-overdue)]'
      : overall === 'partial'
        ? 'ring-2 ring-[var(--status-approval)]'
        : overall === 'both_connected'
          ? 'ring-2 ring-[var(--status-completed)]'
          : 'ring-1 ring-[var(--border-subtle)]';

  const avatarInner = (
    <span className="relative inline-flex shrink-0">
      <span
        className={`flex items-center justify-center rounded-full bg-[var(--surface-secondary)] font-semibold text-[var(--text-primary)] ${dims.box} ${ringClass}`}
      >
        {initials}
      </span>
      {overall !== 'leave' && (
        <span
          aria-hidden="true"
          className={`absolute flex items-center justify-center rounded-full ring-2 ring-white dark:ring-[#181a20] ${dims.dot}`}
          style={{ backgroundColor: meta.dotColor }}
        >
          {overall === 'unavailable' && size !== 'xs' && (
            <AlertTriangle className="h-2 w-2 text-white" strokeWidth={2.6} />
          )}
          {overall === 'both_connected' && size !== 'xs' && (
            <Check className="h-2 w-2 text-white" strokeWidth={3} />
          )}
          {overall === 'unknown' && size !== 'xs' && (
            <HelpCircle className="h-2 w-2 text-white" strokeWidth={2.6} />
          )}
        </span>
      )}
    </span>
  );

  if (!interactive) {
    return (
      <span title={`${displayName} · ${meta.tooltip}`} aria-label={`${displayName}: ${meta.tooltip}`}>
        {avatarInner}
      </span>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setRemindFeedback(null);
          setOpen((v) => !v);
        }}
        title={`${displayName} · ${meta.tooltip}`}
        aria-label={`${displayName}: ${meta.tooltip}. Click for connection details.`}
        aria-expanded={open}
        className="inline-flex shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-progress)]"
      >
        {avatarInner}
      </button>

      {open &&
        popoverPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            onClick={(e) => e.stopPropagation()}
            style={{ position: 'fixed', top: popoverPos.top, left: popoverPos.left, width: 280, zIndex: 130 }}
            className="popover-solid space-y-3 p-4 text-left text-[12.5px] text-[var(--text-primary)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[13.5px] font-semibold">{displayName}</p>
                <p
                  className="mt-0.5 flex items-center gap-1.5 text-[12px] font-medium"
                  style={{ color: meta.dotColor }}
                >
                  {overall === 'unavailable' && <WifiOff className="h-3.5 w-3.5" />}
                  <span>{meta.label}</span>
                </p>
              </div>
            </div>

            <div className="space-y-2 border-y border-[var(--hairline)] py-2.5 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <Monitor className="h-3.5 w-3.5" />
                  <span>Windows Focus Island</span>
                </span>
                <span
                  className="font-medium"
                  style={{
                    color: formatStateColor(status?.desktop.state ?? 'never_paired'),
                  }}
                >
                  {!backendReachable
                    ? 'Unknown'
                    : formatStateLabel(status?.desktop.state ?? 'never_paired')}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <Globe className="h-3.5 w-3.5" />
                  <span>Chromium Extension</span>
                </span>
                <span
                  className="font-medium"
                  style={{
                    color: formatStateColor(status?.extension.state ?? 'never_paired'),
                  }}
                >
                  {!backendReachable
                    ? 'Unknown'
                    : formatStateLabel(status?.extension.state ?? 'never_paired')}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-[var(--text-secondary)]">
              Last verified connection: <span className="tabular-nums font-medium">{formatLastVerified(status?.lastVerifiedAt)}</span>
            </p>

            {remindFeedback && (
              <p className="text-[11.5px] font-medium text-[var(--status-completed)]">
                {remindFeedback}
              </p>
            )}

            {isSelf ? (
              onOpenSetup && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenSetup();
                  }}
                  className="w-full rounded-[10px] bg-[var(--action-primary)] py-2 text-[12px] font-semibold text-[var(--action-primary-fg)]"
                >
                  {overall === 'both_connected' ? 'Manage companions' : 'Set up companions'}
                </button>
              )
            ) : overall !== 'both_connected' && overall !== 'leave' && backendReachable ? (
              <button
                type="button"
                disabled={reminding}
                onClick={() => void handleSendReminder()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] py-2 text-[12px] font-semibold text-[var(--action-primary-fg)] disabled:opacity-50"
              >
                <Bell className="h-3.5 w-3.5" />
                <span>{reminding ? 'Sending…' : `Remind ${displayName.split(' ')[0]} to connect`}</span>
              </button>
            ) : null}
          </div>,
          document.body
        )}
    </>
  );
}
