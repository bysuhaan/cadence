import type { MeetingType, PinExpiryMode, TeamUpdateType } from '@tracker/shared';

export interface TeamUpdateReplyDTO {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface TeamUpdateReactionDTO {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface TeamUpdateDTO {
  id: string;
  authorId: string;
  authorName: string;
  updateType: TeamUpdateType;
  body: string;
  taskId: string | null;
  taskTitle: string | null;
  taskStatus: string | null;
  mentionedUserIds: string[];
  links: string[];
  attachment: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    expiresAt: string | null;
  } | null;
  isPinned: boolean;
  editedAt: string | null;
  createdAt: string;
  replies: TeamUpdateReplyDTO[];
  reactions: TeamUpdateReactionDTO[];
  acknowledgedBy: Array<{
    userId: string;
    name: string;
    acknowledgedAt: string;
  }>;
  isAcknowledgedByMe: boolean;
}

export interface PinnedAnnouncementDTO {
  id: string;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  linkUrl: string | null;
  meetingType: MeetingType | null;
  actionLabel: string | null;
  providerLabel: string | null;
  meetingAt: string | null;
  taskId: string | null;
  taskTitle: string | null;
  sourceUpdateId: string | null;
  expiryMode: PinExpiryMode;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  acknowledgedBy: Array<{
    userId: string;
    name: string;
    acknowledgedAt: string;
  }>;
  isAcknowledgedByMe: boolean;
  isDismissedByMe: boolean;
}

export function formatRelativeShort(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 45) return 'just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
