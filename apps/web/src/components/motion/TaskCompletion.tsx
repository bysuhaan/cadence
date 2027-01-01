'use client';

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiErrorMessage, apiFetch } from '@/lib/api';
import type { TaskItem } from '@/lib/types';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import type { OriginRect } from '@/components/motion/OriginAwareDrawer';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { formatCompactDuration } from '@/lib/time';
import '@/styles/task-completion.css';

export type CompletionResult = {
  task: TaskItem;
  allDailyCompleted: boolean;
  daily?: { total: number; completed: number; date: string; focusedSeconds: number; focusPercent: number | null };
};

type Point = { x: number; y: number };
type Completion = { task: TaskItem; point: Point; section: OriginRect | null; result?: CompletionResult; acknowledged?: boolean };
type Proof = { proofNote?: string; proofUrl?: string; proofFileId?: string; proofFileIds?: string[] };

const CompletionContext = createContext<{
  entries: Record<string, Completion>;
  run: (task: TaskItem, origin?: HTMLElement | OriginRect | null, proof?: Proof) => Promise<CompletionResult>;
} | null>(null);

const colors = ['#6cbd9b', '#b8ead6', '#e8cd98', '#fcf9ed'];
const particles = Array.from({ length: 14 }, (_, index) => {
  const angle = (index / 14) * Math.PI * 2;
  const distance = 37 + ((index * 23) % 49);
  return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance, angle: index * 61 + 40, color: colors[index % colors.length], sparkle: index % 5 === 0 };
});

function CompletionGlyph({ pending = false }: { pending?: boolean }) {
  return <svg className="completion-glyph" width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden>
    <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="1.3" pathLength="1" />
    {pending ? <path d="M16 9v7l4 2" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" pathLength="1" /> :
      <><path d="m9 16 4 4" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" pathLength="1" /><path d="m13 20 10-9" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" pathLength="1" /></>}
  </svg>;
}

function Celebration({ entry }: { entry: Completion }) {
  const pending = entry.result?.task.status === 'pending_signoff';
  const final = entry.result?.allDailyCompleted;
  const target = document.querySelector('[data-completion-destination]')?.getBoundingClientRect();
  const distance = target ? { x: target.left + Math.min(target.width / 2, 26) - entry.point.x, y: target.top + target.height / 2 - entry.point.y } : { x: 0, y: -15 };
  const style = {
    left: entry.point.x, top: entry.point.y, '--arrival-x': distance.x + 'px', '--arrival-y': distance.y + 'px',
    '--mid-x': distance.x / 2 + 'px', '--mid-y': distance.y / 2 - 23 + 'px',
  } as React.CSSProperties;
  const card = entry.section;
  return <>
    {card && <div className={'completion-surface' + (pending ? ' completion-submitted' : '')} style={{ left: card.left, top: card.top, width: card.width, height: card.height }}
      data-completion-surface={entry.result ? 'confirmed' : 'sending'} aria-hidden>
      {entry.result && <span className="completion-sweep" />}
    </div>}
    <div role="status" aria-label={entry.result ? pending ? 'Submitted for peer review' : 'Task completed' : 'Completing task'}
      className={'completion-origin' + (final ? ' completion-final' : '') + (pending ? ' completion-submitted' : '')}
      style={style} data-completion-phase={entry.result ? 'confirmed' : 'sending'} data-completion-task={entry.task.id}>
      {entry.result ? <>
        <div className="completion-impact">
          <span className="completion-ripple" />
          {!pending && particles.slice(0, final ? 14 : 12).map((particle, i) => <span key={i} className={'completion-particle' + (particle.sparkle ? ' completion-sparkle' : '')} style={{
            '--particle-x': particle.x + 'px', '--particle-y': particle.y + 'px', '--particle-peak': (particle.y - 23) + 'px',
            '--particle-rotation': particle.angle + 'deg', background: particle.color, animationDelay: (445 + (i % 4) * 15) + 'ms',
          } as React.CSSProperties} />)}
          <div className="completion-medallion"><CompletionGlyph pending={pending} /></div>
        </div>
        <span className="completion-message">{pending ? 'Submitted for review' : 'Task completed'}</span>
      </> : <span className="completion-pending" />}
    </div>
  </>;
}

