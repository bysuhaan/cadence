import type { TaskCategory } from './schemas.js';

export interface CapacityScheduleInput {
  workStartHour: number; // e.g. 9
  workStartMinute: number; // e.g. 0
  workEndHour: number; // e.g. 18
  workEndMinute: number; // e.g. 0
  breakMinutes: number; // e.g. 60
  workingDays: number[]; // 0=Sun..6=Sat
  isWorkingDayToday: boolean;
  isApprovedLeaveToday: boolean;
  overrideAvailableMinutes?: number | null;
  localMinutes?: number;
}

export interface CapacityTaskInput {
  id: string;
  title: string;
  expectedMinutes: number;
  actualSeconds: number;
  category?: TaskCategory;
  status: string;
}

export interface CapacityReport {
  availableMinutes: number;
  remainingWorkdayMinutes: number;
  committedWorkloadMinutes: number;
  historicallyAdjustedMinutes: number;
  exceededMinutes: number;
  bufferMinutes: number;
  predictedCompletionIso: string | null;
  state: 'comfortable' | 'tight' | 'overcommitted';
}

export function calculateDailyCapacity(
  schedule: CapacityScheduleInput,
  committedTasks: CapacityTaskInput[],
  categoryMultiplierMap: Partial<Record<TaskCategory, number>> = {},
  now = new Date()
): CapacityReport {
  const scheduledGross = Math.max(
    0,
    (schedule.workEndHour * 60 + schedule.workEndMinute) -
      (schedule.workStartHour * 60 + schedule.workStartMinute) -
      schedule.breakMinutes
  );

  const availableMinutes =
    schedule.isApprovedLeaveToday || !schedule.isWorkingDayToday
      ? 0
      : schedule.overrideAvailableMinutes !== undefined &&
          schedule.overrideAvailableMinutes !== null
        ? Math.max(0, schedule.overrideAvailableMinutes)
        : scheduledGross;

  const localMinutes = schedule.localMinutes ?? now.getHours() * 60 + now.getMinutes();
  const remainingRawMin = Math.max(0, schedule.workEndHour * 60 + schedule.workEndMinute - localMinutes);
  const remainingWorkdayMinutes =
    availableMinutes === 0 ? 0 : Math.min(availableMinutes, remainingRawMin);

  let committedWorkloadMinutes = 0;
  let historicallyAdjustedMinutes = 0;

  for (const t of committedTasks) {
    if (t.status === 'done') continue;
    const spentMin = Math.floor(t.actualSeconds / 60);
    const remainingEst = Math.max(0, t.expectedMinutes - spentMin);
    committedWorkloadMinutes += remainingEst;

    const mult = categoryMultiplierMap[t.category ?? 'general'] ?? 1;
    historicallyAdjustedMinutes += Math.round(remainingEst * mult);
  }

  const basisAvailable = availableMinutes;
  const exceededMinutes = Math.max(0, historicallyAdjustedMinutes - basisAvailable);
  const bufferMinutes = Math.max(0, basisAvailable - historicallyAdjustedMinutes);

  let state: 'comfortable' | 'tight' | 'overcommitted' = 'comfortable';
  if (historicallyAdjustedMinutes > basisAvailable) {
    state = 'overcommitted';
  } else if (basisAvailable > 0 && historicallyAdjustedMinutes >= basisAvailable * 0.85) {
    state = 'tight';
  }

  const predictedCompletionIso =
    committedWorkloadMinutes > 0
      ? new Date(now.getTime() + historicallyAdjustedMinutes * 60_000).toISOString()
      : null;

  return {
    availableMinutes,
    remainingWorkdayMinutes,
    committedWorkloadMinutes,
    historicallyAdjustedMinutes,
    exceededMinutes,
    bufferMinutes,
    predictedCompletionIso,
    state,
  };
}

export interface DebtTaskSample {
  id: string;
  title: string;
  status: string;
  dueAt: Date;
  originalDueAt: Date;
  expectedMinutes: number;
  originalExpectedMinutes: number;
  actualSeconds: number;
  committedDate: string | null;
  createdAt: Date;
  completedAt: Date | null;
}

export interface TimeDebtSummary {
  deadlineDebtMinutes: number;
  estimationDebtMinutes: number;
  carryoverDebtMinutes: number;
  recoveredDebtMinutes: number;
  topContributors: Array<{
    taskId: string;
    title: string;
    deadlineDebtMinutes: number;
    estimationDebtMinutes: number;
    carryoverDebtMinutes: number;
  }>;
}

