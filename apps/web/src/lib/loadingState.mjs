/** @typedef {'content' | 'loading' | 'error'} LoadingMode */

export const ROUTE_PREFETCH_TTL_MS = 15_000;

/**
 * Navigation order for directional X transitions:
 * My Day (0) -> My Tasks (1) -> Team (2) -> Reports (3) -> Insights (4)
 * @param {string | null | undefined} path
 * @returns {number}
 */
export function getRouteOrder(path) {
  if (!path || path === '/' || path === '/my-day' || path === '/today' || path === '/prototype') {
    return 0;
  }
  if (path.startsWith('/tasks') || path.startsWith('/upcoming')) return 1;
  if (path.startsWith('/team')) return 2;
  if (path.startsWith('/marketplace')) return 3;
  if (path.startsWith('/files') || path.startsWith('/reports')) return 4;
  if (path.startsWith('/insights')) return 5;
  return 6;
}

/**
 * @param {string | null | undefined} fromPath
 * @param {string | null | undefined} toPath
 * @returns {1 | -1}
 */
export function getTransitionDirection(fromPath, toPath) {
  return getRouteOrder(toPath) >= getRouteOrder(fromPath) ? 1 : -1;
}

/**
 * Maps a pathname to a WorkspaceProvider cache domain.
 * @param {string} href
 * @returns {'board' | 'reports' | 'insights' | 'upcoming' | null}
 */
export function getRouteDomain(href) {
  if (href === '/my-day' || href === '/today' || href === '/team') return 'board';
  if (href === '/tasks' || href === '/upcoming') return 'upcoming';
  if (href === '/marketplace' || href.startsWith('/marketplace/')) return null;
  if (href === '/files' || href === '/reports') return 'reports';
  if (href === '/insights') return 'insights';
  return null;
}

/**
 * Resolves Scenario A / B / C display mode deterministically:
 * - Never keep a permanent skeleton on error without cached data
 * - Never suppress cached data once available
 * @param {{ isLoading: boolean; hasData: boolean; error?: string | null }} state
 * @returns {LoadingMode}
 */
export function resolveLoadingMode({ isLoading, hasData, error }) {
  if (error && !hasData) return 'error';
  if (!hasData && isLoading) return 'loading';
  return 'content';
}

/**
 * Respects prototype/offline/Save-Data/TTL constraints before prefetching.
 * @param {{
 *   isPrototype: boolean;
 *   backendStatus: 'live' | 'syncing' | 'offline';
 *   online: boolean;
 *   saveData: boolean;
 *   domainStatus?: 'idle' | 'loading' | 'ready' | 'error';
 *   lastFetchedAt?: number | null;
 *   now?: number;
 *   ttlMs?: number;
 * }} opts
 * @returns {boolean}
 */
export function shouldPrefetchRoute({
  isPrototype,
  backendStatus,
  online,
  saveData,
  domainStatus,
  lastFetchedAt = null,
  now = Date.now(),
  ttlMs = ROUTE_PREFETCH_TTL_MS,
}) {
  if (isPrototype || backendStatus !== 'live') return false;
  if (!online || saveData) return false;
  if (domainStatus === 'loading') return false;
  if (lastFetchedAt && now - lastFetchedAt < ttlMs) return false;
  return true;
}
