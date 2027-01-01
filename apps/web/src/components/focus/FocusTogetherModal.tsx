'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { FocusWaitingRoom } from './FocusWaitingRoom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Link2,
  Loader2,
  LogOut,
  Play,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import { detectMeetingLink } from '@tracker/shared';
import type { MemberProfile, TaskItem } from '@/lib/types';
import { OriginAwareDrawer, type OriginRect } from '@/components/motion/OriginAwareDrawer';
import { OdometerTimer } from '@/components/motion/OdometerTimer';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { TrackingAvatar } from '@/components/tracking/TrackingAvatar';
import { MOTION_SPRING } from '@/styles/motion';

export interface SharedFocusSessionDTO {
  id: string;
  hostUserId: string;
  title: string;
  isCustomObjective?: boolean;
  objective?: string | null;
  message?: string | null;
  meetingUrl?: string | null;
  meetingActionLabel?: string | null;
  meetingProviderLabel?: string | null;
  durationMinutes: number | null;
  status: 'waiting' | 'ready' | 'countdown' | 'active' | 'completed' | 'cancelled' | 'expired';
  revision?: number;
  responseSummary?:
    | 'awaiting_responses'
    | 'partially_accepted'
    | 'accepted'
    | 'declined'
    | 'cancelled'
    | 'completed';
  startedAt: string | null;
  endedAt: string | null;
  participants: Array<{
    id: string;
    userId: string;
    name: string;
    taskId: string | null;
    taskTitle?: string | null;
    customObjective?: string | null;
    inviteStatus: 'invited' | 'accepted' | 'declined' | 'paused' | 'left';
    activeSeconds: number;
    joinedAt?: string | null;
    connected?: boolean;
    suggestedAt?: string | null;
    remindedAt?: string | null;
    choosingUntil?: string | null;
  }>;
  summaryJson?: {
    totalDurationSeconds: number;
    participantCount: number;
  } | null;
}

type SendState = 'ready' | 'sending' | 'sent' | 'failed';

interface FocusTogetherModalProps {
  open: boolean;
  originRect: OriginRect | null;
  members: MemberProfile[];
  myTasks: TaskItem[];
  currentUserId: string;
  connectionMode?: string;
  activeSession: SharedFocusSessionDTO | null;
  onClose: () => void;
  onCreate: (payload: {
    durationMinutes: number | null;
    invitedUserIds: string[];
    hostTaskId: string | null;
    isCustomObjective: boolean;
    objective: string | null;
    message: string | null;
    meetingUrl: string | null;
    idempotencyKey: string;
  }) => Promise<SharedFocusSessionDTO | null>;
  onRespond: (
    sessionId: string,
    decision: 'accept' | 'decline',
    taskId: string | null,
    customObjective?: string | null
  ) => Promise<void>;
  onCancel?: (sessionId: string) => Promise<void>;
  onLeave: (sessionId: string) => Promise<void>;
  onComplete: (sessionId: string) => Promise<void>;
}

const PRESET_DURATIONS: Array<{ label: string; value: number | 'custom' | null }> = [
  { label: '25 min', value: 25 },
  { label: '45 min', value: 45 },
  { label: '60 min', value: 60 },
  { label: '90 min', value: 90 },
  { label: 'Custom', value: 'custom' },
  { label: 'Open-ended', value: null },
];

const CUSTOM_OBJECTIVE_SUGGESTIONS = [
  'Discuss tomorrow’s deployment',
  'Research competitor pricing',
  'Work together on the payment gateway',
  'Prepare for the client meeting',
  'General accountability session',
];