export function calculateTimeDebt(
  tasks: DebtTaskSample[],
  todayIsoDate: string,
  now = new Date()
): TimeDebtSummary {
  let deadlineDebtMinutes = 0;
  let estimationDebtMinutes = 0;
  let carryoverDebtMinutes = 0;
  let recoveredDebtMinutes = 0;

  const contributors: TimeDebtSummary['topContributors'] = [];

  for (const t of tasks) {
    const actualMin = Math.floor(t.actualSeconds / 60);
    let tDeadline = 0;
    let tEstimation = 0;
    let tCarryover = 0;

    // A. Deadline Debt: elapsed beyond due deadline on unfinished tasks
    if (t.status !== 'done' && now.getTime() > t.dueAt.getTime()) {
      tDeadline = Math.floor((now.getTime() - t.dueAt.getTime()) / 60_000);
      deadlineDebtMinutes += tDeadline;
    }

    // B. Estimation Debt: actual working time exceeding original estimate
    if (actualMin > t.originalExpectedMinutes) {
      tEstimation = actualMin - t.originalExpectedMinutes;
      estimationDebtMinutes += tEstimation;
    }

    // C. Carryover Debt: remaining estimated work brought forward from previous days
    const createdDay = t.createdAt.toISOString().slice(0, 10);
    const isPriorDay =
      (t.committedDate !== null && t.committedDate < todayIsoDate) ||
      createdDay < todayIsoDate;

    if (t.status !== 'done' && isPriorDay) {
      tCarryover = Math.max(0, t.expectedMinutes - actualMin);
      carryoverDebtMinutes += tCarryover;
    }

    // Recovered debt: completed today despite having prior carryover/deadline slip
    if (
      t.status === 'done' &&
      t.completedAt &&
      t.completedAt.toISOString().slice(0, 10) === todayIsoDate &&
      isPriorDay
    ) {
      recoveredDebtMinutes += t.expectedMinutes;
    }

    if (tDeadline > 0 || tEstimation > 0 || tCarryover > 0) {
      contributors.push({
        taskId: t.id,
        title: t.title,
        deadlineDebtMinutes: tDeadline,
        estimationDebtMinutes: tEstimation,
        carryoverDebtMinutes: tCarryover,
      });
    }
  }

  contributors.sort(
    (a, b) =>
      b.deadlineDebtMinutes +
      b.estimationDebtMinutes +
      b.carryoverDebtMinutes -
      (a.deadlineDebtMinutes + a.estimationDebtMinutes + a.carryoverDebtMinutes)
  );

  return {
    deadlineDebtMinutes,
    estimationDebtMinutes,
    carryoverDebtMinutes,
    recoveredDebtMinutes,
    topContributors: contributors.slice(0, 5),
  };
}

export interface EstimationSample {
  category: TaskCategory;
  originalExpectedMinutes: number;
  actualMinutes: number;
  blockedMinutes: number;
  hourOfDay: number;
}

