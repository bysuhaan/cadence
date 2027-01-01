'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Globe,
  LoaderCircle,
  Monitor,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { useTheme } from '@/components/shell/ThemeProvider';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import type { LandscapeTheme } from '@tracker/shared';
import type { UserTrackingSummary } from '@/lib/types';
import { FocusIslandTutorialPreview } from './FocusIslandTutorialPreview';
import {
  ExtensionStepDemo,
  PrivacyFlowVisual,
  SuccessCelebrationVisual,
  WelcomeVisual,
} from './OnboardingIllustrations';

type StepId =
  | 'welcome'
  | 'appearance'
  | 'privacy'
  | 'desktop'
  | 'extension'
  | 'verify'
  | 'tutorial'
  | 'complete';

const STEPS: StepId[] = [
  'welcome',
  'appearance',
  'privacy',
  'desktop',
  'extension',
  'verify',
  'tutorial',
  'complete',
];

const LANDSCAPES: Array<{ id: LandscapeTheme; label: string }> = [
  { id: 'aurora', label: 'Aurora' },
  { id: 'sage_hills', label: 'Emerald Hills' },
  { id: 'ocean', label: 'Ocean' },
  { id: 'lavender_valleys', label: 'Lavender Valleys' },
  { id: 'apricot_mountains', label: 'Apricot Mountains' },
];

function fmtBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function detectBrowser(): 'chrome' | 'edge' | 'brave' {
  if (typeof navigator === 'undefined') return 'chrome';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('edg/')) return 'edge';
  if ((navigator as Navigator & { brave?: unknown }).brave) return 'brave';
  return 'chrome';
}

interface DownloadMeta {
  desktopVersion?: string;
  extensionVersion?: string;
  extensionZip?: { available: boolean; sizeBytes: number; version: string };
  desktopInstallerNsis?: { available: boolean; sizeBytes: number; version: string };
  desktopExe?: { available: boolean; sizeBytes: number; version: string };
  desktopInstallerDmg?: { available: boolean; sizeBytes: number; version: string };
}

interface PairingCodeState {
  code: string;
  expiresAt: string;
  serverUrl: string;
}