let audio: AudioContext | undefined;
function prepareChime() {
  try {
    if (localStorage.getItem('tracker_completion_sound') !== 'true') return;
    audio ??= new AudioContext();
    void audio.resume().catch(() => undefined);
    return audio;
  } catch { return undefined; }
}
function chime(context: AudioContext | undefined, daily: boolean) {
  if (!context || context.state !== 'running') return;
  for (const [index, frequency] of (daily ? [660, 880] : [740]).entries()) {
    const voice = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + index * .105;
    voice.type = 'sine';
    voice.frequency.value = frequency;
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(.026, start + .025);
    gain.gain.exponentialRampToValueAtTime(.0001, start + .26);
    voice.connect(gain).connect(context.destination);
    voice.start(start);
    voice.stop(start + .28);
  }
}

export function TaskCompletionProvider({ children }: { children: React.ReactNode }) {
  const { isReduced } = useMotionIntensity();
  const [entries, setEntries] = useState<Record<string, Completion>>({});
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const requests = useRef(new Map<string, Promise<CompletionResult>>());
  const [error, setError] = useState('');
  function run(task: TaskItem, origin?: HTMLElement | OriginRect | null, proof: Proof = {}) {
    const inFlight = requests.current.get(task.id);
    if (inFlight) return inFlight;
    const anchor = origin instanceof HTMLElement ? origin.getBoundingClientRect() : origin;
    const rect = origin instanceof HTMLElement
      ? origin.closest('[data-task-card-id], [role=dialog], [data-completion-card]')?.getBoundingClientRect() : null;
    const fallback = document.querySelector('[data-task-card-id="' + task.id + '"]')?.getBoundingClientRect();
    const at = anchor ?? fallback;
    const point = at ? { x: at.left + at.width / 2, y: at.top + at.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const entry: Completion = { task, point, section: rect ?? fallback ?? null };
    const sound = prepareChime();
    setError('');
    setEntries((prev) => ({ ...prev, [task.id]: entry }));
    const request = apiFetch<CompletionResult>('/api/tasks/' + task.id + '/complete', {
      method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(proof),
    }).then((result) => {
      setEntries((prev) => ({ ...prev, [task.id]: { ...entry, result } }));
      if (result.task.status === 'done') chime(sound, result.allDailyCompleted);
      const acknowledgmentMs = isReduced ? 0 : 900;
      const duration = isReduced ? 200 : result.allDailyCompleted ? 2000 : 1400;
      window.setTimeout(() => setEntries((prev) => prev[task.id] ? {
        ...prev, [task.id]: { ...prev[task.id], acknowledged: true },
      } : prev), acknowledgmentMs);
      return new Promise<CompletionResult>((resolve) => window.setTimeout(() => resolve(result), duration));
    }).catch((failure) => {
      setError(apiErrorMessage(failure));
      throw failure;
    }).finally(() => {
      requests.current.delete(task.id);
      setEntries((prev) => { const next = { ...prev }; delete next[task.id]; return next; });
    });
    requests.current.set(task.id, request);
    return request;
  }
  return <CompletionContext.Provider value={{ entries, run }}>
    {children}
    {mounted && createPortal(<div className="completion-layer" data-completion-reduced={isReduced}>
      {Object.values(entries).map((entry) => <Celebration key={entry.task.id} entry={entry} />)}
      {error && <div role="alert" className="completion-error glass-primary"><span>{error}</span><button className="ml-3 underline" type="button" onClick={() => setError('')}>Dismiss</button></div>}
    </div>, document.body)}
  </CompletionContext.Provider>;
}

export function useTaskCompletion() {
  const completion = useContext(CompletionContext);
  if (!completion) throw new Error('Missing TaskCompletionProvider');
  return completion;
}

export function DailyCompletedCard({ name, total, focusedSeconds, focusPercent }: { name: string; total: number; focusedSeconds: number; focusPercent?: number | null }) {
  const metrics = [focusedSeconds > 0 ? formatCompactDuration(focusedSeconds) + ' focused' : null, focusPercent != null ? focusPercent + '% focus' : null].filter(Boolean);
  return <div className="completion-day" data-day-completed>
    <div className="completion-day-symbol"><CompletionGlyph /></div>
    <div className="flex-1">
      <p className="text-xl font-semibold tracking-tight">All done, {name.split(' ')[0] || 'there'}.</p>
      <p className="text-sm text-[var(--text-secondary)]">{total} of {total} commitments completed</p>
      {metrics.length > 0 && <p className="mt-1 text-xs text-[var(--text-secondary)]">{metrics.join(' · ')}</p>}
    </div>
    <div className="text-3xl tabular-nums font-semibold"><OdometerNumber value="100%" numericValue={100} /></div>
  </div>;
}