export interface EstimationInsight {
  reliable: boolean;
  sampleSize: number;
  category: TaskCategory;
  typicalEstimatedMinutes: number | null;
  medianActualMinutes: number | null;
  suggestedMinutes: number | null;
  multiplier: number;
  biasDirection: 'under' | 'over' | 'balanced' | 'insufficient_data';
  message: string;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function analyzeEstimationHistory(
  samples: EstimationSample[],
  category: TaskCategory,
  proposedEstimateMinutes?: number
): EstimationInsight {
  const matching = samples.filter((s) => s.category === category && s.actualMinutes > 0);
  const pool = matching.length >= 3 ? matching : samples.filter((s) => s.actualMinutes > 0);
  const sampleSize = matching.length >= 3 ? matching.length : pool.length;

  if (sampleSize < 3) {
    return {
      reliable: false,
      sampleSize,
      category,
      typicalEstimatedMinutes: null,
      medianActualMinutes: null,
      suggestedMinutes: null,
      multiplier: 1,
      biasDirection: 'insufficient_data',
      message: `Only ${sampleSize} completed ${category} sample${sampleSize === 1 ? '' : 's'} recorded (minimum 3 needed for reliable guidance).`,
    };
  }

  const netActuals = pool.map((s) => Math.max(5, s.actualMinutes - s.blockedMinutes));
  const estimates = pool.map((s) => Math.max(5, s.originalExpectedMinutes));

  const medActual = Math.round(median(netActuals));
  const medEst = Math.round(median(estimates));
  const rawRatio = medActual / Math.max(5, medEst);
  // Bounded adjustment between 0.65x and 1.85x to resist outliers
  const multiplier = Number(Math.max(0.65, Math.min(1.85, rawRatio)).toFixed(2));

  const baseForSuggestion = proposedEstimateMinutes ?? medEst;
  const rawSuggested = Math.round((baseForSuggestion * multiplier) / 5) * 5;
  const suggestedMinutes = Math.max(5, rawSuggested);

  let biasDirection: EstimationInsight['biasDirection'] = 'balanced';
  if (multiplier >= 1.12) biasDirection = 'under';
  else if (multiplier <= 0.88) biasDirection = 'over';

  const message =
    biasDirection === 'under'
      ? `You usually estimate ${category} work around ${medEst}m. Your last ${sampleSize} comparable tasks took a median of ${medActual}m.`
      : biasDirection === 'over'
        ? `Your last ${sampleSize} comparable ${category} tasks finished faster (median ${medActual}m vs ${medEst}m estimated).`
        : `Your estimates for ${category} are well-calibrated across ${sampleSize} comparable tasks (median ${medActual}m).`;

  return {
    reliable: true,
    sampleSize,
    category,
    typicalEstimatedMinutes: medEst,
    medianActualMinutes: medActual,
    suggestedMinutes,
    multiplier,
    biasDirection,
    message,
  };
}

export function wouldCreateCycle(
  edges: Array<{ taskId: string; dependsOnTaskId: string }>,
  taskId: string,
  dependsOnTaskId: string
): boolean {
  if (taskId === dependsOnTaskId) return true;
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.taskId) ?? [];
    list.push(e.dependsOnTaskId);
    adj.set(e.taskId, list);
  }
  const existing = adj.get(taskId) ?? [];
  adj.set(taskId, [...existing, dependsOnTaskId]);

  // DFS from dependsOnTaskId to see if taskId is reachable
  const stack = [dependsOnTaskId];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === taskId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const next of adj.get(cur) ?? []) {
      stack.push(next);
    }
  }
  return false;
}

export interface ParsedCommandTask {
  title: string;
  dueAtIso: string | null;
  dueLabel: string | null;
  expectedMinutes: number | null;
  assigneeId: string | null;
  assigneeName: string | null;
}

export function parseNaturalCommandTask(
  raw: string,
  members: Array<{ id: string; name: string }>,
  baseDate = new Date()
): ParsedCommandTask {
  let working = raw.trim();
  let assigneeId: string | null = null;
  let assigneeName: string | null = null;

  // Extract @Mention
  const mentionMatch = working.match(/@([a-zA-Z0-9_-]+)/);
  if (mentionMatch) {
    const targetName = mentionMatch[1].toLowerCase();
    const matched = members.find((m) => m.name.toLowerCase().startsWith(targetName));
    if (matched) {
      assigneeId = matched.id;
      assigneeName = matched.name;
    }
    working = working.replace(mentionMatch[0], ' ');
  }

  // Extract duration like "2h", "45m", "1.5h", "90min"
  let expectedMinutes: number | null = null;
  const durMatch = working.match(/\b(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours|m|min|mins|minutes)\b/i);
  if (durMatch) {
    const val = Number(durMatch[1]);
    const unit = durMatch[2].toLowerCase();
    expectedMinutes = unit.startsWith('h') ? Math.round(val * 60) : Math.round(val);
    working = working.replace(durMatch[0], ' ');
  }

  // Extract date/time like "tomorrow 6pm", "today 8:30pm", "+3h", "6pm"
  let dueDate: Date | null = null;
  const dtMatch = working.match(
    /\b(?:(today|tomorrow|tmr)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i
  );
  if (dtMatch) {
    const dayWord = dtMatch[1]?.toLowerCase();
    let hr = Number(dtMatch[2]);
    const min = dtMatch[3] ? Number(dtMatch[3]) : 0;
    const meridiem = dtMatch[4].toLowerCase();
    if (meridiem === 'pm' && hr !== 12) hr += 12;
    if (meridiem === 'am' && hr === 12) hr = 0;
    const d = new Date(baseDate);
    if (dayWord === 'tomorrow' || dayWord === 'tmr') d.setDate(d.getDate() + 1);
    d.setHours(hr, min, 0, 0);
    if (!dayWord && d.getTime() <= baseDate.getTime()) d.setDate(d.getDate() + 1);
    dueDate = d;
    working = working.replace(dtMatch[0], ' ');
  }

  const title = working.replace(/\s+/g, ' ').trim();
  return {
    title,
    dueAtIso: dueDate ? dueDate.toISOString() : null,
    dueLabel: dueDate
      ? dueDate.toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
      : null,
    expectedMinutes,
    assigneeId,
    assigneeName,
  };
}
