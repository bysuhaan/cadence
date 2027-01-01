'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutGroup, motion, useAnimate, useReducedMotion } from 'motion/react';
import {
  BarChart3,
  Bell,
  CheckSquare,
  Command,
  FolderOpen,
  Focus,
  Moon,
  Settings,
  Store,
  Sun,
  Sunrise,
  Users,
} from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import {
  getRouteOrder,
  getTransitionDirection,
} from '@/lib/loadingState.mjs';
import {
  LOADING_MOTION,
  NAV_PILL_SPRING,
  PAGE_TRANSITION_EASING,
} from '@/styles/motion';
import { useMotionIntensity, useTheme } from './ThemeProvider';
import { useWorkspace } from './WorkspaceProvider';
import { AtmosphericCanvas } from '@/components/landscape/AtmosphericCanvas';
import { OriginAwareDrawer, type OriginRect } from '@/components/motion/OriginAwareDrawer';
import {
  ElasticNavigationPill,
  PhysicalToggle,
} from '@/components/motion/PhysicsPrimitives';
import { NotificationStack } from '@/components/notifications/NotificationStack';
import { CommandPalette } from './CommandPalette';
import { DeviceHealthPopover } from '@/components/settings/DeviceHealthPopover';
import { TrackingAvatar } from '@/components/tracking/TrackingAvatar';
import { CompanionSetupModal } from '@/components/tracking/CompanionSetupModal';
import { StartupConnectionChecker } from '@/components/tracking/StartupConnectionChecker';

const PRIMARY_NAV = [
  { href: '/my-day', label: 'My Day', icon: Sunrise },
  { href: '/tasks', label: 'My Tasks', icon: CheckSquare },
  { href: '/team', label: 'Team', icon: Users },
  { href: '/marketplace', label: 'Marketplace', icon: Store },
  { href: '/files', label: 'Files', icon: FolderOpen },
  { href: '/insights', label: 'Leaderboard', icon: BarChart3 },
];

// PRIMARY_NAV stays aligned with getRouteOrder() in @/lib/loadingState.mjs

