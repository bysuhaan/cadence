// Event-driven low-load Chromium focus reporter (Chrome / Edge / Brave):
// - Collects ONLY hostname (never full URL paths/queries containing sensitive tokens)
// - Collects ONLY when an explicit task session is active
// - Uses MV3-compliant 0.5m (30s) periodic alarm without resetting schedule on wakeups
// - Never fabricates activity across delayed alarms or service-worker suspensions
importScripts('interval.js');

const { extractSafeHostname, buildNextTelemetryInterval } = self.CadenceExtensionLogic;

const EXTENSION_VERSION = '0.2.1';
const FLUSH_ALARM = 'cadence_flush';
const FLUSH_PERIOD_MINUTES = 0.5; // MV3 packed-extension minimum (30 seconds)
const MAX_QUEUED_BATCHES = 30;
const IDLE_THRESHOLD_SECS = 60;

async function ensureAlarmAndIdleConfig() {
  try {
    chrome.idle.setDetectionInterval(IDLE_THRESHOLD_SECS);
  } catch {
    // ignore if restricted
  }
  try {
    const existing = await chrome.alarms.get(FLUSH_ALARM);
    if (!existing || existing.periodInMinutes !== FLUSH_PERIOD_MINUTES) {
      await chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: FLUSH_PERIOD_MINUTES });
    }
  } catch {
    // ignore
  }
}

void ensureAlarmAndIdleConfig();
chrome.runtime.onInstalled.addListener(async (details) => {
  await ensureAlarmAndIdleConfig();
  if (details?.reason === 'install') {
    const cfg = await chrome.storage.local.get(['deviceToken']);
    if (!cfg?.deviceToken) {
      await updateBadge('PAIR', '#b64336');
      await chrome.storage.local.set({ firstInstallPending: true });
    }
  }
});
chrome.runtime.onStartup.addListener(() => void ensureAlarmAndIdleConfig());

async function detectBrowserAppName() {
  try {
    if (navigator.brave && (await navigator.brave.isBrave())) {
      return 'brave';
    }
  } catch {
    // ignore
  }
  const brands = navigator.userAgentData?.brands || [];
  const brandStr = brands.map((b) => b.brand.toLowerCase()).join(' ');
  const ua = (navigator.userAgent || '').toLowerCase();
  if (brandStr.includes('edge') || ua.includes('edg/')) return 'msedge';
  if (ua.includes('brave')) return 'brave';
  return 'chrome';
}

async function getConfig() {
  return chrome.storage.local.get([
    'deviceToken',
    'apiUrl',
    'userId',
    'deviceName',
    'offlineQueue',
    'lastSampleState',
    'statusSnapshot',
  ]);
}

async function clearTrackingOnUnauthorized() {
  await chrome.storage.local.set({
    lastSampleState: null,
    offlineQueue: [],
    statusSnapshot: {
      state: 'revoked',
      checkedAt: new Date().toISOString(),
    },
  });
  await updateBadge('PAIR', '#b64336');
}

async function flushQueue(apiUrl, deviceToken, queue) {
  const remaining = [];
  for (let i = 0; i < queue.length; i++) {
    const batch = queue[i];
    try {
      const res = await fetch(`${apiUrl}/api/telemetry/batch`, {
        method: 'POST',
        credentials: 'omit',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Token': deviceToken,
          'X-Companion-Version': EXTENSION_VERSION,
        },
        body: JSON.stringify(batch),
      });
      if (res.status === 401) {
        await clearTrackingOnUnauthorized();
        return { abortedUnauthorized: true, queue: [] };
      }
      if (!res.ok && res.status >= 500) {
        remaining.push(batch);
      }
      // 400 / 404 stale session batches are dropped cleanly
    } catch {
      remaining.push(batch);
    }
  }
  const bounded = remaining.slice(-MAX_QUEUED_BATCHES);
  await chrome.storage.local.set({ offlineQueue: bounded });
  return { abortedUnauthorized: false, queue: bounded };
}

async function updateBadge(stateText, color) {
  try {
    await chrome.action.setBadgeText({ text: stateText });
    await chrome.action.setBadgeBackgroundColor({ color });
  } catch {
    // ignore badge updates in restricted environments
  }
}

let inFlight = false;

