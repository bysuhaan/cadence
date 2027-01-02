import { z } from 'zod';

import {
  ProofTypeSchema,
  RecurrenceRuleSchema,
  SubtaskDraftSchema,
  TaskPriorityLevelSchema,
} from './taskCreation.js';

export const MAX_WORKSPACE_MEMBERS = 100;
export const DEFAULT_DAILY_COMMIT_CAP = 5;
export const DEFAULT_IDLE_AUTO_PAUSE_MINUTES = 10;
export const DEFAULT_COMPANION_DISCONNECT_MINUTES = 3;
export const DEFAULT_MAX_UPLOAD_MB = 25;
export const DEFAULT_REPORT_TTL_DAYS = 7;

export const TaskCategorySchema = z.string().trim().min(1).max(64);
export type TaskCategory = z.infer<typeof TaskCategorySchema>;

export const BlockerCategorySchema = z.enum([
  'waiting_teammate',
  'external_dependency',
  'technical_issue',
  'missing_info',
  'access_permission',
  'interruption',
  'other',
]);
export type BlockerCategory = z.infer<typeof BlockerCategorySchema>;

export const BlockerResponseActionSchema = z.enum([
  'acknowledge',
  'provide_info',
  'resolve',
  'dispute',
  'request_clarification',
]);
export type BlockerResponseAction = z.infer<typeof BlockerResponseActionSchema>;

export const LandscapeThemeSchema = z.enum([
  'sage_hills',
  'apricot_mountains',
  'lavender_valleys',
  'ocean',
  'aurora',
]);
export type LandscapeTheme = z.infer<typeof LandscapeThemeSchema>;

export const TaskStatusSchema = z.enum([
  'backlog',
  'committed_today',
  'in_progress',
  'pending_signoff',
  'done',
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const RescheduleApprovalStatusSchema = z.enum([
  'auto_approved',
  'pending_peer',
  'approved',
  'rejected',
]);
export type RescheduleApprovalStatus = z.infer<typeof RescheduleApprovalStatusSchema>;

export const FocusCategorySchema = z.enum(['productive', 'neutral', 'distracting']);
export type FocusCategory = z.infer<typeof FocusCategorySchema>;

export const FocusVerdictSchema = z.enum(['productive', 'neutral', 'distracting', 'idle', 'unverified']);
export type FocusVerdict = z.infer<typeof FocusVerdictSchema>;

export const FocusStatusSchema = z.enum(['verified', 'unverified', 'insufficient_data']);
export type FocusStatus = z.infer<typeof FocusStatusSchema>;

export const CompanionConnectionStateSchema = z.enum(['connected', 'stale', 'disconnected', 'unpaired']);
export type CompanionConnectionState = z.infer<typeof CompanionConnectionStateSchema>;

export const CompanionIntegrityModeSchema = z.enum([
  'both_connected',
  'desktop_only',
  'extension_only',
  'tracking_unavailable',
]);
export type CompanionIntegrityMode = z.infer<typeof CompanionIntegrityModeSchema>;

export const AnomalyFlagSchema = z.enum([
  'none',
  'low_entropy_jiggler',
  'source_mismatch',
  'extension_missing',
  'desktop_missing',
]);
export type AnomalyFlag = z.infer<typeof AnomalyFlagSchema>;

export const DeviceTypeSchema = z.enum(['tray', 'extension']);
export type DeviceType = z.infer<typeof DeviceTypeSchema>;

export const RegisterSchema = z.object({
  email: z.string().email().max(255),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(8).max(128),
  inviteCode: z.string().trim().min(6).max(64),
  timezone: z.string().trim().min(1).max(64).default('UTC'),
});

export const LoginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
});

export const PairDeviceSchema = z.object({
  code: z.string().trim().min(4).max(16),
  deviceType: DeviceTypeSchema,
  deviceName: z.string().trim().min(1).max(100),
});