export function PersistentAppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const osReducedMotion = useReducedMotion();
  const { intensity, configuredIntensity, setIntensity, isReduced: intensityReduced } =
    useMotionIntensity();
  const reducedMotion = Boolean(osReducedMotion) || intensityReduced;
  const { theme, toggleTheme, reducedTransparency, setReducedTransparency } = useTheme();
  const {
    syncStatus,
    connectionMode,
    currentUserId,
    currentUserName,
    members,
    board,
    prototypeBoard,
    inbox,
    toasts,
    dismissToast,
    pushToast,
    markNotificationRead,
    approveReschedule,
    sharedFocusSessions,
    refreshSharedFocus,
    refreshLiveBoard,
    logoutSession,
    boardHandlers,
    navExitHandlerRef,
    prefetchRouteData,
    setupModalOpen,
    setSetupModalOpen,
    applyTrackingStatuses,
  } = useWorkspace();

  const [focusNoticeBusy, setFocusNoticeBusy] = useState<string | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [bellRect, setBellRect] = useState<OriginRect | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [profileRect, setProfileRect] = useState<OriginRect | null>(null);

  function openFocusRoom(id: string) {
    setInboxOpen(false);
    if (pathname === '/today' || pathname === '/my-day') {
      window.dispatchEvent(new CustomEvent('cadence:focus-room', { detail: id }));
    } else {
      router.push('/today?open=focus-together&room=' + id);
    }
  }

  // Single coordinated directional route content animator (persistent shell never remounts)
  const [contentScope, animateContent] = useAnimate();
  const isFirstRouteRef = useRef(true);
  const prevPathnameRef = useRef(pathname);
  const navDirectionRef = useRef<1 | -1>(1);
  const activeAnimationRef = useRef<{ stop?: () => void } | null>(null);
  const hoverPrefetchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  const scheduleRoutePrefetch = useCallback(
    (href: string) => {
      if (hoverPrefetchTimerRef.current) {
        window.clearTimeout(hoverPrefetchTimerRef.current);
      }
      hoverPrefetchTimerRef.current = window.setTimeout(() => {
        router.prefetch(href);
        prefetchRouteData(href);
      }, LOADING_MOTION.hoverPrefetchMs);
    },
    [router, prefetchRouteData]
  );

  const cancelScheduledPrefetch = useCallback(() => {
    if (hoverPrefetchTimerRef.current) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, []);

  const triggerRouteExit = useCallback(
    (targetHref: string) => {
      cancelScheduledPrefetch();
      const isSamePrimary =
        pathname === targetHref ||
        (targetHref === '/today' && pathname === '/prototype');
      if (isSamePrimary) return;

      const direction = getTransitionDirection(pathname, targetHref);
      navDirectionRef.current = direction;

      if (reducedMotion || !contentScope.current) return;

      activeAnimationRef.current?.stop?.();
      activeAnimationRef.current = animateContent(
        contentScope.current,
        { opacity: 0.2, x: -8 * direction },
        {
          duration: LOADING_MOTION.pageExitMs / 1000,
          ease: PAGE_TRANSITION_EASING.exit,
        }
      );
    },
    [pathname, reducedMotion, contentScope, animateContent, cancelScheduledPrefetch]
  );

  useEffect(() => {
    navExitHandlerRef.current = triggerRouteExit;
    return () => {
      navExitHandlerRef.current = null;
      cancelScheduledPrefetch();
    };
  }, [navExitHandlerRef, triggerRouteExit, cancelScheduledPrefetch]);

  // Coordinated directional entrance on route change (never on initial load)
  useEffect(() => {
    if (isFirstRouteRef.current) {
      isFirstRouteRef.current = false;
      prevPathnameRef.current = pathname;
      return;
    }
    if (prevPathnameRef.current === pathname) return;

    const direction = getTransitionDirection(prevPathnameRef.current, pathname);
    navDirectionRef.current = direction;
    prevPathnameRef.current = pathname;

    if (reducedMotion || !contentScope.current) {
      if (contentScope.current) {
        contentScope.current.style.opacity = '1';
        contentScope.current.style.transform = 'none';
      }
      return;
    }

    const el = contentScope.current as HTMLElement;
    const computedOpacity = Number(window.getComputedStyle(el).opacity);
    const startOpacity =
      Number.isFinite(computedOpacity) && computedOpacity < 0.96
        ? Math.max(0.18, computedOpacity)
        : 0.25;

    activeAnimationRef.current?.stop?.();
    const anim = animateContent(
      el,
      { opacity: [startOpacity, 1], x: [10 * direction, 0] },
      {
        duration: LOADING_MOTION.pageEnterMs / 1000,
        ease: PAGE_TRANSITION_EASING.enter,
      }
    );
    activeAnimationRef.current = anim;
    void anim.finished?.then(() => {
      if (contentScope.current === el) {
        el.style.transform = 'none';
        el.style.willChange = 'auto';
        el.style.opacity = '1';
      }
    });
  }, [pathname, reducedMotion, contentScope, animateContent]);

  // Preload route JS bundles gently when online & not in Save-Data mode
  useEffect(() => {
    if (typeof window === 'undefined' || pathname === '/login') return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;

    const timer = window.setTimeout(() => {
      for (const item of PRIMARY_NAV) {
        if (item.href !== pathname) {
          router.prefetch(item.href);
        }
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [pathname, router]);

  const activeBoard = pathname === '/prototype' ? prototypeBoard : board;
  const allBoardTasks = useMemo(
    () =>
      activeBoard.columns.flatMap((c) => [
        ...c.overdue,
        ...c.inProgress,
        ...c.committedToday,
        ...c.pendingSignoff,
        ...c.doneToday,
      ]),
    [activeBoard]
  );

  const unreadCount = useMemo(
    () => inbox.filter((n) => !n.readAt || (n.actionRequired && !n.resolvedAt)).length,
    [inbox]
  );
  const initials = currentUserName.slice(0, 2).toUpperCase();

  // Keep AtmosphericCanvas persistently mounted even on /login, without rendering nav chrome
  if (pathname === '/login') {
    return (
      <div className="relative min-h-screen">
        <AtmosphericCanvas />
        <div className="relative z-10">{children}</div>
      </div>
    );
  }

  return (
    <div className="isolate relative min-h-screen pb-28 sm:pb-12">
      <AtmosphericCanvas />

      <CommandPalette
        tasks={allBoardTasks}
        members={members}
        onNewTask={
          boardHandlers.onNewTask ??
          (() => {
            triggerRouteExit('/today');
            router.push('/today?open=new-task');
          })
        }
        onQuickCreateParsed={
          boardHandlers.onQuickCreateParsed ??
          (async (parsed) => {
            await apiFetch('/api/tasks', {
              method: 'POST',
              body: JSON.stringify({
                title: parsed.title,
                dueAt: parsed.dueAtIso,
                expectedMinutes: parsed.expectedMinutes,
                assigneeId: parsed.assigneeId ?? currentUserId,
                commitToday: true,
              }),
            });
            await refreshLiveBoard();
            pushToast({
              type: 'task_created',
              title: 'Task scheduled',
              subtitle: parsed.title,
            });
          })
        }
        onOpenLockIn={
          boardHandlers.onOpenLockIn ??
          (() => {
            triggerRouteExit('/today');
            router.push('/today?open=lock-in');
          })
        }
        onOpenTask={
          boardHandlers.onOpenTask ??
          ((task) => {
            triggerRouteExit('/today');
            router.push('/today?task=' + encodeURIComponent(task.id));
          })
        }
        onToggleFocusIsland={boardHandlers.onToggleFocusIsland}
        onOpenFocusTogether={
          boardHandlers.onOpenFocusTogether ??
          (() => {
            triggerRouteExit('/today');
            router.push('/today?open=focus-together');
          })
        }
        onDeclareBlockerOnTask={boardHandlers.onDeclareBlockerOnTask}
      />

      {/* Minimal Floating Frosted Navigation Bar — Locked 3-Region CSS Grid */}
      <div className="relative z-30 mx-auto max-w-[1520px] px-4 pt-4 sm:px-8 sm:pt-5">
        <header className="glass-floating grid h-[62px] grid-cols-[1fr_auto] items-center gap-4 rounded-[22px] px-4 sm:grid-cols-[1fr_auto_1fr] sm:px-5">
          {/* Left Region: Refined Logo + Wordmark */}
          <div className="justify-self-start">
            <Link
              href="/my-day"
              onClick={() => triggerRouteExit('/my-day')}
              className="inline-flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect
                  x="2.5"
                  y="2.5"
                  width="19"
                  height="19"
                  rx="6.5"
                  stroke="currentColor"
                  strokeWidth="1.75"
                />
                <circle cx="12" cy="12" r="4" fill="currentColor" />
              </svg>
              <span>Cadence</span>
            </Link>
          </div>

          {/* Center Region: Independently Centered Primary Navigation */}
          <LayoutGroup id="persistent-primary-nav">
            <nav
              aria-label="Primary navigation"
              className="hidden items-center gap-1 justify-self-center sm:flex"
            >
              {(() => {
                const activeNavIdx = PRIMARY_NAV.findIndex(
                  (n) =>
                    pathname === n.href ||
                    (n.href === '/files' && pathname?.startsWith('/reports')) ||
                    (n.href === '/my-day' &&
                      (pathname === '/' || pathname === '/today' || pathname === '/prototype')) ||
                    (n.href === '/tasks' && pathname === '/upcoming') ||
                    pathname?.startsWith(`${n.href}/`)
                );
                return PRIMARY_NAV.map((item) => {
                  const active =
                    pathname === item.href ||
                    (item.href === '/files' && pathname?.startsWith('/reports')) ||
                    (item.href === '/my-day' &&
                      (pathname === '/' || pathname === '/today' || pathname === '/prototype')) ||
                    (item.href === '/tasks' && pathname === '/upcoming') ||
                    pathname?.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onMouseEnter={() => scheduleRoutePrefetch(item.href)}
                      onMouseLeave={cancelScheduledPrefetch}
                      onFocus={() => {
                        router.prefetch(item.href);
                        prefetchRouteData(item.href);
                      }}
                      onClick={() => triggerRouteExit(item.href)}
                      className="relative flex h-9 items-center rounded-[12px] px-3.5 text-[13.5px] font-medium transition-colors duration-150"
                      style={{
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {active && (
                        <ElasticNavigationPill
                          layoutId="primary-nav-pill"
                          activeIndex={activeNavIdx}
                        />
                      )}
                      <span className="relative z-10 inline-block whitespace-nowrap transition-transform duration-[80ms] active:scale-[0.97]">
                        {item.label}
                      </span>
                    </Link>
                  );
                });
              })()}
            </nav>
          </LayoutGroup>

          {/* Right Region: Fixed-Width Connection Slot + Controls */}
          <div className="flex items-center gap-1.5 justify-self-end">
            {/* Permanently reserved 136px connection slot — opacity/color transitions only, zero width shift */}
            <div className="hidden w-[136px] shrink-0 items-center justify-end md:flex">
              {(() => {
                const badgeMeta: Record<
                  typeof connectionMode,
                  { label: string; bg: string; color: string; dot?: boolean }
                > = {
                  live: {
                    label: 'Live',
                    bg: 'var(--status-completed-soft)',
                    color: 'var(--status-completed)',
                    dot: true,
                  },
                  offline_cached: {
                    label: 'Offline · Cached',
                    bg: 'var(--status-approval-soft)',
                    color: 'var(--status-approval)',
                  },
                  server_unavailable: {
                    label: 'Server offline',
                    bg: 'var(--status-overdue-soft)',
                    color: 'var(--status-overdue)',
                  },
                  unauthenticated: {
                    label: 'Sign in needed',
                    bg: 'var(--status-overdue-soft)',
                    color: 'var(--status-overdue)',
                  },
                  demo: {
                    label: 'Demo mode',
                    bg: 'var(--status-progress-soft)',
                    color: 'var(--status-progress)',
                  },
                  checking: {
                    label: 'Syncing',
                    bg: 'var(--surface-secondary)',
                    color: 'var(--text-secondary)',
                  },
                };
                const meta = badgeMeta[connectionMode];
                return (
                  <span
                    aria-live="polite"
                    className="inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-medium transition-colors duration-150"
                    style={{ backgroundColor: meta.bg, color: meta.color }}
                  >
                    {meta.dot && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-current"
                        aria-hidden="true"
                      />
                    )}
                    <span>{meta.label}</span>
                  </span>
                );
              })()}
            </div>

            <DeviceHealthPopover enabled={connectionMode === 'live'} />

            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))
              }
              aria-label="Open command palette"
              className="hidden h-9 shrink-0 items-center gap-1.5 rounded-[12px] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--glass-interactive-bg)] hover:text-[var(--text-primary)] md:inline-flex"
            >
              <Command className="h-3.5 w-3.5" />
              <span>K</span>
            </button>

            <button
              type="button"
              aria-label={`Notifications (${unreadCount} unresolved)`}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setBellRect({ left: r.left, top: r.top, width: r.width, height: r.height });
                setInboxOpen(true);
              }}
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--glass-interactive-bg)] hover:text-[var(--text-primary)]"
            >
              <Bell className="h-4 w-4" strokeWidth={1.8} />
              {unreadCount > 0 && (
                <span className="tabular-nums absolute top-1.5 right-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--status-overdue)] px-1 text-[9.5px] font-semibold text-white">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              aria-label="Open profile and preferences"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setProfileRect({ left: r.left, top: r.top, width: r.width, height: r.height });
                setProfileOpen(true);
              }}
              className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-progress)]"
            >
              <TrackingAvatar
                member={
                  members.find((m) => m.id === currentUserId) ?? {
                    id: currentUserId || 'me',
                    name: currentUserName,
                    avatarInitials: initials,
                  }
                }
                currentUserId={currentUserId}
                size="sm"
                strongGlow={false}
                interactive={false}
                backendReachable={connectionMode !== 'demo' && syncStatus !== 'offline'}
              />
            </button>
          </div>
        </header>
      </div>

      {/* Main Content Container with Single Coordinated Route Transition */}
      <main className="relative z-10 mx-auto max-w-[1520px] px-4 pt-7 sm:px-8 sm:pt-8">
        {connectionMode === 'demo' && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--glass-interactive-bg)] px-4 py-2 text-[12.5px] text-[var(--text-secondary)]">
            <span>
              <strong className="font-semibold text-[var(--text-primary)]">Explicit Demo Mode</strong>{' '}
              — displaying sample data for preview only.
            </span>
            <Link href="/login" className="font-medium text-[var(--status-progress)] hover:underline">
              Sign in to live workspace →
            </Link>
          </div>
        )}
        <div ref={contentScope}>
          {connectionMode === 'unauthenticated' && pathname !== '/prototype' ? (
            <div className="glass-primary mx-auto mt-10 max-w-md space-y-4 p-7 text-center">
              <h1 className="text-[22px] font-semibold">Authentication required</h1>
              <p className="text-[13.5px] text-[var(--text-secondary)]">
                Sign in to access live tasks, telemetry, and team standings.
              </p>
              <Link
                href="/login"
                className="inline-flex h-10 items-center justify-center rounded-[var(--radius-button)] bg-[var(--action-primary)] px-5 text-[13.5px] font-medium text-[var(--action-primary-fg)]"
              >
                Go to Sign in
              </Link>
            </div>
          ) : (
            children
          )}
        </div>
      </main>

      {/* Mobile Floating Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="glass-floating fixed inset-x-4 bottom-3 z-30 flex h-14 items-center justify-around rounded-[20px] px-2 sm:hidden"
      >
        {PRIMARY_NAV.map((item) => {
          const active =
            pathname === item.href ||
            pathname?.startsWith(`${item.href}/`) ||
            (item.href === '/files' && pathname?.startsWith('/reports')) ||
            (item.href === '/my-day' &&
              (pathname === '/' || pathname === '/today' || pathname === '/prototype')) ||
            (item.href === '/tasks' && pathname === '/upcoming');
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onTouchStart={() => {
                router.prefetch(item.href);
                prefetchRouteData(item.href);
              }}
              onFocus={() => {
                router.prefetch(item.href);
                prefetchRouteData(item.href);
              }}
              onClick={() => triggerRouteExit(item.href)}
              className="flex min-w-[60px] flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-medium transition-transform duration-[80ms] active:scale-[0.97]"
              style={{
                color: active ? 'var(--text-primary)' : 'var(--text-tertiary)',
              }}
            >
              <Icon className="h-4 w-4" strokeWidth={1.8} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Persistent Stacked Notification Toasts Across Routes */}
      <NotificationStack
        toasts={toasts}
        onDismiss={dismissToast}
        onOpenTask={(taskId) => {
          const target = allBoardTasks.find((t) => t.id === taskId);
          if (target && boardHandlers.onOpenTask) {
            boardHandlers.onOpenTask(target);
          } else {
            router.push('/today?task=' + encodeURIComponent(taskId));
          }
        }}
      />

      {/* Persistent Notification Inbox Drawer */}
      <OriginAwareDrawer
        open={inboxOpen}
        onClose={() => setInboxOpen(false)}
        originRect={bellRect}
        title="Notifications"
        subtitle="Approvals and peer requests stay here until resolved."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-2.5">
          {inbox.length === 0 ? (
            <p className="py-10 text-center text-[13.5px] text-[var(--text-tertiary)]">
              No pending alerts or approvals.
            </p>
          ) : (
            inbox.map((item) => (
              <div
                key={item.id}
                className="glass-interactive p-3.5"
                style={{
                  borderColor:
                    item.actionRequired && !item.resolvedAt
                      ? 'var(--status-approval)'
                      : undefined,
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[13.5px] font-medium text-[var(--text-primary)]">
                    {item.title}
                  </p>
                  {item.actionRequired && !item.resolvedAt && (
                    <span className="shrink-0 text-[11px] font-medium text-[var(--status-approval)]">
                      Action needed
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">{item.body}</p>
                <div className="mt-2.5 flex items-center gap-2.5">
                  {item.focusSessionId && !item.resolvedAt && (() => {
                    const room = sharedFocusSessions.find((session) => session.id === item.focusSessionId);
                    if (!room || !['waiting','ready','countdown','active'].includes(room.status)) return null;
                    const ready = room.participants.filter((person) => person.inviteStatus === 'accepted').length;
                    const suggested = item.type === 'shared_focus_suggestion' && ['waiting','ready'].includes(room.status);
                    return <>
                      {suggested && ready >= 2 && <button type="button" className="rounded-lg bg-[var(--action-primary)] px-2.5 py-1 text-xs text-[var(--action-primary-fg)]"
                        disabled={Boolean(focusNoticeBusy)} onClick={async () => {
                          setFocusNoticeBusy(item.id);
                          try {
                            await apiFetch('/api/focus-together/' + room.id + '/start', { method: 'POST', body: JSON.stringify({ readyCount: ready }) });
                            await markNotificationRead(item.id);
                            await refreshSharedFocus();
                            openFocusRoom(room.id);
                          } catch (failure) { pushToast({ type: 'error', title: apiErrorMessage(failure) }); }
                          finally { setFocusNoticeBusy(null); }
                        }}>{focusNoticeBusy === item.id ? 'Starting…' : room.status === 'ready' ? 'Start together' : 'Start with ' + ready}</button>}
                      {suggested && !item.readAt && <button type="button" className="text-xs underline" onClick={() => void markNotificationRead(item.id)}>Keep waiting</button>}
                      <button type="button" className="text-xs underline" onClick={() => openFocusRoom(room.id)}>Open Focus Together</button>
                    </>;
                  })()}
                  {item.actionRequired && item.rescheduleId && !item.resolvedAt && (
                    <>
                      <button
                        type="button"
                        onClick={() => void approveReschedule(item.rescheduleId!, 'approve')}
                        className="h-7 rounded-[10px] bg-[var(--status-completed)] px-2.5 text-[12px] font-medium text-white"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void approveReschedule(item.rescheduleId!, 'reject')}
                        className="glass-interactive h-7 rounded-[10px] px-2.5 text-[12px] font-medium"
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {item.type === 'tracking_setup_reminder' && !item.resolvedAt && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setInboxOpen(false);
                          void markNotificationRead(item.id);
                          setSetupModalOpen(true);
                        }}
                        className="h-7 rounded-[10px] bg-[var(--action-primary)] px-2.5 text-[12px] font-medium text-[var(--action-primary-fg)]"
                      >
                        Set up now
                      </button>
                      <button
                        type="button"
                        onClick={() => void markNotificationRead(item.id)}
                        className="glass-interactive h-7 rounded-[10px] px-2.5 text-[12px] font-medium"
                      >
                        Remind me later
                      </button>
                    </>
                  )}
                  {item.resolvedAt && (
                    <span className="text-[11.5px] font-medium text-[var(--status-completed)]">
                      Resolved
                    </span>
                  )}
                  {!item.readAt && (
                    <button
                      type="button"
                      onClick={() => void markNotificationRead(item.id)}
                      className="text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </OriginAwareDrawer>

      {/* Origin-Aware Profile & Preferences Menu */}
      <OriginAwareDrawer
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        originRect={profileRect}
        title={currentUserName}
        subtitle="Appearance, accessibility, and companion controls."
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-3">
          <button
            type="button"
            onClick={toggleTheme}
            className="glass-interactive glass-interactive-hover flex w-full items-center justify-between px-4 py-3 text-[13.5px] font-medium"
          >
            <span className="flex items-center gap-2.5">
              {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              <span>Appearance</span>
            </span>
            <span className="text-[12.5px] capitalize text-[var(--text-secondary)]">{theme}</span>
          </button>

          <div className="glass-interactive flex w-full items-center justify-between px-4 py-2.5 text-[13.5px] font-medium">
            <span>Reduce transparency</span>
            <PhysicalToggle
              checked={reducedTransparency}
              onChange={setReducedTransparency}
              label="Reduce transparency"
            />
          </div>

          {/* Motion Intensity Selector (Reduced / Standard / Expressive) */}
          <div className="glass-interactive space-y-2.5 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-medium text-[var(--text-primary)]">
                Motion intensity
              </span>
              {osReducedMotion ? (
                <span className="text-[11px] font-medium text-[var(--status-approval)]">
                  OS Reduced active
                </span>
              ) : (
                <span className="text-[11.5px] capitalize text-[var(--text-tertiary)]">
                  {intensity}
                </span>
              )}
            </div>
            <div
              role="radiogroup"
              aria-label="Motion intensity"
              className="grid grid-cols-3 gap-1 rounded-[12px] bg-[var(--surface-secondary)] p-1"
            >
              {(['reduced', 'standard', 'expressive'] as const).map((level) => {
                const selected = configuredIntensity === level;
                return (
                  <button
                    key={level}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setIntensity(level)}
                    className="h-7 rounded-[9px] text-[12px] font-medium capitalize transition-colors"
                    style={{
                      backgroundColor: selected ? 'var(--surface-primary)' : 'transparent',
                      color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
                      boxShadow: selected ? 'var(--shadow-subtle)' : undefined,
                    }}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
          </div>

          {boardHandlers.onToggleFocusIsland && (
            <button
              type="button"
              onClick={() => {
                setProfileOpen(false);
                boardHandlers.onToggleFocusIsland?.();
              }}
              className="glass-interactive glass-interactive-hover flex w-full items-center justify-between px-4 py-3 text-[13.5px] font-medium"
            >
              <span className="flex items-center gap-2.5">
                <Focus className="h-4 w-4" />
                <span>Live Focus Island</span>
              </span>
              <span className="text-[12px] text-[var(--text-tertiary)]">⇧F</span>
            </button>
          )}

          <Link
            href="/settings"
            onClick={() => {
              setProfileOpen(false);
              triggerRouteExit('/settings');
            }}
            className="glass-interactive glass-interactive-hover flex w-full items-center justify-between px-4 py-3 text-[13.5px] font-medium"
          >
            <span className="flex items-center gap-2.5">
              <Settings className="h-4 w-4" />
              <span>Schedule, focus rules &amp; pairing</span>
            </span>
            <span className="text-[var(--text-tertiary)]">›</span>
          </Link>

          {connectionMode !== 'demo' && (
            <button
              type="button"
              aria-label="Sign out"
              disabled={signingOut}
              onClick={async () => {
                setSigningOut(true);
                try {
                  await logoutSession();
                  setProfileOpen(false);
                } catch { /* The workspace shows the request error. */ }
                finally { setSigningOut(false); }
              }}
              className="glass-interactive glass-interactive-hover flex w-full items-center justify-between px-4 py-3 text-[13.5px] font-medium text-[var(--status-overdue)]"
            >
              <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
              <span className="text-[12px] opacity-75">→</span>
            </button>
          )}
        </div>
      </OriginAwareDrawer>
      {/* Automatic Startup Connection Checker & Guided 2-Step Companion Setup */}
      {pathname !== '/login' && pathname !== '/onboarding' && connectionMode === 'live' && (
        <>
          <StartupConnectionChecker
            enabled={Boolean(currentUserId)}
            wsConnected={syncStatus === 'live'}
            onFixConnection={() => setSetupModalOpen(true)}
            onResult={(r) => {
              if (r.summary) applyTrackingStatuses([r.summary]);
            }}
          />
          <CompanionSetupModal
            open={setupModalOpen}
            onClose={() => setSetupModalOpen(false)}
            onStatusUpdated={(summary) => applyTrackingStatuses([summary])}
          />
        </>
      )}
    </div>
  );
}

/**
 * Compatibility passthrough when any legacy component wraps children in AppShell;
 * renders children directly when persistent shell is mounted at root layout.
 */
export function AppShell({ children }: { children: React.ReactNode } & Record<string, unknown>) {
  return <>{children}</>;
}
