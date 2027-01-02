import { z } from 'zod';
import { MAX_WORKSPACE_MEMBERS } from './schemas.js';

export const ProjectStatusSchema = z.enum(['active', 'completed', 'archived']);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const ProjectMemberRoleSchema = z.enum(['owner', 'collaborator']);
export type ProjectMemberRole = z.infer<typeof ProjectMemberRoleSchema>;

export const ProjectMemberStatusSchema = z.enum([
  'invited',
  'joined',
  'declined',
  'completed',
]);
export type ProjectMemberStatus = z.infer<typeof ProjectMemberStatusSchema>;

export const CreateProjectSchema = z.object({
  title: z.string().trim().min(1, 'Project title is required.').max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  category: z.string().trim().min(1).max(64).optional().default('general'),
  requiredPeople: z.number().int().min(1).max(MAX_WORKSPACE_MEMBERS).default(3),
  dueAt: z.string().datetime().nullable().optional(),
  invitedUserIds: z.array(z.string().uuid()).max(MAX_WORKSPACE_MEMBERS).optional().default([]),
});
export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;

export const UpdateProjectSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  category: z.string().trim().min(1).max(64).optional(),
  requiredPeople: z.number().int().min(1).max(MAX_WORKSPACE_MEMBERS).optional(),
  dueAt: z.string().datetime().nullable().optional(),
  status: ProjectStatusSchema.optional(),
});
export type UpdateProjectInput = z.infer<typeof UpdateProjectSchema>;

export const RespondProjectInviteSchema = z.object({
  decision: z.enum(['join', 'decline']),
});

export const InviteProjectMemberSchema = z.object({
  userId: z.string().uuid(),
});

export const ToggleProjectMemberCompleteSchema = z.object({
  completed: z.boolean(),
});

export const LinkProjectTaskSchema = z.object({
  taskId: z.string().uuid(),
});

export const CreateProjectCheckInSchema = z.object({
  note: z.string().trim().min(1, 'Write a short check-in note.').max(1000),
});

export interface ProjectCollaborationSummary {
  requiredPeople: number;
  joinedCount: number;
  completedCount: number;
  invitedCount: number;
  declinedCount: number;
  totalMembers: number;
  isFullyStaffed: boolean;
  isQuorumCompleted: boolean;
  staffingRatioLabel: string;
  completionRatioLabel: string;
  staffingPct: number;
  completionPct: number;
}

export function computeProjectCollaborationSummary(
  requiredPeople: number,
  members: Array<{ status: ProjectMemberStatus | string }>
): ProjectCollaborationSummary {
  const safeRequired = Math.max(1, Math.min(MAX_WORKSPACE_MEMBERS, Math.round(requiredPeople || 1)));
  let activeJoined = 0;
  let completedCount = 0;
  let invitedCount = 0;
  let declinedCount = 0;

  for (const m of members) {
    if (m.status === 'completed') {
      completedCount += 1;
    } else if (m.status === 'joined') {
      activeJoined += 1;
    } else if (m.status === 'invited') {
      invitedCount += 1;
    } else if (m.status === 'declined') {
      declinedCount += 1;
    }
  }

  // Anyone who completed is also part of the joined collaborator count
  const joinedCount = activeJoined + completedCount;
  const isFullyStaffed = joinedCount >= safeRequired;
  const isQuorumCompleted = completedCount >= safeRequired;

  return {
    requiredPeople: safeRequired,
    joinedCount,
    completedCount,
    invitedCount,
    declinedCount,
    totalMembers: members.length,
    isFullyStaffed,
    isQuorumCompleted,
    staffingRatioLabel: `${joinedCount}/${safeRequired}`,
    completionRatioLabel: `${completedCount}/${safeRequired}`,
    staffingPct: Math.min(100, Math.round((joinedCount / safeRequired) * 100)),
    completionPct: Math.min(100, Math.round((completedCount / safeRequired) * 100)),
  };
}
