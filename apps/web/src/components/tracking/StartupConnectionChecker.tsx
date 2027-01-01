'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Check, LoaderCircle, RefreshCw, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import type { UserTrackingSummary } from '@/lib/types';

export interface StartupCheckResult {
  checkedAt: string;
  backend: 'connected' | 'unknown';
  ws: 'connected' | 'reconnecting';
  desktop: 'connected' | 'reconnecting' | 'disconnected' | 'revoked' | 'never_paired' | 'unknown';
  extension: 'connected' | 'reconnecting' | 'disconnected' | 'revoked' | 'never_paired' | 'unknown';
  allHealthy: boolean;
  summary: UserTrackingSummary | null;
}

interface StartupConnectionCheckerProps {
  enabled: boolean;
  wsConnected: boolean;
  onFixConnection: () => void;
  onResult?: (result: StartupCheckResult) => void;
}

export function StartupConnectionChecker({
  enabled,
  wsConnected,
  onFixConnection,
  onResult,
}: StartupConnectionCheckerProps) {
  const [visible, setVisible] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<StartupCheckResult | null>(null);
  const [allOkToast, setAllOkToast] = useState(false);
  const lastHiddenAtRef = useRef<number | null>(null);
  const checkedOnMountRef = useRef(false);

  const runCheck = useCallback(
    async (showOverlay = true) => {
      if (!enabled) return;
      if (showOverlay) setVisible(true);
      setChecking(true);
      try {
        const res = await apiFetch<{
          checkedAt: string;
          backend: 'connected';
          desktop: { state: StartupCheckResult['desktop'] };
          extension: { state: StartupCheckResult['extension'] };
          allHealthy: boolean;
          summary: UserTrackingSummary | null;
        }>('/api/tracking/check', { method: 'POST', body: '{}' });

        const next: StartupCheckResult = {
          checkedAt: res.checkedAt,
          backend: 'connected',
          ws: wsConnected ? 'connected' : 'reconnecting',
          desktop: res.desktop.state,
          extension: res.extension.state,
          allHealthy: res.allHealthy,
          summary: res.summary,
        };
        setResult(next);
        onResult?.(next);

        if (next.allHealthy) {
          setVisible(false);
          setAllOkToast(true);
          window.setTimeout(() => setAllOkToast(false), 3200);
        }
      } catch {
        const next: StartupCheckResult = {
          checkedAt: new Date().toISOString(),
          backend: 'unknown',
          ws: 'reconnecting',
          desktop: 'unknown',
          extension: 'unknown',
          allHealthy: false,
          summary: null,
        };
        setResult(next);
        onResult?.(next);
      } finally {
        setChecking(false);
      }
    },
    [enabled, onResult, wsConnected]
  );

  useEffect(() => {
    if (!enabled || checkedOnMountRef.current) return;
    checkedOnMountRef.current = true;
    void runCheck(true);
  }, [enabled, runCheck]);

  // Wake from sleep / online recovery automatic checks (never activates tracking!)
  useEffect(() => {
    if (!enabled) return;
    const onOnline = () => void runCheck(false);
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAtRef.current = Date.now();
      } else if (lastHiddenAtRef.current && Date.now() - lastHiddenAtRef.current > 90_000) {
        lastHiddenAtRef.current = null;
        void runCheck(false);
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [enabled, runCheck]);

  const rows = [
    {
      label: 'Server connected',
      ok: result?.backend === 'connected',
      state: result?.backend ?? 'checking',
    },
    {
      label: 'Live synchronization',
      ok: wsConnected,
      state: wsConnected ? 'connected' : 'reconnecting',
    },
    {
      label: 'Windows Focus Island',
      ok: result?.desktop === 'connected',
      state: result?.desktop ?? 'checking',
    },
    {
      label: 'Chromium Extension',
      ok: result?.extension === 'connected',
      state: result?.extension ?? 'checking',
    },
  ];

  return (
    <>
      <AnimatePresence>
        {allOkToast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="popover-solid fixed bottom-5 right-5 z-[95] flex items-center gap-2 px-3.5 py-2 text-[12.5px] font-medium text-[var(--status-completed)]"
          >
            <Check className="h-4 w-4" strokeWidth={2.5} />
            <span>All systems connected</span>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {visible && enabled && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            className="popover-solid fixed bottom-5 right-5 z-[95] w-[320px] max-w-[calc(100vw-2rem)] space-y-3 p-4 text-[12.5px] text-[var(--text-primary)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[13.5px] font-semibold">
                  {checking
                    ? 'Checking your workspace…'
                    : result?.backend === 'unknown'
                      ? 'Server unreachable'
                      : result?.allHealthy
                        ? 'All systems connected'
                        : 'Tracking setup incomplete'}
                </p>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Connection check never activates activity tracking.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVisible(false)}
                aria-label="Dismiss connection check"
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {rows.map((r, idx) => (
                <motion.div
                  key={r.label}
                  initial={{ opacity: 0, x: -4 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.05 }}
                  className="flex items-center justify-between gap-2 text-[12px]"
                >
                  <span className="flex items-center gap-2">
                    {checking ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[var(--text-secondary)]" />
                    ) : r.ok ? (
                      <Check className="h-3.5 w-3.5 text-[var(--status-completed)]" strokeWidth={2.5} />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-[var(--status-overdue)]" />
                    )}
                    <span className="font-medium">{r.label}</span>
                  </span>
                  <span className="capitalize text-[11px] text-[var(--text-secondary)]">
                    {String(r.state).replace('_', ' ')}
                  </span>
                </motion.div>
              ))}
            </div>

            {!checking && !result?.allHealthy && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setVisible(false);
                    onFixConnection();
                  }}
                  className="h-8 flex-1 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-semibold text-[var(--action-primary-fg)]"
                >
                  Fix connection
                </button>
                <button
                  type="button"
                  onClick={() => void runCheck(true)}
                  className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--control-border)] px-3 text-[12px] font-medium"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Test again</span>
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
