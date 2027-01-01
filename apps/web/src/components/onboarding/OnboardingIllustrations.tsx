'use client';

import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  FolderOpen,
  Globe,
  Monitor,
  MousePointer2,
  Pause,
  Pin,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  ToggleRight,
} from 'lucide-react';

export function OnboardingControls({
  playing,
  onToggle,
  onReplay,
}: {
  playing: boolean;
  onToggle: () => void;
  onReplay: () => void;
}) {
  return (
    <div className="mt-3 flex items-center justify-center gap-2">
      <button
        type="button"
        onClick={onToggle}
        className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
        <span>{playing ? 'Pause' : 'Play'}</span>
      </button>
      <button
        type="button"
        onClick={onReplay}
        className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <RotateCcw className="h-3 w-3" />
        <span>Replay</span>
      </button>
    </div>
  );
}

export function WelcomeVisual({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="relative flex h-full min-h-[280px] flex-col items-center justify-center p-6 text-center">
      <motion.div
        animate={{ scale: [1, 1.03, 1] }}
        transition={{ repeat: Infinity, duration: 4, ease: 'easeInOut' }}
        className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-[var(--status-completed)]/50 bg-[var(--surface-primary)] text-[28px] font-semibold shadow-[0_18px_48px_rgba(34,160,107,0.18)]"
      >
        {initials || 'CA'}
      </motion.div>
      <div className="mt-6 flex items-center gap-3 text-[12px] font-medium text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-primary)] px-3 py-1.5 shadow-sm">
          <Monitor className="h-3.5 w-3.5 text-[var(--status-progress)]" /> Focus Island
        </span>
        <span>+</span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-primary)] px-3 py-1.5 shadow-sm">
          <Globe className="h-3.5 w-3.5 text-[var(--status-completed)]" /> Extension
        </span>
      </div>
    </div>
  );
}

export function PrivacyFlowVisual() {
  return (
    <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-4 p-6">
      <div className="flex w-full max-w-[280px] items-center justify-between gap-2">
        <div className="flex-1 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-center shadow-sm">
          <Monitor className="mx-auto h-5 w-5 text-[var(--status-progress)]" />
          <p className="mt-1.5 text-[11.5px] font-semibold">Focus Island</p>
          <p className="text-[10px] text-[var(--text-secondary)]">App + OS idle</p>
        </div>
        <span className="text-[16px] font-semibold text-[var(--text-tertiary)]">+</span>
        <div className="flex-1 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-center shadow-sm">
          <Globe className="mx-auto h-5 w-5 text-[var(--status-completed)]" />
          <p className="mt-1.5 text-[11.5px] font-semibold">Extension</p>
          <p className="text-[10px] text-[var(--text-secondary)]">Hostname only</p>
        </div>
      </div>

      <motion.div
        animate={{ y: [0, 4, 0] }}
        transition={{ repeat: Infinity, duration: 2, ease: 'easeInOut' }}
        className="text-[18px] text-[var(--text-tertiary)]"
      >
        ↓
      </motion.div>

      <div className="flex w-full max-w-[280px] items-center gap-3 rounded-[18px] border border-[var(--status-completed)]/30 bg-[var(--status-completed-soft)] px-4 py-3">
        <ShieldCheck className="h-5 w-5 shrink-0 text-[var(--status-completed)]" />
        <div className="text-left">
          <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">Cadence workspace</p>
          <p className="text-[11px] text-[var(--text-secondary)]">Active task sessions only</p>
        </div>
      </div>
    </div>
  );
}

