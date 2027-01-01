const apiInput = document.getElementById('apiUrl');
const codeInput = document.getElementById('code');
const statusEl = document.getElementById('status');
const pairBtn = document.getElementById('pairBtn');
const setupGuideBtn = document.getElementById('setupGuideBtn');
const troubleshootBtn = document.getElementById('troubleshootBtn');
const syncBtn = document.getElementById('syncBtn');
const unpairBtn = document.getElementById('unpairBtn');
const pairSection = document.getElementById('pairSection');
const pairedSection = document.getElementById('pairedSection');
const sessionMetaEl = document.getElementById('sessionMeta');
const connPill = document.getElementById('connPill');
const connText = document.getElementById('connText');
const subtitleEl = document.getElementById('subtitle');

const DEFAULT_API_URL = 'http://localhost:4000';
const EXTENSION_VERSION = '0.2.1';

function detectLabel() {
  const ua = (navigator.userAgent || '').toLowerCase();
  if (ua.includes('edg/')) return 'Edge Extension';
  if (navigator.brave) return 'Brave Extension';
  return 'Chrome Extension';
}

function normalizeApiUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function renderState(res) {
  const effectiveApiUrl = res.apiUrl || DEFAULT_API_URL;
  apiInput.value = effectiveApiUrl;
  if (!res.deviceToken && res.draftCode) {
    codeInput.value = res.draftCode;
  }
  const paired = Boolean(res.deviceToken && res.apiUrl);
  pairSection.classList.toggle('hidden', paired);
  pairedSection.classList.toggle('hidden', !paired);

  if (!paired) {
    connText.textContent = 'Setup needed';
    connPill.style.color = 'var(--red)';
    subtitleEl.textContent = 'Connect to Cadence using a 6-character code from your onboarding or Settings.';
    return;
  }

  subtitleEl.textContent = `${res.deviceName || 'Browser Companion'} paired · shares active and audible hostnames, focus and idle intervals during tasks.`;
  const snap = res.statusSnapshot;
  if (snap?.state === 'tracking') {
    connText.textContent = 'Tracking';
    connPill.style.color = 'var(--green)';
    const focusLine =
      snap.focusScore !== null && snap.focusScore !== undefined
        ? `${snap.focusScore}% verified focus`
        : snap.focusStatus === 'insufficient_data'
          ? 'Gathering data'
          : 'Unverified';
    sessionMetaEl.textContent = `Task: ${snap.taskTitle || 'Active'}\nDomain: ${snap.domain || 'Browser'}\nFocus: ${focusLine}`;
    sessionMetaEl.style.whiteSpace = 'pre-line';
  } else if (snap?.state === 'revoked') {
    connText.textContent = 'Revoked';
    connPill.style.color = 'var(--red)';
    sessionMetaEl.textContent = 'Device token was revoked. Unpair and enter a new pairing code.';
  } else if (snap?.state === 'offline') {
    connText.textContent = 'Offline';
    connPill.style.color = 'var(--amber)';
    sessionMetaEl.textContent = `Cannot reach ${res.apiUrl}. Retrying automatically.`;
  } else {
    connText.textContent = 'Connected';
    connPill.style.color = 'var(--green)';
    sessionMetaEl.textContent = 'Connected · Idle (Start a task in Cadence to track active domains).';
  }
}

const storedFields = ['apiUrl', 'draftCode', 'deviceToken', 'deviceName', 'statusSnapshot'];

async function refresh() {
  const result = await chrome.runtime.sendMessage({ type: 'CADENCE_SYNC_NOW' });
  renderState(await chrome.storage.local.get(storedFields));
  if (!result || ['offline', 'revoked', 'error'].includes(result.status)) {
    throw new Error(result?.status === 'revoked'
      ? 'Device credentials were revoked. Disconnect and pair again.'
      : 'Could not sync with Cadence. Check the server and retry.');
  }
}

async function withFeedback(button, pending, action) {
  if (button.disabled) return;
  button.disabled = true;
  statusEl.textContent = pending;
  try { statusEl.textContent = await action(); }
  catch (error) { statusEl.textContent = error.message || 'Cadence could not complete the request. Retry.'; }
  finally { button.disabled = false; }
}

