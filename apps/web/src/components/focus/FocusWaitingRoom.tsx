'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Clock3, WifiOff } from 'lucide-react';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import { OdometerTimer } from '@/components/motion/OdometerTimer';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { apiErrorMessage, apiFetch } from '@/lib/api';
import type { TaskItem } from '@/lib/types';
import type { SharedFocusSessionDTO } from './FocusTogetherModal';
import { MOTION_EASING } from '@/styles/motion';

const primary = 'rounded-xl px-4 py-2.5 text-sm font-semibold bg-[var(--action-primary)] text-[var(--action-primary-fg)] disabled:opacity-40';
const secondary = 'rounded-xl px-3 py-2.5 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] disabled:opacity-40';

export function FocusWaitingRoom({ session, currentUserId, tasks, onBackground, demo }: {
  session: SharedFocusSessionDTO;
  currentUserId: string;
  tasks: TaskItem[];
  onBackground: () => void;
  demo: boolean;
}) {
  const { serverClockOffsetMs, setSharedFocusSessions, refreshLiveBoard, board } = useWorkspace();
  const { isReduced } = useMotionIntensity();
  const me = session.participants.find((person) => person.userId === currentUserId);
  const host = session.participants.find((person) => person.userId === session.hostUserId);
  const isHost = host?.userId === currentUserId;
  const pending = session.participants.filter((person) => person.inviteStatus === 'invited');
  const ready = session.participants.filter((person) => person.inviteStatus === 'accepted');
  const waiting = session.status === 'waiting' || session.status === 'ready';
  const start = session.startedAt ? Date.parse(session.startedAt) : null;
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [objective, setObjective] = useState(me?.customObjective ?? '');
  const [selection, setSelection] = useState(me?.taskId ?? '');
  const [choosing, setChoosing] = useState(false);
  const [dismissed, setDismissed] = useState(0);
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const [focusCue, setFocusCue] = useState(false);
  const lastCount = useRef<number | null>(null);
  const serverNow = now + serverClockOffsetMs;
  const countdown = start && serverNow < start ? Math.min(3, Math.ceil((start - serverNow) / 1000)) : null;
  const elapsed = start ? Math.max(0, Math.floor((serverNow - start) / 1000)) : 0;
  const suggestion = session.participants.filter((person) => person.suggestedAt && Date.parse(person.suggestedAt) > dismissed && person.inviteStatus === 'accepted')
    .sort((a, b) => Date.parse(b.suggestedAt!) - Date.parse(a.suggestedAt!))[0];
  const cooling = me?.suggestedAt && serverNow - Date.parse(me.suggestedAt) < 60_000;
  const running = board.columns.find((column) => column.member.id === currentUserId)?.inProgress[0];
  const canStartTask = session.status === 'active' && start !== null && serverNow >= start && me?.inviteStatus === 'accepted' && me.taskId && running?.id !== me.taskId;

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 120);
    return () => window.clearInterval(tick);
  }, []);
  useEffect(() => {
    const previous = lastCount.current;
    lastCount.current = countdown;
    if (previous === null || countdown !== null || waiting) return;
    setFocusCue(true);
    const timeout = window.setTimeout(() => setFocusCue(false), 480);
    return () => window.clearTimeout(timeout);
  }, [countdown, waiting]);

  async function run(action: string, body: object = {}, acknowledgment = '') {
    if (inFlight.current || demo) return;
    inFlight.current = true;
    setBusy(action);
    setError('');
    setFeedback('');
    try {
      const result = await apiFetch<{ session: SharedFocusSessionDTO }>('/api/focus-together/' + session.id + '/' + action,
        { method: 'POST', body: JSON.stringify(body) });
      setSharedFocusSessions((previous) => {
        const current = previous.find((item) => item.id === session.id);
        const next = current && (current.revision ?? 0) > (result.session.revision ?? 0) ? current : result.session;
        return [next, ...previous.filter((item) => item.id !== session.id)];
      });
      setFeedback(acknowledgment);
      if (action === 'snooze' || action === 'leave' || (action === 'respond' && 'decision' in body && body.decision === 'decline')) onBackground();
    } catch (failure) { setError(apiErrorMessage(failure)); }
    finally { inFlight.current = false; setBusy(null); }
  }

  async function startPersonalTask() {
    if (!canStartTask || !me?.taskId || inFlight.current) return;
    if (running && !confirmSwitch) { setConfirmSwitch(true); return; }
    inFlight.current = true;
    setBusy('personal');
    setError('');
    try {
      if (running) await apiFetch('/api/tasks/' + running.id + '/pause', { method: 'POST', body: '{}' });
      const task = tasks.find((item) => item.id === me.taskId);
      await apiFetch('/api/tasks/' + me.taskId + '/' + (task?.needsContinueProgress ? 'continue' : 'start'), { method: 'POST', body: '{}' });
      setConfirmSwitch(false);
    } catch (failure) { setError(apiErrorMessage(failure)); }
    finally { await refreshLiveBoard({ force: true }); inFlight.current = false; setBusy(null); }
  }

  const motionTransition = { duration: isReduced ? 0.12 : 0.23, ease: MOTION_EASING.entrance };
  return (
    <div className="space-y-5" data-focus-state={session.status} data-focus-start={session.startedAt ?? undefined}>
      <header className="text-center">
        <h3 className="text-xl font-semibold tracking-tight">{session.title}</h3>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{host?.name} hosts · {session.durationMinutes ? session.durationMinutes + ' min' : 'Open-ended'}</p>
        {session.objective && session.objective !== session.title && <p className="mt-2 text-sm">{session.objective}</p>}
        {session.message && <p className="mt-1 text-sm text-[var(--text-secondary)]">{session.message}</p>}
        {session.meetingUrl && /^https?:\/\//i.test(session.meetingUrl) && <a className="mt-2 inline-block text-sm underline underline-offset-4" href={session.meetingUrl} target="_blank" rel="noreferrer">{session.meetingActionLabel ?? 'Open meeting'}</a>}
      </header>
      <div className="flex items-start justify-center gap-4 sm:gap-8">
        {session.participants.map((person, index) => {
          const joined = person.inviteStatus === 'accepted';
          const status = person.inviteStatus === 'declined' ? 'Declined' : person.inviteStatus === 'left' ? 'Left'
            : joined ? person.connected === false && person.userId !== currentUserId ? 'Disconnected' : 'Ready'
            : (choosing && person.userId === currentUserId) || (person.choosingUntil && Date.parse(person.choosingUntil) > serverNow) ? 'Choosing task' : 'Waiting';
          return (
            <motion.div key={person.id} layout={!isReduced} initial={{ opacity: 0, transform: isReduced ? 'none' : 'translateY(6px)' }}
              animate={{ opacity: 1, transform: 'translateY(0)' }} transition={{ ...motionTransition, delay: isReduced ? 0 : index * 0.04 }}
              className="relative w-25 min-w-0 text-center">
              <div className={'relative mx-auto grid size-16 place-items-center rounded-full border border-[var(--border-subtle)] text-lg font-semibold ' + (joined ? 'bg-[var(--status-completed-soft)] text-[var(--status-completed)]' : 'bg-[var(--surface-secondary)]')}>
                {person.name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('')}
                <span className="absolute -bottom-0.5 -right-0.5 grid size-6 place-items-center rounded-full bg-[var(--surface-primary)]">
                  {status === 'Ready' ? <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><motion.path d="m4 10 4 4 8-8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: isReduced ? 1 : 0 }} animate={{ pathLength: 1 }} transition={motionTransition}/></svg>
                    : status === 'Disconnected' ? <WifiOff className="size-3.5 text-[var(--text-tertiary)]" /> : <span className={'size-1.5 rounded-full bg-[var(--text-tertiary)] ' + (status === 'Waiting' ? 'motion-safe:animate-pulse' : '')} />}
                </span>
              </div>
              <p className="mt-2 truncate text-sm font-medium">{person.name}</p>
              <p className="text-xs text-[var(--text-secondary)]">{status}</p>
              {(person.taskTitle || person.customObjective) && <p className="mt-1 text-xs text-[var(--text-tertiary)] break-words">{person.taskTitle || person.customObjective}</p>}
            </motion.div>
          );
        })}
      </div>

      {waiting && <div className={'relative isolate space-y-2 overflow-hidden rounded-2xl px-5 py-3 text-center ' + (session.status === 'ready' ? 'bg-[var(--status-completed-soft)]' : 'bg-[var(--surface-secondary)]')}>
        {session.status === 'ready' && !isReduced && <motion.span aria-hidden className="pointer-events-none absolute inset-0 -z-10 rounded-2xl bg-[var(--status-completed-soft)]" initial={{ opacity: .85, transform: 'scale(.9)' }} animate={{ opacity: 0, transform: 'scale(1.2)' }} transition={motionTransition} />}
        <AnimatePresence mode="wait" initial={false}>
          <motion.p key={session.status + ':' + pending.map((person) => person.id).join()} initial={{ opacity: 0, filter: isReduced ? 'none' : 'blur(3px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }} exit={{ opacity: 0 }} transition={motionTransition} className="font-semibold">
            {session.status === 'ready' ? 'Everyone’s ready' : ready.length === 1 && isHost ? 'Waiting for teammates…' : pending.length ? 'Waiting for ' + pending.map((person) => person.name.split(' ')[0]).join(' and ') : 'Ready when you are'}
          </motion.p>
        </AnimatePresence>
        <p className="text-xs text-[var(--text-secondary)]">{ready.length} of {session.participants.length} ready</p>
        <div aria-hidden className="mx-auto h-1 w-24 overflow-hidden rounded-full bg-[var(--border-subtle)]">
          <motion.div className="h-full origin-left rounded-full bg-[var(--status-completed)]" animate={{ transform: 'scaleX(' + ready.length / session.participants.length + ')' }} transition={motionTransition} />
        </div>
      </div>}

      {!waiting && <div className="overflow-hidden rounded-2xl bg-[var(--surface-secondary)] py-4 text-center">
        <p className="text-xs font-medium text-[var(--text-secondary)]">{me?.inviteStatus === 'invited' && !countdown ? 'Session in progress' : countdown ? 'Starting together' : 'Shared elapsed'}</p>
        <AnimatePresence mode="popLayout" initial={false}>
          {(countdown || focusCue) ? <motion.p key={countdown ?? 'focus'} initial={{ opacity: 0, clipPath: isReduced ? 'none' : 'inset(24% 0 24%)', transform: isReduced ? 'none' : 'scale(.9,.82)' }} animate={{ opacity: 1, clipPath: 'inset(0%)', transform: 'scale(1,1)' }} exit={{ opacity: 0 }} transition={motionTransition} className="text-5xl font-semibold tabular-nums">{countdown ?? 'Focus'}</motion.p>
            : <OdometerTimer key="elapsed" baseSeconds={0} activeStartedAt={session.startedAt} serverClockOffsetMs={serverClockOffsetMs} className="text-4xl font-semibold" />}
        </AnimatePresence>
        {session.durationMinutes && !countdown && <p className="text-xs text-[var(--text-secondary)]">{Math.max(0, Math.ceil((session.durationMinutes * 60 - elapsed) / 60))} min left · {session.durationMinutes} min target</p>}
      </div>}

      {(me?.inviteStatus === 'invited' || (waiting && me?.inviteStatus === 'accepted')) && <div className="space-y-2" onFocus={() => { setChoosing(true); if (waiting && me.inviteStatus === 'invited' && !demo) void apiFetch('/api/focus-together/' + session.id + '/choosing', { method: 'POST', body: JSON.stringify({ active: true }) }).catch(() => setChoosing(false)); }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setChoosing(false); }}>
        <ThemedSelect ariaLabel="Choose task for shared session" value={selection} onChange={(value) => {
          setSelection(value);
          if (me.inviteStatus === 'accepted') void run('task', { taskId: value || null });
        }} options={[{ value: '', label: 'Choose a task or focus independently' }, ...tasks.map((task) => ({ value: task.id, label: task.title }))]} className="w-full" />
        {me.inviteStatus === 'invited' && !selection && <input className="w-full rounded-xl border bg-[var(--surface-primary)] px-3 py-2 text-sm" aria-label="Personal objective" placeholder="Optional personal objective" value={objective} onChange={(e) => setObjective(e.target.value)} />}
      </div>}

      {waiting && !isHost && me?.inviteStatus === 'accepted' && <p className="text-center text-sm"><strong>You’re ready.</strong> Waiting for {host?.name.split(' ')[0]} to start.</p>}
      {waiting && isHost && suggestion && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-secondary)] px-3 py-2 text-sm">
        <span>{suggestion.name} wants to start now.</span>
        <button type="button" className={secondary} onClick={() => setDismissed(Date.parse(suggestion.suggestedAt!))}>Keep waiting</button>
      </div>}
      {confirmSwitch && canStartTask && <p className="text-sm">Pause “{running?.title}” and start your selected task?</p>}
      <div className="flex flex-wrap justify-center gap-2">
        {me?.inviteStatus === 'invited' && <>
          <button type="button" className={primary} disabled={Boolean(busy) || Boolean(countdown) || demo} onClick={() => void run(waiting ? 'respond' : 'join', { decision: 'accept', taskId: selection || null, customObjective: objective.trim() || null })}>{busy ? 'Submitting…' : waiting ? 'Accept' : 'Join ongoing session'}</button>
          <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => void run('respond', { decision: 'decline' })}>Decline</button>
        </>}
        {isHost && waiting && <button type="button" className={primary} disabled={ready.length < 2 || Boolean(busy) || demo} onClick={() => void run('start', { readyCount: ready.length })}>
          {busy === 'start' ? 'Starting…' : session.status === 'ready' ? 'Start together' : 'Start with ' + Math.max(2, ready.length)}
        </button>}
        {isHost && waiting && pending.length > 0 && ready.length >= 2 && <button type="button" className={secondary} disabled={Boolean(busy) || Boolean(pending[0].remindedAt && serverNow - Date.parse(pending[0].remindedAt) < 60_000)} onClick={() => void run('remind', { userId: pending[0].userId }, 'Reminder sent')}>Remind {pending[0].name.split(' ')[0]}</button>}
        {!isHost && waiting && me?.inviteStatus === 'accepted' && <button type="button" className={secondary} disabled={Boolean(busy) || Boolean(cooling)} onClick={() => void run('suggest', {}, 'Suggestion sent')}>{feedback === 'Suggestion sent' || cooling ? <span className="inline-flex items-center gap-1"><Check className="size-4" /> Suggestion sent</span> : 'Suggest starting now'}</button>}
        {canStartTask && <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => void startPersonalTask()}>{confirmSwitch ? 'Switch tasks' : 'Start selected task'}</button>}
        {confirmSwitch && canStartTask && <button type="button" className={secondary} onClick={() => setConfirmSwitch(false)}>Keep current task</button>}
        {isHost && <button type="button" className={secondary} disabled={Boolean(busy) || demo} onClick={() => void run(session.status === 'active' ? 'complete' : 'cancel')}>{session.status === 'active' ? 'Finish session' : 'Cancel session'}</button>}
        {!isHost && me?.inviteStatus === 'accepted' && <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => void run('leave')}>Leave session</button>}
        <button type="button" className={secondary} onClick={() => me?.inviteStatus === 'invited' ? void run('snooze') : onBackground()}>{me?.inviteStatus === 'invited' ? 'Remind me later' : 'Keep in background'}</button>
      </div>
      {feedback && <p role="status" className="flex items-center justify-center gap-1 text-sm text-[var(--status-completed)]"><Check className="size-4" />{feedback}</p>}
      {error && <p role="alert" className="text-center text-sm text-[var(--status-overdue)]">{error}</p>}
    </div>
  );
}

