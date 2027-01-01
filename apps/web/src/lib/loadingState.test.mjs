import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getRouteOrder,
  getTransitionDirection,
  getRouteDomain,
  resolveLoadingMode,
  shouldPrefetchRoute,
} from './loadingState.mjs';

test('directional navigation ordering follows My Day -> My Tasks -> Team -> Marketplace -> Files/Reports -> Insights', () => {
  assert.equal(getRouteOrder('/my-day'), 0);
  assert.equal(getRouteOrder('/today'), 0);
  assert.equal(getRouteOrder('/prototype'), 0);
  assert.equal(getRouteOrder('/tasks'), 1);
  assert.equal(getRouteOrder('/upcoming'), 1);
  assert.equal(getRouteOrder('/team'), 2);
  assert.equal(getRouteOrder('/marketplace'), 3);
  assert.equal(getRouteOrder('/files'), 4);
  assert.equal(getRouteOrder('/reports'), 4);
  assert.equal(getRouteOrder('/insights'), 5);

  assert.equal(getTransitionDirection('/my-day', '/tasks'), 1);
  assert.equal(getTransitionDirection('/tasks', '/team'), 1);
  assert.equal(getTransitionDirection('/team', '/marketplace'), 1);
  assert.equal(getTransitionDirection('/marketplace', '/files'), 1);
  assert.equal(getTransitionDirection('/team', '/insights'), 1);
  assert.equal(getTransitionDirection('/insights', '/my-day'), -1);
  assert.equal(getTransitionDirection('/reports', '/tasks'), -1);
});

test('Scenario A/B/C state resolver never leaves stuck skeletons on error and preserves cached content', () => {
  // Scenario A: cached content available even while refreshing -> keep showing content
  assert.equal(
    resolveLoadingMode({ isLoading: true, hasData: true, error: null }),
    'content'
  );
  // Scenario B: initial loading with no cache -> skeleton boundary
  assert.equal(
    resolveLoadingMode({ isLoading: true, hasData: false, error: null }),
    'loading'
  );
  // Scenario C: failure with no cache -> clear skeleton immediately to error + retry
  assert.equal(
    resolveLoadingMode({ isLoading: false, hasData: false, error: 'HTTP 500' }),
    'error'
  );
  assert.equal(
    resolveLoadingMode({ isLoading: true, hasData: false, error: 'Network dropped' }),
    'error'
  );
  // Partial failure when cached data already exists -> stay on content (with stale banner)
  assert.equal(
    resolveLoadingMode({ isLoading: false, hasData: true, error: 'Offline' }),
    'content'
  );
});

test('hover/focus route prefetching obeys auth, offline, saveData, inflight, and TTL rules', () => {
  const now = 100_000;
  assert.equal(getRouteDomain('/reports'), 'reports');
  assert.equal(getRouteDomain('/settings'), null);

  assert.equal(
    shouldPrefetchRoute({
      isPrototype: false,
      backendStatus: 'live',
      online: true,
      saveData: false,
      domainStatus: 'ready',
      lastFetchedAt: now - 20_000,
      now,
    }),
    true
  );

  // Blocked when Save-Data is active
  assert.equal(
    shouldPrefetchRoute({
      isPrototype: false,
      backendStatus: 'live',
      online: true,
      saveData: true,
      domainStatus: 'idle',
      now,
    }),
    false
  );

  // Blocked when offline or unauthenticated
  assert.equal(
    shouldPrefetchRoute({
      isPrototype: false,
      backendStatus: 'offline',
      online: true,
      saveData: false,
      now,
    }),
    false
  );
  assert.equal(
    shouldPrefetchRoute({
      isPrototype: false,
      backendStatus: 'live',
      online: false,
      saveData: false,
      now,
    }),
    false
  );

  // Deduplicated within fresh TTL window or already loading
  assert.equal(
    shouldPrefetchRoute({
      isPrototype: false,
      backendStatus: 'live',
      online: true,
      saveData: false,
      domainStatus: 'loading',
      now,
    }),
    false
  );
  assert.equal(
    shouldPrefetchRoute({
      isPrototype: false,
      backendStatus: 'live',
      online: true,
      saveData: false,
      domainStatus: 'ready',
      lastFetchedAt: now - 4_000,
      now,
    }),
    false
  );
});
