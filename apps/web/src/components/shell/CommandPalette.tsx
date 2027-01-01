'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { parseNaturalCommandTask } from '@tracker/shared';
import {
  BarChart3,
  Bell,
  Calendar,
  FileText,
  FolderOpen,
  Focus,
  HardDrive,
  LayoutGrid,
  Lock,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Store,
  Sun,
  Users,
} from 'lucide-react';
import type { MemberProfile, TaskItem } from '@/lib/types';
import { apiErrorMessage } from '@/lib/api';
import { useTheme } from './ThemeProvider';

interface CommandAction {
  id: string;
  label: string;
  hint?: string;
  category: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  tasks?: TaskItem[];
  members?: MemberProfile[];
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

function fuzzyMatch(text: string, query: string): boolean {
  const t = text.toLowerCase();
  const q = query.toLowerCase().trim();
  if (!q) return true;
  if (t.includes(q)) return true;
  let qi = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) qi++;
  }
  return qi === q.length;
}

export function CommandPalette({
  tasks = [],
  members = [],
  onNewTask,
  onQuickCreateParsed,
  onOpenLockIn,
  onOpenTask,
  onToggleFocusIsland,
  onOpenFocusTogether,
  onDeclareBlockerOnTask,
}: CommandPaletteProps) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const createPending = useRef(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('tracker_cmd_recent') || '[]');
      if (Array.isArray(saved)) setRecentIds(saved);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
        setQuery('');
        setCreateError(null);
        setSelectedIndex(0);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const recordRecent = (id: string) => {
    const next = [id, ...recentIds.filter((x) => x !== id)].slice(0, 6);
    setRecentIds(next);
    try {
      window.localStorage.setItem('tracker_cmd_recent', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  // Detect natural-language task creation when query contains time/duration/@mention hints
  const nlParsed = useMemo(() => {
    if (query.trim().length < 5) return null;
    const hasHint = /(@\w+|\b\d+(?:\.\d+)?\s*(h|hr|hrs|m|min)\b|\b(am|pm|today|tomorrow)\b)/i.test(query);
    if (!hasHint) return null;
    const parsed = parseNaturalCommandTask(query, members);
    if (!parsed.title) return null;
    return parsed;
  }, [query, members]);

  async function createParsedTask() {
    if (!nlParsed || !onQuickCreateParsed || createPending.current) return;
    createPending.current = true;
    setCreating(true);
    setCreateError(null);
    if (!nlParsed.expectedMinutes) {
      setCreateError('Include a duration (e.g. "30m" or "1h") before creating this task.');
      return;
    }
    try {
      await onQuickCreateParsed({
        title: nlParsed.title,
        dueAtIso: nlParsed.dueAtIso ?? new Date(Date.now() + 4 * 3_600_000).toISOString(),
        expectedMinutes: nlParsed.expectedMinutes,
        assigneeId: nlParsed.assigneeId ?? undefined,
      });
      setOpen(false);
    } catch (error) {
      setCreateError(apiErrorMessage(error));
    } finally {
      createPending.current = false;
      setCreating(false);
    }
  }

  const actions = useMemo<CommandAction[]>(() => {
    const base: CommandAction[] = [
      {
        id: 'nav-today',
        category: 'Navigate',
        label: 'Go to Today Board',
        hint: 'G T',
        icon: <LayoutGrid className="h-4 w-4" />,
        run: () => router.push('/today'),
      },
      {
        id: 'nav-marketplace',
        category: 'Navigate',
        label: 'Go to Marketplace',
        hint: 'G M',
        icon: <Store className="h-4 w-4" />,
        run: () => router.push('/marketplace'),
      },
      {
        id: 'nav-files',
        category: 'Navigate',
        label: 'Go to File Hub',
        hint: 'G F',
        icon: <FolderOpen className="h-4 w-4" />,
        run: () => router.push('/files'),
      },
      {
        id: 'nav-storage',
        category: 'Navigate',
        label: 'Go to Storage Overview',
        icon: <HardDrive className="h-4 w-4" />,
        run: () => router.push('/files?tab=storage'),
      },
      {
        id: 'nav-reports',
        category: 'Navigate',
        label: 'Go to Reports',
        hint: 'G R',
        icon: <FileText className="h-4 w-4" />,
        run: () => router.push('/files?tab=reports'),
      },
      {
        id: 'nav-insights',
        category: 'Navigate',
        label: 'Go to Leaderboard',
        hint: 'G L',
        icon: <BarChart3 className="h-4 w-4" />,
        run: () => router.push('/insights'),
      },
      {
        id: 'nav-upcoming',
        category: 'Navigate',
        label: 'Go to Upcoming & Backlog',
        hint: 'G U',
        icon: <Calendar className="h-4 w-4" />,
        run: () => router.push('/upcoming'),
      },
      {
        id: 'nav-settings',
        category: 'Navigate',
        label: 'Settings, Focus Rules & Pairing',
        icon: <Settings className="h-4 w-4" />,
        run: () => router.push('/settings'),
      },
      {
        id: 'toggle-theme',
        category: 'Appearance',
        label: `Switch to ${theme === 'light' ? 'Dark' : 'Light'} Mode`,
        icon: theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />,
        run: () => toggleTheme(),
      },
    ];

    if (onNewTask) {
      base.unshift({
        id: 'new-task',
        category: 'Actions',
        label: 'Create new commitment',
        hint: 'N',
        icon: <Plus className="h-4 w-4" />,
        run: onNewTask,
      });
    }
    if (onOpenLockIn) {
      base.splice(1, 0, {
        id: 'lock-in',
        category: 'Actions',
        label: 'Open Daily Lock-In & Capacity',
        icon: <Lock className="h-4 w-4" />,
        run: onOpenLockIn,
      });
    }
    if (onToggleFocusIsland) {
      base.splice(2, 0, {
        id: 'toggle-island',
        category: 'Desktop',
        label: 'Toggle Live Focus Island',
        hint: '⇧F',
        icon: <Focus className="h-4 w-4" />,
        run: onToggleFocusIsland,
      });
    }
    if (onOpenFocusTogether) {
      base.splice(3, 0, {
        id: 'focus-together',
        category: 'Collaborate',
        label: 'Start Focus Together shared session',
        icon: <Users className="h-4 w-4" />,
        run: onOpenFocusTogether,
      });
    }

    if (onOpenTask) {
      for (const t of tasks.slice(0, 20)) {
        base.push({
          id: `task-${t.id}`,
          category: 'Tasks',
          label: `Open task: ${t.title}`,
          icon: <Bell className="h-4 w-4" />,
          run: () => onOpenTask(t),
        });
      }
    }
    if (onDeclareBlockerOnTask) {
      for (const t of tasks.filter((x) => x.status !== 'done').slice(0, 10)) {
        base.push({
          id: `blocker-${t.id}`,
          category: 'Blockers',
          label: `Declare blocker on: ${t.title}`,
          icon: <ShieldAlert className="h-4 w-4" />,
          run: () => onDeclareBlockerOnTask(t),
        });
      }
    }

    return base;
  }, [
    router,
    theme,
    toggleTheme,
    onNewTask,
    onOpenLockIn,
    onToggleFocusIsland,
    onOpenFocusTogether,
    onOpenTask,
    onDeclareBlockerOnTask,
    tasks,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim();
    const list = q ? actions.filter((a) => fuzzyMatch(`${a.category} ${a.label}`, q)) : actions;
    if (!q && recentIds.length > 0) {
      return [...list].sort((a, b) => {
        const ia = recentIds.indexOf(a.id);
        const ib = recentIds.indexOf(b.id);
        if (ia === -1 && ib === -1) return 0;
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      });
    }
    return list;
  }, [actions, query, recentIds]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/25 px-4 pt-[14vh]"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Universal command palette"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSelectedIndex((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSelectedIndex((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            if (nlParsed && onQuickCreateParsed && filtered.length === 0) {
              e.preventDefault();
              void createParsedTask();
              return;
            }
            if (filtered[selectedIndex]) {
              e.preventDefault();
              recordRecent(filtered[selectedIndex].id);
              filtered[selectedIndex].run();
              setOpen(false);
            }
          }
        }}
        className="glass-floating w-full max-w-xl overflow-hidden rounded-[24px]"
      >
        <div className="flex items-center gap-3 border-b px-4">
          <Search className="h-4 w-4 text-[var(--text-tertiary)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder='Search commands or type e.g. "Finish API tomorrow 6pm 2h @Yuri"'
            autoFocus
            className="h-12 w-full bg-transparent text-[14.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
          />
          <kbd className="rounded border px-1.5 py-0.5 text-[11px] text-[var(--text-tertiary)]">
            ESC
          </kbd>
        </div>

        {/* Local Natural-Language Confirmation Preview */}
        {nlParsed && onQuickCreateParsed && (
          <div className="border-b bg-[var(--surface-secondary)] px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--status-progress)]">
                  <Sparkles className="h-3 w-3" />
                  <span>Parsed commitment preview</span>
                </p>
                <p className="mt-0.5 truncate text-[14px] font-semibold text-[var(--text-primary)]">
                  {nlParsed.title}
                </p>
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  Due: {nlParsed.dueLabel ?? 'Today +4h'} · Est:{' '}
                  {nlParsed.expectedMinutes ? `${nlParsed.expectedMinutes}m` : 'Not set (add e.g. 30m)'} · Assignee:{' '}
                  {nlParsed.assigneeName ?? 'You'}
                </p>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() => void createParsedTask()}
                className="shrink-0 rounded-[var(--radius-control)] bg-[var(--action-primary)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
              >
                {creating ? 'Creating…' : 'Create task'}
              </button>
            </div>
          </div>
        )}

        {createError && <p role="alert" className="px-4 py-2 text-sm text-[var(--status-overdue)]">{createError}</p>}
        <ul className="max-h-72 overflow-y-auto p-1.5">
          {filtered.length === 0 && !nlParsed ? (
            <li className="px-3 py-6 text-center text-[13px] text-[var(--text-tertiary)]">
              No matching commands
            </li>
          ) : (
            filtered.slice(0, 12).map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    recordRecent(item.id);
                    item.run();
                    setOpen(false);
                  }}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className="flex w-full items-center justify-between rounded-[var(--radius-control)] px-3 py-2.5 text-left text-[13.5px]"
                  style={{
                    backgroundColor:
                      idx === selectedIndex ? 'var(--surface-secondary)' : 'transparent',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="shrink-0 text-[var(--text-secondary)]">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="ml-2 shrink-0 text-[11px] text-[var(--text-tertiary)]">
                    {item.hint ?? item.category}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
