'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Chrome,
  Download,
  Laptop,
  LoaderCircle,
} from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';

interface DeviceRow {
  id: string;
  deviceType: string;
  deviceName: string;
  companionVersion?: string | null;
  connectionState?: 'connected' | 'stale' | 'disconnected' | 'revoked';
  lastSeenAgoSec?: number | null;
  revokedAt: string | null;
}

interface CompanionIntegrity {
  desktopConnected: boolean;
  extensionConnected: boolean;
  desktopState: 'connected' | 'stale' | 'disconnected' | 'unpaired';
  extensionState: 'connected' | 'stale' | 'disconnected' | 'unpaired';
  overallState: 'both_connected' | 'partial_tracking' | 'tracking_unavailable';
}

interface DiagCheck {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'error';
  detail: string;
}

function stateDotColor(state?: string) {
  if (state === 'connected') return 'var(--status-completed)';
  if (state === 'stale') return 'var(--status-approval)';
  if (state === 'disconnected') return 'var(--status-overdue)';
  return 'var(--status-idle)';
}

function stateText(state?: string, agoSec?: number | null) {
  if (state === 'connected') return `Connected · ${agoSec ?? 0}s ago`;
  if (state === 'stale') return `Stale · ${Math.round((agoSec ?? 0) / 60)}m ago`;
  if (state === 'disconnected') return 'Disconnected';
  return 'Not paired';
}

export function DeviceHealthPopover({ enabled }: { enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [integrity, setIntegrity] = useState<CompanionIntegrity | null>(null);
  const [testing, setTesting] = useState(false);
  const [checks, setChecks] = useState<DiagCheck[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const loadDevices = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await apiFetch<{ devices: DeviceRow[]; integrity?: CompanionIntegrity }>(
        '/api/auth/devices'
      );
      setDevices(res.devices);
      setIntegrity(res.integrity ?? null);
      setError(null);
    } catch {
      // keep silent in background nav poll
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void loadDevices();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadDevices();
    }, 12000);
    return () => window.clearInterval(timer);
  }, [enabled, loadDevices]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!enabled) return null;

  const activeTray = devices.find((d) => d.deviceType === 'tray' && !d.revokedAt);
  const activeExt = devices.find((d) => d.deviceType === 'extension' && !d.revokedAt);
  const desktopState = integrity?.desktopState ?? 'unpaired';
  const extState = integrity?.extensionState ?? 'unpaired';
  const trackingUnavailable = integrity && integrity.overallState !== 'both_connected';

  const runTest = async () => {
    setTesting(true);
    setError(null);
    try {
      const res = await apiFetch<{ checks: DiagCheck[] }>('/api/auth/diagnostics', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setChecks(res.checks);
      await loadDevices();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void loadDevices();
        }}
        aria-expanded={open}
        aria-label="Device connection health"
        title="Device connection health"
        className="glass-interactive inline-flex h-9 items-center gap-1.5 rounded-[12px] px-2.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <span className="relative flex items-center">
          <Laptop className="h-3.5 w-3.5" />
          <span
            className="absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full ring-1 ring-[var(--surface-primary)]"
            style={{ backgroundColor: stateDotColor(desktopState) }}
          />
        </span>
        <span className="h-3 w-px bg-[var(--border-subtle)]" />
        <span className="relative flex items-center">
          <Chrome className="h-3.5 w-3.5" />
          <span
            className="absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full ring-1 ring-[var(--surface-primary)]"
            style={{ backgroundColor: stateDotColor(extState) }}
          />
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Companion device health"
          className="glass-floating absolute right-0 top-11 z-50 w-[320px] space-y-3 rounded-[20px] p-4 shadow-xl"
          style={{ background: 'var(--surface-elevated)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              Companion tracking
            </p>
            <span
              className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
              style={{
                backgroundColor:
                  integrity?.overallState === 'both_connected'
                    ? 'var(--status-completed-soft)'
                    : 'var(--status-approval-soft)',
                color:
                  integrity?.overallState === 'both_connected'
                    ? 'var(--status-completed)'
                    : 'var(--status-approval)',
              }}
            >
              {integrity?.overallState === 'both_connected'
                ? 'Verified'
                : integrity?.overallState === 'partial_tracking'
                  ? 'Partial'
                  : 'Unavailable'}
            </span>
          </div>

          <div className="space-y-2 text-[12px]">
            <div className="flex items-center justify-between rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
              <div className="flex items-center gap-2">
                <Laptop className="h-3.5 w-3.5 text-[var(--text-primary)]" />
                <div>
                  <p className="font-medium text-[var(--text-primary)]">Windows Focus Island</p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {stateText(desktopState, activeTray?.lastSeenAgoSec)}
                    {activeTray?.companionVersion ? ` · v${activeTray.companionVersion}` : ''}
                  </p>
                </div>
              </div>
              <a
                href="/api/downloads/desktop-installer"
                download
                title="Download Windows installer"
                className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Download className="h-3.5 w-3.5" />
              </a>
            </div>

            <div className="flex items-center justify-between rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
              <div className="flex items-center gap-2">
                <Chrome className="h-3.5 w-3.5 text-[var(--text-primary)]" />
                <div>
                  <p className="font-medium text-[var(--text-primary)]">Chromium Extension</p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {stateText(extState, activeExt?.lastSeenAgoSec)}
                    {activeExt?.companionVersion ? ` · v${activeExt.companionVersion}` : ''}
                  </p>
                </div>
              </div>
              <a
                href="/api/downloads/extension"
                download
                title="Download Chromium extension ZIP"
                className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Download className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          {trackingUnavailable && (
            <p className="text-[11.5px] leading-snug text-[var(--text-secondary)]">
              Verified focus tracking requires both companions paired and running.
            </p>
          )}

          {error && (
            <p className="rounded-[10px] bg-[var(--status-overdue-soft)] px-2.5 py-1.5 text-[11.5px] text-[var(--status-overdue)]">
              {error}
            </p>
          )}

          {checks && (
            <div className="space-y-1 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5 text-[11px]">
              {checks.map((c) => (
                <div key={c.id} className="flex items-start gap-1.5">
                  {c.status === 'ok' ? (
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-[var(--status-completed)]" />
                  ) : (
                    <AlertCircle
                      className="mt-0.5 h-3 w-3 shrink-0"
                      style={{
                        color:
                          c.status === 'warn'
                            ? 'var(--status-approval)'
                            : 'var(--status-overdue)',
                      }}
                    />
                  )}
                  <span className="text-[var(--text-secondary)]">
                    <strong className="text-[var(--text-primary)]">{c.label}:</strong> {c.detail}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={testing}
              onClick={() => void runTest()}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[12px] font-medium hover:bg-[var(--surface-secondary)] disabled:opacity-50"
            >
              {testing ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              <span>{testing ? 'Testing…' : 'Test connection'}</span>
            </button>
            <Link
              href="/settings"
              onClick={() => setOpen(false)}
              className="inline-flex h-8 items-center gap-1 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
            >
              <span>Pair</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
