import type {
  AnomalyFlag,
  CompanionConnectionState,
  CompanionIntegritySummary,
  FocusCategory,
  FocusStatus,
  FocusVerdict,
} from './schemas.js';

export interface FocusRuleInput {
  pattern: string;
  matchType: 'domain' | 'app';
  category: FocusCategory;
}

export interface TaskWorkOverrideInput {
  domainOrUrl: string;
}

export interface TraySnapshot {
  appName: string;
  windowTitle?: string | null;
  isIdle: boolean;
  screenLocked?: boolean;
  inputEntropyScore: number;
  durationSec: number;
}

export interface ExtensionSnapshot {
  activeDomain?: string | null;
  browserHasFocus: boolean;
  isIdle?: boolean;
}

export interface ClassifyIntervalOptions {
  source?: 'tray' | 'extension';
  trayActive?: boolean;
  extensionConnected?: boolean;
}

export interface ClassifiedInterval {
  verdict: FocusVerdict;
  isBackgroundAudio: boolean;
  anomaly: AnomalyFlag;
  resolvedDomain: string | null;
}

export interface SessionFocusMetrics {
  totalSessionDurationSec: number;
  verifiedProductiveSec: number;
  verifiedDistractedSec: number;
  verifiedIdleSec: number;
  neutralSec: number;
  unverifiedSec: number;
  unverifiedLoggedSec: number;
  untrackedGapSec: number;
  verifiedObservedSec: number;
  trackingCoveragePct: number;
  focusScore: number | null;
  strictFocusScore: number | null;
  focusStatus: FocusStatus;
}

export const ENTROPY_JIGGLER_THRESHOLD = 0.15;
// Desktop app enforces a 60s rolling cursor-entropy window before emitting <0.15,
// and flushes intervals every ~20s, so backend threshold must catch >=15s intervals.
export const JIGGLER_MIN_DURATION_SEC = 15;
export const DESKTOP_HEARTBEAT_CONNECTED_SEC = 45;
export const EXTENSION_HEARTBEAT_CONNECTED_SEC = 75;
export const COMPANION_STALE_SEC = 300;
export const MIN_VERIFIED_COVERAGE_PCT = 20;
export const MIN_VERIFIED_SECONDS = 10;

const BROWSER_PROCESS_MARKERS = [
  'chrome',
  'msedge',
  'brave',
  'arc',
  'firefox',
  'vivaldi',
  'opera',
  'chromium',
];

const BACKGROUND_AUDIO_DOMAINS = [
  'youtube.com',
  'music.youtube.com',
  'open.spotify.com',
  'soundcloud.com',
];

export type BrowserFamily =
  | 'chrome'
  | 'msedge'
  | 'brave'
  | 'arc'
  | 'firefox'
  | 'vivaldi'
  | 'opera'
  | 'chromium';

export function getBrowserFamily(appName: string | null | undefined): BrowserFamily | null {
  if (!appName) return null;
  const normalized = appName.trim().toLowerCase();
  if (normalized.includes('msedge') || normalized.includes('edge')) return 'msedge';
  if (normalized.includes('brave')) return 'brave';
  if (normalized.includes('arc')) return 'arc';
  if (normalized.includes('firefox')) return 'firefox';
  if (normalized.includes('vivaldi')) return 'vivaldi';
  if (normalized.includes('opera')) return 'opera';
  if (normalized.includes('chromium')) return 'chromium';
  if (normalized.includes('chrome')) return 'chrome';
  return null;
}

export function isBrowserApp(appName: string): boolean {
  return getBrowserFamily(appName) !== null;
}

export type CoverageConfidenceBand =
  | 'fully_tracked'
  | 'mostly_tracked'
  | 'partially_tracked'
  | 'low_confidence'
  | 'insufficient_data';

export function getCoverageConfidenceBand(
  coveragePct: number,
  verifiedObservedSec: number
): { band: CoverageConfidenceBand; label: string; leaderboardEligible: boolean } {
  if (verifiedObservedSec <= 0 || coveragePct < 20) {
    return { band: 'insufficient_data', label: 'Insufficient data', leaderboardEligible: false };
  }
  if (coveragePct >= 90) {
    return { band: 'fully_tracked', label: 'Fully tracked', leaderboardEligible: true };
  }
  if (coveragePct >= 75) {
    return { band: 'mostly_tracked', label: 'Mostly tracked', leaderboardEligible: true };
  }
  if (coveragePct >= 50) {
    return { band: 'partially_tracked', label: 'Partially tracked', leaderboardEligible: true };
  }
  return { band: 'low_confidence', label: 'Low confidence', leaderboardEligible: false };
}

