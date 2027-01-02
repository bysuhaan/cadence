'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { io, type Socket } from 'socket.io-client';
import {
  DEFAULT_TASK_CATEGORIES,
  DEFAULT_TASK_TEMPLATES,
  type LandscapeTheme,
  type LeaderboardBreakdown,
  type TaskCategoryRecord,
  type TaskTemplateRecord,
  type TimeDebtSummary,
} from '@tracker/shared';
import { useTheme, type LandscapeMode } from './ThemeProvider';
import type {
  BoardResponse,
  InboxNotification,
  MemberProfile,
  ReportItem,
  TaskItem,
  ToastNotice,
  UserTrackingSummary,
} from '@/lib/types';
import {
  SAMPLE_BOARD,
  SAMPLE_NOTIFICATIONS,
} from '@/lib/sampleData';
import { ApiError, apiFetch, apiErrorMessage } from '@/lib/api';
import {
  getRouteDomain,
  shouldPrefetchRoute,
} from '@/lib/loadingState.mjs';
import type { TeamMomentumData } from '@/components/insights/TeamMomentumCard';
import type { DailyReceiptData } from '@/components/analytics/EndOfDayReceipt';
import type {
  ActivitySegmentItem,
  TimelineEntryItem,
} from '@/components/timeline/DailyTimelineView';
import type { HeatmapCell } from '@/components/analytics/CommitmentHeatmap';
import type { SharedFocusSessionDTO } from '@/components/focus/FocusTogetherModal';
import type {
  PinnedAnnouncementDTO,
  TeamUpdateDTO,
} from '@/components/collaboration/types';

export type SyncStatus = 'live' | 'syncing' | 'offline' | 'prototype';
export type ConnectionMode =
  | 'checking'
  | 'unauthenticated'
  | 'live'
  | 'offline_cached'
  | 'server_unavailable'
  | 'demo';
export type RouteDomain = 'board' | 'reports' | 'upcoming' | 'insights';
export type DomainStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface DomainLoadState {
  status: DomainStatus;
  hasLoadedOnce: boolean;
  lastFetchedAt: number | null;
  error: string | null;
}

const INITIAL_DOMAIN_STATES: Record<RouteDomain, DomainLoadState> = {
  board: { status: 'loading', hasLoadedOnce: false, lastFetchedAt: null, error: null },
  reports: { status: 'loading', hasLoadedOnce: false, lastFetchedAt: null, error: null },
  upcoming: { status: 'loading', hasLoadedOnce: false, lastFetchedAt: null, error: null },
  insights: { status: 'loading', hasLoadedOnce: false, lastFetchedAt: null, error: null },
};

const EMPTY_BOARD: BoardResponse = {
  serverTime: '',
  dailyCommitCap: 5,
  columns: [],
};

const EMPTY_DEBT: TimeDebtSummary = {
  deadlineDebtMinutes: 0,
  estimationDebtMinutes: 0,
  carryoverDebtMinutes: 0,
  recoveredDebtMinutes: 0,
  topContributors: [],
};

const EMPTY_MOMENTUM: TeamMomentumData = {
  date: '',
  combinedCommitments: 0,
  combinedDone: 0,
  combinedCompletionPct: 0,
  everyoneDelivered: false,
  zeroOverdue: true,
  pendingVerifications: 0,
  segments: [],
  milestones: [],
};

const EMPTY_RECEIPT: DailyReceiptData = {
  date: '',
  userId: '',
  commitmentsDelivered: 0,
  commitmentsTotal: 0,
  awaitingVerificationCount: 0,
  carriedForwardCount: 0,
  totalTrackedSessionSeconds: 0,
  productiveSeconds: 0,
  neutralSeconds: 0,
  distractedSeconds: 0,
  idleSeconds: 0,
  unverifiedSeconds: 0,
  trackingCoveragePct: 0,
  focusStatus: 'insufficient_data',
  focusPct: null,
  strictFocusPct: null,
  slipsCount: 0,
  blockedSeconds: 0,
  timeDebt: EMPTY_DEBT,
  estimationAccuracyPct: 0,
  reliabilityScore: 0,
  activeStreakDays: 0,
  longestFocusSessionSeconds: 0,
  strongestFocusHourUtc: null,
  observations: [],
};

const EMPTY_WEEKLY_SUMMARY = {
  weekStart: '',
  weekEnd: '',
  memberSummaries: [] as Array<{
    userId: string;
    name: string;
    completedCount: number;
    onTimeCount: number;
    slipsCount: number;
    focusedMinutes: number;
    distractedMinutes: number;
  }>,
};

const CACHE_STORAGE_KEY = 'cadence_live_cache_v1';

