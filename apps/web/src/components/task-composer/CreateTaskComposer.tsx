'use client';

import { lockPageScroll } from '@/lib/scrollLock';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Flag,
  Link2,
  ListChecks,
  Plus,
  Repeat,
  RotateCcw,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import {
  formatMinutesCompact,
  parseSmartTaskInput,
  type EstimationInsight,
  type PriorityLevel,
  type ProofType,
  type RecurrenceRule,
  type SubtaskDraft,
  type TaskCategoryRecord,
  type TaskTemplateRecord,
} from '@tracker/shared';
import type { BoardResponse, MemberProfile, ReportItem, TaskItem } from '@/lib/types';
import type { OriginRect } from '@/components/motion/OriginAwareDrawer';
import {
  ElasticAvatar,
  ElasticButton,
  PhysicalToggle,
} from '@/components/motion/PhysicsPrimitives';
import { apiFetch } from '@/lib/api';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { MOTION_EASING, MOTION_SPRING, SPRINGS } from '@/styles/motion';
import { CategoryIcon, TaskCategoryPicker } from './TaskCategoryPicker';
import { formatDeadlineSummary, TaskDeadlinePicker } from './TaskDeadlinePicker';
import { TaskDurationControl } from './TaskDurationControl';
import { TaskTemplateMenu } from './TaskTemplateMenu';

export interface CreateTaskSubmissionPayload {
  title: string;
  description?: string;
  category: string;
  categoryId?: string | null;
  subcategoryId?: string | null;
  subcategoryName?: string | null;
  assigneeId: string;
  dueAt: string;
  expectedMinutes: number;
  commitToday: boolean;
  isPriority?: boolean;
  priorityLevel: PriorityLevel;
  requireProof: boolean;
  proofType: ProofType;
  requirePeerSignoff: boolean;
  reviewerId?: string | null;
  subtasks?: SubtaskDraft[];
  tags?: string[];
  acceptanceCriteria?: string | null;
  referenceLinks?: string[];
  scheduledStartAt?: string | null;
  reminderMinutesBefore?: number | null;
  recurrenceRule?: RecurrenceRule;
  dependsOnTaskId?: string | null;
  relatedReportId?: string | null;
  templateId?: string | null;
}

interface CreateTaskComposerProps {
  open: boolean;
  originRect: OriginRect | null;
  members: MemberProfile[];
  defaultAssigneeId: string;
  board?: BoardResponse;
  reports?: ReportItem[];
  onClose: () => void;
  onCreate: (payload: CreateTaskSubmissionPayload) => Promise<void>;
}

const PRIORITY_META: Record<
  PriorityLevel,
  { label: string; color: string; soft: string }
> = {
  urgent: {
    label: 'Urgent',
    color: 'var(--status-overdue)',
    soft: 'var(--status-overdue-soft)',
  },
  high: {
    label: 'High',
    color: 'var(--status-approval)',
    soft: 'var(--status-approval-soft)',
  },
  normal: {
    label: 'Normal',
    color: 'var(--text-secondary)',
    soft: 'var(--surface-secondary)',
  },
  low: {
    label: 'Low',
    color: 'var(--text-tertiary)',
    soft: 'var(--surface-secondary)',
  },
};

const AVAILABILITY_DOT: Record<string, string> = {
  focusing: 'var(--status-productive)',
  available: 'var(--status-completed)',
  away: 'var(--status-idle)',
  dnd: 'var(--status-approval)',
};

function buildDefaultDueDate(): Date {
  const now = new Date();
  const target = new Date(now);
  target.setHours(20, 0, 0, 0);
  if (target.getTime() <= now.getTime() + 15 * 60_000) {
    target.setTime(now.getTime() + 2 * 3_600_000);
    target.setMinutes(Math.ceil(target.getMinutes() / 15) * 15, 0, 0);
  }
  return target;
}

const AnimatedSwitch = PhysicalToggle;

