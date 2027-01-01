'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  Globe,
  HelpCircle,
  Keyboard,
  Monitor,
  Play,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';

export function HelpAndSetupCard() {
  const { setSetupModalOpen, applyTrackingStatuses, pushToast } = useWorkspace();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [troubleshootOpen, setTroubleshootOpen] = useState(false);
  const [testing, setTesting] = useState(false);

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await apiFetch<{
        connectedCount: number;
        summary?: Parameters<typeof applyTrackingStatuses>[0][number];
      }>('/api/tracking/check', { method: 'POST', body: '{}' });
      if (res.summary) applyTrackingStatuses([res.summary]);
      pushToast({
        type: 'tracking_check',
        title:
          res.connectedCount === 2
            ? 'All systems connected (2/2)'
            : `${res.connectedCount}/2 companions connected`,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="glass-primary col-span-full space-y-4 p-6">
      <div className="flex items-center gap-2.5">
        <HelpCircle className="h-4.5 w-4.5 text-[var(--text-secondary)]" />
        <div>
          <h2 className="text-[17px] font-semibold">Help &amp; Setup</h2>
          <p className="text-[12.5px] text-[var(--text-secondary)]">
            Replay onboarding, reinstall companions, or repair connections anytime.
          </p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href="/onboarding?step=welcome"
          className="glass-interactive glass-interactive-hover flex items-center gap-2.5 px-3.5 py-2.5 text-[12.5px] font-medium"
        >
          <Play className="h-4 w-4 text-[var(--status-progress)]" />
          <span>Replay onboarding</span>
        </Link>
        <Link
          href="/onboarding?step=desktop"
          className="glass-interactive glass-interactive-hover flex items-center gap-2.5 px-3.5 py-2.5 text-[12.5px] font-medium"
        >
          <Monitor className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>Windows tutorial</span>
        </Link>
        <Link
          href="/onboarding?step=extension"
          className="glass-interactive glass-interactive-hover flex items-center gap-2.5 px-3.5 py-2.5 text-[12.5px] font-medium"
        >
          <Globe className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>Chromium tutorial</span>
        </Link>
        <button
          type="button"
          onClick={() => setSetupModalOpen(true)}
          className="glass-interactive glass-interactive-hover flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[12.5px] font-medium"
        >
          <Wrench className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>Pair / repair device</span>
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={() => void handleTest()}
          className="glass-interactive glass-interactive-hover flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[12.5px] font-medium disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 text-[var(--text-secondary)] ${testing ? 'animate-spin' : ''}`} />
          <span>Test all connections</span>
        </button>
        <button
          type="button"
          onClick={() => setTroubleshootOpen((v) => !v)}
          className="glass-interactive glass-interactive-hover flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[12.5px] font-medium"
        >
          <BookOpen className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>Troubleshooting</span>
        </button>
        <button
          type="button"
          onClick={() => setShortcutsOpen((v) => !v)}
          className="glass-interactive glass-interactive-hover flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[12.5px] font-medium"
        >
          <Keyboard className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>Keyboard shortcuts</span>
        </button>
      </div>

      {troubleshootOpen && (
        <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-4 text-[12.5px] text-[var(--text-secondary)]">
          <ul className="list-disc space-y-1 pl-4">
            <li>If Focus Island is disconnected, open it from the Start Menu or system tray and verify the server address matches this workspace.</li>
            <li>If the Chromium extension is disconnected, check <code>chrome://extensions</code>, <code>edge://extensions</code>, or <code>brave://extensions</code> and confirm it is enabled.</li>
            <li>Pairing codes expire after 5 minutes and are single-use — always generate a fresh code when re-pairing.</li>
            <li>Activity tracking only runs while a task timer is active; connection checks never record app or browser activity.</li>
          </ul>
        </div>
      )}

      {shortcutsOpen && (
        <div className="grid gap-2 text-[12px] sm:grid-cols-3">
          <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
            <kbd className="font-mono font-semibold text-[var(--text-primary)]">Ctrl+Alt+Space</kbd>
            <p className="text-[var(--text-secondary)]">Toggle Ghost / Active Focus Island</p>
          </div>
          <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
            <kbd className="font-mono font-semibold text-[var(--text-primary)]">Ctrl+Alt+E</kbd>
            <p className="text-[var(--text-secondary)]">Expand / Collapse Focus Island</p>
          </div>
          <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
            <kbd className="font-mono font-semibold text-[var(--text-primary)]">Ctrl+Alt+H</kbd>
            <p className="text-[var(--text-secondary)]">Hide / Restore Focus Island</p>
          </div>
        </div>
      )}
    </section>
  );
}
