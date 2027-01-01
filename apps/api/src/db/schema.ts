import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  username: varchar('username', { length: 64 }).unique(),
  name: varchar('name', { length: 80 }).notNull(),
  displayName: varchar('display_name', { length: 120 }),
  avatarInitials: varchar('avatar_initials', { length: 4 }),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  tokenVersion: integer('token_version').notNull().default(1),
  isArchived: boolean('is_archived').notNull().default(false),
  onboardingStep: varchar('onboarding_step', { length: 32 }).notNull().default('welcome'),
  onboardingCompletedAt: timestamp('onboarding_completed_at', { withTimezone: true }),
  onboardingDismissedAt: timestamp('onboarding_dismissed_at', { withTimezone: true }),
  onboardingTrackingAckAt: timestamp('onboarding_tracking_ack_at', { withTimezone: true }),
  onboardingBrowser: varchar('onboarding_browser', { length: 24 }).notNull().default('chrome'),
  timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
  availabilityStatus: varchar('availability_status', { length: 32 }).notNull().default('available'),
  landscapeTheme: varchar('landscape_theme', { length: 32 }).notNull().default('sage_hills'),
  landscapeMode: varchar('landscape_mode', { length: 16 }).notNull().default('dynamic'),
  landscapeDayNightAuto: boolean('landscape_day_night_auto').notNull().default(true),
  landscapeIntensity: integer('landscape_intensity').notNull().default(75),
  landscapeParticles: boolean('landscape_particles').notNull().default(true),
  landscapeProductivityReactive: boolean('landscape_productivity_reactive').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const workspaceInvites = pgTable('workspace_invites', {
  id: uuid('id').defaultRandom().primaryKey(),
  codeHash: varchar('code_hash', { length: 128 }).notNull().unique(),
  email: varchar('email', { length: 255 }),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  usedBy: uuid('used_by').references(() => users.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pairingCodes = pgTable('pairing_codes', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  code: varchar('code', { length: 16 }).notNull().unique(),
  deviceType: varchar('device_type', { length: 24 }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const companionDevices = pgTable('companion_devices', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  deviceType: varchar('device_type', { length: 24 }).notNull(), // 'tray' | 'extension'
  deviceName: varchar('device_name', { length: 100 }).notNull(),
  tokenHash: varchar('token_hash', { length: 128 }).notNull().unique(),
  companionVersion: varchar('companion_version', { length: 32 }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const storedFiles = pgTable('stored_files', {
  id: uuid('id').defaultRandom().primaryKey(),
  uploaderId: uuid('uploader_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  storageKey: varchar('storage_key', { length: 255 }).notNull().unique(),
  storageClass: varchar('storage_class', { length: 32 }).notNull().default('TEMPORARY_TRANSFER'),
  storageSubdir: varchar('storage_subdir', { length: 160 }),
  originalName: varchar('original_name', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 128 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: varchar('sha256', { length: 64 }),
  scanStatus: varchar('scan_status', { length: 24 }).notNull().default('UNSCANNED'),
  scanDetail: text('scan_detail'),
  isExecutable: boolean('is_executable').notNull().default(false),
  purpose: varchar('purpose', { length: 24 }).notNull(), // 'proof' | 'report' | 'transfer' | 'marketplace'
  sourceType: varchar('source_type', { length: 32 }),
  sourceId: uuid('source_id'),
  audienceScope: varchar('audience_scope', { length: 24 }).notNull().default('private'), // 'private' | 'workspace'
  thumbnailStorageKey: varchar('thumbnail_storage_key', { length: 255 }),
  promotedFromFileId: uuid('promoted_from_file_id'),
  reuploadRequestedAt: timestamp('reupload_requested_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    category: varchar('category', { length: 64 }).notNull().default('general'),
    categoryId: varchar('category_id', { length: 64 }),
    subcategoryId: varchar('subcategory_id', { length: 64 }),
    subcategoryName: varchar('subcategory_name', { length: 64 }),
    creatorId: uuid('creator_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    assigneeId: uuid('assignee_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 32 }).notNull().default('backlog'),
    isPriority: boolean('is_priority').notNull().default(false),
    priorityLevel: varchar('priority_level', { length: 16 }).notNull().default('normal'),
    prioritySetAt: timestamp('priority_set_at', { withTimezone: true }),
    committedDate: varchar('committed_date', { length: 10 }), // YYYY-MM-DD in assignee's view
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    originalDueAt: timestamp('original_due_at', { withTimezone: true }).notNull().defaultNow(),
    expectedMinutes: integer('expected_minutes').notNull(),
    originalExpectedMinutes: integer('original_expected_minutes').notNull().default(30),
    actualSeconds: integer('actual_seconds').notNull().default(0),
    focusedSeconds: integer('focused_seconds').notNull().default(0),
    distractedSeconds: integer('distracted_seconds').notNull().default(0),
    idleSeconds: integer('idle_seconds').notNull().default(0),
    unverifiedSeconds: integer('unverified_seconds').notNull().default(0),
    blockedSeconds: integer('blocked_seconds').notNull().default(0),
    slipCount: integer('slip_count').notNull().default(0),
    requireProof: boolean('require_proof').notNull().default(false),
    proofType: varchar('proof_type', { length: 24 }).notNull().default('any'),
    requirePeerSignoff: boolean('require_peer_signoff').notNull().default(false),
    reviewerId: uuid('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
    scheduledStartAt: timestamp('scheduled_start_at', { withTimezone: true }),
    reminderMinutesBefore: integer('reminder_minutes_before'),
    recurrenceRule: varchar('recurrence_rule', { length: 24 }).notNull().default('none'),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    subtasks: jsonb('subtasks')
      .$type<Array<{ id: string; title: string; done: boolean }>>()
      .notNull()
      .default([]),
    acceptanceCriteria: text('acceptance_criteria'),
    referenceLinks: jsonb('reference_links').$type<string[]>().notNull().default([]),
    relatedReportId: uuid('related_report_id'),
    templateId: uuid('template_id'),
    needsContinueProgress: boolean('needs_continue_progress').notNull().default(false),
    proofNote: text('proof_note'),
    proofUrl: text('proof_url'),
    proofFileId: uuid('proof_file_id').references(() => storedFiles.id, { onDelete: 'set null' }),
    attachmentFileIds: jsonb('attachment_file_ids').$type<string[]>().notNull().default([]),
    signedOffBy: uuid('signed_off_by').references(() => users.id, { onDelete: 'set null' }),
    signedOffAt: timestamp('signed_off_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    sortOrder: integer('sort_order').notNull().default(0),
    isPersonalDraft: boolean('is_personal_draft').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_tasks_assignee_status').on(t.assigneeId, t.status),
    index('idx_tasks_due_at').on(t.dueAt),
  ]
);

export const taskReschedules = pgTable('task_reschedules', {
  id: uuid('id').defaultRandom().primaryKey(),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  requestedBy: uuid('requested_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  oldDueAt: timestamp('old_due_at', { withTimezone: true }).notNull(),
  newDueAt: timestamp('new_due_at', { withTimezone: true }).notNull(),
  reason: text('reason').notNull(),
  slipNumber: integer('slip_number').notNull(),
  approvalStatus: varchar('approval_status', { length: 24 }).notNull(), // 'auto_approved' | 'pending_peer' | 'approved' | 'rejected'
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewComment: text('review_comment'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taskSessions = pgTable(
  'task_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }).notNull().defaultNow(),
    lastActiveInputAt: timestamp('last_active_input_at', { withTimezone: true }).notNull().defaultNow(),
    isActive: boolean('is_active').notNull().default(true),
    endReason: varchar('end_reason', { length: 32 }), // 'manual_pause' | 'idle_timeout' | 'day_rollover' | 'completed' | 'companion_disconnected'
    durationSeconds: integer('duration_seconds').notNull().default(0),
    focusedSeconds: integer('focused_seconds').notNull().default(0),
    neutralSeconds: integer('neutral_seconds').notNull().default(0),
    distractedSeconds: integer('distracted_seconds').notNull().default(0),
    idleSeconds: integer('idle_seconds').notNull().default(0),
    unverifiedSeconds: integer('unverified_seconds').notNull().default(0),
    focusScore: integer('focus_score'),
    liveAppName: varchar('live_app_name', { length: 120 }),
    liveDomain: varchar('live_domain', { length: 255 }),
    liveVerdict: varchar('live_verdict', { length: 24 }),
    liveIsBackgroundAudio: boolean('live_is_background_audio').notNull().default(false),
  },
  (t) => [
    uniqueIndex('uniq_active_session_per_user')
      .on(t.userId)
      .where(sql`${t.isActive} = true`),
    index('idx_sessions_task').on(t.taskId),
  ]
);

export const activityBuckets = pgTable(
  'activity_buckets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionId: uuid('session_id').notNull().references(() => taskSessions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
    durationSec: integer('duration_sec').notNull(),
    appName: varchar('app_name', { length: 120 }).notNull(),
    domain: varchar('domain', { length: 255 }),
    isIdle: boolean('is_idle').notNull().default(false),
    isBackgroundAudio: boolean('is_background_audio').notNull().default(false),
    category: varchar('category', { length: 24 }).notNull(), // 'productive' | 'neutral' | 'distracting' | 'idle'
    anomalyFlag: varchar('anomaly_flag', { length: 32 }).notNull().default('none'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_activity_session').on(t.sessionId, t.startedAt)]
);

export const focusRules = pgTable('focus_rules', {
  id: uuid('id').defaultRandom().primaryKey(),
  pattern: varchar('pattern', { length: 200 }).notNull(),
  matchType: varchar('match_type', { length: 16 }).notNull(), // 'domain' | 'app'
  category: varchar('category', { length: 24 }).notNull(), // 'productive' | 'neutral' | 'distracting'
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taskWorkOverrides = pgTable('task_work_overrides', {
  id: uuid('id').defaultRandom().primaryKey(),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  domainOrUrl: varchar('domain_or_url', { length: 500 }).notNull(),
  reason: varchar('reason', { length: 300 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const reports = pgTable(
  'reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').references(() => users.id, { onDelete: 'set null' }), // NULL = Group (all 3)
    title: varchar('title', { length: 200 }).notNull(),
    summaryNote: text('summary_note'),
    externalUrl: text('external_url'),
    fileId: uuid('file_id').references(() => storedFiles.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    expiredAt: timestamp('expired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_reports_expires').on(t.expiresAt)]
);

export const reportAttachments = pgTable(
  'report_attachments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reportId: uuid('report_id').notNull().references(() => reports.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id').notNull().references(() => storedFiles.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uniq_report_attachment').on(t.reportId, t.fileId),
    index('idx_report_attachments_report').on(t.reportId, t.sortOrder),
  ]
);

export const nudges = pgTable('nudges', {
  id: uuid('id').defaultRandom().primaryKey(),
  senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  targetUserId: uuid('target_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  templateKey: varchar('template_key', { length: 64 }),
  message: text('message'),
  replyText: text('reply_text'),
  repliedAt: timestamp('replied_at', { withTimezone: true }),
  readAt: timestamp('read_at', { withTimezone: true }),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 48 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    body: text('body').notNull(),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'cascade' }),
    reportId: uuid('report_id').references(() => reports.id, { onDelete: 'cascade' }),
    rescheduleId: uuid('reschedule_id').references(() => taskReschedules.id, { onDelete: 'cascade' }),
    focusSessionId: uuid('focus_session_id').references(() => sharedFocusSessions.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actionRequired: boolean('action_required').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_notifications_user').on(t.userId, t.createdAt)]
);

export const notificationLogs = pgTable('notification_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  dedupeKey: varchar('dedupe_key', { length: 255 }).notNull().unique(),
  channel: varchar('channel', { length: 24 }).notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
});

export const weeklySnapshots = pgTable('weekly_snapshots', {
  id: uuid('id').defaultRandom().primaryKey(),
  weekStart: varchar('week_start', { length: 10 }).notNull().unique(),
  weekEnd: varchar('week_end', { length: 10 }).notNull(),
  winnerUserId: uuid('winner_user_id').references(() => users.id, { onDelete: 'set null' }),
  payloadJson: jsonb('payload_json').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userCapacities = pgTable('user_capacities', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  workStartHour: integer('work_start_hour').notNull().default(9),
  workStartMinute: integer('work_start_minute').notNull().default(0),
  workEndHour: integer('work_end_hour').notNull().default(18),
  workEndMinute: integer('work_end_minute').notNull().default(0),
  breakMinutes: integer('break_minutes').notNull().default(60),
  workingDays: jsonb('working_days').$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
  quietHoursStart: varchar('quiet_hours_start', { length: 5 }),
  quietHoursEnd: varchar('quiet_hours_end', { length: 5 }),
  dailyReviewTime: varchar('daily_review_time', { length: 5 }).notNull().default('20:00'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const capacityAdjustments = pgTable(
  'capacity_adjustments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: varchar('date', { length: 10 }).notNull(),
    kind: varchar('kind', { length: 24 }).notNull(), // 'leave' | 'custom_hours'
    availableMinutes: integer('available_minutes'),
    note: varchar('note', { length: 300 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uniq_capacity_adj_user_date').on(t.userId, t.date)]
);

export const capacityDecisions = pgTable('capacity_decisions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: varchar('date', { length: 10 }).notNull(),
  committedMinutes: integer('committed_minutes').notNull(),
  adjustedMinutes: integer('adjusted_minutes').notNull(),
  availableMinutes: integer('available_minutes').notNull(),
  acceptedRisk: boolean('accepted_risk').notNull().default(false),
  note: varchar('note', { length: 300 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taskBlockers = pgTable('task_blockers', {
  id: uuid('id').defaultRandom().primaryKey(),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  declaredBy: uuid('declared_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  responsibleUserId: uuid('responsible_user_id').references(() => users.id, { onDelete: 'set null' }),
  category: varchar('category', { length: 32 }).notNull(),
  reason: text('reason').notNull(),
  requiredAction: text('required_action').notNull(),
  expectedResolutionAt: timestamp('expected_resolution_at', { withTimezone: true }),
  evidenceUrl: text('evidence_url'),
  attachmentFileIds: jsonb('attachment_file_ids').$type<string[]>().notNull().default([]),
  canPartiallyContinue: boolean('can_partially_continue').notNull().default(false),
  status: varchar('status', { length: 24 }).notNull().default('open'), // 'open' | 'acknowledged' | 'info_provided' | 'disputed' | 'resolved'
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  blockedSeconds: integer('blocked_seconds').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const blockerEvents = pgTable('blocker_events', {
  id: uuid('id').defaultRandom().primaryKey(),
    blockerId: uuid('blocker_id').notNull().references(() => taskBlockers.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    eventType: varchar('event_type', { length: 48 }).notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taskDependencies = pgTable(
  'task_dependencies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    dependsOnTaskId: uuid('depends_on_task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uniq_task_dependency').on(t.taskId, t.dependsOnTaskId)]
);

export const sharedFocusSessions = pgTable('shared_focus_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  hostUserId: uuid('host_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 120 }).notNull().default('Focus Together'),
  isCustomObjective: boolean('is_custom_objective').notNull().default(false),
  objective: text('objective'),
  message: text('message'),
  meetingUrl: text('meeting_url'),
  durationMinutes: integer('duration_minutes'), // NULL = open-ended
  status: varchar('status', { length: 24 }).notNull().default('waiting'),
  revision: integer('revision').notNull().default(0),
  countdownStartedAt: timestamp('countdown_started_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  summaryJson: jsonb('summary_json'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sharedFocusParticipants = pgTable(
  'shared_focus_participants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sharedSessionId: uuid('shared_session_id')
      .notNull()
      .references(() => sharedFocusSessions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    customObjective: text('custom_objective'),
    inviteStatus: varchar('invite_status', { length: 24 }).notNull().default('invited'), // 'invited' | 'accepted' | 'declined' | 'paused' | 'left'
    activeSeconds: integer('active_seconds').notNull().default(0),
    focusedSeconds: integer('focused_seconds').notNull().default(0),
    suggestedAt: timestamp('suggested_at', { withTimezone: true }),
    choosingUntil: timestamp('choosing_until', { withTimezone: true }),
    remindMeAt: timestamp('remind_me_at', { withTimezone: true }),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    joinedAt: timestamp('joined_at', { withTimezone: true }),
    leftAt: timestamp('left_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('uniq_shared_focus_participant').on(t.sharedSessionId, t.userId)]
);

export const taskProgressLogs = pgTable(
  'task_progress_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).notNull().default('progress'),
    note: text('note').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_task_progress_task').on(t.taskId, t.createdAt)]
);

export const teamUpdates = pgTable(
  'team_updates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    authorId: uuid('author_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    updateType: varchar('update_type', { length: 24 }).notNull().default('progress'),
    body: text('body').notNull(),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    mentionedUserIds: jsonb('mentioned_user_ids').$type<string[]>().notNull().default([]),
    linksJson: jsonb('links_json').$type<string[]>().notNull().default([]),
    attachmentFileId: uuid('attachment_file_id').references(() => storedFiles.id, {
      onDelete: 'set null',
    }),
    attachmentFileIds: jsonb('attachment_file_ids').$type<string[]>().notNull().default([]),
    isPinned: boolean('is_pinned').notNull().default(false),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_team_updates_created').on(t.createdAt)]
);

export const teamUpdateReplies = pgTable(
  'team_update_replies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    updateId: uuid('update_id').notNull().references(() => teamUpdates.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_team_update_replies_update').on(t.updateId, t.createdAt)]
);

export const teamUpdateReactions = pgTable(
  'team_update_reactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    updateId: uuid('update_id').notNull().references(() => teamUpdates.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    emoji: varchar('emoji', { length: 16 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uniq_update_reaction').on(t.updateId, t.userId, t.emoji)]
);

export const teamUpdateAcknowledgements = pgTable(
  'team_update_acknowledgements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    updateId: uuid('update_id').notNull().references(() => teamUpdates.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uniq_update_ack').on(t.updateId, t.userId)]
);

export const pinnedAnnouncements = pgTable(
  'pinned_announcements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    authorId: uuid('author_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 160 }).notNull(),
    body: text('body').notNull().default(''),
    linkUrl: text('link_url'),
    meetingType: varchar('meeting_type', { length: 24 }),
    meetingAt: timestamp('meeting_at', { withTimezone: true }),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    sourceUpdateId: uuid('source_update_id').references(() => teamUpdates.id, {
      onDelete: 'set null',
    }),
    expiryMode: varchar('expiry_mode', { length: 24 }).notNull().default('manual'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    unpinnedAt: timestamp('unpinned_at', { withTimezone: true }),
    unpinnedBy: uuid('unpinned_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_pinned_active').on(t.unpinnedAt, t.expiresAt)]
);

export const trackingReminders = pgTable(
  'tracking_reminders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    message: varchar('message', { length: 280 }),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_tracking_reminders_pair').on(t.senderId, t.recipientId, t.sentAt)]
);

export const pinnedAcknowledgements = pgTable(
  'pinned_acknowledgements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pinId: uuid('pin_id')
      .notNull()
      .references(() => pinnedAnnouncements.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('uniq_pin_ack_user').on(t.pinId, t.userId)]
);

export const dailyReceipts = pgTable(
  'daily_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: varchar('date', { length: 10 }).notNull(),
    sharedWithTeam: boolean('shared_with_team').notNull().default(false),
    payloadJson: jsonb('payload_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uniq_receipt_user_date').on(t.userId, t.date)]
);

export const teamMilestones = pgTable(
  'team_milestones',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    milestoneKey: varchar('milestone_key', { length: 64 }).notNull(),
    date: varchar('date', { length: 10 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    description: text('description').notNull(),
    achievedAt: timestamp('achieved_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uniq_milestone_key_date').on(t.milestoneKey, t.date)]
);

export const idempotencyKeys = pgTable('idempotency_keys', {
  key: varchar('key', { length: 128 }).primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  responseJson: jsonb('response_json').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taskCategories = pgTable('task_categories', {
  id: varchar('id', { length: 64 }).primaryKey(),
  slug: varchar('slug', { length: 64 }).notNull(),
  name: varchar('name', { length: 64 }).notNull(),
  parentId: varchar('parent_id', { length: 64 }),
  icon: varchar('icon', { length: 32 }).notNull().default('layers'),
  color: varchar('color', { length: 24 }).notNull().default('#5F7A68'),
  sortOrder: integer('sort_order').notNull().default(0),
  usageCount: integer('usage_count').notNull().default(0),
  isDefault: boolean('is_default').notNull().default(false),
  isArchived: boolean('is_archived').notNull().default(false),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taskTemplates = pgTable('task_templates', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  titlePrefix: varchar('title_prefix', { length: 120 }),
  descriptionTemplate: text('description_template'),
  categoryId: varchar('category_id', { length: 64 }).notNull().default('general'),
  subcategoryId: varchar('subcategory_id', { length: 64 }),
  expectedMinutes: integer('expected_minutes').notNull().default(30),
  priorityLevel: varchar('priority_level', { length: 16 }).notNull().default('normal'),
  requireProof: boolean('require_proof').notNull().default(false),
  proofType: varchar('proof_type', { length: 24 }).notNull().default('any'),
  requirePeerSignoff: boolean('require_peer_signoff').notNull().default(false),
  checklist: jsonb('checklist').$type<string[]>().notNull().default([]),
  usageCount: integer('usage_count').notNull().default(0),
  isDefault: boolean('is_default').notNull().default(false),
  isArchived: boolean('is_archived').notNull().default(false),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ─── File Hub & Retention ────────────────────────────────────────────────────

export const uploadReservations = pgTable('upload_reservations', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  storageClass: varchar('storage_class', { length: 32 }).notNull(),
  reservedBytes: integer('reserved_bytes').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fileTransfers = pgTable('file_transfers', {
  id: uuid('id').defaultRandom().primaryKey(),
  senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  audienceScope: varchar('audience_scope', { length: 24 }).notNull().default('private'), // 'private' | 'workspace'
  title: varchar('title', { length: 160 }).notNull(),
  note: text('note'),
  taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
  forwardedFromTransferId: uuid('forwarded_from_transfer_id'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fileTransferRecipients = pgTable('file_transfer_recipients', {
  transferId: uuid('transfer_id').notNull().references(() => fileTransfers.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fileTransferFiles = pgTable('file_transfer_files', {
  id: uuid('id').defaultRandom().primaryKey(),
  transferId: uuid('transfer_id').notNull().references(() => fileTransfers.id, { onDelete: 'cascade' }),
  fileId: uuid('file_id').notNull().references(() => storedFiles.id, { onDelete: 'cascade' }),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fileRecipients = pgTable('file_recipients', {
  fileId: uuid('file_id').notNull().references(() => storedFiles.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fileDownloads = pgTable('file_downloads', {
  id: uuid('id').defaultRandom().primaryKey(),
  fileId: uuid('file_id').notNull().references(() => storedFiles.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  via: varchar('via', { length: 32 }).notNull().default('direct'), // 'direct' | 'zip' | 'preview' | 'marketplace'
  downloadedAt: timestamp('downloaded_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fileExpiryReminders = pgTable('file_expiry_reminders', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  windowKey: varchar('window_key', { length: 24 }).notNull(), // '24h' | '6h' | '1h'
  fileId: uuid('file_id').notNull().references(() => storedFiles.id, { onDelete: 'cascade' }),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fileReuploadRequests = pgTable('file_reupload_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  fileId: uuid('file_id').notNull().references(() => storedFiles.id, { onDelete: 'cascade' }),
  requesterId: uuid('requester_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  message: varchar('message', { length: 280 }),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
});

// ─── Marketplace ─────────────────────────────────────────────────────────────

export const marketplaceCategories = pgTable('marketplace_categories', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: varchar('slug', { length: 64 }).notNull().unique(),
  label: varchar('label', { length: 64 }).notNull(),
  icon: varchar('icon', { length: 40 }).notNull().default('Folder'),
  defaultType: varchar('default_type', { length: 32 }).notNull().default('resource'),
  isDefault: boolean('is_default').notNull().default(false),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceResources = pgTable('marketplace_resources', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: varchar('slug', { length: 120 }).notNull().unique(),
  title: varchar('title', { length: 160 }).notNull(),
  shortDescription: varchar('short_description', { length: 320 }).notNull().default(''),
  categorySlug: varchar('category_slug', { length: 64 }).notNull(),
  resourceType: varchar('resource_type', { length: 32 }).notNull().default('resource'),
  creatorId: uuid('creator_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  attributedToUserId: uuid('attributed_to_user_id').references(() => users.id, { onDelete: 'set null' }),
  status: varchar('status', { length: 24 }).notNull().default('draft'), // 'draft' | 'published' | 'archived'
  audienceScope: varchar('audience_scope', { length: 24 }).notNull().default('workspace'), // 'workspace' | 'private'
  isFeatured: boolean('is_featured').notNull().default(false),
  iconValue: varchar('icon_value', { length: 80 }),
  coverFileId: uuid('cover_file_id').references(() => storedFiles.id, { onDelete: 'set null' }),
  externalUrl: text('external_url'),
  repoUrl: text('repo_url'),
  demoVideoUrl: text('demo_video_url'),
  durationLabel: varchar('duration_label', { length: 40 }),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  compatibilityTags: jsonb('compatibility_tags').$type<string[]>().notNull().default([]),
  platforms: jsonb('platforms').$type<string[]>().notNull().default([]),
  modelCompatibility: jsonb('model_compatibility').$type<string[]>().notNull().default([]),
  promptTemplate: text('prompt_template'),
  promptVariables: jsonb('prompt_variables').$type<Array<Record<string, unknown>>>().notNull().default([]),
  promptSteps: jsonb('prompt_steps').$type<Array<{ id: string; title: string; template: string; notes?: string }>>().notNull().default([]),
  exampleIo: jsonb('example_io').$type<Array<{ input: string; output: string }>>().notNull().default([]),
  hasSkillMd: boolean('has_skill_md').notNull().default(false),
  markdownBody: text('markdown_body'),
  installInstructions: text('install_instructions'),
  usageExamples: text('usage_examples'),
  requirements: text('requirements'),
  knownLimitations: text('known_limitations'),
  dependencies: text('dependencies'),
  authorNotes: text('author_notes'),
  currentVersionId: uuid('current_version_id'),
  currentVersionLabel: varchar('current_version_label', { length: 32 }),
  usageCount: integer('usage_count').notNull().default(0),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceVersions = pgTable('marketplace_versions', {
  id: uuid('id').defaultRandom().primaryKey(),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  versionLabel: varchar('version_label', { length: 32 }).notNull(),
  releaseNotes: text('release_notes'),
  restoredFromVersionId: uuid('restored_from_version_id'),
  // Complete immutable snapshot of the resource state at publish time
  titleSnapshot: varchar('title_snapshot', { length: 160 }).notNull(),
  shortDescriptionSnapshot: varchar('short_description_snapshot', { length: 320 }).notNull().default(''),
  markdownSnapshot: text('markdown_snapshot'),
  installInstructionsSnapshot: text('install_instructions_snapshot'),
  usageExamplesSnapshot: text('usage_examples_snapshot'),
  requirementsSnapshot: text('requirements_snapshot'),
  dependenciesSnapshot: text('dependencies_snapshot'),
  compatibilitySnapshot: jsonb('compatibility_snapshot').$type<string[]>().notNull().default([]),
  platformsSnapshot: jsonb('platforms_snapshot').$type<string[]>().notNull().default([]),
  modelCompatibilitySnapshot: jsonb('model_compatibility_snapshot').$type<string[]>().notNull().default([]),
  knownLimitationsSnapshot: text('known_limitations_snapshot'),
  authorNotesSnapshot: text('author_notes_snapshot'),
  promptTemplateSnapshot: text('prompt_template_snapshot'),
  promptVariablesSnapshot: jsonb('prompt_variables_snapshot').$type<Array<Record<string, unknown>>>().notNull().default([]),
  promptStepsSnapshot: jsonb('prompt_steps_snapshot').$type<Array<{ id: string; title: string; template: string; notes?: string }>>().notNull().default([]),
  exampleIoSnapshot: jsonb('example_io_snapshot').$type<Array<{ input: string; output: string }>>().notNull().default([]),
  externalUrlSnapshot: text('external_url_snapshot'),
  repoUrlSnapshot: text('repo_url_snapshot'),
  demoVideoUrlSnapshot: text('demo_video_url_snapshot'),
  createdBy: uuid('created_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceVersionFiles = pgTable('marketplace_version_files', {
  id: uuid('id').defaultRandom().primaryKey(),
  versionId: uuid('version_id').notNull().references(() => marketplaceVersions.id, { onDelete: 'cascade' }),
  fileId: uuid('file_id').notNull().references(() => storedFiles.id, { onDelete: 'restrict' }),
  role: varchar('role', { length: 24 }).notNull().default('asset'), // 'asset' | 'screenshot' | 'doc' | 'package' | 'skill_md' | 'cover'
  sha256: varchar('sha256', { length: 64 }),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceDraftFiles = pgTable('marketplace_draft_files', {
  id: uuid('id').defaultRandom().primaryKey(),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  fileId: uuid('file_id').notNull().references(() => storedFiles.id, { onDelete: 'cascade' }),
  role: varchar('role', { length: 24 }).notNull().default('asset'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceBookmarks = pgTable('marketplace_bookmarks', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceSubscriptions = pgTable('marketplace_subscriptions', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceUserDownloads = pgTable('marketplace_user_downloads', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  versionId: uuid('version_id').notNull().references(() => marketplaceVersions.id, { onDelete: 'cascade' }),
  versionLabel: varchar('version_label', { length: 32 }).notNull(),
  downloadedAt: timestamp('downloaded_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplacePromptPresets = pgTable('marketplace_prompt_presets', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 80 }).notNull(),
  valuesJson: jsonb('values_json').$type<Record<string, string>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceCollections = pgTable('marketplace_collections', {
  id: uuid('id').defaultRandom().primaryKey(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 80 }).notNull(),
  description: varchar('description', { length: 240 }),
  icon: varchar('icon', { length: 40 }).notNull().default('Folder'),
  visibility: varchar('visibility', { length: 24 }).notNull().default('private'), // 'private' | 'team'
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceCollectionItems = pgTable('marketplace_collection_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  collectionId: uuid('collection_id').notNull().references(() => marketplaceCollections.id, { onDelete: 'cascade' }),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  sortOrder: integer('sort_order').notNull().default(0),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceComments = pgTable('marketplace_comments', {
  id: uuid('id').defaultRandom().primaryKey(),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  parentId: uuid('parent_id'),
  kind: varchar('kind', { length: 24 }).notNull().default('discussion'), // 'discussion' | 'improvement' | 'issue'
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceUsageEvents = pgTable('marketplace_usage_events', {
  id: uuid('id').defaultRandom().primaryKey(),
  resourceId: uuid('resource_id').notNull().references(() => marketplaceResources.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  action: varchar('action', { length: 32 }).notNull(), // 'view' | 'copy_prompt' | 'download' | 'open_link'
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceRequests = pgTable('marketplace_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: varchar('title', { length: 160 }).notNull(),
  description: text('description').notNull(),
  requesterId: uuid('requester_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
  categorySlug: varchar('category_slug', { length: 64 }).notNull().default('resources'),
  priority: varchar('priority', { length: 16 }).notNull().default('normal'),
  targetDate: varchar('target_date', { length: 10 }),
  status: varchar('status', { length: 24 }).notNull().default('requested'),
  linkedResourceId: uuid('linked_resource_id').references(() => marketplaceResources.id, { onDelete: 'set null' }),
  convertedTaskId: uuid('converted_task_id').references(() => tasks.id, { onDelete: 'set null' }),
  attachmentFileIds: jsonb('attachment_file_ids').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceRequestComments = pgTable('marketplace_request_comments', {
  id: uuid('id').defaultRandom().primaryKey(),
  requestId: uuid('request_id').notNull().references(() => marketplaceRequests.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ─── Project Collaborations ──────────────────────────────────────────────────

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: varchar('title', { length: 160 }).notNull(),
    description: text('description'),
    category: varchar('category', { length: 64 }).notNull().default('general'),
    creatorId: uuid('creator_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    requiredPeople: integer('required_people').notNull().default(3),
    status: varchar('status', { length: 24 }).notNull().default('active'), // 'active' | 'completed' | 'archived'
    dueAt: timestamp('due_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_projects_status').on(t.status, t.createdAt)]
);

export const projectMembers = pgTable(
  'project_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 24 }).notNull().default('collaborator'), // 'owner' | 'collaborator'
    status: varchar('status', { length: 24 }).notNull().default('invited'), // 'invited' | 'joined' | 'declined' | 'completed'
    joinedAt: timestamp('joined_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uniq_project_member').on(t.projectId, t.userId),
    index('idx_project_members_user').on(t.userId, t.status),
  ]
);

export const projectTasks = pgTable(
  'project_tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
    linkedBy: uuid('linked_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uniq_project_task').on(t.projectId, t.taskId)]
);

export const projectCheckIns = pgTable(
  'project_check_ins',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    note: text('note').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_project_check_ins_project').on(t.projectId, t.createdAt)]
);