export const CreateTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).optional(),
  category: TaskCategorySchema.optional().default('general'),
  categoryId: z.string().trim().max(64).nullable().optional(),
  subcategoryId: z.string().trim().max(64).nullable().optional(),
  subcategoryName: z.string().trim().max(64).nullable().optional(),
  assigneeId: z.string().uuid().optional(),
  dueAt: z.string().datetime(),
  expectedMinutes: z.number().int().min(5).max(24 * 60),
  commitToday: z.boolean().optional(),
  isPriority: z.boolean().optional(),
  priorityLevel: TaskPriorityLevelSchema.optional().default('normal'),
  requireProof: z.boolean().optional(),
  proofType: ProofTypeSchema.optional().default('any'),
  requirePeerSignoff: z.boolean().optional(),
  reviewerId: z.string().uuid().nullable().optional(),
  subtasks: z.array(SubtaskDraftSchema).max(20).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  acceptanceCriteria: z.string().trim().max(2000).nullable().optional(),
  referenceLinks: z.array(z.string().trim().url().max(1000)).max(8).optional(),
  scheduledStartAt: z.string().datetime().nullable().optional(),
  reminderMinutesBefore: z.number().int().min(5).max(10080).nullable().optional(),
  recurrenceRule: RecurrenceRuleSchema.optional().default('none'),
  dependsOnTaskId: z.string().uuid().nullable().optional(),
  relatedReportId: z.string().uuid().nullable().optional(),
  templateId: z.string().uuid().nullable().optional(),
});

export const UpdateTaskSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(4000).nullable().optional(),
  category: TaskCategorySchema.optional(),
  categoryId: z.string().trim().max(64).nullable().optional(),
  subcategoryId: z.string().trim().max(64).nullable().optional(),
  subcategoryName: z.string().trim().max(64).nullable().optional(),
  priorityLevel: TaskPriorityLevelSchema.optional(),
  expectedMinutes: z.number().int().min(5).max(24 * 60).optional(),
  requireProof: z.boolean().optional(),
  proofType: ProofTypeSchema.optional(),
  requirePeerSignoff: z.boolean().optional(),
  reviewerId: z.string().uuid().nullable().optional(),
});

export const LockInSchema = z.object({
  taskIds: z.array(z.string().uuid()).min(1).max(10),
});

export const TogglePrioritySchema = z.object({
  isPriority: z.boolean().optional(),
  priorityLevel: TaskPriorityLevelSchema.optional(),
});

export const CompleteTaskSchema = z.object({
  proofNote: z.string().trim().max(2000).optional(),
  proofUrl: z.string().url().max(2000).optional(),
  proofFileId: z.string().uuid().optional(),
  proofFileIds: z.array(z.string().uuid()).max(10).optional(),
});

export const SignOffTaskSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(1000).optional(),
});

export const RescheduleRequestSchema = z.object({
  newDueAt: z.string().datetime(),
  reason: z.string().trim().min(3, 'A brief reason is required when rescheduling').max(500),
});

export const RescheduleReviewSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(500).optional(),
});

export const TelemetryIntervalSchema = z.object({
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),
  appName: z.string().trim().min(1).max(120),
  domain: z.string().trim().max(255).nullable().optional(),
  windowTitle: z.string().trim().max(200).nullable().optional(),
  isIdle: z.boolean(),
  screenLocked: z.boolean().optional().default(false),
  inputEntropyScore: z.number().min(0).max(1),
  browserActiveDomain: z.string().trim().max(255).nullable().optional(),
  browserHasFocus: z.boolean().optional(),
  browserAudibleDomain: z.string().trim().max(255).nullable().optional(),
});

export const TelemetryBatchSchema = z.object({
  sessionId: z.string().uuid(),
  source: DeviceTypeSchema,
  intervals: z.array(TelemetryIntervalSchema).min(1).max(60),
});

export const FocusRuleSchema = z.object({
  pattern: z.string().trim().min(1).max(200),
  matchType: z.enum(['domain', 'app']),
  category: FocusCategorySchema,
});

export const TaskWorkOverrideSchema = z.object({
  domainOrUrl: z.string().trim().min(1).max(500),
  reason: z.string().trim().min(3).max(300),
});

export const CreateNudgeSchema = z.object({
  taskId: z.string().uuid(),
  templateKey: z.string().trim().max(64).optional(),
  message: z.string().trim().max(300).optional(),
});