export function ExtensionStepDemo({
  browser,
  subStep,
}: {
  browser: 'chrome' | 'edge' | 'brave';
  subStep: number;
}) {
  const [playing, setPlaying] = useState(true);
  const [replayKey, setReplayKey] = useState(0);

  const scheme =
    browser === 'edge'
      ? 'edge://extensions'
      : browser === 'brave'
        ? 'brave://extensions'
        : 'chrome://extensions';

  return (
    <div className="flex h-full min-h-[280px] flex-col items-center justify-center p-5">
      <div
        key={replayKey}
        className="relative w-full max-w-[300px] overflow-hidden rounded-[18px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 shadow-md"
      >
        {/* Mock browser address bar */}
        <div className="mb-3 flex items-center gap-2 rounded-[9px] bg-[var(--surface-secondary)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
          <Globe className="h-3 w-3 shrink-0" />
          <span className="truncate">{scheme}</span>
        </div>

        {subStep <= 1 ? (
          <div className="flex flex-col items-center gap-2 py-5 text-center">
            <FolderOpen className="h-9 w-9 text-[var(--status-approval)]" />
            <p className="text-[12.5px] font-semibold">Extract ZIP to a permanent folder</p>
            <p className="font-mono text-[10.5px] text-[var(--text-secondary)]">
              Documents/Cadence-Extension/manifest.json
            </p>
          </div>
        ) : subStep === 3 ? (
          <div className="flex items-center justify-between rounded-[12px] border border-[var(--status-progress)]/40 bg-[var(--status-progress-soft)] px-3 py-3">
            <span className="text-[12.5px] font-semibold">Developer mode</span>
            <motion.span
              animate={playing ? { scale: [1, 1.15, 1] } : undefined}
              transition={{ repeat: Infinity, duration: 1.8 }}
              className="inline-flex items-center text-[var(--status-progress)]"
            >
              <ToggleRight className="h-6 w-6" />
            </motion.span>
          </div>
        ) : subStep === 4 ? (
          <div className="relative space-y-2 py-3 text-center">
            <div className="inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3.5 py-2 text-[12px] font-semibold text-[var(--action-primary-fg)]">
              Load unpacked
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Pick the folder containing <code>manifest.json</code>
            </p>
            {playing && (
              <motion.div
                animate={{ x: [26, 2, 2], y: [18, -4, -4], scale: [1, 0.9, 1] }}
                transition={{ repeat: Infinity, duration: 2 }}
                className="pointer-events-none absolute right-14 top-6 text-[var(--text-primary)]"
              >
                <MousePointer2 className="h-4.5 w-4.5 fill-white" />
              </motion.div>
            )}
          </div>
        ) : subStep === 5 ? (
          <div className="flex items-center justify-between rounded-[12px] bg-[var(--surface-secondary)] px-3 py-3">
            <span className="text-[12px] font-medium">Cadence Focus Companion</span>
            <motion.span
              animate={playing ? { rotate: [0, -14, 0] } : undefined}
              transition={{ repeat: Infinity, duration: 1.6 }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--status-progress-soft)] text-[var(--status-progress)]"
            >
              <Pin className="h-4 w-4" />
            </motion.span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 py-5 text-center">
            <Check className="h-8 w-8 text-[var(--status-completed)]" />
            <p className="text-[12.5px] font-semibold">Open popup &amp; enter 6-character code</p>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Heartbeat verifies automatically
            </p>
          </div>
        )}
      </div>

      <OnboardingControls
        playing={playing}
        onToggle={() => setPlaying((p) => !p)}
        onReplay={() => setReplayKey((k) => k + 1)}
      />
    </div>
  );
}

export function SuccessCelebrationVisual({ allReady }: { allReady: boolean }) {
  return (
    <div className="relative flex h-full min-h-[280px] flex-col items-center justify-center overflow-hidden p-6">
      {allReady && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {[...Array(10)].map((_, i) => {
            const angle = (i / 10) * Math.PI * 2;
            return (
              <motion.span
                key={i}
                initial={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                animate={{
                  opacity: [0, 1, 0],
                  x: Math.cos(angle) * 86,
                  y: Math.sin(angle) * 86,
                  scale: [0.4, 1.1, 0.7],
                }}
                transition={{ duration: 1.6, delay: i * 0.05, repeat: Infinity, repeatDelay: 2.2 }}
                className="absolute h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: i % 2 === 0 ? '#6cbd9b' : '#e8cd98' }}
              />
            );
          })}
        </div>
      )}
      <motion.div
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 280, damping: 20 }}
        className="relative z-10 flex h-24 w-24 items-center justify-center rounded-full"
        style={{
          backgroundColor: allReady ? 'var(--status-completed-soft)' : 'var(--status-approval-soft)',
          boxShadow: allReady
            ? '0 0 0 3px rgba(34,160,107,0.45), 0 18px 42px rgba(34,160,107,0.2)'
            : '0 0 0 3px rgba(217,130,32,0.45)',
        }}
      >
        {allReady ? (
          <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
            <motion.path
              d="M12 24.5L20.5 33L36 16"
              stroke="#22a06b"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            />
          </svg>
        ) : (
          <Sparkles className="h-10 w-10 text-[var(--status-approval)]" />
        )}
      </motion.div>
    </div>
  );
}