interface CachedLiveSnapshot {
  userId: string;
  members: MemberProfile[];
  board: BoardResponse;
  inbox: InboxNotification[];
  backlogTasks: TaskItem[];
  reports?: ReportItem[];
  upcomingTasks?: TaskItem[];
  leaderboard?: LeaderboardBreakdown[];
  cachedAt: number;
}

function readCachedLiveSnapshot(): CachedLiveSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedLiveSnapshot;
    if (!parsed?.userId || !parsed?.board) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedLiveSnapshot(patch: Partial<CachedLiveSnapshot> & { userId: string }): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readCachedLiveSnapshot();
    const base: CachedLiveSnapshot =
      existing && existing.userId === patch.userId
        ? existing
        : {
            userId: patch.userId,
            members: [],
            board: EMPTY_BOARD,
            inbox: [],
            backlogTasks: [],
            cachedAt: Date.now(),
          };
    window.localStorage.setItem(
      CACHE_STORAGE_KEY,
      JSON.stringify({ ...base, ...patch, cachedAt: Date.now() })
    );
  } catch {
    // ignore storage quota errors
  }
}

function clearCachedLiveSnapshot(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CACHE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export interface BoardActionHandlers {
  onNewTask?: () => void;
  onQuickCreateParsed?: (parsed: {
    title: string;
    dueAtIso: string;
    expectedMinutes: number;
    assigneeId?: string;
  }) => Promise<void> | void;
  onOpenLockIn?: () => void;
  onOpenTask?: (task: TaskItem) => void;
  onToggleFocusIsland?: () => void;
  onOpenFocusTogether?: () => void;
  onDeclareBlockerOnTask?: (task: TaskItem) => void;
}

interface WorkspaceContextValue {
  syncStatus: SyncStatus;
  connectionMode: ConnectionMode;
  backendSyncStatus: 'live' | 'syncing' | 'offline';
  currentUserId: string;
  currentUserName: string;
  members: MemberProfile[];
  board: BoardResponse;
  setBoard: React.Dispatch<React.SetStateAction<BoardResponse>>;
  prototypeBoard: BoardResponse;
  setPrototypeBoard: React.Dispatch<React.SetStateAction<BoardResponse>>;
  backlogTasks: TaskItem[];
  setBacklogTasks: React.Dispatch<React.SetStateAction<TaskItem[]>>;
  serverClockOffsetMs: number;
  inbox: InboxNotification[];
  setInbox: React.Dispatch<React.SetStateAction<InboxNotification[]>>;
  prototypeInbox: InboxNotification[];
  setPrototypeInbox: React.Dispatch<React.SetStateAction<InboxNotification[]>>;
  reports: ReportItem[];
  setReports: React.Dispatch<React.SetStateAction<ReportItem[]>>;
  upcomingTasks: TaskItem[];
  setUpcomingTasks: React.Dispatch<React.SetStateAction<TaskItem[]>>;
  leaderboard: LeaderboardBreakdown[];
  weeklySummary: typeof EMPTY_WEEKLY_SUMMARY;
  momentum: TeamMomentumData;
  debt: TimeDebtSummary;
  receipt: DailyReceiptData;
  setReceipt: React.Dispatch<React.SetStateAction<DailyReceiptData>>;
  timelineEntries: TimelineEntryItem[];
  timelineSegments: ActivitySegmentItem[];
  heatmapRange: '30' | '90' | '365';
  setHeatmapRange: React.Dispatch<React.SetStateAction<'30' | '90' | '365'>>;
  heatmapCells: HeatmapCell[];
  categories: TaskCategoryRecord[];
  setCategories: React.Dispatch<React.SetStateAction<TaskCategoryRecord[]>>;
  templates: TaskTemplateRecord[];
  setTemplates: React.Dispatch<React.SetStateAction<TaskTemplateRecord[]>>;
  refreshCategoriesAndTemplates: () => Promise<void>;
  teamUpdates: TeamUpdateDTO[];
  setTeamUpdates: React.Dispatch<React.SetStateAction<TeamUpdateDTO[]>>;
  pinnedAnnouncements: PinnedAnnouncementDTO[];
  setPinnedAnnouncements: React.Dispatch<React.SetStateAction<PinnedAnnouncementDTO[]>>;
  sharedFocusSessions: SharedFocusSessionDTO[];
  setSharedFocusSessions: React.Dispatch<React.SetStateAction<SharedFocusSessionDTO[]>>;
  refreshUpdates: () => Promise<void>;
  refreshPins: () => Promise<void>;
  refreshSharedFocus: () => Promise<void>;
  toasts: ToastNotice[];
  pushToast: (toast: Omit<ToastNotice, 'id' | 'createdAt'>) => void;
  dismissToast: (id: string) => void;
  refreshLiveBoard: (opts?: { force?: boolean }) => Promise<void>;
  refreshReports: (opts?: { force?: boolean }) => Promise<void>;
  refreshUpcoming: (opts?: { force?: boolean }) => Promise<void>;
  refreshInsights: (opts?: { force?: boolean }) => Promise<void>;
  onAuthSuccess: () => Promise<void>;
  logoutSession: () => Promise<void>;
  domainStates: Record<RouteDomain, DomainLoadState>;
  prefetchRouteData: (href: string) => void;
  markNotificationRead: (id: string) => Promise<void>;
  approveReschedule: (rescheduleId: string, decision: 'approve' | 'reject') => Promise<void>;
  boardHandlers: BoardActionHandlers;
  registerBoardHandlers: (handlers: BoardActionHandlers) => () => void;
  navExitHandlerRef: React.MutableRefObject<((targetHref: string) => void) | null>;
  setupModalOpen: boolean;
  setSetupModalOpen: (open: boolean) => void;
  applyTrackingStatuses: (statuses: UserTrackingSummary[]) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const {
    setLandscapeTheme,
    setLandscapeMode,
    setLandscapeIntensity,
    setLandscapeDayNightAuto,
    setLandscapeParticles,
    setLandscapeProductivityReactive,
  } = useTheme();
  const pathname = usePathname();
  const router = useRouter();
  const isPrototypeRoute = pathname === '/prototype';
  const isLoginRoute = pathname === '/login';

  const [connectionState, setConnectionState] = useState<Exclude<ConnectionMode, 'demo'>>('checking');
  const [backendSyncStatus, setBackendSyncStatus] = useState<'live' | 'syncing' | 'offline'>('syncing');
  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [setupModalOpen, setSetupModalOpen] = useState(false);

  const applyTrackingStatuses = useCallback((statuses: UserTrackingSummary[]) => {
    if (!statuses?.length) return;
    const byId = new Map(statuses.map((s) => [s.userId, s]));
    setMembers((prev) =>
      prev.map((m) => {
        const next = byId.get(m.id);
        return next ? { ...m, trackingStatus: next } : m;
      })
    );
  }, []);
  const [board, setBoard] = useState<BoardResponse>(EMPTY_BOARD);
  const [prototypeBoard, setPrototypeBoard] = useState<BoardResponse>(SAMPLE_BOARD);
  const [backlogTasks, setBacklogTasks] = useState<TaskItem[]>([]);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0);
  const [inbox, setInbox] = useState<InboxNotification[]>([]);
  const [prototypeInbox, setPrototypeInbox] = useState<InboxNotification[]>(SAMPLE_NOTIFICATIONS);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [upcomingTasks, setUpcomingTasks] = useState<TaskItem[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardBreakdown[]>([]);
  const [weeklySummary, setWeeklySummary] = useState(EMPTY_WEEKLY_SUMMARY);
  const [momentum, setMomentum] = useState<TeamMomentumData>(EMPTY_MOMENTUM);
  const [debt, setDebt] = useState<TimeDebtSummary>(EMPTY_DEBT);
  const [receipt, setReceipt] = useState<DailyReceiptData>(EMPTY_RECEIPT);
  const [timelineEntries, setTimelineEntries] = useState<TimelineEntryItem[]>([]);
  const [timelineSegments, setTimelineSegments] = useState<ActivitySegmentItem[]>([]);
  const [heatmapRange, setHeatmapRange] = useState<'30' | '90' | '365'>('90');
  const [heatmapCells, setHeatmapCells] = useState<HeatmapCell[]>([]);
  const [categories, setCategories] = useState<TaskCategoryRecord[]>(DEFAULT_TASK_CATEGORIES);
  const [templates, setTemplates] = useState<TaskTemplateRecord[]>(DEFAULT_TASK_TEMPLATES);
  const [teamUpdates, setTeamUpdates] = useState<TeamUpdateDTO[]>([]);
  const [pinnedAnnouncements, setPinnedAnnouncements] = useState<PinnedAnnouncementDTO[]>([]);
  const [sharedFocusSessions, setSharedFocusSessions] = useState<SharedFocusSessionDTO[]>([]);
  const [domainStates, setDomainStates] = useState<Record<RouteDomain, DomainLoadState>>(
    INITIAL_DOMAIN_STATES
  );
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [boardHandlers, setBoardHandlers] = useState<BoardActionHandlers>({});

  const bootedRef = useRef(false);
  const socketRef = useRef<Socket | null>(null);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const backendSyncRef = useRef(backendSyncStatus);
  backendSyncRef.current = backendSyncStatus;
  const domainStatesRef = useRef(domainStates);
  domainStatesRef.current = domainStates;
  const inflightRef = useRef<Partial<Record<RouteDomain, Promise<void>>>>({});
  const navExitHandlerRef = useRef<((targetHref: string) => void) | null>(null);

  const setDomainState = useCallback(
    (domain: RouteDomain, updater: (prev: DomainLoadState) => DomainLoadState) => {
      setDomainStates((prev) => ({
        ...prev,
        [domain]: updater(prev[domain]),
      }));
    },
    []
  );

  const markBackendLive = useCallback(() => {
    backendSyncRef.current = 'live';
    setConnectionState('live');
    setBackendSyncStatus('live');
  }, []);

  const markBackendOffline = useCallback(
    (mode: 'unauthenticated' | 'offline_cached' | 'server_unavailable') => {
      backendSyncRef.current = 'offline';
      setConnectionState(mode);
      setBackendSyncStatus('offline');
    },
    []
  );

  const handleUnauthenticated = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('tracker_token');
    }
    clearCachedLiveSnapshot();
    markBackendOffline('unauthenticated');
    setCurrentUserId('');
    setMembers([]);
    setBoard(EMPTY_BOARD);
    setInbox([]);
    setBacklogTasks([]);
    setReports([]);
    setUpcomingTasks([]);
    setLeaderboard([]);
    setWeeklySummary(EMPTY_WEEKLY_SUMMARY);
    setMomentum(EMPTY_MOMENTUM);
    setDebt(EMPTY_DEBT);
    setReceipt(EMPTY_RECEIPT);
    setTimelineEntries([]);
    setTimelineSegments([]);
    setHeatmapCells([]);
    setTeamUpdates([]);
    setPinnedAnnouncements([]);
    setSharedFocusSessions([]);
    setDomainStates(INITIAL_DOMAIN_STATES);
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    const curPath = pathnameRef.current;
    if (curPath !== '/login' && curPath !== '/prototype') {
      router.replace('/login');
    }
  }, [router]);

  const handleNetworkOrServerFailure = useCallback(
    (domain: RouteDomain, message: string) => {
      const hasInMemory = domainStatesRef.current[domain].hasLoadedOnce;
      const cached = !hasInMemory ? readCachedLiveSnapshot() : null;

      if (hasInMemory) {
        markBackendOffline('offline_cached');
        setDomainState(domain, (prev) => ({
          ...prev,
          status: 'ready',
          error: null,
        }));
        return;
      }

      if (cached && domain === 'board') {
        setCurrentUserId(cached.userId);
        setMembers(cached.members);
        setBoard(cached.board);
        setInbox(cached.inbox);
        setBacklogTasks(cached.backlogTasks);
        if (cached.reports) setReports(cached.reports);
        if (cached.upcomingTasks) setUpcomingTasks(cached.upcomingTasks);
        if (cached.leaderboard) setLeaderboard(cached.leaderboard);
        markBackendOffline('offline_cached');
        setDomainState('board', () => ({
          status: 'ready',
          hasLoadedOnce: true,
          lastFetchedAt: cached.cachedAt,
          error: null,
        }));
        return;
      }

      markBackendOffline('server_unavailable');
      setDomainState(domain, (prev) => ({
        ...prev,
        status: 'error',
        error: `${message} Server unavailable — verify the API is running and retry.`,
      }));
    },
    [setDomainState]
  );

  const dedupeDomainFetch = useCallback(
    async (domain: RouteDomain, runner: () => Promise<void>, force = false) => {
      if (!force && inflightRef.current[domain]) {
        return inflightRef.current[domain];
      }
      setDomainState(domain, (prev) => ({
        ...prev,
        status: 'loading',
        error: null,
      }));
      const promise = runner().finally(() => {
        if (inflightRef.current[domain] === promise) {
          delete inflightRef.current[domain];
        }
      });
      inflightRef.current[domain] = promise;
      return promise;
    },
    [setDomainState]
  );

  const pushToast = useCallback((toast: Omit<ToastNotice, 'id' | 'createdAt'>) => {
    setToasts((prev) => {
      const existingIdx = prev.findIndex(
        (t) => t.type === toast.type && t.title === toast.title
      );
      if (existingIdx !== -1) {
        const clone = [...prev];
        const existing = clone[existingIdx];
        clone[existingIdx] = { ...existing, count: (existing.count || 1) + 1 };
        return clone;
      }
      return [
        { ...toast, id: `${Date.now()}-${Math.random()}`, createdAt: Date.now() },
        ...prev.slice(0, 5),
      ];
    });
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshLiveBoard = useCallback(
    (opts?: { force?: boolean }) =>
      dedupeDomainFetch(
        'board',
        async () => {
          try {
            const [meRes, boardRes, inboxRes, backlogRes] = await Promise.all([
              apiFetch<{
                user: {
                  id: string;
                  landscapeTheme?: LandscapeTheme;
                  landscapeMode?: LandscapeMode;
                  landscapeDayNightAuto?: boolean;
                  landscapeIntensity?: number;
                  landscapeParticles?: boolean;
                  landscapeProductivityReactive?: boolean;
                };
                members: MemberProfile[];
              }>('/api/auth/me'),
              apiFetch<BoardResponse>('/api/board'),
              apiFetch<{ items: InboxNotification[] }>('/api/notifications/inbox'),
              apiFetch<{ tasks: TaskItem[] }>('/api/tasks?scope=backlog'),
            ]);
            const resolvedMembers = meRes.members?.length ? meRes.members : boardRes.columns.map((c) => c.member);
            const myBacklog = backlogRes.tasks.filter((t) => t.assigneeId === meRes.user.id);

            setCurrentUserId(meRes.user.id);
            if (meRes.user.landscapeTheme) setLandscapeTheme(meRes.user.landscapeTheme);
            if (meRes.user.landscapeMode) setLandscapeMode(meRes.user.landscapeMode);
            if (meRes.user.landscapeDayNightAuto !== undefined) {
              setLandscapeDayNightAuto(meRes.user.landscapeDayNightAuto);
            }
            if (typeof meRes.user.landscapeIntensity === 'number') {
              setLandscapeIntensity(meRes.user.landscapeIntensity);
            }
            if (meRes.user.landscapeParticles !== undefined) {
              setLandscapeParticles(meRes.user.landscapeParticles);
            }
            if (meRes.user.landscapeProductivityReactive !== undefined) {
              setLandscapeProductivityReactive(meRes.user.landscapeProductivityReactive);
            }
            setMembers(resolvedMembers);
            setBoard(boardRes);
            setInbox(inboxRes.items);
            setBacklogTasks(myBacklog);
            setServerClockOffsetMs(new Date(boardRes.serverTime).getTime() - Date.now());
            markBackendLive();
            setDomainState('board', () => ({
              status: 'ready',
              hasLoadedOnce: true,
              lastFetchedAt: Date.now(),
              error: null,
            }));

            writeCachedLiveSnapshot({
              userId: meRes.user.id,
              members: resolvedMembers,
              board: boardRes,
              inbox: inboxRes.items,
              backlogTasks: myBacklog,
            });
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              handleUnauthenticated();
              return;
            }
            const message =
              err instanceof Error ? err.message : 'Unable to reach today board.';
            handleNetworkOrServerFailure('board', message);
          }
        },
        opts?.force
      ),
    [dedupeDomainFetch, handleNetworkOrServerFailure, handleUnauthenticated, setDomainState]
  );

  const refreshReports = useCallback(
    (opts?: { force?: boolean }) =>
      dedupeDomainFetch(
        'reports',
        async () => {
          try {
            const repRes = await apiFetch<{ reports: ReportItem[] }>('/api/reports');
            setReports(repRes.reports);
            markBackendLive();
            setDomainState('reports', () => ({
              status: 'ready',
              hasLoadedOnce: true,
              lastFetchedAt: Date.now(),
              error: null,
            }));
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              handleUnauthenticated();
              return;
            }
            const message =
              err instanceof Error ? err.message : 'Unable to load shared reports.';
            handleNetworkOrServerFailure('reports', message);
          }
        },
        opts?.force
      ),
    [dedupeDomainFetch, handleNetworkOrServerFailure, handleUnauthenticated, setDomainState]
  );

  const refreshUpcoming = useCallback(
    (opts?: { force?: boolean }) =>
      dedupeDomainFetch(
        'upcoming',
        async () => {
          try {
            const taskRes = await apiFetch<{ tasks: TaskItem[] }>('/api/tasks?scope=upcoming');
            setUpcomingTasks(taskRes.tasks);
            markBackendLive();
            setDomainState('upcoming', () => ({
              status: 'ready',
              hasLoadedOnce: true,
              lastFetchedAt: Date.now(),
              error: null,
            }));
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              handleUnauthenticated();
              return;
            }
            const message =
              err instanceof Error ? err.message : 'Unable to load upcoming tasks.';
            handleNetworkOrServerFailure('upcoming', message);
          }
        },
        opts?.force
      ),
    [dedupeDomainFetch, handleNetworkOrServerFailure, handleUnauthenticated, setDomainState]
  );

  const refreshInsights = useCallback(
    (opts?: { force?: boolean }) =>
      dedupeDomainFetch(
        'insights',
        async () => {
          try {
            const [lb, retro, mom, debtRes, recRes, tlRes] = await Promise.all([
              apiFetch<{ leaderboard: LeaderboardBreakdown[] }>('/api/leaderboard'),
              apiFetch<{
                weekStart: string;
                weekEnd: string;
                memberSummaries: typeof EMPTY_WEEKLY_SUMMARY.memberSummaries;
              }>('/api/retrospective/weekly'),
              apiFetch<TeamMomentumData>('/api/team-momentum'),
              apiFetch<{ debt: TimeDebtSummary }>('/api/debt'),
              apiFetch<{ receipt: DailyReceiptData }>('/api/receipts/daily'),
              apiFetch<{
                entries: TimelineEntryItem[];
                activitySegments: ActivitySegmentItem[];
              }>('/api/timeline'),
            ]);
            setLeaderboard(lb.leaderboard);
            setWeeklySummary(retro);
            setMomentum(mom);
            setDebt(debtRes.debt);
            setReceipt(recRes.receipt);
            setTimelineEntries(tlRes.entries);
            setTimelineSegments(tlRes.activitySegments);
            markBackendLive();
            setDomainState('insights', () => ({
              status: 'ready',
              hasLoadedOnce: true,
              lastFetchedAt: Date.now(),
              error: null,
            }));
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              handleUnauthenticated();
              return;
            }
            const message =
              err instanceof Error ? err.message : 'Unable to load team insights.';
            handleNetworkOrServerFailure('insights', message);
          }
        },
        opts?.force
      ),
    [dedupeDomainFetch, handleNetworkOrServerFailure, handleUnauthenticated, setDomainState]
  );

  const refreshUpdates = useCallback(async () => {
    try {
      const res = await apiFetch<{ updates: TeamUpdateDTO[] }>('/api/updates');
      setTeamUpdates(res.updates ?? []);
    } catch {
      // ignore transient offline failures
    }
  }, []);

  const refreshPins = useCallback(async () => {
    try {
      const res = await apiFetch<{ pins: PinnedAnnouncementDTO[] }>('/api/pins');
      setPinnedAnnouncements(res.pins ?? []);
    } catch {
      // ignore transient offline failures
    }
  }, []);

  const refreshSharedFocus = useCallback(async () => {
    try {
      const started = Date.now();
      const res = await apiFetch<{ sessions: SharedFocusSessionDTO[]; serverTime: string }>('/api/focus-together');
      if (res.serverTime) setServerClockOffsetMs(Date.parse(res.serverTime) - (started + Date.now()) / 2);
      setSharedFocusSessions((previous) => res.sessions.map((incoming) => {
        const current = previous.find((session) => session.id === incoming.id);
        return current && (current.revision ?? 0) > (incoming.revision ?? 0) ? current : incoming;
      }));
    } catch {
      // ignore transient offline failures
    }
  }, []);

  const connectRealtimeSocket = useCallback(() => {
    if (typeof window === 'undefined' || socketRef.current) return;
    const token = window.localStorage.getItem('tracker_token');
    const socketUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
    const socket = io(socketUrl, {
      withCredentials: true,
      auth: token ? { token } : undefined,
    });

    const boardEvents = [
      'task:created',
      'task:updated',
      'task:completed',
      'session:started',
      'session:continued',
      'session:paused',
      'session:auto_paused',
      'reschedule:requested',
      'reschedule:resolved',
      'board:refresh',
      'focus:live_badge',
    ];
    for (const evt of boardEvents) {
      socket.on(evt, () => {
        void refreshLiveBoard();
      });
    }
    socket.on('member:joined', () => {
      void refreshLiveBoard({ force: true });
    });
    socket.on('report:created', () => {
      void refreshReports();
    });
    for (const evt of ['updates:created', 'updates:updated', 'updates:deleted']) {
      socket.on(evt, () => {
        void refreshUpdates();
      });
    }
    for (const evt of ['pins:created', 'pins:updated', 'pins:unpinned']) {
      socket.on(evt, () => {
        void refreshPins();
      });
    }
    for (const evt of [
      'focus_together:created',
      'focus_together:updated',
      'focus_together:completed',
      'focus_together:cancelled',
    ]) {
      socket.on(evt, (payload: { session?: SharedFocusSessionDTO }) => {
        if (payload?.session) {
          setSharedFocusSessions((prev) => {
            const exists = prev.some((s) => s.id === payload.session!.id);
            if (exists) return prev.map((s) => (s.id === payload.session!.id && (s.revision ?? 0) <= (payload.session!.revision ?? 0) ? payload.session! : s));
            return [payload.session!, ...prev];
          });
        } else {
          void refreshSharedFocus();
        }
      });
    }
    socket.on('notification:new', (payload: { notification?: InboxNotification; quiet?: boolean }) => {
      if (payload.notification) {
        setInbox((prev) => [payload.notification!, ...prev]);
        if (payload.quiet) return;
        pushToast({
          type: payload.notification.type,
          title: payload.notification.title,
          subtitle: payload.notification.body,
          taskId: payload.notification.taskId ?? undefined,
        });
      }
    });
    socket.on('sync:hello', (payload: { serverTime?: string }) => {
      if (payload.serverTime) {
        setServerClockOffsetMs(new Date(payload.serverTime).getTime() - Date.now());
      }
    });
    socket.on('tracking:status_changed', (payload: { statuses?: UserTrackingSummary[] }) => {
      if (payload?.statuses) {
        applyTrackingStatuses(payload.statuses);
      }
    });
    socket.on('tracking:reminder_received', (payload: { senderName?: string; message?: string }) => {
      pushToast({
        type: 'tracking_setup_reminder',
        title: `${payload.senderName || 'A teammate'} asked you to connect tracking`,
        subtitle: payload.message || 'Open Settings to connect Windows Focus Island & Chromium Extension.',
      });
    });

    socketRef.current = socket;
  }, [pushToast, refreshLiveBoard, refreshReports]);

  const prefetchRouteData = useCallback(
    (href: string) => {
      const routeDomain = getRouteDomain(href);
      if (!routeDomain) return;

      const conn =
        typeof navigator !== 'undefined'
          ? (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
          : undefined;
      const state = domainStatesRef.current[routeDomain];
      const allowed = shouldPrefetchRoute({
        isPrototype: isPrototypeRoute,
        backendStatus: backendSyncRef.current,
        online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
        saveData: Boolean(conn?.saveData),
        domainStatus: state.status,
        lastFetchedAt: state.lastFetchedAt,
      });
      if (!allowed) return;

      if (routeDomain === 'board') void refreshLiveBoard();
      if (routeDomain === 'reports') void refreshReports();
      if (routeDomain === 'upcoming') void refreshUpcoming();
      if (routeDomain === 'insights') void refreshInsights();
    },
    [
      isPrototypeRoute,
      refreshLiveBoard,
      refreshReports,
      refreshUpcoming,
      refreshInsights,
    ]
  );

  const refreshCategoriesAndTemplates = useCallback(async () => {
    try {
      const [catRes, tplRes] = await Promise.all([
        apiFetch<{ categories: TaskCategoryRecord[] }>('/api/categories?includeArchived=true'),
        apiFetch<{ templates: TaskTemplateRecord[] }>('/api/templates?includeArchived=true'),
      ]);
      if (catRes.categories?.length) setCategories(catRes.categories);
      if (tplRes.templates?.length) setTemplates(tplRes.templates);
    } catch {
      // retain default categories and templates when offline
    }
  }, []);

  const onAuthSuccess = useCallback(async () => {
    bootedRef.current = true;
    await refreshLiveBoard({ force: true });
    connectRealtimeSocket();
    void Promise.allSettled([
      refreshReports({ force: true }),
      refreshUpcoming({ force: true }),
      refreshInsights({ force: true }),
      refreshCategoriesAndTemplates(),
      refreshUpdates(),
      refreshPins(),
      refreshSharedFocus(),
    ]);
  }, [
    connectRealtimeSocket,
    refreshCategoriesAndTemplates,
    refreshInsights,
    refreshLiveBoard,
    refreshReports,
    refreshUpcoming,
  ]);

  const logoutSession = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) {
        pushToast({ type: 'error', title: apiErrorMessage(error) });
        throw error;
      }
    }
    handleUnauthenticated();
  }, [handleUnauthenticated, pushToast]);

  // Boot live session check cleanly; skip live fetches on explicit /prototype or /login
  useEffect(() => {
    if (isPrototypeRoute || isLoginRoute) return;
    if (bootedRef.current) return;
    bootedRef.current = true;

    void (async () => {
      await refreshLiveBoard();
      if (backendSyncRef.current === 'live') {
        connectRealtimeSocket();
        await Promise.allSettled([
          refreshReports(),
          refreshUpcoming(),
          refreshInsights(),
          refreshCategoriesAndTemplates(),
          refreshUpdates(),
          refreshPins(),
          refreshSharedFocus(),
        ]);
      }
    })();

    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [
    isPrototypeRoute,
    isLoginRoute,
    connectRealtimeSocket,
    refreshCategoriesAndTemplates,
    refreshInsights,
    refreshLiveBoard,
    refreshReports,
    refreshUpcoming,
  ]);

  useEffect(() => {
    if (connectionState !== 'live' || isPrototypeRoute) return;
    const refresh = () => { if (!document.hidden) void refreshSharedFocus(); };
    const timer = window.setInterval(refresh, 3000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [connectionState, isPrototypeRoute, refreshSharedFocus]);

  // Fetch live heatmap only when genuinely connected
  useEffect(() => {
    if (isPrototypeRoute || connectionState !== 'live') return;
    apiFetch<{ cells: HeatmapCell[] }>(`/api/heatmap?days=${heatmapRange}`)
      .then((res) => setHeatmapCells(res.cells))
      .catch(() => {});
  }, [heatmapRange, connectionState, isPrototypeRoute]);

  const registerBoardHandlers = useCallback((handlers: BoardActionHandlers) => {
    setBoardHandlers(handlers);
    return () => setBoardHandlers({});
  }, []);

  const markNotificationRead = useCallback(
    async (id: string) => {
      if (isPrototypeRoute) {
        setPrototypeInbox((prev) =>
          prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n))
        );
        return;
      }
      try {
        await apiFetch('/api/notifications/' + id + '/read', { method: 'POST' });
        setInbox((prev) => prev.map((n) => n.id === id ? { ...n, readAt: new Date().toISOString() } : n));
      } catch (error) {
        pushToast({ type: 'error', title: apiErrorMessage(error) });
      }
    },
    [isPrototypeRoute, pushToast]
  );

  const approveReschedule = useCallback(
    async (rescheduleId: string, decision: 'approve' | 'reject') => {
      if (isPrototypeRoute) {
        setPrototypeInbox((prev) =>
          prev.map((n) =>
            n.rescheduleId === rescheduleId
              ? { ...n, resolvedAt: new Date().toISOString(), readAt: new Date().toISOString() }
              : n
          )
        );
        pushToast({
          type: 'reschedule_reviewed',
          title: decision === 'approve' ? 'Extension approved' : 'Extension rejected',
        });
        return;
      }
      if (backendSyncStatus === 'live') {
        try {
          await apiFetch(`/api/reschedules/${rescheduleId}/review`, {
            method: 'POST',
            body: JSON.stringify({ decision }),
          });
          await refreshLiveBoard({ force: true });
          pushToast({
            type: 'reschedule_reviewed',
            title: decision === 'approve' ? 'Extension approved' : 'Extension rejected',
          });
        } catch (err) {
          const isAlready = err instanceof ApiError && err.status === 409;
          await refreshLiveBoard({ force: true });
          pushToast({
            type: isAlready ? 'info' : 'error',
            title: isAlready
              ? 'Already resolved'
              : err instanceof Error
                ? err.message
                : 'Unable to review extension request',
          });
        }
      }
    },
    [isPrototypeRoute, backendSyncStatus, refreshLiveBoard, pushToast]
  );

  const connectionMode: ConnectionMode = isPrototypeRoute ? 'demo' : connectionState;
  const syncStatus: SyncStatus = isPrototypeRoute ? 'prototype' : backendSyncStatus;
  const activeInbox = isPrototypeRoute ? prototypeInbox : inbox;
  const activeMembers = isPrototypeRoute
    ? SAMPLE_BOARD.columns.map((c) => c.member)
    : members;
  const currentUserName = useMemo(
    () =>
      activeMembers.find((m) => m.id === (isPrototypeRoute ? 'u-aryan' : currentUserId))?.name ||
      'Account',
    [activeMembers, currentUserId, isPrototypeRoute]
  );

  const value: WorkspaceContextValue = {
    syncStatus,
    connectionMode,
    backendSyncStatus,
    currentUserId: isPrototypeRoute ? 'u-aryan' : currentUserId,
    currentUserName,
    members: activeMembers,
    board,
    setBoard,
    prototypeBoard,
    setPrototypeBoard,
    backlogTasks,
    setBacklogTasks,
    serverClockOffsetMs,
    inbox: activeInbox,
    setInbox,
    prototypeInbox,
    setPrototypeInbox,
    reports,
    setReports,
    upcomingTasks,
    setUpcomingTasks,
    leaderboard,
    weeklySummary,
    momentum,
    debt,
    receipt,
    setReceipt,
    timelineEntries,
    timelineSegments,
    heatmapRange,
    setHeatmapRange,
    heatmapCells,
    categories,
    setCategories,
    templates,
    setTemplates,
    refreshCategoriesAndTemplates,
    teamUpdates,
    setTeamUpdates,
    pinnedAnnouncements,
    setPinnedAnnouncements,
    sharedFocusSessions,
    setSharedFocusSessions,
    refreshUpdates,
    refreshPins,
    refreshSharedFocus,
    toasts,
    pushToast,
    dismissToast,
    refreshLiveBoard,
    refreshReports,
    refreshUpcoming,
    refreshInsights,
    onAuthSuccess,
    logoutSession,
    domainStates,
    prefetchRouteData,
    markNotificationRead,
    approveReschedule,
    boardHandlers,
    registerBoardHandlers,
    navExitHandlerRef,
    setupModalOpen,
    setSetupModalOpen,
    applyTrackingStatuses,
  };

  return (
    <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