export function CreateTaskComposer({
  open,
  originRect,
  members,
  defaultAssigneeId,
  board: propBoard,
  reports: propReports,
  onClose,
  onCreate,
}: CreateTaskComposerProps) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reducedMotion = Boolean(osReduced) || isReduced;
  const {
    syncStatus,
    categories,
    setCategories,
    templates,
    setTemplates,
    board: ctxBoard,
    reports: ctxReports,
  } = useWorkspace();

  const board = propBoard ?? ctxBoard;
  const reports = propReports ?? ctxReports;
  const isLive = syncStatus === 'live';

  // Core Composer State
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [showDescription, setShowDescription] = useState(false);
  const [assigneeId, setAssigneeId] = useState(defaultAssigneeId);
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState<string | null>(null);
  const [subcategoryName, setSubcategoryName] = useState<string | null>(null);
  const [priorityLevel, setPriorityLevel] = useState<PriorityLevel>('normal');
  const [priorityMenuOpen, setPriorityMenuOpen] = useState(false);
  const [dueDate, setDueDate] = useState<Date>(() => buildDefaultDueDate());
  const [deadlineSelected, setDeadlineSelected] = useState(false);
  const [expectedMinutes, setExpectedMinutes] = useState<number | null>(null);

  // Accountability Controls
  const [commitToday, setCommitToday] = useState(true);
  const [showRequirements, setShowRequirements] = useState(false);
  const [requireProof, setRequireProof] = useState(false);
  const [proofType, setProofType] = useState<ProofType>('any');
  const [requirePeerSignoff, setRequirePeerSignoff] = useState(false);
  const [reviewerId, setReviewerId] = useState<string>('');

  // Reusable Templates & Advanced Details
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [subtasks, setSubtasks] = useState<SubtaskDraft[]>([]);
  const [newSubtaskText, setNewSubtaskText] = useState('');
  const [dependsOnTaskId, setDependsOnTaskId] = useState<string>('');
  const [recurrenceRule, setRecurrenceRule] = useState<RecurrenceRule>('none');
  const [reminderMinutesBefore, setReminderMinutesBefore] = useState<number | null>(null);
  const [scheduledStartAt, setScheduledStartAt] = useState<string>('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [referenceLink, setReferenceLink] = useState('');
  const [relatedReportId, setRelatedReportId] = useState('');

  // NLP Tracking & Inline Autocomplete
  const [suppressedTokens, setSuppressedTokens] = useState<Set<string>>(() => new Set());
  const [ambiguousConfirmed, setAmbiguousConfirmed] = useState(false);

  // Submission & Focus Management
  const [submitting, setSubmitting] = useState(false);
  const [confirmedCheck, setConfirmedCheck] = useState(false);
  const [createAnother, setCreateAnother] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [estimationHint, setEstimationHint] = useState<EstimationInsight | null>(null);
  const [mounted, setMounted] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const descRef = useRef<HTMLTextAreaElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Sync defaultAssigneeId when opening from a specific column
  useEffect(() => {
    if (open) {
      setTitle('');
      setDescription('');
      setShowDescription(false);
      setAssigneeId(defaultAssigneeId);
      setCategoryId('');
      setSubcategoryId(null);
      setSubcategoryName(null);
      setPriorityLevel('normal');
      setExpectedMinutes(null);
      setDueDate(buildDefaultDueDate());
      setDeadlineSelected(false);
      setCommitToday(true);
      setRequireProof(false);
      setRequirePeerSignoff(false);
      setReviewerId('');
      setShowRequirements(false);
      setShowMoreOptions(false);
      setSubtasks([]);
      setTags([]);
      setActiveTemplateId(null);
      setSuppressedTokens(new Set());
      setError(null);
      setConfirmedCheck(false);
      setPriorityMenuOpen(false);
    }
  }, [open, defaultAssigneeId]);

  // Reset reviewer if assignee matches reviewer (prevent self-approval)
  useEffect(() => {
    if (reviewerId && reviewerId === assigneeId) {
      setReviewerId('');
    }
  }, [assigneeId, reviewerId]);

  const onCloseRef = useRef(onClose);
  const priorityMenuOpenRef = useRef(priorityMenuOpen);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    priorityMenuOpenRef.current = priorityMenuOpen;
  }, [priorityMenuOpen]);

  // Body scroll lock (layout-safe thanks to html scrollbar-gutter: stable) + focus trap & restoration
  useEffect(() => {
    if (!open) {
      if (previousFocusRef.current) {
        previousFocusRef.current.focus?.();
        previousFocusRef.current = null;
      }
      return;
    }

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const unlockScroll = lockPageScroll();

    const focusTimer = setTimeout(() => {
      titleRef.current?.focus();
    }, 35);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (priorityMenuOpenRef.current) {
          e.stopPropagation();
          setPriorityMenuOpen(false);
          return;
        }
        if (!submittingRef.current) {
          onCloseRef.current();
        }
        return;
      }

      if (e.key === 'Tab' && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      unlockScroll();
    };
  }, [open]);

  // Live historical estimation hint when live
  useEffect(() => {
    if (!open || !isLive || !categoryId || expectedMinutes === null) {
      setEstimationHint(null);
      return;
    }
    apiFetch<{ insight: EstimationInsight }>(
      `/api/estimation/insight?category=${encodeURIComponent(categoryId)}&expectedMinutes=${expectedMinutes}`
    )
      .then((res) => setEstimationHint(res.insight))
      .catch(() => setEstimationHint(null));
  }, [open, isLive, categoryId, expectedMinutes]);

  // Deterministic Local NLP parsing on title text
  const parsedNlp = useMemo(() => {
    if (!title.trim()) return null;
    return parseSmartTaskInput(title, members, categories);
  }, [title, members, categories]);

  useEffect(() => {
    setAmbiguousConfirmed(false);
  }, [title]);

  // Inline @ / # / ! trigger suggestions right below the title input
  const triggerMatch = useMemo(() => {
    const m = title.match(/(?:^|\s)([@#!])([a-zA-Z0-9_-]*)$/);
    if (!m) return null;
    return { sigil: m[1] as '@' | '#' | '!', query: m[2].toLowerCase() };
  }, [title]);

  const inlineSuggestions = useMemo(() => {
    if (!triggerMatch) return [];
    const { sigil, query } = triggerMatch;
    if (sigil === '@') {
      return members
        .filter((m) => m.name.toLowerCase().includes(query))
        .map((m) => ({
          id: m.id,
          label: `@${m.name}`,
          insertText: `@${m.name}`,
          hint: m.availabilityStatus,
          onApply: () => setAssigneeId(m.id),
        }));
    }
    if (sigil === '#') {
      return categories
        .filter(
          (c) =>
            !c.isArchived &&
            (c.name.toLowerCase().includes(query) || c.slug.includes(query))
        )
        .slice(0, 6)
        .map((c) => ({
          id: c.id,
          label: `#${c.name}`,
          insertText: `#${c.name.replace(/\s+/g, '-')}`,
          hint: c.parentId ? 'Subcategory' : 'Category',
          onApply: () => {
            if (c.parentId) {
              setCategoryId(c.parentId);
              setSubcategoryId(c.id);
              setSubcategoryName(c.name);
            } else {
              setCategoryId(c.id);
              setSubcategoryId(null);
              setSubcategoryName(null);
            }
          },
        }));
    }
    return (['urgent', 'high', 'normal', 'low'] as PriorityLevel[])
      .filter((p) => p.includes(query))
      .map((p) => ({
        id: p,
        label: `!${PRIORITY_META[p].label}`,
        insertText: `!${PRIORITY_META[p].label}`,
        hint: 'Priority',
        onApply: () => setPriorityLevel(p),
      }));
  }, [triggerMatch, members, categories]);

  const insertSuggestionToken = (insertText: string, sideEffect: () => void) => {
    setTitle((prev) =>
      prev.replace(/([@#!][a-zA-Z0-9_-]*)$/, `${insertText} `)
    );
    sideEffect();
    titleRef.current?.focus();
  };

  const effectiveAssigneeId =
    parsedNlp?.assignee?.id && !suppressedTokens.has('assignee')
      ? parsedNlp.assignee.id
      : assigneeId;
  const effectiveCategoryId =
    parsedNlp?.category && !suppressedTokens.has('category')
      ? parsedNlp.category.categoryId
      : categoryId;
  const effectiveSubcategoryId =
    parsedNlp?.category && !suppressedTokens.has('category')
      ? parsedNlp.category.subcategoryId
      : subcategoryId;
  const effectiveSubcategoryName =
    parsedNlp?.category && !suppressedTokens.has('category')
      ? parsedNlp.category.subcategoryName
      : subcategoryName;
  const effectivePriorityLevel =
    parsedNlp?.priority && !suppressedTokens.has('priority')
      ? parsedNlp.priority.level
      : priorityLevel;
  const effectiveMinutes =
    parsedNlp?.duration && !suppressedTokens.has('duration')
      ? parsedNlp.duration.minutes
      : expectedMinutes;
  const effectiveDueDate = useMemo(
    () =>
      parsedNlp?.deadline && !suppressedTokens.has('deadline')
        ? new Date(parsedNlp.deadline.dueAtIso)
        : dueDate,
    [parsedNlp, suppressedTokens, dueDate]
  );

  const activeCategoryName = useMemo(() => {
    const parent = categories.find((c) => c.id === effectiveCategoryId);
    if (!parent) return 'General';
    return effectiveSubcategoryName
      ? `${parent.name} · ${effectiveSubcategoryName}`
      : parent.name;
  }, [categories, effectiveCategoryId, effectiveSubcategoryName]);

  // Live capacity info & commitment cap check for chosen assignee
  const assigneeCol = useMemo(
    () => board.columns.find((c) => c.member.id === effectiveAssigneeId),
    [board.columns, effectiveAssigneeId]
  );

  const assigneeStats = useMemo(() => {
    if (!assigneeCol) {
      return { committedCount: 0, cap: board.dailyCommitCap, remainingMin: 480, overCap: false };
    }
    const activeItems = [
      ...assigneeCol.overdue,
      ...assigneeCol.inProgress,
      ...assigneeCol.committedToday,
    ];
    const committedMins = activeItems.reduce(
      (sum, t) => sum + Math.max(5, t.expectedMinutes - Math.round(t.actualSeconds / 60)),
      0
    );
    const dailyBudgetMins = 8 * 60;
    return {
      committedCount: activeItems.length,
      cap: board.dailyCommitCap,
      remainingMin: Math.max(0, dailyBudgetMins - committedMins),
      overCap: activeItems.length >= board.dailyCommitCap,
      overloadedHours: committedMins > dailyBudgetMins,
    };
  }, [assigneeCol, board.dailyCommitCap]);

  // All tasks in workspace for optional dependency selector
  const existingTasks: TaskItem[] = useMemo(
    () =>
      board.columns.flatMap((c) => [
        ...c.overdue,
        ...c.inProgress,
        ...c.committedToday,
        ...c.pendingSignoff,
      ]),
    [board.columns]
  );

  const applyTemplate = useCallback(
    (tpl: TaskTemplateRecord) => {
      setActiveTemplateId(tpl.id);
      setCategoryId(tpl.categoryId);
      setSubcategoryId(tpl.subcategoryId);
      const sub = tpl.subcategoryId
        ? categories.find((c) => c.id === tpl.subcategoryId)
        : null;
      setSubcategoryName(sub?.name ?? null);
      setExpectedMinutes(tpl.expectedMinutes);
      setPriorityLevel(tpl.priorityLevel);
      setRequireProof(tpl.requireProof);
      setProofType(tpl.proofType);
      setRequirePeerSignoff(tpl.requirePeerSignoff);
      if (tpl.requireProof || tpl.requirePeerSignoff) {
        setShowRequirements(true);
      }
      if (tpl.descriptionTemplate && !description.trim()) {
        setDescription(tpl.descriptionTemplate);
        setShowDescription(true);
      }
      if (tpl.titlePrefix && !title.trim()) {
        setTitle(tpl.titlePrefix);
      }
      if (tpl.checklist.length > 0) {
        setSubtasks(
          tpl.checklist.map((item, idx) => ({
            id: `sub-${Date.now()}-${idx}`,
            title: item,
            done: false,
          }))
        );
        setShowMoreOptions(true);
      }
      // Never reuse expired deadlines — reset cleanly to valid future deadline
      setDueDate((prev) =>
        prev.getTime() < Date.now() + 5 * 60_000 ? buildDefaultDueDate() : prev
      );
      setError(null);
      titleRef.current?.focus();
    },
    [categories, description, title]
  );

  const submitForm = async (addAnotherOverride?: boolean) => {
    if (submittingRef.current) return;

    const keepOpenAfter = addAnotherOverride ?? createAnother;

    // Resolve effective values cleanly from NLP chips (unless suppressed) + explicit controls
    const useParsedAssignee =
      parsedNlp?.assignee &&
      parsedNlp.assignee.id &&
      !suppressedTokens.has('assignee');
    const useParsedCategory =
      parsedNlp?.category && !suppressedTokens.has('category');
    const useParsedPriority =
      parsedNlp?.priority && !suppressedTokens.has('priority');
    const useParsedDuration =
      parsedNlp?.duration && !suppressedTokens.has('duration');
    const useParsedDeadline =
      parsedNlp?.deadline && !suppressedTokens.has('deadline');

    if (
      useParsedDeadline &&
      parsedNlp?.deadline?.isAmbiguous &&
      !ambiguousConfirmed
    ) {
      setAmbiguousConfirmed(true);
      setDueDate(new Date(parsedNlp.deadline.dueAtIso));
      setError(
        parsedNlp.deadline.ambiguityNote ||
          'Please verify the resolved deadline time, then submit again.'
      );
      return;
    }

    const finalTitle =
      (parsedNlp?.tokensRecognized ? parsedNlp.cleanTitle : title).trim() ||
      title.trim();

    if (!finalTitle) {
      setError('Enter a task title.');
      titleRef.current?.focus();
      return;
    }

    if (!effectiveCategoryId) {
      setError('Choose a category for this task.');
      return;
    }

    if (!deadlineSelected && !useParsedDeadline) {
      setError('Choose a deadline date and time.');
      return;
    }

    const finalAssigneeId =
      (useParsedAssignee ? parsedNlp!.assignee!.id! : assigneeId) ||
      defaultAssigneeId;

    const finalDue = useParsedDeadline
      ? new Date(parsedNlp!.deadline!.dueAtIso)
      : dueDate;

    if (finalDue.getTime() < Date.now() - 60_000) {
      setError('Deadline cannot be in the past.');
      return;
    }

    const targetCol = board.columns.find((c) => c.member.id === finalAssigneeId);
    const targetCommitted = targetCol
      ? targetCol.overdue.length +
        targetCol.inProgress.length +
        targetCol.committedToday.length
      : 0;
    if (commitToday && targetCommitted >= board.dailyCommitCap) {
      setError(
        `${targetCol?.member.name ?? 'Teammate'} has reached ${board.dailyCommitCap}/${board.dailyCommitCap} committed tasks today. Turn off "Commit today" to save to Upcoming.`
      );
      return;
    }

    if (requirePeerSignoff && reviewerId && reviewerId === finalAssigneeId) {
      setError('A teammate must approve the task; self-approval is not allowed.');
      return;
    }

    const finalCategoryId = useParsedCategory
      ? parsedNlp!.category!.categoryId
      : categoryId;
    const finalSubcategoryId = useParsedCategory
      ? parsedNlp!.category!.subcategoryId
      : subcategoryId;
    const finalSubcategoryName = useParsedCategory
      ? parsedNlp!.category!.subcategoryName
      : subcategoryName;
    const finalPriority = useParsedPriority
      ? parsedNlp!.priority!.level
      : priorityLevel;
    const finalMinutes = useParsedDuration
      ? parsedNlp!.duration!.minutes
      : expectedMinutes;

    if (finalMinutes === null || finalMinutes < 5) {
      setError('Choose an estimated duration for this task.');
      return;
    }

    const payload: CreateTaskSubmissionPayload = {
      title: finalTitle,
      description: description.trim() || undefined,
      category: finalCategoryId,
      categoryId: finalCategoryId,
      subcategoryId: finalSubcategoryId,
      subcategoryName: finalSubcategoryName,
      assigneeId: finalAssigneeId,
      dueAt: finalDue.toISOString(),
      expectedMinutes: Math.max(5, Math.min(1440, finalMinutes)),
      commitToday,
      isPriority: finalPriority === 'urgent' || finalPriority === 'high',
      priorityLevel: finalPriority,
      requireProof,
      proofType: requireProof ? proofType : 'any',
      requirePeerSignoff,
      reviewerId: requirePeerSignoff && reviewerId ? reviewerId : null,
      subtasks: subtasks.length > 0 ? subtasks : undefined,
      tags: tags.length > 0 ? tags : undefined,
      acceptanceCriteria: acceptanceCriteria.trim() || null,
      referenceLinks:
        referenceLink.trim() && /^https?:\/\//i.test(referenceLink.trim())
          ? [referenceLink.trim()]
          : undefined,
      scheduledStartAt: scheduledStartAt
        ? new Date(scheduledStartAt).toISOString()
        : null,
      reminderMinutesBefore,
      recurrenceRule,
      dependsOnTaskId: dependsOnTaskId || null,
      relatedReportId: relatedReportId || null,
      templateId: activeTemplateId,
    };

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      await onCreate(payload);
      setConfirmedCheck(true);

      const finishDelay = reducedMotion ? 100 : 320;
      setTimeout(() => {
        submittingRef.current = false;
        setSubmitting(false);
        setConfirmedCheck(false);

        if (keepOpenAfter) {
          // Retain assignee, category, priority & template; reset task-specific fields cleanly
          setTitle('');
          setDescription('');
          setShowDescription(false);
          setSubtasks([]);
          setAcceptanceCriteria('');
          setReferenceLink('');
          setSuppressedTokens(new Set());
          setDueDate((prev) =>
            prev.getTime() < Date.now() + 5 * 60_000
              ? buildDefaultDueDate()
              : prev
          );
          titleRef.current?.focus();
        } else {
          setTitle('');
          setDescription('');
          setShowDescription(false);
          setSubtasks([]);
          setTags([]);
          setAcceptanceCriteria('');
          setReferenceLink('');
          setDependsOnTaskId('');
          setRelatedReportId('');
          setSuppressedTokens(new Set());
          setActiveTemplateId(null);
          onClose();
        }
      }, finishDelay);
    } catch (err: unknown) {
      submittingRef.current = false;
      setSubmitting(false);
      setConfirmedCheck(false);
      setError((err as Error)?.message || 'Could not create task. Check details and retry.');
    }
  };

  // Origin-aware FLIP morph from + New Task trigger (keeps inner text distortion-free)
  let initialOffsetX = 0;
  let initialOffsetY = 18;
  let initialScaleX = 0.94;
  let initialScaleY = 0.92;
  let initialRadius = 28;
  if (originRect && typeof window !== 'undefined') {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const ox = originRect.left + originRect.width / 2;
    const oy = originRect.top + originRect.height / 2;
    const factor = intensity === 'reduced' ? 0 : intensity === 'standard' ? 0.45 : 0.65;
    initialOffsetX = Math.max(-420, Math.min(420, (ox - cx) * factor));
    initialOffsetY = Math.max(-320, Math.min(320, (oy - cy) * factor));
    initialScaleX = Math.max(0.62, Math.min(0.94, originRect.width / 560));
    initialScaleY = Math.max(0.55, Math.min(0.92, originRect.height / 420));
    initialRadius = originRect.borderRadius ?? 12;
  }

  const eligibleReviewers = members.filter((m) => m.id !== effectiveAssigneeId);

  const modalTree = (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-6"
          role="presentation"
        >
          {/* Full-Viewport Blurred Backdrop covering navbar, board, and timers */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: MOTION_EASING.standard }}
            onClick={() => !submittingRef.current && onClose()}
            className="modal-backdrop"
            aria-hidden="true"
          />

          {/* Opaque Floating Task Composer Surface */}
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="New task"
            initial={
              reducedMotion
                ? { opacity: 0 }
                : {
                    opacity: 0.35,
                    x: initialOffsetX,
                    y: initialOffsetY,
                    scaleX: initialScaleX,
                    scaleY: initialScaleY,
                    borderRadius: initialRadius,
                  }
            }
            animate={{
              opacity: 1,
              x: 0,
              y: 0,
              scaleX: confirmedCheck ? 0.98 : 1,
              scaleY: confirmedCheck ? 0.98 : 1,
              borderRadius: 28,
            }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : {
                    opacity: 0,
                    x: initialOffsetX,
                    y: initialOffsetY,
                    scaleX: initialScaleX,
                    scaleY: initialScaleY,
                    borderRadius: initialRadius,
                  }
            }
            transition={reducedMotion ? { duration: 0.05 } : SPRINGS.heavy}
            className="modal-surface relative z-10 flex max-h-[92vh] w-full max-w-[780px] flex-col overflow-hidden rounded-t-[28px] text-[var(--text-primary)] outline-none sm:rounded-[28px]"
          >
            {/* 1. Compact Header */}
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--hairline)] px-6 py-4">
              <div className="flex items-center gap-3">
                <h2 className="text-[16px] font-semibold tracking-[-0.015em]">
                  New task
                </h2>
              </div>

              <div className="flex items-center gap-2">
                <TaskTemplateMenu
                  templates={templates}
                  setTemplates={setTemplates}
                  activeTemplateId={activeTemplateId}
                  isLive={isLive}
                  currentConfig={{
                    title,
                    description,
                    categoryId,
                    subcategoryId,
                    expectedMinutes: expectedMinutes ?? 30,
                    priorityLevel,
                    requireProof,
                    proofType,
                    requirePeerSignoff,
                    checklist: subtasks.map((s) => s.title),
                  }}
                  onApplyTemplate={applyTemplate}
                />

                <button
                  type="button"
                  onClick={() => !submittingRef.current && onClose()}
                  aria-label="Close new task composer"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {/* Scrollable Body (fits comfortably on 1366x768) */}
            <form
              id="create-task-composer-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submitForm();
              }}
              className="flex-1 space-y-5 overflow-y-auto px-7 py-6"
            >
              {/* 2 & 3. Borderless Large Title Input + Natural-Language Chips */}
              <div className="relative space-y-2">
                <textarea
                  ref={titleRef}
                  rows={1}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    e.target.style.height = 'auto';
                    e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px`;
                  }}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void submitForm(e.shiftKey ? true : undefined);
                      return;
                    }
                    if (
                      e.key === 'Enter' &&
                      !e.shiftKey &&
                      inlineSuggestions.length > 0
                    ) {
                      e.preventDefault();
                      const first = inlineSuggestions[0];
                      insertSuggestionToken(first.insertText, first.onApply);
                    }
                  }}
                  placeholder="What needs to get done?"
                  aria-label="Task title"
                  className="w-full resize-none bg-transparent text-[22px] leading-[1.3] font-medium tracking-[-0.02em] text-[var(--text-primary)] outline-none focus-visible:outline-none placeholder:text-[var(--text-tertiary)] sm:text-[23px]"
                />

                {/* Inline @ / # / ! Autocomplete Popover */}
                {inlineSuggestions.length > 0 && (
                  <div className="modal-surface z-30 flex flex-wrap gap-1.5 !rounded-[14px] p-2 shadow-lg">
                    {inlineSuggestions.map((sug) => (
                      <button
                        key={sug.id}
                        type="button"
                        onClick={() =>
                          insertSuggestionToken(sug.insertText, sug.onApply)
                        }
                        className="inline-flex h-7 items-center gap-1.5 rounded-[9px] bg-[var(--surface-secondary)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--border-hover)]"
                      >
                        <span>{sug.label}</span>
                        <span className="text-[10.5px] text-[var(--text-tertiary)]">
                          {sug.hint}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Recognized NLP Contextual Chips */}
                <AnimatePresence initial={false}>
                  {parsedNlp?.tokensRecognized && (
                    <motion.div
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={MOTION_SPRING.snappy}
                      className="flex flex-wrap items-center gap-1.5 pt-0.5"
                    >
                      {parsedNlp.assignee && !suppressedTokens.has('assignee') && (
                        <span className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--surface-secondary)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)]">
                          <span>
                            {parsedNlp.assignee.confidence === 'exact'
                              ? `Assign: ${parsedNlp.assignee.name}`
                              : `Unknown assignee "${parsedNlp.assignee.name}"`}
                          </span>
                          <button
                            type="button"
                            aria-label="Remove parsed assignee"
                            onClick={() =>
                              setSuppressedTokens((s) => new Set(s).add('assignee'))
                            }
                            className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      )}

                      {parsedNlp.category && !suppressedTokens.has('category') && (
                        <span className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--surface-secondary)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)]">
                          <span>
                            {parsedNlp.category.subcategoryName
                              ? `${parsedNlp.category.categoryName} · ${parsedNlp.category.subcategoryName}`
                              : parsedNlp.category.categoryName}
                          </span>
                          <button
                            type="button"
                            aria-label="Remove parsed category"
                            onClick={() =>
                              setSuppressedTokens((s) => new Set(s).add('category'))
                            }
                            className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      )}

                      {parsedNlp.priority && !suppressedTokens.has('priority') && (
                        <span
                          className="inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium"
                          style={{
                            backgroundColor: PRIORITY_META[parsedNlp.priority.level].soft,
                            color: PRIORITY_META[parsedNlp.priority.level].color,
                          }}
                        >
                          <span>{PRIORITY_META[parsedNlp.priority.level].label}</span>
                          <button
                            type="button"
                            aria-label="Remove parsed priority"
                            onClick={() =>
                              setSuppressedTokens((s) => new Set(s).add('priority'))
                            }
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      )}

                      {parsedNlp.duration && !suppressedTokens.has('duration') && (
                        <span className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--surface-secondary)] px-2.5 tabular-nums text-[11.5px] font-medium text-[var(--text-primary)]">
                          <span>{parsedNlp.duration.label}</span>
                          <button
                            type="button"
                            aria-label="Remove parsed duration"
                            onClick={() =>
                              setSuppressedTokens((s) => new Set(s).add('duration'))
                            }
                            className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      )}

                      {parsedNlp.deadline && !suppressedTokens.has('deadline') && (
                        <span
                          className="inline-flex h-6 items-center gap-1 rounded-full px-2.5 tabular-nums text-[11.5px] font-medium"
                          style={{
                            backgroundColor: parsedNlp.deadline.isAmbiguous
                              ? 'var(--status-approval-soft)'
                              : 'var(--surface-secondary)',
                            color: parsedNlp.deadline.isAmbiguous
                              ? 'var(--status-approval)'
                              : 'var(--text-primary)',
                          }}
                        >
                          <span>Due: {parsedNlp.deadline.label}</span>
                          <button
                            type="button"
                            aria-label="Remove parsed deadline"
                            onClick={() =>
                              setSuppressedTokens((s) => new Set(s).add('deadline'))
                            }
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* + Add description */}
                {!showDescription ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowDescription(true);
                      setTimeout(() => descRef.current?.focus(), 30);
                    }}
                    className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add description</span>
                  </button>
                ) : (
                  <textarea
                    ref={descRef}
                    rows={2}
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(180, e.target.scrollHeight)}px`;
                    }}
                    placeholder="Notes, links, or checklist context…"
                    aria-label="Task description"
                    className="w-full resize-none rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-[13.5px] leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--border-hover)]"
                  />
                )}
              </div>

              {/* 4. Avatar-Based Assignment */}
              <div className="space-y-2 border-t border-[var(--hairline)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                    Assign to
                  </span>
                  <span className="tabular-nums text-[12px] text-[var(--text-secondary)]">
                    {assigneeStats.overCap ? (
                      <span className="font-medium text-[var(--status-approval)]">
                        {members.find((m) => m.id === effectiveAssigneeId)?.name} ·{' '}
                        {assigneeStats.committedCount}/{assigneeStats.cap} committed today
                      </span>
                    ) : (
                      <span>
                        {members.find((m) => m.id === effectiveAssigneeId)?.name} ·{' '}
                        {formatMinutesCompact(assigneeStats.remainingMin)} available
                      </span>
                    )}
                  </span>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Assign to teammate"
                  className="flex flex-wrap items-center gap-2.5"
                >
                  {members.map((m) => {
                    const selected = m.id === effectiveAssigneeId;
                    const isSelf = m.id === defaultAssigneeId;
                    const dotColor =
                      AVAILABILITY_DOT[m.availabilityStatus] ??
                      AVAILABILITY_DOT.available;

                    return (
                      <motion.button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        whileTap={reducedMotion ? undefined : { scale: 0.96 }}
                        onClick={() => {
                          setAssigneeId(m.id);
                          setSuppressedTokens((s) => new Set(s).add('assignee'));
                        }}
                        className="relative flex items-center gap-2.5 rounded-[14px] border px-3 py-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-primary)]"
                        style={{
                          borderColor: selected
                            ? 'var(--text-primary)'
                            : 'var(--border-subtle)',
                          backgroundColor: selected
                            ? 'var(--surface-secondary)'
                            : 'transparent',
                          opacity: selected ? 1 : 0.65,
                        }}
                      >
                        <ElasticAvatar
                          initials={m.name.slice(0, 2).toUpperCase()}
                          size={32}
                          selected={selected}
                          statusColor={dotColor}
                        />

                        <span className="text-[13px] font-medium text-[var(--text-primary)]">
                          {m.name}
                          {isSelf && (
                            <span className="ml-1 text-[11.5px] font-normal text-[var(--text-tertiary)]">
                              · Me
                            </span>
                          )}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* 5. Category & Priority Controls */}
              <div className="flex flex-wrap items-center gap-2.5">
                <TaskCategoryPicker
                  categories={categories}
                  setCategories={setCategories}
                  selectedCategoryId={effectiveCategoryId}
                  selectedSubcategoryId={effectiveSubcategoryId}
                  isLive={isLive}
                  onSelect={(catId, subId, subName) => {
                    setCategoryId(catId);
                    setSubcategoryId(subId);
                    setSubcategoryName(subName);
                    setSuppressedTokens((s) => new Set(s).add('category'));
                  }}
                />

                {/* Contextual Priority Chip & Popover */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setPriorityMenuOpen((v) => !v)}
                    onKeyDown={(e) => {
                      const pick = (p: PriorityLevel) => {
                        setPriorityLevel(p);
                        setSuppressedTokens((s) => new Set(s).add('priority'));
                      };
                      if (e.key === '1') pick('urgent');
                      else if (e.key === '2') pick('high');
                      else if (e.key === '3') pick('normal');
                      else if (e.key === '4') pick('low');
                    }}
                    aria-expanded={priorityMenuOpen}
                    aria-label={`Priority: ${PRIORITY_META[effectivePriorityLevel].label}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border border-[var(--border-subtle)] px-3 text-[13px] font-medium transition-colors hover:border-[var(--border-hover)]"
                    style={{
                      backgroundColor: PRIORITY_META[effectivePriorityLevel].soft,
                      color: PRIORITY_META[effectivePriorityLevel].color,
                    }}
                  >
                    <Flag className="h-3.5 w-3.5" />
                    <span>{PRIORITY_META[effectivePriorityLevel].label}</span>
                  </button>

                  <AnimatePresence>
                    {priorityMenuOpen && (
                      <>
                        <div
                          className="fixed inset-0 z-20"
                          onClick={() => setPriorityMenuOpen(false)}
                          aria-hidden="true"
                        />
                        <motion.div
                          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.98 }}
                          transition={MOTION_SPRING.snappy}
                          className="modal-surface absolute left-0 top-full z-30 mt-2 w-44 !rounded-[16px] p-1.5 shadow-xl"
                        >
                          {(['urgent', 'high', 'normal', 'low'] as PriorityLevel[]).map(
                            (lvl, idx) => {
                              const active = effectivePriorityLevel === lvl;
                              return (
                                <button
                                  key={lvl}
                                  type="button"
                                  onClick={() => {
                                    setPriorityLevel(lvl);
                                    setSuppressedTokens((s) => new Set(s).add('priority'));
                                    setPriorityMenuOpen(false);
                                  }}
                                  className="flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-[13px] font-medium hover:bg-[var(--surface-secondary)]"
                                >
                                  <span
                                    className="flex items-center gap-2"
                                    style={{ color: PRIORITY_META[lvl].color }}
                                  >
                                    <Flag className="h-3.5 w-3.5" />
                                    <span className="text-[var(--text-primary)]">
                                      {PRIORITY_META[lvl].label}
                                    </span>
                                  </span>
                                  <span className="tabular-nums text-[11px] text-[var(--text-tertiary)]">
                                    {active ? '✓' : idx + 1}
                                  </span>
                                </button>
                              );
                            }
                          )}
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>

                {/* Smart Deadline Chip */}
                <TaskDeadlinePicker
                  dueDate={effectiveDueDate}
                  isSelected={deadlineSelected || Boolean(parsedNlp?.deadline && !suppressedTokens.has('deadline'))}
                  onChange={(d) => {
                    setDueDate(d);
                    setDeadlineSelected(true);
                    setSuppressedTokens((s) => new Set(s).add('deadline'));
                  }}
                />
              </div>

              {/* 6. Expected Duration Control */}
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Estimated duration
                </span>
                <TaskDurationControl
                  minutes={effectiveMinutes}
                  onChange={(m) => {
                    setExpectedMinutes(m);
                    setSuppressedTokens((s) => new Set(s).add('duration'));
                  }}
                  estimationHint={estimationHint}
                />
              </div>

              {/* 7. Simplified Accountability Switches */}
              <div className="space-y-3 border-t border-[var(--hairline)] pt-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[13.5px] font-medium text-[var(--text-primary)]">
                      Commit today
                    </p>
                    <p className="text-[12px] text-[var(--text-tertiary)]">
                      {assigneeStats.overCap
                        ? `${members.find((m) => m.id === assigneeId)?.name} reached ${assigneeStats.cap}/${assigneeStats.cap} today — save to Upcoming instead`
                        : `${assigneeStats.committedCount} of ${assigneeStats.cap} daily slots used`}
                    </p>
                  </div>
                  <AnimatedSwitch
                    checked={commitToday}
                    onChange={setCommitToday}
                    label="Commit today"
                  />
                </div>

                {/* Collapsible Completion Requirements */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowRequirements((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ChevronRight
                      className={`h-3.5 w-3.5 transition-transform ${showRequirements ? 'rotate-90' : ''}`}
                    />
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Completion requirements</span>
                    {(requireProof || requirePeerSignoff) && (
                      <span className="rounded-full bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]">
                        {[
                          requireProof && `Proof (${proofType})`,
                          requirePeerSignoff && 'Peer approval',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </button>

                  <AnimatePresence initial={false}>
                    {showRequirements && (
                      <motion.div
                        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        transition={MOTION_SPRING.snappy}
                        className="mt-2.5 space-y-3 overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3.5"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-[13px] font-medium">Require proof</span>
                          <AnimatedSwitch
                            checked={requireProof}
                            onChange={setRequireProof}
                            label="Require proof"
                          />
                        </div>

                        {requireProof && (
                          <div className="flex flex-wrap gap-1.5 pl-1">
                            {(['any', 'note', 'link', 'screenshot', 'document'] as ProofType[]).map(
                              (pt) => (
                                <button
                                  key={pt}
                                  type="button"
                                  onClick={() => setProofType(pt)}
                                  className="h-7 rounded-[9px] border px-2.5 text-[11.5px] font-medium capitalize transition-colors"
                                  style={{
                                    borderColor:
                                      proofType === pt
                                        ? 'var(--text-primary)'
                                        : 'var(--border-subtle)',
                                    backgroundColor:
                                      proofType === pt
                                        ? 'var(--surface-primary)'
                                        : 'transparent',
                                  }}
                                >
                                  {pt === 'any' ? 'Any proof' : pt}
                                </button>
                              )
                            )}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2.5">
                          <span className="text-[13px] font-medium">Peer approval</span>
                          <AnimatedSwitch
                            checked={requirePeerSignoff}
                            onChange={setRequirePeerSignoff}
                            label="Peer approval"
                          />
                        </div>

                        {requirePeerSignoff && (
                          <div className="flex flex-wrap items-center gap-1.5 pl-1">
                            <span className="mr-1 text-[11.5px] text-[var(--text-tertiary)]">
                              Reviewer:
                            </span>
                            <button
                              type="button"
                              onClick={() => setReviewerId('')}
                              className="h-7 rounded-[9px] border px-2.5 text-[11.5px] font-medium"
                              style={{
                                borderColor:
                                  reviewerId === ''
                                    ? 'var(--text-primary)'
                                    : 'var(--border-subtle)',
                              }}
                            >
                              Any eligible teammate
                            </button>
                            {eligibleReviewers.map((peer) => (
                              <button
                                key={peer.id}
                                type="button"
                                onClick={() => setReviewerId(peer.id)}
                                className="h-7 rounded-[9px] border px-2.5 text-[11.5px] font-medium"
                                style={{
                                  borderColor:
                                    reviewerId === peer.id
                                      ? 'var(--text-primary)'
                                      : 'var(--border-subtle)',
                                }}
                              >
                                {peer.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* 8. Discreet Expandable "More options" */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowMoreOptions((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${showMoreOptions ? 'rotate-180' : ''}`}
                    />
                    <span>More options</span>
                    <span className="text-[11.5px] text-[var(--text-tertiary)]">
                      {subtasks.length > 0 ? `${subtasks.length} subtasks · ` : ''}
                      Subtasks, dependencies, recurrence, tags
                    </span>
                  </button>

                  <AnimatePresence initial={false}>
                    {showMoreOptions && (
                      <motion.div
                        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        transition={MOTION_SPRING.snappy}
                        className="mt-2.5 space-y-3.5 overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3.5 text-[12.5px]"
                      >
                        {/* Subtasks */}
                        <div className="space-y-2">
                          <span className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                            <ListChecks className="h-3.5 w-3.5" />
                            <span>Subtasks</span>
                          </span>
                          {subtasks.map((st) => (
                            <div
                              key={st.id}
                              className="flex items-center justify-between gap-2 rounded-[9px] bg-[var(--surface-primary)] px-2.5 py-1.5"
                            >
                              <span className="truncate text-[var(--text-primary)]">
                                {st.title}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setSubtasks((prev) =>
                                    prev.filter((item) => item.id !== st.id)
                                  )
                                }
                                className="text-[var(--text-tertiary)] hover:text-[var(--status-overdue)]"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={newSubtaskText}
                              onChange={(e) => setNewSubtaskText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && newSubtaskText.trim()) {
                                  e.preventDefault();
                                  setSubtasks((prev) => [
                                    ...prev,
                                    {
                                      id: `st-${Date.now()}`,
                                      title: newSubtaskText.trim(),
                                      done: false,
                                    },
                                  ]);
                                  setNewSubtaskText('');
                                }
                              }}
                              placeholder="Add subtask step…"
                              className="h-8 flex-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (!newSubtaskText.trim()) return;
                                setSubtasks((prev) => [
                                  ...prev,
                                  {
                                    id: `st-${Date.now()}`,
                                    title: newSubtaskText.trim(),
                                    done: false,
                                  },
                                ]);
                                setNewSubtaskText('');
                              }}
                              className="h-8 rounded-[9px] border border-[var(--border-subtle)] px-2.5 font-medium"
                            >
                              Add
                            </button>
                          </div>
                        </div>

                        {/* Recurrence + Reminder + Dependency */}
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
                              <Repeat className="h-3 w-3" />
                              <span>Recurrence</span>
                            </label>
                            <ThemedSelect
                              ariaLabel="Recurrence"
                              value={recurrenceRule}
                              onChange={(v) => setRecurrenceRule(v as RecurrenceRule)}
                              size="sm"
                              className="w-full"
                              options={[
                                { value: 'none', label: 'Does not repeat' },
                                { value: 'daily', label: 'Daily' },
                                { value: 'weekdays', label: 'Weekdays' },
                                { value: 'weekly', label: 'Weekly' },
                                { value: 'biweekly', label: 'Biweekly' },
                                { value: 'monthly', label: 'Monthly' },
                              ]}
                            />
                          </div>

                          <div>
                            <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                              Reminder
                            </label>
                            <ThemedSelect
                              ariaLabel="Reminder"
                              value={reminderMinutesBefore ? String(reminderMinutesBefore) : ''}
                              onChange={(v) => setReminderMinutesBefore(v ? Number(v) : null)}
                              size="sm"
                              className="w-full"
                              options={[
                                { value: '', label: 'Default (2h before)' },
                                { value: '15', label: '15 minutes before' },
                                { value: '30', label: '30 minutes before' },
                                { value: '60', label: '1 hour before' },
                                { value: '120', label: '2 hours before' },
                              ]}
                            />
                          </div>

                          <div>
                            <label className="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
                              <Link2 className="h-3 w-3" />
                              <span>Depends on</span>
                            </label>
                            <ThemedSelect
                              ariaLabel="Depends on"
                              value={dependsOnTaskId}
                              onChange={setDependsOnTaskId}
                              size="sm"
                              searchable={existingTasks.length > 5}
                              className="w-full"
                              options={[
                                { value: '', label: 'No dependency' },
                                ...existingTasks.map((t) => ({ value: t.id, label: t.title })),
                              ]}
                            />
                          </div>

                          <div>
                            <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                              Related report
                            </label>
                            <ThemedSelect
                              ariaLabel="Related report"
                              value={relatedReportId}
                              onChange={setRelatedReportId}
                              size="sm"
                              searchable={reports.length > 5}
                              className="w-full"
                              options={[
                                { value: '', label: 'None' },
                                ...reports.map((r) => ({ value: r.id, label: r.title })),
                              ]}
                            />
                          </div>
                        </div>

                        {/* Scheduled Start + Reference Link + Tags */}
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                              Scheduled start
                            </label>
                            <input
                              type="datetime-local"
                              value={scheduledStartAt}
                              onChange={(e) => setScheduledStartAt(e.target.value)}
                              className="h-8 w-full rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 outline-none"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                              Reference link
                            </label>
                            <input
                              type="url"
                              value={referenceLink}
                              onChange={(e) => setReferenceLink(e.target.value)}
                              placeholder="https://…"
                              className="h-8 w-full rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 outline-none"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                            Acceptance criteria
                          </label>
                          <input
                            type="text"
                            value={acceptanceCriteria}
                            onChange={(e) => setAcceptanceCriteria(e.target.value)}
                            placeholder="What defines finished cleanly?"
                            className="h-8 w-full rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 outline-none"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <span className="flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
                            <Tag className="h-3 w-3" />
                            <span>Tags</span>
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {tags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--surface-primary)] px-2 text-[11.5px]"
                              >
                                <span>{tag}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTags((prev) => prev.filter((x) => x !== tag))
                                  }
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                            <input
                              type="text"
                              value={tagInput}
                              onChange={(e) => setTagInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (
                                  (e.key === 'Enter' || e.key === ',') &&
                                  tagInput.trim()
                                ) {
                                  e.preventDefault();
                                  const cleaned = tagInput.trim().replace(/^#/, '');
                                  if (cleaned && !tags.includes(cleaned)) {
                                    setTags((prev) => [...prev, cleaned]);
                                  }
                                  setTagInput('');
                                }
                              }}
                              placeholder="Add tag + Enter"
                              className="h-7 w-32 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 text-[12px] outline-none"
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Error Banner (preserves 100% of entered fields + Retry) */}
              {error && (
                <div className="flex items-center justify-between gap-3 rounded-[14px] bg-[var(--status-overdue-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--status-overdue)]">
                  <span className="flex items-center gap-2 font-medium">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void submitForm()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-[9px] bg-[var(--surface-primary)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--text-primary)]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Retry</span>
                  </button>
                </div>
              )}
            </form>

            {/* Persistent Action Footer */}
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--hairline)] px-6 py-4">
              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] font-medium text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={createAnother}
                    onChange={(e) => setCreateAnother(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[var(--action-primary)]"
                  />
                  <span>Create another</span>
                </label>
                <span className="hidden text-[11.5px] text-[var(--text-tertiary)] sm:inline">
                  {activeCategoryName} · {formatDeadlineSummary(effectiveDueDate)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => !submittingRef.current && onClose()}
                  className="h-10 rounded-[12px] px-3.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <ElasticButton
                  type="submit"
                  form="create-task-composer-form"
                  disabled={submitting}
                  className="inline-flex h-10 min-w-[122px] items-center justify-center gap-1.5 rounded-[13px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)] shadow-sm disabled:opacity-65"
                >
                  {confirmedCheck ? (
                    <>
                      <Check className="h-4 w-4" />
                      <span>Created</span>
                    </>
                  ) : submitting ? (
                    <span>Creating…</span>
                  ) : (
                    <>
                      <span>Create task</span>
                      <kbd className="hidden rounded bg-white/15 px-1.5 py-0.5 font-sans text-[10px] sm:inline">
                        ⌘↵
                      </kbd>
                    </>
                  )}
                </ElasticButton>
              </div>
            </footer>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  if (!mounted) return null;
  return createPortal(modalTree, document.body);
}
