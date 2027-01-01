import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyInterval,
  compareFocusScoringScenarios,
  computeCompanionIntegrity,
  computeSessionFocusMetrics,
  computeSessionFocusScore,
  getBrowserFamily,
  getCoverageConfidenceBand,
  resolveNonOverlappingDurations,
} from './focus.js';

const defaultRules = [
  { pattern: 'code.exe', matchType: 'app' as const, category: 'productive' as const },
  { pattern: 'figma', matchType: 'app' as const, category: 'productive' as const },
  { pattern: 'github.com', matchType: 'domain' as const, category: 'productive' as const },
  { pattern: 'youtube.com', matchType: 'domain' as const, category: 'distracting' as const },
  { pattern: 'reddit.com', matchType: 'domain' as const, category: 'distracting' as const },
  { pattern: 'slack', matchType: 'app' as const, category: 'neutral' as const },
];

describe('classifyInterval', () => {
  it('treats background YouTube while coding in VS Code as productive background audio', () => {
    const res = classifyInterval(
      { appName: 'Code.exe', isIdle: false, inputEntropyScore: 0.72, durationSec: 60 },
      { activeDomain: 'youtube.com', browserHasFocus: false },
      defaultRules,
      []
    );
    assert.equal(res.verdict, 'productive');
    assert.equal(res.isBackgroundAudio, true);
    assert.equal(res.anomaly, 'none');
  });

  it('flags foreground YouTube in Chrome as distracting when no task override exists', () => {
    const res = classifyInterval(
      { appName: 'chrome.exe', isIdle: false, inputEntropyScore: 0.5, durationSec: 60 },
      { activeDomain: 'www.youtube.com', browserHasFocus: true },
      defaultRules,
      []
    );
    assert.equal(res.verdict, 'distracting');
    assert.equal(res.resolvedDomain, 'youtube.com');
  });

  it('allows transparent task work override on a specific domain', () => {
    const res = classifyInterval(
      { appName: 'chrome.exe', isIdle: false, inputEntropyScore: 0.5, durationSec: 60 },
      { activeDomain: 'youtube.com', browserHasFocus: true },
      defaultRules,
      [{ domainOrUrl: 'https://youtube.com/watch?v=123' }]
    );
    assert.equal(res.verdict, 'productive');
  });

  it('classifies foreground browser without extension evidence as unverified (never neutral)', () => {
    const res = classifyInterval(
      { appName: 'chrome.exe', windowTitle: 'YouTube - Google Chrome', isIdle: false, inputEntropyScore: 0.7, durationSec: 20 },
      null,
      defaultRules,
      [],
      { source: 'tray', extensionConnected: false }
    );
    assert.equal(res.verdict, 'unverified');
    assert.equal(res.anomaly, 'extension_missing');
    assert.equal(res.resolvedDomain, null);
  });

  it('classifies extension-only unfocused browser intervals as unverified when desktop tray is missing', () => {
    const res = classifyInterval(
      { appName: 'chrome', isIdle: false, inputEntropyScore: 0.65, durationSec: 25 },
      { activeDomain: 'github.com', browserHasFocus: false },
      defaultRules,
      [],
      { source: 'extension', trayActive: false }
    );
    assert.equal(res.verdict, 'unverified');
    assert.equal(res.anomaly, 'desktop_missing');
  });

  it('catches 20s low-entropy jiggler batches as idle with anomaly flag while keeping confirmed OS idle distinct', () => {
    const jiggler = classifyInterval(
      { appName: 'Code.exe', isIdle: false, inputEntropyScore: 0.08, durationSec: 20 },
      null,
      defaultRules,
      []
    );
    assert.equal(jiggler.verdict, 'idle');
    assert.equal(jiggler.anomaly, 'low_entropy_jiggler');

    const realIdle = classifyInterval(
      { appName: 'Idle', isIdle: true, inputEntropyScore: 0, durationSec: 60 },
      null,
      defaultRules,
      []
    );
    assert.equal(realIdle.verdict, 'idle');
    assert.equal(realIdle.anomaly, 'none');
  });
});

