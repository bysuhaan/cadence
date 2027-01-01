// Shared pure interval attribution & hostname sanitization helpers for Cadence Extension.
// Compatible with Chromium MV3 Service Worker importScripts() and Node test runner.
(function (root) {
  const MAX_TRUSTED_HEARTBEAT_GAP_MS = 45_000;
  const MIN_INTERVAL_MS = 1_500;
  const FRESH_ANCHOR_LOOKBACK_MS = 2_000;

  function extractSafeHostname(rawUrl) {
    if (!rawUrl || (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://'))) {
      return null;
    }
    try {
      return new URL(rawUrl).hostname.replace(/^www\./, '') || null;
    } catch {
      return null;
    }
  }

  /**
   * Builds a strictly non-overlapping telemetry interval using real elapsed timestamps.
   * Crucially: if the MV3 service worker was suspended or an alarm was delayed (>45s),
   * it NEVER retroactively fabricates activity across the unobserved sleep/suspension gap;
   * only the fresh 2s observation at wakeup is emitted, leaving the gap as unverified coverage.
   */
  function buildNextTelemetryInterval({
    lastSampleState,
    sessionId,
    sessionStartedAtMs,
    nowMs,
    appName,
    reportedDomain,
    browserHasFocus,
    idleState,
  }) {
    if (!Number.isFinite(nowMs) || !sessionId) return null;

    if (lastSampleState && lastSampleState.sessionId === sessionId) {
      const deltaMs = nowMs - lastSampleState.timestampMs;
      if (deltaMs < MIN_INTERVAL_MS) {
        return null;
      }

      if (deltaMs <= MAX_TRUSTED_HEARTBEAT_GAP_MS) {
        // Prompt event-driven or normal 30s MV3 alarm tick: attribute exact elapsed window
        const prevIdle = lastSampleState.idleState || 'active';
        const domain = lastSampleState.domain !== undefined ? lastSampleState.domain : reportedDomain;
        return {
          startedAt: new Date(lastSampleState.timestampMs).toISOString(),
          endedAt: new Date(nowMs).toISOString(),
          appName,
          domain,
          browserActiveDomain: domain,
          browserHasFocus: Boolean(lastSampleState.browserHasFocus),
          isIdle: prevIdle !== 'active',
          screenLocked: prevIdle === 'locked',
          inputEntropyScore: prevIdle === 'active' ? 0.65 : 0,
        };
      }

      // Alarm delayed / service worker suspended (>45s): DO NOT fabricate elapsed history!
      // Emit only a 2s live observation slice anchored to wakeup time (`nowMs`).
      const wakeupStartMs = Math.max(lastSampleState.timestampMs, nowMs - FRESH_ANCHOR_LOOKBACK_MS);
      if (nowMs <= wakeupStartMs) return null;
      return {
        startedAt: new Date(wakeupStartMs).toISOString(),
        endedAt: new Date(nowMs).toISOString(),
        appName,
        domain: reportedDomain,
        browserActiveDomain: reportedDomain,
        browserHasFocus: Boolean(browserHasFocus),
        isIdle: idleState !== 'active',
        screenLocked: idleState === 'locked',
        inputEntropyScore: idleState === 'active' ? 0.65 : 0,
      };
    }

    // First observation of this active session: at most 2s initial anchor (never backfill older gaps)
    const anchorBase = Number.isFinite(sessionStartedAtMs) ? sessionStartedAtMs : nowMs;
    const startMs = Math.max(anchorBase, nowMs - FRESH_ANCHOR_LOOKBACK_MS);
    if (nowMs <= startMs) return null;
    return {
      startedAt: new Date(startMs).toISOString(),
      endedAt: new Date(nowMs).toISOString(),
      appName,
      domain: reportedDomain,
      browserActiveDomain: reportedDomain,
      browserHasFocus: Boolean(browserHasFocus),
      isIdle: idleState !== 'active',
      screenLocked: idleState === 'locked',
      inputEntropyScore: idleState === 'active' ? 0.65 : 0,
    };
  }

  const exported = {
    MAX_TRUSTED_HEARTBEAT_GAP_MS,
    MIN_INTERVAL_MS,
    FRESH_ANCHOR_LOOKBACK_MS,
    extractSafeHostname,
    buildNextTelemetryInterval,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    root.CadenceExtensionLogic = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
