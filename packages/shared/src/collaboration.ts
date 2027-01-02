import { z } from 'zod';
import { MAX_WORKSPACE_MEMBERS } from './schemas.js';

export const TeamUpdateTypeSchema = z.enum([
  'progress',
  'completed',
  'blocked',
  'need_help',
  'announcement',
  'general',
]);
export type TeamUpdateType = z.infer<typeof TeamUpdateTypeSchema>;

export const UpdateReactionEmojiSchema = z.enum(['👍', '🙌', '👀', '🔥', '✅']);
export type UpdateReactionEmoji = z.infer<typeof UpdateReactionEmojiSchema>;

export const MeetingTypeSchema = z.enum(['google_meet', 'zoom', 'teams', 'slack', 'resource']);
export type MeetingType = z.infer<typeof MeetingTypeSchema>;

export const PinExpiryModeSchema = z.enum([
  'end_of_day',
  'tomorrow',
  'one_week',
  'custom',
  'manual',
]);
export type PinExpiryMode = z.infer<typeof PinExpiryModeSchema>;

export const CreateTeamUpdateSchema = z.object({
  updateType: TeamUpdateTypeSchema.default('progress'),
  body: z.string().trim().min(1, 'Write a short update first.').max(2000),
  taskId: z.string().uuid().nullable().optional(),
  mentionedUserIds: z.array(z.string().uuid()).max(MAX_WORKSPACE_MEMBERS).optional().default([]),
  links: z.array(z.string().trim().url().max(1000)).max(5).optional().default([]),
  attachmentFileId: z.string().uuid().nullable().optional(),
  attachmentFileIds: z.array(z.string().uuid()).max(10).optional(),
  pinAsAnnouncement: z.boolean().optional().default(false),
  pinTitle: z.string().trim().max(160).optional(),
  pinExpiryMode: PinExpiryModeSchema.optional().default('manual'),
  pinExpiresAt: z.string().datetime().nullable().optional(),
  meetingAt: z.string().datetime().nullable().optional(),
});

export const EditTeamUpdateSchema = z.object({
  updateType: TeamUpdateTypeSchema.optional(),
  body: z.string().trim().min(1).max(2000).optional(),
  links: z.array(z.string().trim().url().max(1000)).max(5).optional(),
});

export const ReplyTeamUpdateSchema = z.object({
  body: z.string().trim().min(1).max(1000),
});

export const ToggleReactionSchema = z.object({
  emoji: UpdateReactionEmojiSchema,
});

export const CreatePinnedAnnouncementSchema = z.object({
  title: z.string().trim().min(1, 'Title is required.').max(160),
  body: z.string().trim().max(2000).optional().default(''),
  linkUrl: z.string().trim().url().max(1000).nullable().optional(),
  meetingAt: z.string().datetime().nullable().optional(),
  taskId: z.string().uuid().nullable().optional(),
  sourceUpdateId: z.string().uuid().nullable().optional(),
  expiryMode: PinExpiryModeSchema.default('manual'),
  expiresAt: z.string().datetime().nullable().optional(),
});

export const EditPinnedAnnouncementSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  body: z.string().trim().max(2000).optional(),
  linkUrl: z.string().trim().url().max(1000).nullable().optional(),
  meetingAt: z.string().datetime().nullable().optional(),
  expiryMode: PinExpiryModeSchema.optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

export const CreateTaskProgressLogSchema = z.object({
  note: z.string().trim().min(1, 'Progress note is required.').max(1000),
  shareToTeam: z.boolean().optional().default(false),
});

export const ReorderTasksSchema = z.object({
  taskIds: z.array(z.string().uuid()).min(1).max(200),
});

export interface DetectedMeetingLink {
  url: string;
  meetingType: MeetingType;
  actionLabel: string;
  providerLabel: string;
}

const URL_REGEX = /https?:\/\/[^\s<>"')]+/i;

export function extractFirstUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = text.match(URL_REGEX);
  return match ? match[0] : null;
}

export function detectMeetingLink(urlOrText: string | null | undefined): DetectedMeetingLink | null {
  const raw = extractFirstUrl(urlOrText);
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (host === 'meet.google.com' || host.endsWith('.meet.google.com')) {
      return {
        url: raw,
        meetingType: 'google_meet',
        actionLabel: 'Join Google Meet',
        providerLabel: 'Google Meet',
      };
    }
    if (host.includes('zoom.us') || host.includes('zoom.com')) {
      return {
        url: raw,
        meetingType: 'zoom',
        actionLabel: 'Join Zoom',
        providerLabel: 'Zoom',
      };
    }
    if (host.includes('teams.microsoft.com') || host.includes('teams.live.com')) {
      return {
        url: raw,
        meetingType: 'teams',
        actionLabel: 'Join Teams',
        providerLabel: 'Microsoft Teams',
      };
    }
    if (host.includes('app.slack.com') && path.includes('huddle')) {
      return {
        url: raw,
        meetingType: 'slack',
        actionLabel: 'Join huddle',
        providerLabel: 'Slack Huddle',
      };
    }
    return {
      url: raw,
      meetingType: 'resource',
      actionLabel: 'Open link',
      providerLabel: host.replace(/^www\./, ''),
    };
  } catch {
    return null;
  }
}

export function computePinExpiryIso(
  mode: PinExpiryMode,
  customIso?: string | null,
  nowMs: number = Date.now()
): string | null {
  const now = new Date(nowMs);
  if (mode === 'manual') return null;
  if (mode === 'custom') return customIso ?? null;
  if (mode === 'end_of_day') {
    const eod = new Date(now);
    eod.setHours(23, 59, 59, 999);
    return eod.toISOString();
  }
  if (mode === 'tomorrow') {
    const tmr = new Date(now.getTime() + 86_400_000);
    tmr.setHours(23, 59, 59, 999);
    return tmr.toISOString();
  }
  // one_week
  return new Date(nowMs + 7 * 86_400_000).toISOString();
}