export function normalizeDomain(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed.includes('://') ? trimmed : 'https://' + trimmed);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const host = url.hostname.replace(/^www\./, '').replace(/\.$/, '');
    if (host === 'localhost') return host;
    const labels = host.split('.');
    if (host.length > 253 || labels.length < 2 || !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
    return host;
  } catch {
    return null;
  }
}

export function normalizeApplication(raw: string): string {
  return raw.trim().replace(/^["']+|["']+$/g, '').split(/[\\/]/).pop()?.trim().toLowerCase().replace(/\.exe$/, '') ?? '';
}

export function extractDomainFromWindowTitle(title: string | null | undefined): string | null {
  if (!title) return null;
  const lower = title.toLowerCase();
  const knownHints: Array<[string, string]> = [
    ['youtube', 'youtube.com'],
    ['reddit', 'reddit.com'],
    ['instagram', 'instagram.com'],
    ['netflix', 'netflix.com'],
    ['github', 'github.com'],
    ['figma', 'figma.com'],
    ['google docs', 'docs.google.com'],
    ['notion', 'notion.so'],
    ['stack overflow', 'stackoverflow.com'],
  ];
  for (const [needle, domain] of knownHints) {
    if (lower.includes(needle)) return domain;
  }
  return null;
}

function matchesDomain(value: string, pattern: string): boolean {
  const normalized = normalizeDomain(pattern);
  return Boolean(normalized && (value === normalized || value.endsWith('.' + normalized)));
}

export function classifyInterval(
  tray: TraySnapshot,
  ext: ExtensionSnapshot | null,
  rules: FocusRuleInput[],
  taskOverrides: TaskWorkOverrideInput[],
  options?: ClassifyIntervalOptions
): ClassifiedInterval {
  // 1. Confirmed OS idle / locked screen takes precedence immediately (anomaly stays 'none')
  if (tray.isIdle || tray.screenLocked) {
    return {
      verdict: 'idle',
      isBackgroundAudio: false,
      anomaly: 'none',
      resolvedDomain: null,
    };
  }

  // 2. Anti-jiggler: repetitive synthetic micro-movement without normal pointer travel
  if (
    tray.inputEntropyScore < ENTROPY_JIGGLER_THRESHOLD &&
    tray.durationSec >= JIGGLER_MIN_DURATION_SEC
  ) {
    return {
      verdict: 'idle',
      isBackgroundAudio: false,
      anomaly: 'low_entropy_jiggler',
      resolvedDomain: normalizeDomain(ext?.activeDomain),
    };
  }

  const extDomain = normalizeDomain(ext?.activeDomain);

  // 3. Extension-only telemetry when browser does NOT have focus and desktop companion is absent:
  //    we cannot know which non-browser app is actually in the foreground -> unverified!
  if (options?.source === 'extension' && !options?.trayActive && !ext?.browserHasFocus) {
    return {
      verdict: 'unverified',
      isBackgroundAudio: false,
      anomaly: 'desktop_missing',
      resolvedDomain: extDomain,
    };
  }

  const browserForeground = isBrowserApp(tray.appName);

  // 4. Non-browser native app is foreground (e.g., VS Code, Figma, Word)
  if (!browserForeground) {
    const app = normalizeApplication(tray.appName);
    const appRules = rules.filter((rule) => rule.matchType === 'app');
    const appRule = appRules.find((rule) => app === normalizeApplication(rule.pattern))
      ?? appRules.find((rule) => {
        const pattern = normalizeApplication(rule.pattern);
        return Boolean(pattern && app.includes(pattern));
      });
    const verdict: FocusVerdict = appRule ? appRule.category : 'neutral';
    const isBgAudio = Boolean(
      extDomain && BACKGROUND_AUDIO_DOMAINS.some((d) => matchesDomain(extDomain, d))
    );
    return {
      verdict,
      isBackgroundAudio: isBgAudio,
      anomaly: ext?.browserHasFocus ? 'source_mismatch' : 'none',
      resolvedDomain: extDomain,
    };
  }

  // 5. Browser is foreground: require reliable extension evidence when extension is missing.
  //    Never automatically reward missing-extension browser time as neutral!
  if (!ext || options?.extensionConnected === false) {
    return {
      verdict: 'unverified',
      isBackgroundAudio: false,
      anomaly: 'extension_missing',
      resolvedDomain: null,
    };
  }

  // Extension IS connected and reported a non-web internal browser tab (e.g., chrome://settings, newtab)
  if (!extDomain) {
    return {
      verdict: 'neutral',
      isBackgroundAudio: false,
      anomaly: 'none',
      resolvedDomain: null,
    };
  }

  // Transparent per-task override (e.g., approved tutorial URL/domain logged for teammates)
  if (
    taskOverrides.some((o) => {
      const overrideDomain = normalizeDomain(o.domainOrUrl);
      return overrideDomain ? matchesDomain(extDomain, overrideDomain) : false;
    })
  ) {
    return {
      verdict: 'productive',
      isBackgroundAudio: false,
      anomaly: 'none',
      resolvedDomain: extDomain,
    };
  }

  const domainRule = rules
    .filter((rule) => rule.matchType === 'domain' && matchesDomain(extDomain, rule.pattern))
    .reduce<FocusRuleInput | undefined>((best, rule) =>
      !best || (normalizeDomain(rule.pattern)?.length ?? 0) > (normalizeDomain(best.pattern)?.length ?? 0) ? rule : best, undefined);
  return {
    verdict: domainRule ? domainRule.category : 'neutral',
    isBackgroundAudio: false,
    anomaly: 'none',
    resolvedDomain: extDomain,
  };
}

export interface RawTimedBucket {
  startedAtMs: number;
  endedAtMs: number;
  category: FocusVerdict;
  priority: number; // Higher wins on overlap (e.g. tray=2, extension=1)
}

/**
 * Resolves potentially overlapping intervals across multiple sources into strictly
 * non-overlapping second totals per category so coverage can never exceed 100%.
 */
export function resolveNonOverlappingDurations(buckets: RawTimedBucket[]): {
  focusedSeconds: number;
  neutralSeconds: number;
  distractedSeconds: number;
  idleSeconds: number;
  unverifiedSeconds: number;
} {
  if (buckets.length === 0) {
    return {
      focusedSeconds: 0,
      neutralSeconds: 0,
      distractedSeconds: 0,
      idleSeconds: 0,
      unverifiedSeconds: 0,
    };
  }

  const pointSet = new Set<number>();
  for (const b of buckets) {
    if (b.endedAtMs > b.startedAtMs) {
      pointSet.add(b.startedAtMs);
      pointSet.add(b.endedAtMs);
    }
  }
  const points = Array.from(pointSet).sort((a, b) => a - b);

  let focusedMs = 0;
  let neutralMs = 0;
  let distractedMs = 0;
  let idleMs = 0;
  let unverifiedMs = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const segStart = points[i];
    const segEnd = points[i + 1];
    if (segEnd <= segStart) continue;

    let winner: RawTimedBucket | null = null;
    for (const b of buckets) {
      if (b.startedAtMs <= segStart && b.endedAtMs >= segEnd) {
        if (!winner || b.priority > winner.priority) {
          winner = b;
        }
      }
    }
    if (!winner) continue;

    const durMs = segEnd - segStart;
    if (winner.category === 'productive') focusedMs += durMs;
    else if (winner.category === 'neutral') neutralMs += durMs;
    else if (winner.category === 'distracting') distractedMs += durMs;
    else if (winner.category === 'idle') idleMs += durMs;
    else unverifiedMs += durMs;
  }

  return {
    focusedSeconds: Math.round(focusedMs / 1000),
    neutralSeconds: Math.round(neutralMs / 1000),
    distractedSeconds: Math.round(distractedMs / 1000),
    idleSeconds: Math.round(idleMs / 1000),
    unverifiedSeconds: Math.round(unverifiedMs / 1000),
  };
}

export function computeSessionFocusMetrics(totals: {
  focusedSeconds: number;
  neutralSeconds: number;
  distractedSeconds: number;
  idleSeconds: number;
  unverifiedSeconds?: number;
  totalSessionDurationSec?: number;
}): SessionFocusMetrics {
  const verifiedProductiveSec = Math.max(0, Math.round(totals.focusedSeconds));
  const neutralSec = Math.max(0, Math.round(totals.neutralSeconds));
  const verifiedDistractedSec = Math.max(0, Math.round(totals.distractedSeconds));
  const verifiedIdleSec = Math.max(0, Math.round(totals.idleSeconds));
  const unverifiedLoggedSec = Math.max(0, Math.round(totals.unverifiedSeconds ?? 0));

  const verifiedObservedSec =
    verifiedProductiveSec + neutralSec + verifiedDistractedSec + verifiedIdleSec;
  const observedTotalSec = verifiedObservedSec + unverifiedLoggedSec;
  const totalSessionDurationSec = Math.max(
    observedTotalSec,
    Math.round(totals.totalSessionDurationSec ?? observedTotalSec)
  );
  const untrackedGapSec = Math.max(0, totalSessionDurationSec - observedTotalSec);
  const unverifiedSec = unverifiedLoggedSec + untrackedGapSec;

  const trackingCoveragePct =
    totalSessionDurationSec > 0
      ? Math.max(0, Math.min(100, Math.round((verifiedObservedSec / totalSessionDurationSec) * 100)))
      : 0;

  let focusStatus: FocusStatus = 'verified';
  if (verifiedObservedSec <= 0) {
    focusStatus = unverifiedSec > 0 ? 'unverified' : 'insufficient_data';
  } else if (totalSessionDurationSec >= 60 && trackingCoveragePct < MIN_VERIFIED_COVERAGE_PCT) {
    focusStatus = 'insufficient_data';
  } else if (totalSessionDurationSec >= MIN_VERIFIED_SECONDS && verifiedObservedSec < MIN_VERIFIED_SECONDS) {
    focusStatus = 'insufficient_data';
  }

  let focusScore: number | null = null;
  let strictFocusScore: number | null = null;

  if (focusStatus === 'verified') {
    // Unverified logged intervals carry 0% focus credit in denominator so disabling companions cannot boost score
    const scoreDenom = Math.max(1, verifiedObservedSec + unverifiedLoggedSec);
    const weightedNumerator = verifiedProductiveSec + neutralSec * 0.7;
    focusScore = Math.max(0, Math.min(100, Math.round((weightedNumerator / scoreDenom) * 100)));
    strictFocusScore = Math.max(
      0,
      Math.min(100, Math.round((verifiedProductiveSec / scoreDenom) * 100))
    );
  }

  return {
    totalSessionDurationSec,
    verifiedProductiveSec,
    verifiedDistractedSec,
    verifiedIdleSec,
    neutralSec,
    unverifiedSec,
    unverifiedLoggedSec,
    untrackedGapSec,
    verifiedObservedSec,
    trackingCoveragePct,
    focusScore,
    strictFocusScore,
    focusStatus,
  };
}

/**
 * Returns focus percentage [0..100], or `null` when zero/insufficient verified activity exists.
 * Never returns 100% on zero recorded activity.
 */
export function computeSessionFocusScore(totals: {
  focusedSeconds: number;
  neutralSeconds: number;
  distractedSeconds: number;
  idleSeconds: number;
  unverifiedSeconds?: number;
  totalSessionDurationSec?: number;
}): number | null {
  return computeSessionFocusMetrics(totals).focusScore;
}

function resolveSingleCompanionState(
  hasPairedDevice: boolean,
  lastSeenAt: Date | string | null | undefined,
  connectedThresholdSec: number,
  nowMs: number
): CompanionConnectionState {
  if (!hasPairedDevice) return 'unpaired';
  if (!lastSeenAt) return 'disconnected';
  const ts = typeof lastSeenAt === 'string' ? new Date(lastSeenAt).getTime() : lastSeenAt.getTime();
  if (!Number.isFinite(ts)) return 'disconnected';
  const ageSec = Math.max(0, (nowMs - ts) / 1000);
  if (ageSec <= connectedThresholdSec) return 'connected';
  if (ageSec <= COMPANION_STALE_SEC) return 'stale';
  return 'disconnected';
}

export function computeCompanionIntegrity(input: {
  hasDesktopDevice: boolean;
  hasExtensionDevice: boolean;
  desktopLastSeenAt: Date | string | null | undefined;
  extensionLastSeenAt: Date | string | null | undefined;
  nowMs?: number;
}): CompanionIntegritySummary {
  const nowMs = input.nowMs ?? Date.now();
  const desktopState = resolveSingleCompanionState(
    input.hasDesktopDevice,
    input.desktopLastSeenAt,
    DESKTOP_HEARTBEAT_CONNECTED_SEC,
    nowMs
  );
  const extensionState = resolveSingleCompanionState(
    input.hasExtensionDevice,
    input.extensionLastSeenAt,
    EXTENSION_HEARTBEAT_CONNECTED_SEC,
    nowMs
  );

  const desktopConnected = desktopState === 'connected';
  const extensionConnected = extensionState === 'connected';

  if (desktopConnected && extensionConnected) {
    return {
      desktopConnected: true,
      extensionConnected: true,
      desktopState,
      extensionState,
      overallState: 'both_connected',
      partialDetail: null,
      label: 'Both connected',
    };
  }
  if (desktopConnected) {
    return {
      desktopConnected: true,
      extensionConnected: false,
      desktopState,
      extensionState,
      overallState: 'partial_tracking',
      partialDetail: 'desktop_only',
      label: 'Partial tracking',
    };
  }
  if (extensionConnected) {
    return {
      desktopConnected: false,
      extensionConnected: true,
      desktopState,
      extensionState,
      overallState: 'partial_tracking',
      partialDetail: 'extension_only',
      label: 'Partial tracking',
    };
  }

  return {
    desktopConnected: false,
    extensionConnected: false,
    desktopState,
    extensionState,
    overallState: 'tracking_unavailable',
    partialDetail: null,
    label: 'Tracking unavailable',
  };
}

export interface FocusScenarioComparison {
  scenario: string;
  productiveMin: number;
  neutralMin: number;
  distractedMin: number;
  idleMin: number;
  unverifiedMin: number;
  legacyWeightedFocusPct: number;
  currentIntegrityFocusPct: number | null;
  proposedStrictFocusPct: number | null;
  trackingCoveragePct: number;
  status: FocusStatus;
}

export function compareFocusScoringScenarios(): FocusScenarioComparison[] {
  const scenarios = [
    { scenario: '60m productive', p: 60, n: 0, d: 0, i: 0, u: 0 },
    { scenario: '60m unclassified browsing (ext ON)', p: 0, n: 60, d: 0, i: 0, u: 0 },
    { scenario: '60m browser (ext disabled)', p: 0, n: 0, d: 0, i: 0, u: 60 },
    { scenario: '30m productive + 30m neutral', p: 30, n: 30, d: 0, i: 0, u: 0 },
    { scenario: '30m productive + 30m distracted', p: 30, n: 0, d: 30, i: 0, u: 0 },
    { scenario: '60m all distracted', p: 0, n: 0, d: 60, i: 0, u: 0 },
    { scenario: '0m recorded activity', p: 0, n: 0, d: 0, i: 0, u: 0 },
  ];

  return scenarios.map((s) => {
    const total = s.p + s.n + s.d + s.i + s.u;
    const legacy =
      s.p + s.n + s.d + s.i <= 0
        ? 100
        : Math.round(((s.p + s.n * 0.7) / (s.p + s.n + s.d + s.i)) * 100);
    const metrics = computeSessionFocusMetrics({
      focusedSeconds: s.p * 60,
      neutralSeconds: s.n * 60,
      distractedSeconds: s.d * 60,
      idleSeconds: s.i * 60,
      unverifiedSeconds: s.u * 60,
      totalSessionDurationSec: total * 60,
    });
    return {
      scenario: s.scenario,
      productiveMin: s.p,
      neutralMin: s.n,
      distractedMin: s.d,
      idleMin: s.i,
      unverifiedMin: s.u,
      legacyWeightedFocusPct: legacy,
      currentIntegrityFocusPct: metrics.focusScore,
      proposedStrictFocusPct: metrics.strictFocusScore,
      trackingCoveragePct: metrics.trackingCoveragePct,
      status: metrics.focusStatus,
    };
  });
}
