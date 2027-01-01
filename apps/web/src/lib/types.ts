import type {
  CompanionIntegritySummary,
  FocusStatus,
  FocusVerdict,
  LandscapeTheme,
  PriorityLevel,
  ProofType,
  RecurrenceRule,
  SubtaskDraft,
  TaskCategory,
} from '@tracker/shared';

export type CompanionConnectionState =
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'revoked'
  | 'never_paired';

export type TeamTrackingOverall =
  | 'both_connected'
  | 'partial'
  | 'unavailable'
  | 'reconnecting'
  | 'leave'
  | 'unknown';

export interface UserTrackingSummary {
  userId: string;
  overall: TeamTrackingOverall;
  desktop: { state: CompanionConnectionState; lastSeenAt: string | null };
  extension: { state: CompanionConnectionState; lastSeenAt: string | null };
  missing: Array<'desktop' | 'extension'>;
  lastVerifiedAt: string | null;
  connectedCount: number;
  isOnApprovedLeave: boolean;
}

export interface MemberProfile {
  id: string;
  name: string;
  username?: string | null;
  displayName?: string | null;
  avatarInitials?: string | null;
  mustChangePassword?: boolean;
  email: string;
  timezone: string;
  availabilityStatus: 'available' | 'focusing' | 'away' | 'dnd' | string;
  landscapeTheme?: LandscapeTheme;
  landscapeMode?: 'dynamic' | 'static' | 'subtle' | 'disabled';
  landscapeDayNightAuto?: boolean;
  landscapeIntensity?: number;
  landscapeParticles?: boolean;
  landscapeProductivityReactive?: boolean;
  companionStatus?: CompanionIntegritySummary;
  trackingStatus?: UserTrackingSummary | null;
}

export interface SessionFocusMetricsDTO {
  totalSessionDurationSec: number;
  verifiedProductiveSec: number;
  verifiedDistractedSec: number;
  verifiedIdleSec: number;
  neutralSec: number;
  unverifiedSec: number;
  unverifiedLoggedSec?: number;
  untrackedGapSec?: number;
  verifiedObservedSec?: number;
  trackingCoveragePct: number;
  focusScore: number | null;
  strictFocusScore?: number | null;
  focusStatus: FocusStatus;
}

export interface ActiveSessionDTO {
  id: string;
  taskId: string;
  userId: string;
  startedAt: string;
  lastHeartbeatAt: string;
  lastActiveInputAt: string;
  isActive: boolean;
  durationSeconds: number;
  focusedSeconds: number;
  neutralSeconds: number;
  distractedSeconds: number;
  idleSeconds: number;
  unverifiedSeconds?: number;
  focusScore: number | null;
  focusStatus?: FocusStatus;
  trackingCoveragePct?: number;
  trackingMetrics?: SessionFocusMetricsDTO;
  liveAppName: string | null;
  liveDomain: string | null;
  liveVerdict: FocusVerdict | null;
  liveIsBackgroundAudio: boolean;
}

export interface RescheduleDTO {
  id: string;
  taskId: string;
  requestedBy: string;
  oldDueAt: string;
  newDueAt: string;
  reason: string;
  slipNumber: number;
  approvalStatus: 'auto_approved' | 'pending_peer' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewComment: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string | null;
  category?: TaskCategory;
  categoryId?: string | null;
  subcategoryId?: string | null;
  subcategoryName?: string | null;
  creatorId: string;
  assigneeId: string;
  status: 'backlog' | 'committed_today' | 'in_progress' | 'pending_signoff' | 'done';
  isPriority: boolean;
  priorityLevel?: PriorityLevel;
  prioritySetAt: string | null;
  committedDate: string | null;
  dueAt: string;
  originalDueAt?: string;
  expectedMinutes: number;
  originalExpectedMinutes?: number;
  actualSeconds: number;
  focusedSeconds: number;
  distractedSeconds: number;
  idleSeconds: number;
  unverifiedSeconds?: number;
  blockedSeconds?: number;
  slipCount: number;
  requireProof: boolean;
  proofType?: ProofType;
  requirePeerSignoff: boolean;
  reviewerId?: string | null;
  scheduledStartAt?: string | null;
  reminderMinutesBefore?: number | null;
  recurrenceRule?: RecurrenceRule;
  tags?: string[];
  subtasks?: SubtaskDraft[];
  acceptanceCriteria?: string | null;
  referenceLinks?: string[];
  relatedReportId?: string | null;
  templateId?: string | null;
  needsContinueProgress: boolean;
  proofNote: string | null;
  proofUrl: string | null;
  proofFileId: string | null;
  signedOffBy: string | null;
  signedOffAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  activeSession?: ActiveSessionDTO | null;
  pendingReschedule?: RescheduleDTO | null;
  activeBlockers?: Array<{
    id: string;
    category: string;
    reason: string;
    status: string;
    requiredAction: string;
    responsibleUserId: string | null;
  }>;
}

export interface TeammateColumnData {
  member: MemberProfile;
  overdue: TaskItem[];
  inProgress: TaskItem[];
  committedToday: TaskItem[];
  pendingSignoff: TaskItem[];
  doneToday: TaskItem[];
  backlogCount: number;
}

export interface BoardResponse {
  serverTime: string;
  dailyCommitCap: number;
  columns: TeammateColumnData[];
}

export interface ReportAttachmentDTO {
  id: string;
  fileId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sortOrder?: number;
  expiresAt: string | null;
  deletedAt?: string | null;
  isExpired: boolean;
  previewUrl: string;
  downloadUrl: string;
}

export interface ReportItem {
  id: string;
  taskId: string | null;
  senderId: string;
  recipientId: string | null;
  title: string;
  summaryNote: string | null;
  externalUrl: string | null;
  fileId: string | null;
  expiresAt: string;
  expiredAt: string | null;
  createdAt: string;
  file?: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    deletedAt: string | null;
  } | null;
  attachments?: ReportAttachmentDTO[];
  attachmentCount?: number;
  totalSizeBytes?: number;
}

export interface InboxNotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  taskId: string | null;
  reportId: string | null;
  rescheduleId: string | null;
  focusSessionId?: string | null;
  actorId: string | null;
  actionRequired: boolean;
  readAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ToastNotice {
  id: string;
  type: string;
  title: string;
  subtitle?: string;
  actorName?: string;
  taskId?: string;
  undoLabel?: string;
  onUndo?: () => void;
  actionLabel?: string;
  onAction?: () => void;
  count?: number;
  createdAt: number;
}
