'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Chrome,
  Copy,
  Download,
  KeyRound,
  Laptop,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';

export interface DeviceRow {
  id: string;
  deviceType: string;
  deviceName: string;
  companionVersion?: string | null;
  latestVersion?: string;
  updateAvailable?: boolean;
  lastSeenAt: string | null;
  revokedAt: string | null;
  connectionState?: 'connected' | 'stale' | 'disconnected' | 'revoked';
  lastSeenAgoSec?: number | null;
}

export interface CompanionIntegrity {
  desktopConnected: boolean;
  extensionConnected: boolean;
  desktopState: 'connected' | 'stale' | 'disconnected' | 'unpaired';
  extensionState: 'connected' | 'stale' | 'disconnected' | 'unpaired';
  overallState: 'both_connected' | 'partial_tracking' | 'tracking_unavailable';
  partialDetail: 'desktop_only' | 'extension_only' | null;
  label: string;
}

export interface ArtifactMeta {
  available: boolean;
  version: string;
  platform: string;
  filename: string | null;
  sizeBytes: number;
  sha256: string | null;
}

export interface DownloadStatus {
  extensionAvailable: boolean;
  desktopExeAvailable: boolean;
  desktopDmgAvailable?: boolean;
  desktopInstallerAvailable: boolean;
  installerFilename: string | null;
  desktopVersion?: string;
  extensionVersion?: string;
  extensionZip?: ArtifactMeta;
  desktopInstallerNsis?: ArtifactMeta;
  desktopInstallerMsi?: ArtifactMeta;
  desktopExe?: ArtifactMeta;
  desktopInstallerDmg?: ArtifactMeta;
}

interface DiagnosticsResult {
  checkedAt: string;
  overall: 'ready' | 'partial' | 'disconnected';
  sessionState: 'active_tracking' | 'waiting_for_task' | 'idle_no_companion';
  checks: Array<{
    id: string;
    label: string;
    status: 'ok' | 'warn' | 'error';
    detail: string;
    version?: string | null;
    latestVersion?: string;
  }>;
  recommendations: string[];
}

function fmtSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function browserInstructions(browser: 'chrome' | 'edge' | 'brave') {
  const url =
    browser === 'edge'
      ? 'edge://extensions'
      : browser === 'brave'
        ? 'brave://extensions'
        : 'chrome://extensions';
  const name = browser === 'edge' ? 'Microsoft Edge' : browser === 'brave' ? 'Brave' : 'Google Chrome';
  return {
    url,
    name,
    steps: [
      'Download and unzip cadence-chromium-extension.zip to a permanent folder.',
      `Open ${url} in ${name}.`,
      'Turn on Developer mode (top-right or left sidebar toggle).',
      'Click Load unpacked and select the extracted folder (the one with manifest.json).',
      'Pin Cadence Focus in the toolbar, paste your pairing code, and click Pair.',
    ],
  };
}