describe('computeSessionFocusScore & computeSessionFocusMetrics', () => {
  it('returns null (unverified/insufficient_data) when zero verified activity is recorded', () => {
    assert.equal(
      computeSessionFocusScore({
        focusedSeconds: 0,
        neutralSeconds: 0,
        distractedSeconds: 0,
        idleSeconds: 0,
      }),
      null
    );
    const onlyUnverified = computeSessionFocusMetrics({
      focusedSeconds: 0,
      neutralSeconds: 0,
      distractedSeconds: 0,
      idleSeconds: 0,
      unverifiedSeconds: 1800,
      totalSessionDurationSec: 1800,
    });
    assert.equal(onlyUnverified.focusScore, null);
    assert.equal(onlyUnverified.focusStatus, 'unverified');
    assert.equal(onlyUnverified.trackingCoveragePct, 0);
  });

  it('distinguishes verified zero focus (0%) from unverified focus (null)', () => {
    const allDistracted = computeSessionFocusMetrics({
      focusedSeconds: 0,
      neutralSeconds: 0,
      distractedSeconds: 1800,
      idleSeconds: 0,
      totalSessionDurationSec: 1800,
    });
    assert.equal(allDistracted.focusScore, 0);
    assert.equal(allDistracted.focusStatus, 'verified');
    assert.equal(allDistracted.trackingCoveragePct, 100);
  });

  it('prevents partial tiny tracking bursts over a long session from claiming 100% focus', () => {
    const metrics = computeSessionFocusMetrics({
      focusedSeconds: 15,
      neutralSeconds: 0,
      distractedSeconds: 0,
      idleSeconds: 0,
      totalSessionDurationSec: 1800,
    });
    assert.equal(metrics.trackingCoveragePct, 1);
    assert.equal(metrics.focusStatus, 'insufficient_data');
    assert.equal(metrics.focusScore, null);
  });

  it('prevents overlapping multi-source intervals from inflating duration or coverage', () => {
    const merged = resolveNonOverlappingDurations([
      { startedAtMs: 0, endedAtMs: 60_000, category: 'productive', priority: 2 },
      { startedAtMs: 30_000, endedAtMs: 60_000, category: 'productive', priority: 1 },
      { startedAtMs: 60_000, endedAtMs: 90_000, category: 'unverified', priority: 1 },
    ]);
    assert.equal(merged.focusedSeconds, 60);
    assert.equal(merged.unverifiedSeconds, 30);

    const metrics = computeSessionFocusMetrics({
      ...merged,
      totalSessionDurationSec: 90,
    });
    assert.equal(metrics.trackingCoveragePct, 67);
    assert.equal(metrics.focusScore, 67); // 60 / (60 + 30) -> disabling extension reduces score!
  });

  it('scores pure productive time as 100 and penalizes distracted time', () => {
    assert.equal(
      computeSessionFocusScore({ focusedSeconds: 1800, neutralSeconds: 0, distractedSeconds: 0, idleSeconds: 0 }),
      100
    );
    assert.equal(
      computeSessionFocusScore({ focusedSeconds: 900, neutralSeconds: 0, distractedSeconds: 900, idleSeconds: 0 }),
      50
    );
  });

  it('demonstrates consequences of 70% neutral credit across realistic scenarios', () => {
    const rows = compareFocusScoringScenarios();
    const unclassified = rows.find((r) => r.scenario.includes('unclassified browsing'));
    assert.equal(unclassified?.legacyWeightedFocusPct, 70);
    assert.equal(unclassified?.proposedStrictFocusPct, 0);
  });

  it('reconciles Live Acceptance Run 1 exactly (35% focus, 20% strict, 58% coverage) and exposes disconnect-gap behavior', () => {
    const run1 = computeSessionFocusMetrics({
      focusedSeconds: 51,
      neutralSeconds: 56,
      distractedSeconds: 59,
      idleSeconds: 0,
      unverifiedSeconds: 91,
      totalSessionDurationSec: 285,
    });
    assert.equal(run1.verifiedObservedSec, 166);
    assert.equal(run1.unverifiedLoggedSec, 91);
    assert.equal(run1.untrackedGapSec, 28);
    assert.equal(run1.unverifiedSec, 119);
    assert.equal(run1.trackingCoveragePct, 58);
    assert.equal(run1.focusStatus, 'verified');
    // Denominator = verifiedObservedSec (166) + unverifiedLoggedSec (91) = 257 (excludes 28s untrackedGapSec)
    // focusScore = round((51 + 56 * 0.7) / 257 * 100) = round(90.2 / 257 * 100) = round(35.097) = 35
    // strictFocusScore = round(51 / 257 * 100) = round(19.844) = 20
    assert.equal(run1.focusScore, 35);
    assert.equal(run1.strictFocusScore, 20);

    // Disabling ONLY extension while desktop runs logs unverifiedLoggedSec -> lowers score from 54% to 35%
    const extOnOnly = computeSessionFocusMetrics({
      focusedSeconds: 51,
      neutralSeconds: 56,
      distractedSeconds: 59,
      idleSeconds: 0,
      unverifiedSeconds: 0,
      totalSessionDurationSec: 166,
    });
    assert.equal(extOnOnly.focusScore, 54);
    assert.ok((run1.focusScore ?? 0) < (extOnOnly.focusScore ?? 0));

    // Killing BOTH companions after 25% pure coding creates untrackedGapSec excluded from scoreDenom -> retains 100% (documented exploit!)
    const bothKilled = computeSessionFocusMetrics({
      focusedSeconds: 150,
      neutralSeconds: 0,
      distractedSeconds: 0,
      idleSeconds: 0,
      unverifiedSeconds: 0,
      totalSessionDurationSec: 600,
    });
    assert.equal(bothKilled.trackingCoveragePct, 25);
    assert.equal(bothKilled.focusStatus, 'verified');
    assert.equal(bothKilled.focusScore, 100);
  });

  it('classifies tracking coverage confidence bands across 0%..100%', () => {
    const cases: Array<[number, string, boolean]> = [
      [0, 'insufficient_data', false],
      [10, 'insufficient_data', false],
      [20, 'low_confidence', false],
      [40, 'low_confidence', false],
      [50, 'partially_tracked', true],
      [75, 'mostly_tracked', true],
      [90, 'fully_tracked', true],
      [100, 'fully_tracked', true],
    ];
    for (const [pct, expectedBand, expectedEligible] of cases) {
      const res = getCoverageConfidenceBand(pct, pct > 0 ? Math.max(10, pct * 6) : 0);
      assert.equal(res.band, expectedBand, `coverage=${pct}%`);
      assert.equal(res.leaderboardEligible, expectedEligible, `eligible=${pct}%`);
    }
  });

  it('maps Chromium browser executables to distinct families for strict attribution', () => {
    assert.equal(getBrowserFamily('msedge.exe'), 'msedge');
    assert.equal(getBrowserFamily('msedge'), 'msedge');
    assert.equal(getBrowserFamily('brave.exe'), 'brave');
    assert.equal(getBrowserFamily('chrome.exe'), 'chrome');
    assert.equal(getBrowserFamily('Code.exe'), null);
  });
});