export const ReplyNudgeSchema = z.object({
  replyText: z.string().trim().min(1).max(200),
});

export const CapacitySettingsSchema = z.object({
  workStartHour: z.number().int().min(0).max(23),
  workStartMinute: z.number().int().min(0).max(59),
  workEndHour: z.number().int().min(0).max(23),
  workEndMinute: z.number().int().min(0).max(59),
  breakMinutes: z.number().int().min(0).max(360),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  quietHoursStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  quietHoursEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  dailyReviewTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
});

export const CapacityAdjustmentSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kind: z.enum(['leave', 'custom_hours']),
  availableMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  note: z.string().trim().max(300).optional(),
});

export const CapacityDecisionSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  committedMinutes: z.number().int().min(0),
  adjustedMinutes: z.number().int().min(0),
  availableMinutes: z.number().int().min(0),
  acceptedRisk: z.boolean(),
  note: z.string().trim().max(300).optional(),
});

export const DeclareBlockerSchema = z.object({
  taskId: z.string().uuid(),
  category: BlockerCategorySchema,
  reason: z.string().trim().min(3).max(500),
  responsibleUserId: z.string().uuid().nullable().optional(),
  requiredAction: z.string().trim().min(2).max(300),
  expectedResolutionAt: z.string().datetime().nullable().optional(),
  evidenceUrl: z.string().url().max(1000).nullable().optional(),
  attachmentFileIds: z.array(z.string().uuid()).max(10).optional(),
  canPartiallyContinue: z.boolean().default(false),
});

export const RespondBlockerSchema = z.object({
  action: BlockerResponseActionSchema,
  note: z.string().trim().max(500).optional(),
});

export const AddDependencySchema = z.object({
  dependsOnTaskId: z.string().uuid(),
});

export const CreateSharedFocusSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  objective: z.string().trim().max(300).nullable().optional(),
  isCustomObjective: z.boolean().optional().default(false),
  message: z.string().trim().max(500).nullable().optional(),
  meetingUrl: z.string().trim().url().max(1000).nullable().optional(),
  durationMinutes: z.number().int().min(5).max(480).nullable(), // null = open-ended
  invitedUserIds: z.array(z.string().uuid()).min(1).max(MAX_WORKSPACE_MEMBERS - 1),
  hostTaskId: z.string().uuid().nullable().optional(),
  idempotencyKey: z.string().trim().min(6).max(128).optional(),
});

export const RespondSharedFocusSchema = z.object({
  decision: z.enum(['accept', 'decline']),
  taskId: z.string().uuid().nullable().optional(),
  customObjective: z.string().trim().max(300).nullable().optional(),
});

export const UpdateSharedFocusTaskSchema = z.object({
  taskId: z.string().uuid().nullable(),
  customObjective: z.string().trim().max(300).nullable().optional(),
});

export const LandscapeModeSchema = z.enum(['static', 'subtle', 'dynamic', 'disabled']);
export type LandscapeMode = z.infer<typeof LandscapeModeSchema>;

export const LandscapePreferencesSchema = z.object({
  theme: LandscapeThemeSchema.optional(),
  mode: LandscapeModeSchema.optional(),
  dayNightAuto: z.boolean().optional(),
  motionIntensity: z.number().int().min(0).max(100).optional(),
  particlesEnabled: z.boolean().optional(),
  productivityReactive: z.boolean().optional(),
});

export const PushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  timezone: string;
}

export interface CompanionIntegritySummary {
  desktopConnected: boolean;
  extensionConnected: boolean;
  desktopState: CompanionConnectionState;
  extensionState: CompanionConnectionState;
  overallState: 'both_connected' | 'partial_tracking' | 'tracking_unavailable';
  partialDetail: 'desktop_only' | 'extension_only' | null;
  label: string;
}

export interface LiveFocusSummary {
  appName: string;
  domain: string | null;
  verdict: FocusVerdict;
  isBackgroundAudio: boolean;
  focusScore: number | null;
  focusStatus: FocusStatus;
  trackingCoveragePct: number;
  updatedAt: string;
}
