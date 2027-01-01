'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, Download, Globe, LoaderCircle, Monitor, RefreshCw, X } from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import type { UserTrackingSummary } from '@/lib/types';

interface CompanionSetupModalProps {
  open: boolean;
  onClose: () => void;
  onStatusUpdated?: (summary: UserTrackingSummary) => void;
}

export function CompanionSetupModal({
  open,
  onClose,
  onStatusUpdated,
}: CompanionSetupModalProps) {
  const [status, setStatus] = useState<UserTrackingSummary | null>(null);
  const [trayCode, setTrayCode] = useState<string | null>(null);
  const [extCode, setExtCode] = useState<string | null>(null);
  const [busyKind, setBusyKind] = useState<'tray' | 'extension' | null>(null);
  const [copiedKind, setCopiedKind] = useState<'tray' | 'extension' | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkLive = useCallback(async () => {
    setChecking(true);
    try {
      const res = await apiFetch<{ summary: UserTrackingSummary | null }>('/api/tracking/check', {
        method: 'POST',
        body: '{}',
      });
      if (res.summary) {
        setStatus(res.summary);
        onStatusUpdated?.(res.summary);
      }
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setChecking(false);
    }
  }, [onStatusUpdated]);

  useEffect(() => {
    if (!open) return;
    void checkLive();
    const id = window.setInterval(() => void checkLive(), 5000);
    return () => window.clearInterval(id);
  }, [open, checkLive]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const generateCode = async (deviceType: 'tray' | 'extension') => {
    setBusyKind(deviceType);
    setError(null);
    try {
      const res = await apiFetch<{ code: string }>('/api/auth/pairing-code', {
        method: 'POST',
        body: JSON.stringify({ deviceType }),
      });
      if (deviceType === 'tray') setTrayCode(res.code);
      else setExtCode(res.code);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusyKind(null);
    }
  };

  const copyCode = async (code: string, kind: 'tray' | 'extension') => {
    await navigator.clipboard?.writeText(code);
    setCopiedKind(kind);
    window.setTimeout(() => setCopiedKind(null), 1800);
  };

  if (typeof document === 'undefined') return null;

  const desktopOk = status?.desktop.state === 'connected';
  const extOk = status?.extension.state === 'connected';
  const connectedCount = (desktopOk ? 1 : 0) + (extOk ? 1 : 0);
  const bothOk = connectedCount === 2;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 sm:p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="modal-backdrop"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Connect tracking companions"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            className="glass-floating relative z-10 flex max-h-[88vh] w-full max-w-[560px] flex-col overflow-hidden rounded-[26px] text-[var(--text-primary)]"
          >
            {/* Header */}
            <header className="flex shrink-0 items-center justify-between border-b border-[var(--hairline)] px-6 py-4">
              <div>
                <h2 className="text-[17px] font-semibold tracking-[-0.015em]">
                  Connect tracking companions
                </h2>
                <p className="mt-0.5 tabular-nums text-[12px] font-medium text-[var(--text-secondary)]">
                  {bothOk ? 'Tracking connected · 2/2 connected' : `${connectedCount}/2 connected`}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close setup"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            {/* Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {bothOk && (
                <div className="flex items-center gap-3 rounded-[16px] border border-[var(--status-completed)]/30 bg-[var(--status-completed-soft)] p-4">
                  <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
                    <circle cx="14" cy="14" r="13" fill="rgba(34,160,107,0.16)" stroke="#22a06b" strokeWidth="1.6" />
                    <motion.path
                      d="M8.5 14.2L12.3 18L19.6 10.6"
                      stroke="#22a06b"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                    />
                  </svg>
                  <div>
                    <p className="text-[13.5px] font-semibold text-[var(--status-completed)]">
                      Tracking connected
                    </p>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      Both companions are verified live and synced with your teammates.
                    </p>
                  </div>
                </div>
              )}

              {/* STEP 1 — Windows Focus Island */}
              <section className="space-y-3 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Monitor className="h-4.5 w-4.5 text-[var(--text-primary)]" />
                    <div>
                      <h3 className="text-[13.5px] font-semibold">Step 1 — Windows Focus Island</h3>
                      <p className="text-[11.5px] text-[var(--text-secondary)]">
                        Desktop tray companion & floating focus island
                      </p>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      desktopOk
                        ? 'bg-[var(--status-completed-soft)] text-[var(--status-completed)]'
                        : 'bg-[var(--status-overdue-soft)] text-[var(--status-overdue)]'
                    }`}
                  >
                    {desktopOk ? 'Connected' : status?.desktop.state === 'reconnecting' ? 'Reconnecting' : 'Disconnected'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href="/api/downloads/desktop"
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--control-border)] bg-[var(--surface-secondary)] px-3 text-[12px] font-medium hover:bg-[var(--surface-primary)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download installer</span>
                  </a>
                  <button
                    type="button"
                    disabled={busyKind === 'tray'}
                    onClick={() => void generateCode('tray')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
                  >
                    {busyKind === 'tray' && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                    <span>Generate pairing code</span>
                  </button>
                </div>

                {trayCode && (
                  <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-secondary)] px-3 py-2">
                    <span className="font-mono text-[16px] font-bold tracking-[0.22em]">{trayCode}</span>
                    <button
                      type="button"
                      onClick={() => void copyCode(trayCode, 'tray')}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 text-[11.5px] font-medium"
                    >
                      {copiedKind === 'tray' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedKind === 'tray' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </section>

              {/* STEP 2 — Chromium Extension */}
              <section className="space-y-3 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Globe className="h-4.5 w-4.5 text-[var(--text-primary)]" />
                    <div>
                      <h3 className="text-[13.5px] font-semibold">Step 2 — Chromium Extension</h3>
                      <p className="text-[11.5px] text-[var(--text-secondary)]">
                        Chrome, Edge, or Brave active tab domain detection
                      </p>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      extOk
                        ? 'bg-[var(--status-completed-soft)] text-[var(--status-completed)]'
                        : 'bg-[var(--status-overdue-soft)] text-[var(--status-overdue)]'
                    }`}
                  >
                    {extOk ? 'Connected' : status?.extension.state === 'reconnecting' ? 'Reconnecting' : 'Disconnected'}
                  </span>
                </div>

                <ol className="list-decimal space-y-1 pl-4 text-[11.5px] text-[var(--text-secondary)]">
                  <li>Download and extract the extension ZIP.</li>
                  <li>Open <code className="rounded bg-[var(--surface-secondary)] px-1">chrome://extensions</code>, <code className="rounded bg-[var(--surface-secondary)] px-1">edge://extensions</code>, or <code className="rounded bg-[var(--surface-secondary)] px-1">brave://extensions</code>.</li>
                  <li>Enable Developer mode → <strong>Load unpacked</strong> → select the extracted folder.</li>
                </ol>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href="/api/downloads/extension"
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--control-border)] bg-[var(--surface-secondary)] px-3 text-[12px] font-medium hover:bg-[var(--surface-primary)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download extension ZIP</span>
                  </a>
                  <button
                    type="button"
                    disabled={busyKind === 'extension'}
                    onClick={() => void generateCode('extension')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
                  >
                    {busyKind === 'extension' && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                    <span>Generate pairing code</span>
                  </button>
                </div>

                {extCode && (
                  <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-secondary)] px-3 py-2">
                    <span className="font-mono text-[16px] font-bold tracking-[0.22em]">{extCode}</span>
                    <button
                      type="button"
                      onClick={() => void copyCode(extCode, 'extension')}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 text-[11.5px] font-medium"
                    >
                      {copiedKind === 'extension' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedKind === 'extension' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </section>

              {error && (
                <p role="alert" className="text-[12px] font-medium text-[var(--status-overdue)]">
                  {error}
                </p>
              )}
            </div>

            <footer className="flex shrink-0 items-center justify-between border-t border-[var(--hairline)] px-6 py-3.5">
              <p className="text-[11px] text-[var(--text-secondary)]">
                Activity is only tracked while a task timer is running.
              </p>
              <button
                type="button"
                onClick={() => void checkLive()}
                disabled={checking}
                className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                <span>Verify now</span>
              </button>
            </footer>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