export function ConnectedDevicesSection({
  devices,
  integrity,
  downloads,
  latestVersions,
  onReload,
  onFlash,
}: {
  devices: DeviceRow[];
  integrity: CompanionIntegrity | null;
  downloads: DownloadStatus;
  latestVersions?: { desktop: string; extension: string };
  onReload: () => Promise<void>;
  onFlash: (msg: string) => void;
}) {
  type DeviceKind = 'tray' | 'extension';
  type PairingCode = { id: string; code: string; deviceType: DeviceKind; expiresAt: string };
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [deviceKind, setDeviceKind] = useState<DeviceKind>('tray');
  const [pairState, setPairState] = useState<'waiting' | 'paired' | 'expired'>('waiting');
  const [now, setNow] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const generatingRef = useRef(false);
  const pairingReload = useRef(onReload);
  useEffect(() => { pairingReload.current = onReload; }, [onReload]);
  useEffect(() => {
    if (!pairing || pairState !== 'waiting') return;
    let active = true;
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await apiFetch<{ status: 'waiting' | 'paired' | 'expired' }>('/api/auth/pairing-code/' + pairing.id);
        if (!active) return;
        setPairState(result.status);
        if (result.status === 'paired') await pairingReload.current();
      } catch (error) {
        if (active) setDeviceError(apiErrorMessage(error));
      } finally {
        busy = false;
      }
    };
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(() => void check(), 2000);
    return () => { active = false; window.clearInterval(poll); window.clearInterval(clock); };
  }, [pairing, pairState]);
  const remaining = pairing ? Math.max(0, Math.ceil((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;
  const [browserTab, setBrowserTab] = useState<'chrome' | 'edge' | 'brave'>('chrome');
  const [diag, setDiag] = useState<DiagnosticsResult | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);

  const activeTray = devices.find((d) => d.deviceType === 'tray' && !d.revokedAt);
  const activeExt = devices.find((d) => d.deviceType === 'extension' && !d.revokedAt);

  const formatState = (kind: 'tray' | 'extension', dev?: DeviceRow) => {
    const fallback = kind === 'tray' ? integrity?.desktopState : integrity?.extensionState;
    if (!dev || fallback === 'unpaired') {
      return { label: 'Never paired', color: 'var(--text-tertiary)', bg: 'var(--surface-secondary)' };
    }
    if (dev.connectionState === 'connected' || fallback === 'connected') {
      return {
        label: `Connected · ${dev.lastSeenAgoSec ?? 0}s ago`,
        color: 'var(--status-completed)',
        bg: 'var(--status-completed-soft)',
      };
    }
    if (dev.connectionState === 'stale' || fallback === 'stale') {
      return {
        label: `Recently connected · ${Math.round((dev.lastSeenAgoSec ?? 0) / 60)}m ago`,
        color: 'var(--status-approval)',
        bg: 'var(--status-approval-soft)',
      };
    }
    return {
      label: 'Disconnected',
      color: 'var(--status-overdue)',
      bg: 'var(--status-overdue-soft)',
    };
  };

  const trayBadge = formatState('tray', activeTray);
  const extBadge = formatState('extension', activeExt);
  const guide = browserInstructions(browserTab);
  const latestDesktop = latestVersions?.desktop ?? downloads.desktopVersion ?? '0.2.0';
  const latestExt = latestVersions?.extension ?? downloads.extensionVersion ?? '0.2.0';

  const generateCode = async (kind: DeviceKind) => {
    if (generatingRef.current) return;
    generatingRef.current = true;
    setGenerating(true);
    setDeviceError(null);
    try {
      const result = await apiFetch<PairingCode>('/api/auth/pairing-code', {
        method: 'POST',
        body: JSON.stringify({ deviceType: kind }),
      });
      setNow(Date.now());
      setPairState('waiting');
      setPairing(result);
    } catch (error) {
      setDeviceError(apiErrorMessage(error));
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  };

  const refresh = async () => {
    setRefreshBusy(true);
    setDeviceError(null);
    try {
      await onReload();
      onFlash('Devices refreshed');
    } catch (error) {
      setDeviceError(apiErrorMessage(error));
    } finally {
      setRefreshBusy(false);
    }
  };

  const revoke = async (device: DeviceRow) => {
    setRevoking(device.id);
    setDeviceError(null);
    try {
      await apiFetch('/api/auth/devices/' + device.id, { method: 'DELETE' });
      onFlash(device.deviceName + ' revoked');
      await onReload();
    } catch (error) {
      setDeviceError(apiErrorMessage(error));
    } finally {
      setRevoking(null);
    }
  };

  const runDiagnostics = async () => {
    setDiagBusy(true);
    setDiagError(null);
    try {
      const res = await apiFetch<DiagnosticsResult>('/api/auth/diagnostics', { method: 'POST' });
      setDiag(res);
      await onReload();
    } catch (err) {
      setDiagError(apiErrorMessage(err));
    } finally {
      setDiagBusy(false);
    }
  };

  return (
    <section className="glass-primary col-span-full space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Laptop className="h-4 w-4 text-[var(--text-secondary)]" />
            <h2 className="text-[18px] font-semibold tracking-[-0.015em]">Connected Devices</h2>
          </div>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Install, pair, and verify both companions. Activity is only sampled while a task is actively running.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshBusy}
            className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-button)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{refreshBusy ? 'Refreshing…' : 'Refresh'}</span>
          </button>
          <button
            type="button"
            onClick={() => void runDiagnostics()}
            disabled={diagBusy}
            className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-button)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3.5 text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
          >
            <Activity className="h-3.5 w-3.5" />
            <span>{diagBusy ? 'Testing…' : 'Run connection test'}</span>
          </button>
          <label className="sr-only" htmlFor="pair-device-kind">Pairing device type</label>
          <select id="pair-device-kind" value={deviceKind} disabled={generating} onChange={(event) => setDeviceKind(event.target.value as DeviceKind)}
            className="h-9 rounded-lg border bg-[var(--surface-primary)] px-2 text-sm">
            <option value="tray">Windows</option>
            <option value="extension">Chromium</option>
          </select>
          <button
            type="button"
            onClick={() => void generateCode(deviceKind)}
            disabled={generating}
            className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-button)] bg-[var(--action-primary)] px-3.5 text-[13px] font-medium text-[var(--action-primary-fg)]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>{generating ? 'Generating…' : 'Generate pairing code'}</span>
          </button>
        </div>
      </div>

      {deviceError && <p role="alert" className="text-sm text-[var(--status-overdue)]">{deviceError}</p>}
      {pairing && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[16px] border bg-[var(--surface-secondary)] px-5 py-4">
          <div>
            <p className="text-sm font-medium">
              {pairing.deviceType === 'tray'
                ? 'Windows: open Focus Island, enter this server URL and the code, then select Connect.'
                : 'Chromium: open the Cadence extension popup, enter this server URL and the code, then select Pair.'}
            </p>
            {pairState === 'paired' ? <p role="status" className="text-sm text-[var(--status-completed)]">Companion paired. Check its heartbeat below.</p> :
              remaining === 0 || pairState === 'expired' ? <p role="status" className="text-sm">Code expired. Generate a fresh code to continue.</p> : (
                <>
                  <div className="mt-1 flex items-center gap-3">
                    <span aria-label="One-time pairing code" className="font-mono text-[26px] font-semibold tracking-[0.22em]">{pairing.code}</span>
                    <button type="button" className="rounded-lg border px-2.5 py-1.5 text-sm"
                      onClick={async () => {
                        try { await navigator.clipboard.writeText(pairing.code); onFlash('Pairing code copied'); }
                        catch { setDeviceError('Could not copy the code. Select it and copy it manually.'); }
                      }}>
                      <Copy className="mr-1 inline h-3.5 w-3.5" /> Copy
                    </button>
                  </div>
                  <p className="text-sm text-[var(--text-secondary)]">
                    Expires in {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} · Single use
                  </p>
                </>
              )}
          </div>
          <button type="button" className="rounded-lg border px-3 py-1.5 text-sm" disabled={generating}
            onClick={() => void generateCode(pairing.deviceType)}>
            {generating ? 'Generating…' : 'Regenerate code'}
          </button>
        </div>
      )}

      {/* Two Independent Companion Cards */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* 1. Windows Focus Island */}
        <div className="flex flex-col justify-between gap-4 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-5">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[var(--surface-primary)] border border-[var(--border-subtle)]">
                  <Laptop className="h-4.5 w-4.5 text-[var(--text-primary)]" />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold">Desktop Focus Island</h3>
                  <p className="text-[11.5px] text-[var(--text-tertiary)]">
                    Latest v{latestDesktop} · Windows 10/11 (x64){downloads.desktopInstallerDmg?.available ? ' & macOS (Universal)' : ''}
                    {activeTray?.companionVersion ? ` · Installed v${activeTray.companionVersion}` : ''}
                  </p>
                </div>
              </div>
              <span
                className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{ color: trayBadge.color, backgroundColor: trayBadge.bg }}
              >
                {trayBadge.label}
              </span>
            </div>

            {activeTray?.updateAvailable && (
              <p className="rounded-[10px] bg-[var(--status-approval-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--status-approval)]">
                Update available — install v{latestDesktop} for native click-through Ghost mode &amp; reliable dragging.
              </p>
            )}

            <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              Floating click-through timer, foreground app tracking, OS idle detection (&ge;60s), and system tray controls. Keeps tracking even when your browser is closed.
            </p>

            <div className="flex flex-wrap gap-2">
              {downloads.desktopInstallerNsis?.available && (
                <a
                  href="/api/downloads/desktop-installer"
                  download
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    Windows Setup (.exe){' '}
                    {downloads.desktopInstallerNsis.sizeBytes > 0
                      ? `· ${fmtSize(downloads.desktopInstallerNsis.sizeBytes)}`
                      : ''}
                  </span>
                </a>
              )}
              {downloads.desktopInstallerMsi?.available && (
                <a
                  href="/api/downloads/desktop-msi"
                  download
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium text-[var(--text-primary)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    MSI Installer{' '}
                    {downloads.desktopInstallerMsi.sizeBytes > 0
                      ? `· ${fmtSize(downloads.desktopInstallerMsi.sizeBytes)}`
                      : ''}
                  </span>
                </a>
              )}
              {downloads.desktopExe?.available && (
                <a
                  href="/api/downloads/desktop-exe"
                  download
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium text-[var(--text-primary)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Portable .exe</span>
                </a>
              )}
              {downloads.desktopInstallerDmg?.available && (
                <a
                  href="/api/downloads/desktop-dmg"
                  download
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium text-[var(--text-primary)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    macOS (.dmg){' '}
                    {downloads.desktopInstallerDmg.sizeBytes > 0
                      ? `· ${fmtSize(downloads.desktopInstallerDmg.sizeBytes)}`
                      : ''}
                  </span>
                </a>
              )}
              {!downloads.desktopInstallerNsis?.available && !downloads.desktopExe?.available && (
                <span className="text-[12px] text-[var(--text-tertiary)]">
                  Windows installer not built yet on this server.
                </span>
              )}
            </div>

            {downloads.desktopInstallerNsis?.sha256 && (
              <p className="truncate font-mono text-[10.5px] text-[var(--text-tertiary)]" title={downloads.desktopInstallerNsis.sha256}>
                SHA-256: {downloads.desktopInstallerNsis.sha256.slice(0, 24)}…
              </p>
            )}
          </div>

          <p className="text-[11.5px] text-[var(--text-tertiary)]">
            Recovery shortcuts: <span className="font-mono">Ctrl+Alt+Space</span> restore ·{' '}
            <span className="font-mono">Ctrl+Alt+G</span> ghost ·{' '}
            <span className="font-mono">Ctrl+Alt+E</span> expand ·{' '}
            <span className="font-mono">Ctrl+Alt+H</span> hide
          </p>
        </div>

        {/* 2. Chromium Extension */}
        <div className="flex flex-col justify-between gap-4 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-5">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[var(--surface-primary)] border border-[var(--border-subtle)]">
                  <Chrome className="h-4.5 w-4.5 text-[var(--text-primary)]" />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold">Chromium Browser Extension</h3>
                  <p className="text-[11.5px] text-[var(--text-tertiary)]">
                    Latest v{latestExt} · Chrome, Edge &amp; Brave
                    {activeExt?.companionVersion ? ` · Installed v${activeExt.companionVersion}` : ''}
                  </p>
                </div>
              </div>
              <span
                className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{ color: extBadge.color, backgroundColor: extBadge.bg }}
              >
                {extBadge.label}
              </span>
            </div>

            <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              Tracks active tab hostnames (never full URLs or page content) and background audible media strictly during running tasks.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/api/downloads/extension"
                download
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  Download Extension (.zip){' '}
                  {downloads.extensionZip?.sizeBytes ? `· ${fmtSize(downloads.extensionZip.sizeBytes)}` : ''}
                </span>
              </a>
              <div className="inline-flex rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-0.5 text-[11.5px]">
                {(['chrome', 'edge', 'brave'] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBrowserTab(b)}
                    className={`rounded-[7px] px-2.5 py-1 font-medium capitalize transition ${
                      browserTab === b
                        ? 'bg-[var(--surface-secondary)] text-[var(--text-primary)]'
                        : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>

            <ol className="list-decimal space-y-1 pl-4 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              {guide.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        </div>
      </div>

      {/* Live Diagnostics Panel */}
      {(diag || diagError) && (
        <div className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[var(--text-secondary)]" />
              <h3 className="text-[14px] font-semibold">Live connection diagnostics</h3>
            </div>
            {diag && (
              <span className="text-[11.5px] text-[var(--text-tertiary)]">
                Checked {new Date(diag.checkedAt).toLocaleTimeString()}
              </span>
            )}
          </div>

          {diagError && (
            <p className="rounded-[10px] bg-[var(--status-overdue-soft)] px-3 py-2 text-[12.5px] text-[var(--status-overdue)]">
              {diagError}
            </p>
          )}

          {diag && (
            <>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {diag.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3"
                  >
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                      {chk.status === 'ok' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-completed)]" />
                      ) : chk.status === 'warn' ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-approval)]" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-overdue)]" />
                      )}
                      <span className="truncate">{chk.label}</span>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-snug text-[var(--text-secondary)]">
                      {chk.detail}
                    </p>
                  </div>
                ))}
              </div>

              {diag.recommendations.length > 0 && (
                <ul className="space-y-1 text-[12px] text-[var(--text-secondary)]">
                  {diag.recommendations.map((rec) => (
                    <li key={rec}>• {rec}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}

      {/* Registered Devices Table */}
      <div className="divide-y divide-[var(--hairline)] rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
        {devices.length === 0 ? (
          <p className="px-4 py-5 text-center text-[13px] text-[var(--text-tertiary)]">
            No paired companion devices yet.
          </p>
        ) : (
          devices.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]">
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {d.deviceName}{' '}
                  <span className="text-[11.5px] text-[var(--text-tertiary)]">
                    ({d.deviceType === 'tray' ? 'Windows Desktop' : 'Chromium Extension'}
                    {d.companionVersion ? ` · v${d.companionVersion}` : ''})
                  </span>
                </p>
                <p className="text-[11.5px] text-[var(--text-secondary)]">
                  {d.revokedAt
                    ? 'Revoked'
                    : d.connectionState === 'connected'
                      ? `Connected · last heartbeat ${d.lastSeenAgoSec ?? 0}s ago`
                      : d.lastSeenAt
                        ? `Last seen ${new Date(d.lastSeenAt).toLocaleString()}`
                        : 'Waiting for first heartbeat'}
                </p>
              </div>
              {!d.revokedAt && (
                <button
                  type="button"
                  disabled={revoking !== null}
                  onClick={() => void revoke(d)}
                  className="rounded-md p-1.5 text-[var(--text-tertiary)] hover:text-[var(--status-overdue)]"
                  aria-label={`Revoke ${d.deviceName}`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