chrome.storage.local.get(storedFields).then(renderState).catch(() => {
  apiInput.value = DEFAULT_API_URL;
  statusEl.textContent = 'Could not read companion settings.';
});

apiInput.addEventListener('input', () => {
  const val = normalizeApiUrl(apiInput.value);
  if (val) {
    void chrome.storage.local.set({ apiUrl: val });
  } else {
    void chrome.storage.local.remove(['apiUrl']);
  }
});

codeInput.addEventListener('input', () => {
  const val = codeInput.value.trim().toUpperCase();
  if (val) {
    void chrome.storage.local.set({ draftCode: val });
  } else {
    void chrome.storage.local.remove(['draftCode']);
  }
});

pairBtn.addEventListener('click', () => void withFeedback(pairBtn, 'Pairing…', async () => {
  const apiUrl = normalizeApiUrl(apiInput.value) || DEFAULT_API_URL;
  const code = codeInput.value.trim().toUpperCase();
  if (!document.getElementById('agree').checked) throw new Error('Review the activity sharing notice first.');
  let server;
  try { server = new URL(apiUrl); } catch { throw new Error('Enter a valid Cadence server URL.'); }
  if (!['http://localhost:4000', 'http://127.0.0.1:4000'].includes(apiUrl)) throw new Error('Use the local Cadence API on port 4000.');
  if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error('Enter the six-character code from Settings.');
  const response = await fetch(apiUrl + '/api/auth/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Companion-Version': EXTENSION_VERSION },
    body: JSON.stringify({ code, deviceType: 'extension', deviceName: detectLabel() }),
  }).catch(() => { throw new Error('Could not reach Cadence. Check the server URL and retry.'); });
  if (!response.ok) throw new Error(response.status === 400
    ? 'Use a fresh pairing code generated for Chromium.'
    : 'Cadence could not pair this device. Please retry.');
  const data = await response.json();
  await chrome.storage.local.set({
    apiUrl,
    deviceToken: data.deviceToken,
    deviceName: data.device.deviceName,
    userId: data.userId,
    lastSampleState: null,
    statusSnapshot: { state: 'idle', checkedAt: new Date().toISOString() },
  });
  await chrome.storage.local.remove(['draftCode']);
  document.getElementById('agree').checked = false;
  codeInput.value = '';
  renderState(await chrome.storage.local.get(storedFields));
  await refresh();
  await chrome.storage.local.set({ firstInstallPending: false });
  await chrome.action.setBadgeText({ text: '' });
  return 'Paired and synced.';
}));

if (setupGuideBtn) {
  setupGuideBtn.addEventListener('click', () => {
    const apiBase = normalizeApiUrl(apiInput.value) || DEFAULT_API_URL;
    const webBase = apiBase.includes(':4000') ? apiBase.replace(':4000', ':3000') : apiBase;
    chrome.tabs.create({ url: `${webBase}/onboarding?step=extension` });
  });
}

if (troubleshootBtn) {
  troubleshootBtn.addEventListener('click', () => {
    statusEl.textContent = 'Ensure the server URL matches Cadence Settings, generate a fresh 6-character code for Chromium, and click Connect.';
  });
}

syncBtn.addEventListener('click', () => void withFeedback(syncBtn, 'Syncing…', async () => {
  await refresh();
  return 'Synced at ' + new Date().toLocaleTimeString();
}));

unpairBtn.addEventListener('click', () => void withFeedback(unpairBtn, 'Disconnecting…', async () => {
  const { apiUrl, deviceToken } = await chrome.storage.local.get(['apiUrl', 'deviceToken']);
  if (apiUrl && deviceToken) {
    const response = await fetch(apiUrl + '/api/auth/device', {
      method: 'DELETE',
      headers: { 'X-Device-Token': deviceToken },
    }).catch(() => { throw new Error('Could not reach Cadence. Reconnect and retry disconnecting.'); });
    if (!response.ok && response.status !== 401) throw new Error('Cadence could not disconnect this device. Please retry.');
  }
  await chrome.storage.local.remove(['deviceToken', 'deviceName', 'userId', 'lastSampleState', 'statusSnapshot', 'offlineQueue']);
  renderState({ apiUrl });
  await chrome.action.setBadgeText({ text: '' });
  return 'Companion disconnected.';
}));