export function OnboardingWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reducedMotion = useReducedMotion();
  const {
    themeMode,
    setThemeMode,
    landscapeTheme,
    setLandscapeTheme,
    landscapeMode,
    setLandscapeMode,
  } = useTheme();
  const { currentUserId, currentUserName, syncStatus, applyTrackingStatuses } = useWorkspace();

  const firstName = (currentUserName || 'there').trim().split(/\s+/)[0];

  const [step, setStep] = useState<StepId>('welcome');
  const [browser, setBrowser] = useState<'chrome' | 'edge' | 'brave'>('chrome');
  const [extSubStep, setExtSubStep] = useState(0);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [trackingAck, setTrackingAck] = useState(false);
  const [tracking, setTracking] = useState<UserTrackingSummary | null>(null);
  const [serverUrl, setServerUrl] = useState('');
  const [downloads, setDownloads] = useState<DownloadMeta>({});
  const [trayPair, setTrayPair] = useState<PairingCodeState | null>(null);
  const [extPair, setExtPair] = useState<PairingCodeState | null>(null);
  const [busyCode, setBusyCode] = useState<'tray' | 'extension' | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [troubleshootOpen, setTroubleshootOpen] = useState(false);

  useEffect(() => {
    setBrowser(detectBrowser());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const persistOnboarding = useCallback(
    async (patch: {
      step?: StepId;
      browser?: 'chrome' | 'edge' | 'brave';
      acknowledgeTracking?: boolean;
      action?: 'progress' | 'finish_later' | 'complete' | 'restart' | 'resume';
    }) => {
      try {
        await apiFetch('/api/onboarding', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
      } catch {
        // non-fatal
      }
    },
    []
  );

  const checkConnections = useCallback(async () => {
    setChecking(true);
    try {
      const res = await apiFetch<{ summary: UserTrackingSummary | null }>('/api/tracking/check', {
        method: 'POST',
        body: '{}',
      });
      if (res.summary) {
        setTracking(res.summary);
        applyTrackingStatuses([res.summary]);
      }
    } catch {
      // keep previous state
    } finally {
      setChecking(false);
    }
  }, [applyTrackingStatuses]);

  // Initial load from backend onboarding state + download sizes
  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    void (async () => {
      try {
        const [ob, dl] = await Promise.all([
          apiFetch<{
            onboarding: {
              step: StepId;
              trackingAckAt: string | null;
              browser: 'chrome' | 'edge' | 'brave';
            };
            tracking: UserTrackingSummary | null;
            serverUrl: string;
          }>('/api/onboarding'),
          apiFetch<DownloadMeta>('/api/downloads/status').catch(() => ({})),
        ]);
        if (cancelled) return;
        const urlStep = searchParams.get('step') as StepId | null;
        if (urlStep && STEPS.includes(urlStep)) {
          setStep(urlStep);
        } else if (STEPS.includes(ob.onboarding.step)) {
          setStep(ob.onboarding.step);
        }
        if (ob.onboarding.trackingAckAt) setTrackingAck(true);
        if (ob.onboarding.browser) setBrowser(ob.onboarding.browser);
        setTracking(ob.tracking);
        setServerUrl(ob.serverUrl);
        setDownloads(dl);
      } catch {
        // fallback gracefully
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUserId, searchParams]);

  // Poll live companion connection automatically on desktop/extension/verify steps
  useEffect(() => {
    if (step !== 'desktop' && step !== 'extension' && step !== 'verify') return;
    void checkConnections();
    const id = window.setInterval(() => void checkConnections(), 4000);
    return () => window.clearInterval(id);
  }, [step, checkConnections]);

  const generateCode = useCallback(async (deviceType: 'tray' | 'extension') => {
    setBusyCode(deviceType);
    setError(null);
    try {
      const res = await apiFetch<PairingCodeState>('/api/auth/pairing-code', {
        method: 'POST',
        body: JSON.stringify({ deviceType }),
      });
      if (deviceType === 'tray') setTrayPair(res);
      else setExtPair(res);
      if (res.serverUrl) setServerUrl(res.serverUrl);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusyCode(null);
    }
  }, []);

  // Auto-generate pairing code when entering desktop or extension steps
  useEffect(() => {
    if (step === 'desktop' && !trayPair && tracking?.desktop.state !== 'connected') {
      void generateCode('tray');
    }
    if (step === 'extension' && !extPair && tracking?.extension.state !== 'connected') {
      void generateCode('extension');
    }
  }, [step, trayPair, extPair, tracking, generateCode]);

  const copyText = async (value: string, key: string) => {
    await navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const goStep = (next: StepId) => {
    setError(null);
    setStep(next);
    void persistOnboarding({ step: next });
  };

  const handleFinishLater = async () => {
    await persistOnboarding({ step, action: 'finish_later' });
    router.push('/my-day');
  };

  const handleComplete = async () => {
    await persistOnboarding({ action: 'complete' });
    router.push('/my-day');
  };

  const handleAppearanceChange = async (patch: {
    theme?: 'light' | 'dark' | 'system';
    landscapeTheme?: LandscapeTheme;
    landscapeMode?: 'static' | 'subtle' | 'dynamic';
  }) => {
    if (patch.theme) setThemeMode(patch.theme);
    if (patch.landscapeTheme) setLandscapeTheme(patch.landscapeTheme);
    if (patch.landscapeMode) setLandscapeMode(patch.landscapeMode);
    if (patch.landscapeTheme || patch.landscapeMode) {
      void apiFetch('/api/auth/landscape', {
        method: 'PATCH',
        body: JSON.stringify({
          theme: patch.landscapeTheme,
          mode: patch.landscapeMode,
        }),
      }).catch(() => {});
    }
  };

  const stepIdx = STEPS.indexOf(step);
  const desktopOk = tracking?.desktop.state === 'connected';
  const extOk = tracking?.extension.state === 'connected';
  const connectedCount = (desktopOk ? 1 : 0) + (extOk ? 1 : 0);
  const bothOk = connectedCount === 2;

  const browserScheme =
    browser === 'edge'
      ? 'edge://extensions'
      : browser === 'brave'
        ? 'brave://extensions'
        : 'chrome://extensions';

  const countdownSec = (iso?: string) => {
    if (!iso) return 0;
    return Math.max(0, Math.floor((new Date(iso).getTime() - nowMs) / 1000));
  };

  const fmtCountdown = (sec: number) =>
    `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  const oneClickPairUrl = useMemo(() => {
    if (!trayPair) return null;
    const params = new URLSearchParams({
      code: trayPair.code,
      server: trayPair.serverUrl || serverUrl,
      account: currentUserId,
    });
    return `cadence://pair?${params.toString()}`;
  }, [trayPair, serverUrl, currentUserId]);

  const leftVisual = useMemo(() => {
    if (step === 'welcome' || step === 'appearance') return <WelcomeVisual name={currentUserName || firstName} />;
    if (step === 'privacy') return <PrivacyFlowVisual />;
    if (step === 'desktop') {
      return (
        <div className="flex h-full min-h-[280px] flex-col items-center justify-center p-6 text-center">
          <div className="popover-solid w-[238px] rounded-full px-4 py-2.5 shadow-xl">
            <div className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="inline-flex items-center gap-2 font-semibold">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: desktopOk ? '#22a06b' : '#d98220' }}
                />
                <span>{desktopOk ? 'Connected' : 'Waiting…'}</span>
              </span>
              <span className="tabular-nums text-[var(--text-secondary)]">00:00</span>
            </div>
          </div>
          <p className="mt-4 text-[12px] font-medium text-[var(--text-secondary)]">
            {desktopOk
              ? 'Focus Island heartbeat verified.'
              : 'Launch Cadence Focus Island to link your account.'}
          </p>
        </div>
      );
    }
    if (step === 'extension') {
      return <ExtensionStepDemo browser={browser} subStep={extSubStep} />;
    }
    if (step === 'tutorial') {
      return (
        <div className="p-5">
          <FocusIslandTutorialPreview />
        </div>
      );
    }
    if (step === 'verify') {
      return (
        <div className="flex h-full min-h-[280px] flex-col items-center justify-center p-6 text-center">
          <div
            className="flex h-28 w-28 flex-col items-center justify-center rounded-full border-4"
            style={{
              borderColor: bothOk ? '#22a06b' : connectedCount === 1 ? '#d98220' : '#d94438',
              backgroundColor: 'var(--surface-primary)',
            }}
          >
            <span className="tabular-nums text-[30px] font-semibold leading-none">
              {connectedCount}/2
            </span>
            <span className="mt-1 text-[11px] font-medium text-[var(--text-secondary)]">
              connected
            </span>
          </div>
        </div>
      );
    }
    return <SuccessCelebrationVisual allReady={bothOk} />;
  }, [step, currentUserName, firstName, desktopOk, browser, extSubStep, bothOk, connectedCount]);

  return (
    <main className="relative flex min-h-[calc(100vh-88px)] items-center justify-center px-4 py-4">
      <div className="glass-floating relative z-10 flex max-h-[calc(100vh-112px)] w-full max-w-[960px] flex-col overflow-hidden rounded-[28px] text-[var(--text-primary)]">
        {/* Top Progress Header */}
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--hairline)] px-6 py-3.5">
          <div className="flex items-center gap-3">
            <span className="tabular-nums rounded-full bg-[var(--surface-secondary)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--text-secondary)]">
              {stepIdx + 1} / {STEPS.length}
            </span>
            <div className="flex items-center gap-1.5">
              {STEPS.map((id, i) => (
                <button
                  key={id}
                  type="button"
                  aria-label={`Go to step ${i + 1}: ${id}`}
                  onClick={() => goStep(id)}
                  className="h-1.5 rounded-full transition-all duration-300"
                  style={{
                    width: i === stepIdx ? 22 : 6,
                    backgroundColor:
                      i <= stepIdx ? 'var(--action-primary)' : 'var(--border-subtle)',
                  }}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleFinishLater()}
            className="text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Finish later
          </button>
        </header>

        {/* Split Surface */}
        <div
          className={`grid min-h-0 flex-1 overflow-y-auto ${
            step === 'tutorial' ? 'grid-cols-1' : 'md:grid-cols-[42%_58%]'
          }`}
        >
          {/* Left Animated Visual Column */}
          {step !== 'tutorial' && (
            <div className="border-b border-[var(--hairline)] bg-[var(--surface-secondary)]/55 md:border-b-0 md:border-r">
              {leftVisual}
            </div>
          )}

          {/* Right Concise Instructions & Actions */}
          <div className="flex min-h-[300px] flex-col justify-between p-5 sm:p-7">
            <AnimatePresence mode="wait">
              <motion.div
                key={step}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-4"
              >
                {step === 'welcome' && (
                  <>
                    <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.025em]">
                      Welcome to Cadence, {firstName}.
                    </h1>
                    <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                      Your personal workspace for focused work, shared commitments and team accountability.
                    </p>
                    <ul className="space-y-2.5 pt-2 text-[13.5px] font-medium">
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 text-[var(--status-completed)]" />
                        <span>Plan your day.</span>
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 text-[var(--status-completed)]" />
                        <span>Verify your focus.</span>
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 text-[var(--status-completed)]" />
                        <span>Stay connected with your team.</span>
                      </li>
                    </ul>
                  </>
                )}

                {step === 'appearance' && (
                  <>
                    <h1 className="text-[24px] font-semibold tracking-[-0.02em]">
                      Personalize your workspace
                    </h1>
                    <div className="space-y-3">
                      <div>
                        <p className="mb-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">Theme</p>
                        <div className="flex gap-2">
                          {(['light', 'dark', 'system'] as const).map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => void handleAppearanceChange({ theme: t })}
                              className={`h-9 flex-1 rounded-[10px] border text-[12.5px] font-medium capitalize ${
                                themeMode === t
                                  ? 'border-[var(--action-primary)] bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
                                  : 'border-[var(--control-border)] bg-[var(--surface-primary)]'
                              }`}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <p className="mb-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">Living Landscape</p>
                        <div className="flex flex-wrap gap-1.5">
                          {LANDSCAPES.map((l) => (
                            <button
                              key={l.id}
                              type="button"
                              onClick={() => void handleAppearanceChange({ landscapeTheme: l.id })}
                              className={`rounded-full border px-3 py-1.5 text-[12px] font-medium ${
                                landscapeTheme === l.id
                                  ? 'border-[var(--action-primary)] bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
                                  : 'border-[var(--control-border)] bg-[var(--surface-primary)]'
                              }`}
                            >
                              {l.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <p className="mb-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">Motion</p>
                        <div className="flex gap-2">
                          {(['static', 'subtle', 'dynamic'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => void handleAppearanceChange({ landscapeMode: m })}
                              className={`h-8 flex-1 rounded-[10px] border text-[12px] font-medium capitalize ${
                                landscapeMode === m
                                  ? 'border-[var(--action-primary)] bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
                                  : 'border-[var(--control-border)] bg-[var(--surface-primary)]'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </>
                )}

                {step === 'privacy' && (
                  <>
                    <h1 className="text-[24px] font-semibold tracking-[-0.02em]">
                      How activity tracking works
                    </h1>
                    <ul className="space-y-2 text-[13px] text-[var(--text-secondary)]">
                      <li>• <strong>Windows Focus Island</strong> checks the active app name, OS idle state, and powers your floating timer.</li>
                      <li>• <strong>Chromium Extension</strong> checks only the active hostname and distinguishes foreground video from background audio.</li>
                      <li>• Activity is recorded <strong>only while a task timer is running</strong>. Health checks stay lightweight outside sessions.</li>
                    </ul>

                    <button
                      type="button"
                      onClick={() => setPrivacyOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--status-progress)] hover:underline"
                    >
                      {privacyOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      <span>What information is collected?</span>
                    </button>

                    {privacyOpen && (
                      <div className="space-y-1.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3.5 text-[12px] text-[var(--text-secondary)]">
                        <p><strong>Never collected:</strong> keystroke contents, clipboard contents, automatic screenshots, full browsing history, URL paths, or query parameters.</p>
                        <p><strong>Teammates see:</strong> active task title, live app/hostname during an active session, verified focus status, and companion connection state (never pairing codes or tokens).</p>
                      </div>
                    )}

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-[12px] border border-[var(--control-border)] bg-[var(--surface-primary)] p-3 text-[12.5px]">
                      <input
                        type="checkbox"
                        checked={trackingAck}
                        onChange={(e) => {
                          setTrackingAck(e.target.checked);
                          if (e.target.checked) void persistOnboarding({ acknowledgeTracking: true });
                        }}
                        className="mt-0.5 h-4 w-4 accent-[var(--action-primary)]"
                      />
                      <span>I understand how Cadence tracks active task sessions and want to continue setup.</span>
                    </label>
                  </>
                )}

                {step === 'desktop' && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <h1 className="text-[23px] font-semibold tracking-[-0.02em]">
                        Connect your Focus Island
                      </h1>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          desktopOk
                            ? 'bg-[var(--status-completed-soft)] text-[var(--status-completed)]'
                            : 'bg-[var(--status-approval-soft)] text-[var(--status-approval)]'
                        }`}
                      >
                        {desktopOk ? 'Connected' : 'Waiting for Focus Island'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href="/api/downloads/desktop-installer"
                        className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-semibold text-[var(--action-primary-fg)]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          Windows installer
                          {downloads.desktopVersion ? ` v${downloads.desktopVersion}` : ''}
                          {downloads.desktopInstallerNsis?.sizeBytes
                            ? ` (${fmtBytes(downloads.desktopInstallerNsis.sizeBytes)})`
                            : ''}
                        </span>
                      </a>
                      <a
                        href="/api/downloads/desktop-exe"
                        className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium"
                      >
                        <span>
                          Portable .exe
                          {downloads.desktopExe?.sizeBytes
                            ? ` (${fmtBytes(downloads.desktopExe.sizeBytes)})`
                            : ''}
                        </span>
                      </a>
                      {downloads.desktopInstallerDmg?.available && (
                        <a
                          href="/api/downloads/desktop-dmg"
                          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>
                            macOS (.dmg)
                            {downloads.desktopInstallerDmg.sizeBytes
                              ? ` (${fmtBytes(downloads.desktopInstallerDmg.sizeBytes)})`
                              : ''}
                          </span>
                        </a>
                      )}
                    </div>

                    <ol className="list-decimal space-y-1 pl-4 text-[12px] text-[var(--text-secondary)]">
                      <li>Run the downloaded installer and complete setup.</li>
                      <li>Launch Cadence Focus Island from Start Menu or system tray.</li>
                      <li>Pair with one click or enter the 6-character code below.</li>
                    </ol>

                    {oneClickPairUrl && (
                      <a
                        href={oneClickPairUrl}
                        className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--status-progress)]/40 bg-[var(--status-progress-soft)] px-3 text-[12px] font-semibold text-[var(--status-progress)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Try one-click pairing (cadence://pair)</span>
                      </a>
                    )}

                    {trayPair && (
                      <div className="space-y-2 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex gap-1.5 font-mono text-[18px] font-bold">
                            {trayPair.code.split('').map((ch, idx) => (
                              <span key={idx} className="flex h-9 w-8 items-center justify-center rounded-lg border border-[var(--control-border)] bg-[var(--surface-primary)]">
                                {ch}
                              </span>
                            ))}
                          </div>
                          <span className="tabular-nums text-[11px] font-medium text-[var(--text-secondary)]">
                            {countdownSec(trayPair.expiresAt) > 0 ? fmtCountdown(countdownSec(trayPair.expiresAt)) : 'Expired'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                          <button
                            type="button"
                            onClick={() => void copyText(trayPair.code, 'trayCode')}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 font-medium"
                          >
                            {copiedKey === 'trayCode' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            <span>{copiedKey === 'trayCode' ? 'Copied' : 'Copy code'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyCode === 'tray'}
                            onClick={() => void generateCode('tray')}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 font-medium"
                          >
                            <RefreshCw className={`h-3 w-3 ${busyCode === 'tray' ? 'animate-spin' : ''}`} />
                            <span>Regenerate</span>
                          </button>
                          {serverUrl && (
                            <button
                              type="button"
                              onClick={() => void copyText(serverUrl, 'trayServer')}
                              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[var(--text-secondary)] hover:underline"
                            >
                              <span>{copiedKey === 'trayServer' ? 'Server copied' : `Copy server (${serverUrl})`}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {step === 'extension' && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <h1 className="text-[23px] font-semibold tracking-[-0.02em]">
                        Connect Chromium extension
                      </h1>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          extOk
                            ? 'bg-[var(--status-completed-soft)] text-[var(--status-completed)]'
                            : 'bg-[var(--status-approval-soft)] text-[var(--status-approval)]'
                        }`}
                      >
                        {extOk ? 'Connected' : 'Waiting for extension'}
                      </span>
                    </div>

                    {/* Browser selector */}
                    <div className="flex gap-1.5">
                      {(['chrome', 'edge', 'brave'] as const).map((b) => (
                        <button
                          key={b}
                          type="button"
                          onClick={() => {
                            setBrowser(b);
                            void persistOnboarding({ browser: b });
                          }}
                          className={`rounded-[9px] border px-3 py-1.5 text-[12px] font-medium capitalize ${
                            browser === b
                              ? 'border-[var(--action-primary)] bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
                              : 'border-[var(--control-border)] bg-[var(--surface-primary)]'
                          }`}
                        >
                          {b === 'edge' ? 'Microsoft Edge' : b === 'brave' ? 'Brave' : 'Google Chrome'}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-1.5 text-[12px]">
                      {[
                        {
                          label: `1. Download extension ZIP${downloads.extensionZip?.sizeBytes ? ` (${fmtBytes(downloads.extensionZip.sizeBytes)})` : ''}`,
                          action: (
                            <a href="/api/downloads/extension" className="font-semibold text-[var(--status-progress)] hover:underline">
                              Download
                            </a>
                          ),
                        },
                        { label: '2. Extract ZIP to a permanent folder containing manifest.json' },
                        {
                          label: `3. Open ${browserScheme} in a new tab`,
                          action: (
                            <button
                              type="button"
                              onClick={() => void copyText(browserScheme, 'extScheme')}
                              className="font-semibold text-[var(--status-progress)] hover:underline"
                            >
                              {copiedKey === 'extScheme' ? 'Copied' : 'Copy address'}
                            </button>
                          ),
                        },
                        { label: '4. Enable Developer mode toggle' },
                        { label: '5. Click Load unpacked and select the extracted folder' },
                        { label: '6. Pin Cadence Focus in the toolbar extensions menu' },
                      ].map((row, idx) => (
                        <div
                          key={row.label}
                          onMouseEnter={() => setExtSubStep(idx)}
                          onClick={() => setExtSubStep(idx)}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-[9px] px-2.5 py-1.5 ${
                            extSubStep === idx ? 'bg-[var(--surface-secondary)] font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          <span>{row.label}</span>
                          {row.action}
                        </div>
                      ))}
                    </div>

                    {extPair && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2.5">
                        <span className="font-mono text-[16px] font-bold tracking-[0.2em]">
                          {extPair.code}
                        </span>
                        <div className="flex items-center gap-1.5 text-[11.5px]">
                          <button
                            type="button"
                            onClick={() => void copyText(extPair.code, 'extCode')}
                            className="rounded-md border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 py-1 font-medium"
                          >
                            {copiedKey === 'extCode' ? 'Copied' : 'Copy code'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyText(extPair.serverUrl || serverUrl, 'extSrv')}
                            className="rounded-md border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 py-1 font-medium"
                          >
                            {copiedKey === 'extSrv' ? 'Copied URL' : 'Copy URL'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void generateCode('extension')}
                            className="rounded-md border border-[var(--control-border)] bg-[var(--surface-primary)] p-1.5"
                            aria-label="Regenerate extension code"
                          >
                            <RefreshCw className={`h-3 w-3 ${busyCode === 'extension' ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {step === 'verify' && (
                  <>
                    <h1 className="text-[24px] font-semibold tracking-[-0.02em]">
                      Let&apos;s make sure everything works.
                    </h1>
                    <div className="space-y-2 text-[13px]">
                      {[
                        { label: 'Backend connection', ok: true, state: 'Connected' },
                        { label: 'Live synchronization', ok: syncStatus === 'live', state: syncStatus === 'live' ? 'Connected' : 'Reconnecting' },
                        { label: 'Windows Focus Island', ok: desktopOk, state: tracking?.desktop.state ?? 'never_paired' },
                        { label: 'Chromium extension', ok: extOk, state: tracking?.extension.state ?? 'never_paired' },
                        { label: 'Device authentication', ok: desktopOk || extOk, state: desktopOk || extOk ? 'Verified' : 'Waiting' },
                        { label: 'Combined tracking integrity', ok: bothOk, state: `${connectedCount}/2 ready` },
                      ].map((row) => (
                        <div key={row.label} className="flex items-center justify-between rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2">
                          <span className="flex items-center gap-2 font-medium">
                            {checking ? (
                              <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[var(--text-secondary)]" />
                            ) : row.ok ? (
                              <Check className="h-3.5 w-3.5 text-[var(--status-completed)]" strokeWidth={2.5} />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 text-[var(--status-overdue)]" />
                            )}
                            <span>{row.label}</span>
                          </span>
                          <span className="capitalize text-[11.5px] text-[var(--text-secondary)]">
                            {String(row.state).replace('_', ' ')}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void checkConnections()}
                        disabled={checking}
                        className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                        <span>Test again</span>
                      </button>
                      {!desktopOk && (
                        <button
                          type="button"
                          onClick={() => goStep('desktop')}
                          className="h-8 rounded-[9px] border border-[var(--control-border)] bg-[var(--surface-secondary)] px-3 text-[12px] font-medium"
                        >
                          Fix Focus Island
                        </button>
                      )}
                      {!extOk && (
                        <button
                          type="button"
                          onClick={() => goStep('extension')}
                          className="h-8 rounded-[9px] border border-[var(--control-border)] bg-[var(--surface-secondary)] px-3 text-[12px] font-medium"
                        >
                          Fix extension
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setTroubleshootOpen((v) => !v)}
                        className="text-[12px] font-medium text-[var(--status-progress)] hover:underline"
                      >
                        Troubleshooting
                      </button>
                    </div>
                    {troubleshootOpen && (
                      <p className="rounded-[10px] bg-[var(--surface-secondary)] p-3 text-[11.5px] text-[var(--text-secondary)]">
                        Confirm Focus Island is running in your Windows system tray, the extension is enabled on {browserScheme}, and both use the exact server URL <strong>{serverUrl || 'configured for this workspace'}</strong>.
                      </p>
                    )}
                  </>
                )}

                {step === 'tutorial' && (
                  <FocusIslandTutorialPreview />
                )}

                {step === 'complete' && (
                  <>
                    <h1 className="text-[28px] font-semibold tracking-[-0.025em]">
                      {bothOk ? `You're all set, ${firstName}.` : `Almost there, ${firstName}.`}
                    </h1>
                    <p className="text-[14px] text-[var(--text-secondary)]">
                      {bothOk
                        ? 'Both companions are connected and ready. Your team avatar now shows emerald.'
                        : 'You can enter your workspace now and finish connecting remaining companions anytime from My Day or Settings.'}
                    </p>
                    <div className="space-y-1.5 text-[13px]">
                      <p className="flex items-center gap-2">
                        <Check className="h-4 w-4 text-[var(--status-completed)]" />
                        <span>Account ready</span>
                      </p>
                      <p className="flex items-center gap-2">
                        {desktopOk ? <Check className="h-4 w-4 text-[var(--status-completed)]" /> : <AlertTriangle className="h-4 w-4 text-[var(--status-approval)]" />}
                        <span>Windows Focus Island {desktopOk ? 'connected' : 'pending'}</span>
                      </p>
                      <p className="flex items-center gap-2">
                        {extOk ? <Check className="h-4 w-4 text-[var(--status-completed)]" /> : <AlertTriangle className="h-4 w-4 text-[var(--status-approval)]" />}
                        <span>Chromium extension {extOk ? 'connected' : 'pending'}</span>
                      </p>
                    </div>
                  </>
                )}

                {error && (
                  <p role="alert" className="text-[12px] font-medium text-[var(--status-overdue)]">
                    {error}
                  </p>
                )}
              </motion.div>
            </AnimatePresence>

            {/* Footer Navigation */}
            <footer className="mt-6 flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-4">
              {stepIdx > 0 ? (
                <button
                  type="button"
                  onClick={() => goStep(STEPS[stepIdx - 1])}
                  className="inline-flex h-10 items-center gap-1.5 rounded-[11px] px-3 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back</span>
                </button>
              ) : (
                <span />
              )}

              {step === 'welcome' ? (
                <button
                  type="button"
                  onClick={() => goStep('appearance')}
                  className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-5 text-[13.5px] font-semibold text-[var(--action-primary-fg)]"
                >
                  <span>Let&apos;s get started</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : step === 'complete' ? (
                <button
                  type="button"
                  onClick={() => void handleComplete()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-5 text-[13.5px] font-semibold text-[var(--action-primary-fg)]"
                >
                  <span>Enter my workspace</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={step === 'privacy' && !trackingAck}
                  onClick={() => goStep(STEPS[stepIdx + 1])}
                  className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-5 text-[13.5px] font-semibold text-[var(--action-primary-fg)] disabled:opacity-45"
                >
                  <span>{step === 'appearance' ? 'Continue' : 'Next'}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </footer>
          </div>
        </div>
      </div>
    </main>
  );
}