async function recordCurrentTab() {
  if (inFlight) return null;
  inFlight = true;
  try {
    const {
      deviceToken,
      apiUrl,
      userId,
      offlineQueue = [],
      lastSampleState = null,
    } = await getConfig();

    if (!deviceToken || !apiUrl) {
      await updateBadge('', '#686b65');
      return { status: 'unpaired' };
    }

    let currentQueue = offlineQueue;
    if (currentQueue.length > 0) {
      const flushed = await flushQueue(apiUrl, deviceToken, currentQueue);
      if (flushed.abortedUnauthorized) {
        return { status: 'revoked' };
      }
      currentQueue = flushed.queue;
    }

    // Verify whether user currently has an explicitly started In Progress task
    const boardRes = await fetch(`${apiUrl}/api/board`, {
      credentials: 'omit',
      headers: {
        'X-Device-Token': deviceToken,
        'X-Companion-Version': EXTENSION_VERSION,
      },
    }).catch(() => null);

    if (!boardRes) {
      await updateBadge('OFF', '#b55e22');
      await chrome.storage.local.set({
        statusSnapshot: {
          state: 'offline',
          checkedAt: new Date().toISOString(),
        },
      });
      return { status: 'offline' };
    }

    if (boardRes.status === 401) {
      await clearTrackingOnUnauthorized();
      return { status: 'revoked' };
    }

    if (!boardRes.ok) return { status: 'error' };

    const board = await boardRes.json();
    const myCol = (board.columns || []).find((c) => c.member.id === userId);
    const activeTask = myCol?.inProgress?.[0];

    if (!activeTask?.activeSession?.id) {
      // Strictly zero collection outside active task sessions
      await chrome.storage.local.set({
        lastSampleState: null,
        statusSnapshot: {
          state: 'idle',
          taskTitle: null,
          checkedAt: new Date().toISOString(),
        },
      });
      await updateBadge('', '#276749');
      return { status: 'idle' };
    }

    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const audibleTabs = await chrome.tabs.query({ audible: true }).catch(() => []);
    const idleState = await chrome.idle.queryState(IDLE_THRESHOLD_SECS);
    const win = await chrome.windows.getLastFocused().catch(() => null);

    const browserHasFocus = Boolean(win?.focused);
    const activeDomain = extractSafeHostname(tab?.url);
    const audibleDomain =
      audibleTabs.length > 0 ? extractSafeHostname(audibleTabs[0]?.url) : null;

    const reportedDomain = browserHasFocus ? activeDomain : activeDomain || audibleDomain;
    const appName = await detectBrowserAppName();
    const nowMs = Date.now();
    const sessionId = activeTask.activeSession.id;
    const sessionStartedAtMs = new Date(activeTask.activeSession.startedAt).getTime();

    const intervalToSend = buildNextTelemetryInterval({
      lastSampleState,
      sessionId,
      sessionStartedAtMs,
      nowMs,
      appName,
      reportedDomain,
      browserHasFocus,
      idleState,
    });
    if (intervalToSend) {
      intervalToSend.browserAudibleDomain = audibleDomain;
    }

    await chrome.storage.local.set({
      lastSampleState: {
        sessionId,
        timestampMs: nowMs,
        domain: reportedDomain,
        browserHasFocus,
        idleState,
      },
    });

    if (intervalToSend) {
      const payload = {
        sessionId,
        source: 'extension',
        intervals: [intervalToSend],
      };

      try {
        const res = await fetch(`${apiUrl}/api/telemetry/batch`, {
          method: 'POST',
          credentials: 'omit',
          headers: {
            'Content-Type': 'application/json',
            'X-Device-Token': deviceToken,
            'X-Companion-Version': EXTENSION_VERSION,
          },
          body: JSON.stringify(payload),
        });
        if (res.status === 401) {
          await clearTrackingOnUnauthorized();
          return { status: 'revoked' };
        }
        if (res.status === 404) {
          await chrome.storage.local.set({ lastSampleState: null });
          await updateBadge('', '#276749');
          return { status: 'idle' };
        }
        if (!res.ok && res.status >= 500) {
          throw new Error('Server retry needed');
        }
        const result = await res.json().catch(() => null);
        await chrome.storage.local.set({
          statusSnapshot: {
            state: 'tracking',
            taskTitle: activeTask.title,
            domain: reportedDomain,
            focusScore: result?.focusScore ?? activeTask.activeSession.focusScore ?? null,
            focusStatus: result?.focusStatus ?? activeTask.activeSession.focusStatus ?? 'unverified',
            trackingCoveragePct:
              result?.trackingCoveragePct ?? activeTask.activeSession.trackingCoveragePct ?? 0,
            checkedAt: new Date().toISOString(),
          },
        });
      } catch {
        const nextQueue = [...currentQueue, payload].slice(-MAX_QUEUED_BATCHES);
        await chrome.storage.local.set({ offlineQueue: nextQueue });
      }
    } else {
      await chrome.storage.local.set({
        statusSnapshot: {
          state: 'tracking',
          taskTitle: activeTask.title,
          domain: reportedDomain,
          focusScore: activeTask.activeSession.focusScore ?? null,
          focusStatus: activeTask.activeSession.focusStatus ?? 'unverified',
          trackingCoveragePct: activeTask.activeSession.trackingCoveragePct ?? 0,
          checkedAt: new Date().toISOString(),
        },
      });
    }

    await updateBadge('ON', '#276749');
    return { status: 'tracking', taskTitle: activeTask.title, domain: reportedDomain };
  } finally {
    inFlight = false;
  }
}

chrome.tabs.onActivated.addListener(() => void recordCurrentTab());
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if ((tab.active && (changeInfo.url || changeInfo.status === 'complete')) || changeInfo.audible !== undefined) {
    void recordCurrentTab();
  }
});
chrome.tabs.onRemoved.addListener(() => void recordCurrentTab());
chrome.windows.onFocusChanged.addListener(() => void recordCurrentTab());
chrome.idle.onStateChanged.addListener(() => void recordCurrentTab());
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === FLUSH_ALARM) void recordCurrentTab();
});
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'CADENCE_SYNC_NOW') {
    recordCurrentTab().then(sendResponse, () => sendResponse({ status: 'offline' }));
    return true;
  }
  return false;
});