describe('computeCompanionIntegrity', () => {
  const nowMs = 1_700_000_000_000;

  it('detects both connected, desktop-only partial, extension-only partial, and unavailable independently', () => {
    const both = computeCompanionIntegrity({
      hasDesktopDevice: true,
      hasExtensionDevice: true,
      desktopLastSeenAt: new Date(nowMs - 10_000),
      extensionLastSeenAt: new Date(nowMs - 20_000),
      nowMs,
    });
    assert.equal(both.overallState, 'both_connected');
    assert.equal(both.desktopConnected, true);
    assert.equal(both.extensionConnected, true);

    const desktopOnly = computeCompanionIntegrity({
      hasDesktopDevice: true,
      hasExtensionDevice: true,
      desktopLastSeenAt: new Date(nowMs - 10_000),
      extensionLastSeenAt: new Date(nowMs - 180_000),
      nowMs,
    });
    assert.equal(desktopOnly.overallState, 'partial_tracking');
    assert.equal(desktopOnly.partialDetail, 'desktop_only');

    const extOnly = computeCompanionIntegrity({
      hasDesktopDevice: true,
      hasExtensionDevice: true,
      desktopLastSeenAt: new Date(nowMs - 180_000),
      extensionLastSeenAt: new Date(nowMs - 10_000),
      nowMs,
    });
    assert.equal(extOnly.overallState, 'partial_tracking');
    assert.equal(extOnly.partialDetail, 'extension_only');

    const none = computeCompanionIntegrity({
      hasDesktopDevice: false,
      hasExtensionDevice: false,
      desktopLastSeenAt: null,
      extensionLastSeenAt: null,
      nowMs,
    });
    assert.equal(none.overallState, 'tracking_unavailable');
  });
});