export function FocusTogetherModal({
  open,
  originRect,
  members,
  myTasks,
  currentUserId,
  connectionMode = 'live',
  activeSession,
  onClose,
  onCreate,
}: FocusTogetherModalProps) {
  const [durationMode, setDurationMode] = useState<'preset' | 'custom' | 'open'>('preset');
  const [durationMinutes, setDurationMinutes] = useState<number>(45);
  const [customMinutesStr, setCustomMinutesStr] = useState<string>('30');
  const [invitedIds, setInvitedIds] = useState<string[]>([]);
  const [objectiveMode, setObjectiveMode] = useState<'task' | 'custom'>('task');
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [customObjective, setCustomObjective] = useState<string>('');
  const [inviteMessage, setInviteMessage] = useState<string>('');
  const [meetingUrl, setMeetingUrl] = useState<string>('');
  const [sendState, setSendState] = useState<SendState>('ready');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [idempKey, setIdempKey] = useState(() => `ft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const peers = useMemo(
    () => members.filter((m) => m.id !== currentUserId),
    [members, currentUserId]
  );
  const selectableTasks = useMemo(
    () => myTasks.filter((t) => t.status !== 'done'),
    [myTasks]
  );
  const detectedMeeting = useMemo(
    () => detectMeetingLink(meetingUrl || inviteMessage),
    [meetingUrl, inviteMessage]
  );

  const resolvedDuration =
    durationMode === 'open'
      ? null
      : durationMode === 'custom'
        ? Math.max(5, Math.min(480, Number(customMinutesStr) || 30))
        : durationMinutes;

  const isOfflineBlocked =
    connectionMode === 'server_unavailable' || connectionMode === 'offline_cached';
  const isUnauthBlocked = connectionMode === 'unauthenticated';

  const handleSendInvite = async () => {
    setErrorMsg(null);
    if (isUnauthBlocked) {
      setErrorMsg('Please sign in to send Focus Together invitations.');
      setSendState('failed');
      return;
    }
    if (isOfflineBlocked) {
      setErrorMsg('You are currently offline. Invitations require a live connection — retry when reconnected.');
      setSendState('failed');
      return;
    }
    if (invitedIds.length === 0) {
      setErrorMsg('Select at least one teammate to invite.');
      setSendState('failed');
      return;
    }
    if (objectiveMode === 'custom' && !customObjective.trim()) {
      setErrorMsg('Enter a custom session objective or switch back to Existing task.');
      setSendState('failed');
      return;
    }
    if (meetingUrl.trim()) {
      try {
        new URL(meetingUrl.trim());
      } catch {
        setErrorMsg('Enter a valid meeting URL starting with https://');
        setSendState('failed');
        return;
      }
    }

    setSendState('sending');
    try {
      const res = await onCreate({
        durationMinutes: resolvedDuration,
        invitedUserIds: invitedIds,
        hostTaskId: objectiveMode === 'task' ? selectedTaskId || null : null,
        isCustomObjective: objectiveMode === 'custom',
        objective: objectiveMode === 'custom' ? customObjective.trim() : null,
        message: inviteMessage.trim() || null,
        meetingUrl: meetingUrl.trim() || detectedMeeting?.url || null,
        idempotencyKey: idempKey,
      });
      if (!res) {
        setSendState('failed');
        setErrorMsg('Invitation did not return a confirmation from the server. Please retry.');
        return;
      }
      setSendState('sent');
      setIdempKey(`ft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    } catch (err) {
      setSendState('failed');
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not send invitation. Check your connection and try again.'
      );
    }
  };

  const showActiveView = activeSession && ['waiting', 'ready', 'countdown', 'active'].includes(activeSession.status);
  return (
    <OriginAwareDrawer
      open={open}
      onClose={onClose}
      originRect={originRect}
      title="Focus Together"

      maxWidthClass="max-w-lg"
    >
      {!showActiveView ? (
        <div className="space-y-5">
          {activeSession?.status === 'completed' && activeSession.summaryJson && (
            <div className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--status-completed-soft)] p-3.5 text-[13px]">
              <p className="font-semibold text-[var(--status-completed)]">
                Shared session complete
              </p>
              <p className="mt-0.5 text-[var(--text-secondary)]">
                Duration: {Math.round(activeSession.summaryJson.totalDurationSeconds / 60)}m ·{' '}
                {activeSession.summaryJson.participantCount} participants
              </p>
            </div>
          )}

          {(activeSession?.status === 'cancelled' || activeSession?.status === 'expired') && (
            <div className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3.5 text-[13px] text-[var(--text-secondary)]">
              Previous Focus Together invitation {activeSession?.status === 'expired' ? 'expired' : 'was cancelled'}.
            </div>
          )}

          {connectionMode === 'demo' && (
            <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--status-progress-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--status-progress)]">
              Demo mode — invitations are simulated locally and will not notify teammates.
            </div>
          )}

          {/* Session Length */}
          <div className="space-y-2">
            <p className="text-[12.5px] font-medium text-[var(--text-secondary)]">
              Session length
            </p>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_DURATIONS.map((opt) => {
                const selected =
                  (opt.value === null && durationMode === 'open') ||
                  (opt.value === 'custom' && durationMode === 'custom') ||
                  (typeof opt.value === 'number' &&
                    durationMode === 'preset' &&
                    durationMinutes === opt.value);
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => {
                      if (opt.value === null) setDurationMode('open');
                      else if (opt.value === 'custom') setDurationMode('custom');
                      else {
                        setDurationMode('preset');
                        setDurationMinutes(opt.value);
                      }
                    }}
                    className="h-9 rounded-[11px] border px-3 text-[12.5px] font-medium transition-colors"
                    style={{
                      backgroundColor: selected ? 'var(--action-primary)' : 'var(--surface-primary)',
                      borderColor: selected ? 'var(--action-primary)' : 'var(--border-subtle)',
                      color: selected ? 'var(--action-primary-fg)' : 'var(--text-primary)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {durationMode === 'custom' && (
              <div className="flex items-center gap-2 pt-1">
                <Clock className="h-4 w-4 text-[var(--text-tertiary)]" />
                <input
                  type="number"
                  min={5}
                  max={480}
                  value={customMinutesStr}
                  onChange={(e) => setCustomMinutesStr(e.target.value)}
                  className="h-9 w-24 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[13px] tabular-nums outline-none focus:border-[var(--status-progress)]"
                />
                <span className="text-[12.5px] text-[var(--text-secondary)]">minutes (5–480)</span>
              </div>
            )}
          </div>

          {/* Teammates */}
          <div className="space-y-2">
            <p className="text-[12.5px] font-medium text-[var(--text-secondary)]">
              Invite teammates
            </p>
            {peers.length === 0 ? (
              <p className="rounded-[12px] bg-[var(--surface-secondary)] px-3.5 py-3 text-[12.5px] text-[var(--text-tertiary)]">
                No other teammates have joined this workspace yet.
              </p>
            ) : (
              <div className="space-y-1.5">
                {peers.map((p) => {
                  const checked = invitedIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setInvitedIds((prev) =>
                          prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id]
                        );
                      }}
                      className="flex w-full items-center justify-between rounded-[14px] border px-3.5 py-2.5 text-[13.5px] transition-colors"
                      style={{
                        backgroundColor: checked
                          ? 'var(--status-progress-soft)'
                          : 'var(--surface-secondary)',
                        borderColor: checked ? 'var(--status-progress)' : 'var(--border-subtle)',
                      }}
                    >
                      <span className="flex items-center gap-2.5">
                        <TrackingAvatar member={p} currentUserId={currentUserId} size="sm" strongGlow={false} interactive={false} />
                        <span className="font-medium text-[var(--text-primary)]">{p.name}</span>
                      </span>
                      <span
                        className="flex h-5 w-5 items-center justify-center rounded-full border"
                        style={{
                          backgroundColor: checked ? 'var(--action-primary)' : 'transparent',
                          borderColor: checked ? 'var(--action-primary)' : 'var(--border-hover)',
                          color: 'var(--action-primary-fg)',
                        }}
                      >
                        {checked && <Check className="h-3 w-3" strokeWidth={2.5} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Objective Mode: Existing task vs Custom objective */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                Session objective
              </p>
              <div className="inline-flex rounded-[10px] bg-[var(--surface-secondary)] p-0.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => setObjectiveMode('task')}
                  className="rounded-[8px] px-2.5 py-1 font-medium transition-colors"
                  style={{
                    backgroundColor: objectiveMode === 'task' ? 'var(--surface-primary)' : 'transparent',
                    color: objectiveMode === 'task' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  Existing task
                </button>
                <button
                  type="button"
                  onClick={() => setObjectiveMode('custom')}
                  className="rounded-[8px] px-2.5 py-1 font-medium transition-colors"
                  style={{
                    backgroundColor: objectiveMode === 'custom' ? 'var(--surface-primary)' : 'transparent',
                    color: objectiveMode === 'custom' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  Custom objective
                </button>
              </div>
            </div>

            {objectiveMode === 'task' ? (
              <ThemedSelect
                ariaLabel="Your active task for this session"
                value={selectedTaskId}
                onChange={setSelectedTaskId}
                searchable={selectableTasks.length > 5}
                className="w-full"
                placeholder="Choose a commitment (optional)…"
                options={[
                  { value: '', label: 'No specific commitment (general focus)' },
                  ...selectableTasks.map((t) => ({
                    value: t.id,
                    label: t.title,
                    description: `${t.expectedMinutes}m estimate`,
                  })),
                ]}
              />
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  value={customObjective}
                  onChange={(e) => {
                    setErrorMsg(null);
                    setCustomObjective(e.target.value);
                  }}
                  placeholder="What are we focusing on together?"
                  className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13.5px] outline-none focus:border-[var(--status-progress)]"
                />
                <div className="flex flex-wrap gap-1.5">
                  {CUSTOM_OBJECTIVE_SUGGESTIONS.slice(0, 3).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setCustomObjective(s)}
                      className="rounded-[9px] bg-[var(--surface-secondary)] px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Optional Invite Message & Meeting Link */}
          <div className="space-y-2.5">
            <input
              type="text"
              value={inviteMessage}
              onChange={(e) => setInviteMessage(e.target.value)}
              placeholder="Optional note for invitees (context, agenda…)"
              className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13px] outline-none focus:border-[var(--status-progress)]"
            />
            <div className="relative">
              <Link2 className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input
                type="url"
                value={meetingUrl}
                onChange={(e) => setMeetingUrl(e.target.value)}
                placeholder="Optional Google Meet / Zoom / resource URL"
                className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] pl-9 pr-3 text-[13px] outline-none focus:border-[var(--status-progress)]"
              />
            </div>
            {detectedMeeting && (
              <p className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--status-progress)]">
                <Video className="h-3.5 w-3.5" />
                <span>Detected {detectedMeeting.providerLabel} link</span>
              </p>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[14px] border border-[var(--status-overdue)] bg-[var(--status-overdue-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--status-overdue)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="button"
            disabled={sendState === 'sending' || peers.length === 0}
            onClick={() => void handleSendInvite()}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--action-primary)] text-[14px] font-medium text-[var(--action-primary-fg)] transition-transform active:scale-[0.985] disabled:opacity-45"
          >
            {sendState === 'sending' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Sending invitations…</span>
              </>
            ) : sendState === 'failed' ? (
              <>
                <Users className="h-4 w-4" />
                <span>Retry invitation</span>
              </>
            ) : (
              <>
                <Users className="h-4 w-4" />
                <span>Send Focus Together invite</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <FocusWaitingRoom key={activeSession.id} session={activeSession} currentUserId={currentUserId}
          tasks={selectableTasks} onBackground={onClose} demo={connectionMode === 'demo'} />
      )}
    </OriginAwareDrawer>
  );
}
