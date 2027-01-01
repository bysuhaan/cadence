import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TEMP_RETENTION_MS,
  compareVersions,
  extractPromptVariables,
  getExpiryBucket,
  getPrimaryActionForResourceType,
  isExecutableFilename,
  isSafeHttpUrl,
  renderPromptTemplate,
} from './marketplace.js';

describe('marketplace shared helpers', () => {
  it('extracts unique prompt variables and renders without mutating template', () => {
    const template = 'Build {{project_name}} for {{objective}}. Format: {{output_format}} ({{project_name}})';
    assert.deepEqual(extractPromptVariables(template), ['project_name', 'objective', 'output_format']);
    const rendered = renderPromptTemplate(
      template,
      { project_name: 'Cadence', objective: 'Track tasks' },
      [{ key: 'output_format', type: 'text', required: false, sensitive: false, defaultValue: 'JSON' }]
    );
    assert.equal(rendered, 'Build Cadence for Track tasks. Format: JSON (Cadence)');
    assert.ok(template.includes('{{project_name}}'));
  });

  it('classifies expiry buckets strictly around 168h, 48h, 24h, 1h, and 0', () => {
    const now = Date.parse('2026-12-19T12:00:00Z');
    assert.equal(getExpiryBucket(new Date(now + TEMP_RETENTION_MS), now).bucket, 'healthy');
    assert.equal(getExpiryBucket(new Date(now + 49 * 3_600_000), now).bucket, 'healthy');
    assert.equal(getExpiryBucket(new Date(now + 48 * 3_600_000), now).bucket, 'warning');
    assert.equal(getExpiryBucket(new Date(now + 24 * 3_600_000), now).bucket, 'warning');
    assert.equal(getExpiryBucket(new Date(now + 23 * 3_600_000), now).bucket, 'urgent');
    assert.equal(getExpiryBucket(new Date(now + 59 * 60_000), now).bucket, 'critical');
    assert.equal(getExpiryBucket(new Date(now), now).bucket, 'expired');
    assert.equal(getExpiryBucket(new Date(now - 1000), now).bucket, 'expired');
  });

  it('validates URLs, executable detection, versions, and primary actions', () => {
    assert.equal(isSafeHttpUrl('https://github.com/acme/repo'), true);
    assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
    assert.equal(isExecutableFilename('setup.exe'), true);
    assert.equal(isExecutableFilename('script.ps1'), true);
    assert.equal(isExecutableFilename('guide.md'), false);
    assert.ok(compareVersions('1.2.0', '1.1.9') > 0);
    assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
    assert.equal(getPrimaryActionForResourceType('prompt').action, 'copy_prompt');
    assert.equal(getPrimaryActionForResourceType('website').action, 'open_website');
    assert.equal(getPrimaryActionForResourceType('application').action, 'download');
    assert.equal(getPrimaryActionForResourceType('skill').action, 'view_install');
  });
});
