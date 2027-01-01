import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  extractSafeHostname,
  buildNextTelemetryInterval,
} = require('./interval.js');

describe('Chromium extension interval & privacy helpers', () => {
  it('strips URL paths, tokens, and query params down to hostname only', () => {
    assert.equal(
      extractSafeHostname('https://www.github.com/org/private-repo/pull/42?token=secret123#diff'),
      'github.com'
    );
    assert.equal(extractSafeHostname('chrome://extensions/'), null);
    assert.equal(extractSafeHostname('file:///C:/secret/doc.pdf'), null);
  });

  it('attributes exact elapsed interval on timely 30s MV3 alarm or tab switch', () => {
    const t0 = 1_700_000_000_000;
    const t1 = t0 + 30_000;
    const interval = buildNextTelemetryInterval({
      lastSampleState: {
        sessionId: 'sess-1',
        timestampMs: t0,
        domain: 'github.com',
        browserHasFocus: true,
        idleState: 'active',
      },
      sessionId: 'sess-1',
      sessionStartedAtMs: t0 - 5_000,
      nowMs: t1,
      appName: 'chrome',
      reportedDomain: 'youtube.com',
      browserHasFocus: true,
      idleState: 'active',
    });

    assert.equal(interval.startedAt, new Date(t0).toISOString());
    assert.equal(interval.endedAt, new Date(t1).toISOString());
    assert.equal(interval.domain, 'github.com'); // attributes [t0..t1] to prior domain
  });

  it('prevents delayed alarms or service-worker suspension (>45s) from fabricating prior activity', () => {
    const t0 = 1_700_000_000_000;
    const tDelayed = t0 + 300_000; // 5-minute sleep / suspension gap
    const interval = buildNextTelemetryInterval({
      lastSampleState: {
        sessionId: 'sess-1',
        timestampMs: t0,
        domain: 'github.com',
        browserHasFocus: true,
        idleState: 'active',
      },
      sessionId: 'sess-1',
      sessionStartedAtMs: t0 - 5_000,
      nowMs: tDelayed,
      appName: 'chrome',
      reportedDomain: 'youtube.com',
      browserHasFocus: true,
      idleState: 'active',
    });

    const spanMs = new Date(interval.endedAt).getTime() - new Date(interval.startedAt).getTime();
    assert.equal(spanMs, 2_000); // only fresh 2s observation at wakeup
    assert.equal(interval.domain, 'youtube.com'); // NOT fabricated 90s of github.com!
  });
});
