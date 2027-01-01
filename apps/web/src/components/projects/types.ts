import type {
  ProjectCollaborationSummary,
  ProjectMemberRole,
  ProjectMemberStatus,
  ProjectStatus,
} from '@tracker/shared';

export interface ProjectMemberDTO {
  id: string;
  userId: string;
  name: string;
  avatarInitials: string;
  role: ProjectMemberRole;
  status: ProjectMemberStatus;
  joinedAt: string | null;
  completedAt: string | null;
}

export interface ProjectTaskDTO {
  id: string;
  title: string;
  status: string;
  assigneeId: string;
  assigneeName: string;
  dueAt: string;
}

export interface ProjectCheckInDTO {
  id: string;
  authorId: string;
  authorName: string;
  note: string;
  createdAt: string;
}

export interface ProjectDTO {
  id: string;
  title: string;
  description: string | null;
  category: string;
  creatorId: string;
  creatorName: string;
  requiredPeople: number;
  status: ProjectStatus;
  dueAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  members: ProjectMemberDTO[];
  linkedTasks: ProjectTaskDTO[];
  checkIns: ProjectCheckInDTO[];
  collaboration: ProjectCollaborationSummary;
}
