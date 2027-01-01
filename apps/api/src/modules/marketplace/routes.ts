import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  compareVersions,
  CreateMarketplaceCategorySchema,
  DEFAULT_MARKETPLACE_CATEGORIES,
  isSafeHttpUrl,
  normalizeSemverLike,
  PromptStepSchema,
  PromptVariableDefSchema,
  REQUEST_STATUSES,
  RESOURCE_TYPES,
  slugifyMarketplaceCategory,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  fileDownloads,
  marketplaceBookmarks,
  marketplaceCategories,
  marketplaceCollectionItems,
  marketplaceCollections,
  marketplaceComments,
  marketplaceDraftFiles,
  marketplacePromptPresets,
  marketplaceRequestComments,
  marketplaceRequests,
  marketplaceResources,
  marketplaceSubscriptions,
  marketplaceUsageEvents,
  marketplaceUserDownloads,
  marketplaceVersionFiles,
  marketplaceVersions,
  storedFiles,
  tasks,
  users,
} from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';
import {
  deleteStoredFile,
  MARKETPLACE_SUBDIR,
  openStoredFileStream,
  sanitizeOriginalFilename,
  sanitizeStorageSegment,
  saveMultipartFile,
} from '../../lib/storage.js';
import { createStreamingZip } from '../../lib/zip.js';
import { releaseStorageReservation, reserveStorageQuota } from '../fileHub/quota.js';

const ResourcePatchSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  shortDescription: z.string().max(320).optional(),
  categorySlug: z.string().trim().min(2).max(64).optional(),
  resourceType: z.enum(RESOURCE_TYPES).optional(),
  audienceScope: z.enum(['workspace', 'private']).optional(),
  isFeatured: z.boolean().optional(),
  iconValue: z.string().max(80).nullable().optional(),
  coverFileId: z.string().uuid().nullable().optional(),
  externalUrl: z.string().max(1000).nullable().optional(),
  repoUrl: z.string().max(1000).nullable().optional(),
  demoVideoUrl: z.string().max(1000).nullable().optional(),
  durationLabel: z.string().max(40).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
  compatibilityTags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  platforms: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  modelCompatibility: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  promptTemplate: z.string().max(50000).nullable().optional(),
  promptVariables: z.array(PromptVariableDefSchema).max(40).optional(),
  promptSteps: z.array(PromptStepSchema).max(20).optional(),
  exampleIo: z.array(z.object({ input: z.string().max(8000), output: z.string().max(8000) })).max(10).optional(),
  hasSkillMd: z.boolean().optional(),
  markdownBody: z.string().max(100000).nullable().optional(),
  installInstructions: z.string().max(30000).nullable().optional(),
  usageExamples: z.string().max(30000).nullable().optional(),
  requirements: z.string().max(10000).nullable().optional(),
  knownLimitations: z.string().max(10000).nullable().optional(),
  dependencies: z.string().max(10000).nullable().optional(),
  authorNotes: z.string().max(10000).nullable().optional(),
});

const PublishVersionSchema = z.object({
  versionLabel: z.string().trim().min(1).max(32),
  releaseNotes: z.string().max(10000).optional().default(''),
  notifyTeam: z.boolean().optional().default(true),
  fileIds: z.array(z.string().uuid()).max(30).optional(),
  carryForwardPreviousFiles: z.boolean().optional().default(false),
});

const CreateRequestSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().min(2).max(6000),
  categorySlug: z.string().trim().min(2).max(64).default('resources'),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  attachmentFileIds: z.array(z.string().uuid()).max(10).optional().default([]),
});

const CollectionSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(240).nullable().optional(),
  icon: z.string().max(40).optional().default('Folder'),
  visibility: z.enum(['private', 'team']).optional().default('private'),
});

const PromptPresetSchema = z.object({
  name: z.string().trim().min(1).max(80),
  values: z.record(z.string(), z.string().max(4000)),
});

function makeSlug(title: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'resource';
  return `${base}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  return isSafeHttpUrl(trimmed) ? trimmed : null;
}

function canViewResource(
  res: { creatorId: string; status: string; audienceScope: string; deletedAt: Date | null },
  userId: string
): boolean {
  if (res.deletedAt) return false;
  if (res.creatorId === userId) return true;
  if (res.status !== 'published') return false;
  return res.audienceScope === 'workspace';
}

function sanitizeHeaderName(name: string): string {
  return encodeURIComponent(sanitizeOriginalFilename(name));
}

export function registerMarketplaceRoutes(
  app: FastifyInstance,
  db: Database,
  config: AppConfig,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (request: any, reply: any) => Promise<any>
) {
  const maxMpFileBytes = config.MAX_MARKETPLACE_FILE_MB * 1024 * 1024;

  // ── Categories ───────────────────────────────────────────────────────────
  app.get('/api/marketplace/categories', { preHandler: authenticateRequest }, async () => {
    const rows = await db
      .select()
      .from(marketplaceCategories)
      .orderBy(desc(marketplaceCategories.isDefault), asc(marketplaceCategories.label));
    return {
      categories: rows.length > 0 ? rows : DEFAULT_MARKETPLACE_CATEGORIES.map((c) => ({ ...c, isDefault: true })),
    };
  });

  app.post('/api/marketplace/categories', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const parsed = CreateMarketplaceCategorySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    const slug = slugifyMarketplaceCategory(parsed.data.label);
    if (!slug) return reply.code(400).send({ error: 'INVALID_CATEGORY' });
    const [existing] = await db.select().from(marketplaceCategories).where(eq(marketplaceCategories.slug, slug)).limit(1);
    if (existing) return reply.code(409).send({ error: 'CATEGORY_EXISTS', category: existing });
    const [created] = await db
      .insert(marketplaceCategories)
      .values({
        slug,
        label: parsed.data.label,
        icon: parsed.data.icon,
        defaultType: parsed.data.defaultType,
        isDefault: false,
        createdBy: user.userId,
      })
      .returning();
    return reply.code(201).send({ category: created });
  });

  // ── List / Discover Resources ────────────────────────────────────────────
  app.get('/api/marketplace/resources', { preHandler: authenticateRequest }, async (request) => {
    const user = request.authUser!;
    const q = request.query as {
      view?: string;
      search?: string;
      category?: string;
      tag?: string;
      sort?: string;
      limit?: string;
      offset?: string;
    };

    const view = q.view || 'discover';
    const search = (q.search || '').trim().toLowerCase();
    const limit = Math.min(Math.max(Number(q.limit || 60), 1), 200);
    const offset = Math.max(Number(q.offset || 0), 0);

    const rows = await db
      .select()
      .from(marketplaceResources)
      .where(isNull(marketplaceResources.deletedAt))
      .orderBy(desc(marketplaceResources.updatedAt));

    const allUsers = await db
      .select({ id: users.id, name: users.name, displayName: users.displayName, avatarInitials: users.avatarInitials })
      .from(users);
    const userMap = new Map(allUsers.map((u) => [u.id, u]));

    const myBookmarks = new Set(
      (await db.select({ resourceId: marketplaceBookmarks.resourceId }).from(marketplaceBookmarks).where(eq(marketplaceBookmarks.userId, user.userId))).map((b) => b.resourceId)
    );
    const mySubs = new Set(
      (await db.select({ resourceId: marketplaceSubscriptions.resourceId }).from(marketplaceSubscriptions).where(eq(marketplaceSubscriptions.userId, user.userId))).map((s) => s.resourceId)
    );
    const myDownloads = await db
      .select()
      .from(marketplaceUserDownloads)
      .where(eq(marketplaceUserDownloads.userId, user.userId))
      .orderBy(desc(marketplaceUserDownloads.downloadedAt));
    const latestDownloadedByRes = new Map<string, string>();
    for (const dl of myDownloads) {
      if (!latestDownloadedByRes.has(dl.resourceId)) {
        latestDownloadedByRes.set(dl.resourceId, dl.versionLabel);
      }
    }

    const filtered = [];
    for (const r of rows) {
      if (!canViewResource(r, user.userId)) continue;

      if (view === 'discover' && r.status !== 'published') continue;
      if (view === 'featured' && (!r.isFeatured || r.status !== 'published')) continue;
      if (view === 'saved' && !myBookmarks.has(r.id)) continue;
      if (view === 'mine' && r.creatorId !== user.userId) continue;
      if (view === 'drafts' && (r.creatorId !== user.userId || r.status !== 'draft')) continue;

      if (q.category && q.category !== 'all' && r.categorySlug !== q.category) continue;
      if (q.tag && !r.tags.some((t) => t.toLowerCase() === q.tag!.toLowerCase())) continue;
      if (search) {
        const hay = `${r.title} ${r.shortDescription} ${r.categorySlug} ${r.tags.join(' ')} ${r.compatibilityTags.join(' ')}`.toLowerCase();
        if (!hay.includes(search)) continue;
      }

      const creator = userMap.get(r.creatorId);
      const attributed = r.attributedToUserId ? userMap.get(r.attributedToUserId) : null;
      const downloadedVersion = latestDownloadedByRes.get(r.id) ?? null;
      const hasUpdate = Boolean(
        downloadedVersion && r.currentVersionLabel && compareVersions(r.currentVersionLabel, downloadedVersion) > 0
      );

      filtered.push({
        id: r.id,
        slug: r.slug,
        title: r.title,
        shortDescription: r.shortDescription,
        categorySlug: r.categorySlug,
        resourceType: r.resourceType,
        creatorId: r.creatorId,
        creatorName: creator?.displayName ?? creator?.name ?? 'Teammate',
        creatorInitials: creator?.avatarInitials ?? (creator?.name ?? 'T').slice(0, 2).toUpperCase(),
        attributedToName: attributed ? attributed.displayName ?? attributed.name : null,
        status: r.status,
        audienceScope: r.audienceScope,
        isFeatured: r.isFeatured,
        iconValue: r.iconValue,
        coverUrl: r.coverFileId ? `/api/files/${r.coverFileId}/content?inline=1` : null,
        externalUrl: r.externalUrl,
        repoUrl: r.repoUrl,
        durationLabel: r.durationLabel,
        tags: r.tags,
        compatibilityTags: r.compatibilityTags,
        platforms: r.platforms,
        modelCompatibility: r.modelCompatibility,
        promptPreview: r.promptTemplate ? r.promptTemplate.slice(0, 220) : null,
        hasSkillMd: r.hasSkillMd,
        currentVersionId: r.currentVersionId,
        currentVersionLabel: r.currentVersionLabel,
        usageCount: r.usageCount,
        isBookmarked: myBookmarks.has(r.id),
        isSubscribed: mySubs.has(r.id),
        downloadedVersionLabel: downloadedVersion,
        hasUpdate,
        publishedAt: r.publishedAt?.toISOString() ?? null,
        updatedAt: r.updatedAt.toISOString(),
      });
    }

    const sort = q.sort || 'updated';
    filtered.sort((a, b) => {
      if (sort === 'frequent') return b.usageCount - a.usageCount;
      if (sort === 'newest') return String(b.publishedAt ?? b.updatedAt).localeCompare(String(a.publishedAt ?? a.updatedAt));
      if (sort === 'title') return a.title.localeCompare(b.title);
      return String(b.updatedAt).localeCompare(String(a.updatedAt));
    });

    return {
      total: filtered.length,
      items: filtered.slice(offset, offset + limit),
    };
  });

  // ── Create Draft Resource ────────────────────────────────────────────────
  app.post('/api/marketplace/resources', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const parsed = ResourcePatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    const d = parsed.data;
    const title = d.title?.trim() || 'Untitled resource';

    const [created] = await db
      .insert(marketplaceResources)
      .values({
        slug: makeSlug(title),
        title,
        shortDescription: d.shortDescription ?? '',
        categorySlug: d.categorySlug ?? 'resources',
        resourceType: d.resourceType ?? 'resource',
        creatorId: user.userId,
        status: 'draft',
        audienceScope: d.audienceScope ?? 'workspace',
        isFeatured: Boolean(d.isFeatured),
        iconValue: d.iconValue ?? null,
        coverFileId: d.coverFileId ?? null,
        externalUrl: sanitizeUrl(d.externalUrl),
        repoUrl: sanitizeUrl(d.repoUrl),
        demoVideoUrl: sanitizeUrl(d.demoVideoUrl),
        durationLabel: d.durationLabel ?? null,
        tags: d.tags ?? [],
        compatibilityTags: d.compatibilityTags ?? [],
        platforms: d.platforms ?? [],
        modelCompatibility: d.modelCompatibility ?? [],
        promptTemplate: d.promptTemplate ?? null,
        promptVariables: (d.promptVariables ?? []) as Array<Record<string, unknown>>,
        promptSteps: d.promptSteps ?? [],
        exampleIo: d.exampleIo ?? [],
        hasSkillMd: Boolean(d.hasSkillMd),
        markdownBody: d.markdownBody ?? null,
        installInstructions: d.installInstructions ?? null,
        usageExamples: d.usageExamples ?? null,
        requirements: d.requirements ?? null,
        knownLimitations: d.knownLimitations ?? null,
        dependencies: d.dependencies ?? null,
        authorNotes: d.authorNotes ?? null,
      })
      .returning();

    return reply.code(201).send({ resource: created });
  });

  // ── Get Resource Detail (versions, files, comments, related) ─────────────
  app.get('/api/marketplace/resources/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) {
      return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    }

    const allUsers = await db
      .select({ id: users.id, name: users.name, displayName: users.displayName, avatarInitials: users.avatarInitials })
      .from(users);
    const userMap = new Map(allUsers.map((u) => [u.id, u]));

    const versions = await db
      .select()
      .from(marketplaceVersions)
      .where(eq(marketplaceVersions.resourceId, resource.id))
      .orderBy(desc(marketplaceVersions.createdAt));

    const versionIds = versions.map((v) => v.id);
    const versionFilesRows =
      versionIds.length > 0
        ? await db
            .select({
              versionId: marketplaceVersionFiles.versionId,
              role: marketplaceVersionFiles.role,
              sortOrder: marketplaceVersionFiles.sortOrder,
              file: storedFiles,
            })
            .from(marketplaceVersionFiles)
            .innerJoin(storedFiles, eq(storedFiles.id, marketplaceVersionFiles.fileId))
            .where(inArray(marketplaceVersionFiles.versionId, versionIds))
            .orderBy(asc(marketplaceVersionFiles.sortOrder))
        : [];

    const draftFilesRows =
      resource.creatorId === user.userId
        ? await db
            .select({
              role: marketplaceDraftFiles.role,
              sortOrder: marketplaceDraftFiles.sortOrder,
              file: storedFiles,
            })
            .from(marketplaceDraftFiles)
            .innerJoin(storedFiles, eq(storedFiles.id, marketplaceDraftFiles.fileId))
            .where(eq(marketplaceDraftFiles.resourceId, resource.id))
            .orderBy(asc(marketplaceDraftFiles.sortOrder))
        : [];

    const comments = await db
      .select()
      .from(marketplaceComments)
      .where(eq(marketplaceComments.resourceId, resource.id))
      .orderBy(asc(marketplaceComments.createdAt));

    const [bookmark] = await db
      .select()
      .from(marketplaceBookmarks)
      .where(and(eq(marketplaceBookmarks.userId, user.userId), eq(marketplaceBookmarks.resourceId, resource.id)))
      .limit(1);

    const [subscription] = await db
      .select()
      .from(marketplaceSubscriptions)
      .where(and(eq(marketplaceSubscriptions.userId, user.userId), eq(marketplaceSubscriptions.resourceId, resource.id)))
      .limit(1);

    const [lastDownload] = await db
      .select()
      .from(marketplaceUserDownloads)
      .where(and(eq(marketplaceUserDownloads.userId, user.userId), eq(marketplaceUserDownloads.resourceId, resource.id)))
      .orderBy(desc(marketplaceUserDownloads.downloadedAt))
      .limit(1);

    const presets = await db
      .select()
      .from(marketplacePromptPresets)
      .where(and(eq(marketplacePromptPresets.userId, user.userId), eq(marketplacePromptPresets.resourceId, resource.id)))
      .orderBy(desc(marketplacePromptPresets.updatedAt));

    const relatedRows = await db
      .select({
        id: marketplaceResources.id,
        title: marketplaceResources.title,
        categorySlug: marketplaceResources.categorySlug,
        resourceType: marketplaceResources.resourceType,
        currentVersionLabel: marketplaceResources.currentVersionLabel,
      })
      .from(marketplaceResources)
      .where(
        and(
          eq(marketplaceResources.categorySlug, resource.categorySlug),
          eq(marketplaceResources.status, 'published'),
          eq(marketplaceResources.audienceScope, 'workspace'),
          ne(marketplaceResources.id, resource.id),
          isNull(marketplaceResources.deletedAt)
        )
      )
      .limit(4);

    const filesByVersion = new Map<string, Array<Record<string, unknown>>>();
    for (const vf of versionFilesRows) {
      const list = filesByVersion.get(vf.versionId) ?? [];
      list.push({
        id: vf.file.id,
        originalName: vf.file.originalName,
        mimeType: vf.file.mimeType,
        sizeBytes: vf.file.sizeBytes,
        sha256: vf.file.sha256,
        scanStatus: vf.file.scanStatus,
        isExecutable: vf.file.isExecutable,
        role: vf.role,
        storageClass: vf.file.storageClass,
        downloadUrl: `/api/marketplace/resources/${resource.id}/versions/${vf.versionId}/files/${vf.file.id}/download`,
        previewUrl:
          !vf.file.isExecutable && /^(image\/|text\/plain)/i.test(vf.file.mimeType)
            ? `/api/files/${vf.file.id}/content?inline=1`
            : null,
      });
      filesByVersion.set(vf.versionId, list);
    }

    const creator = userMap.get(resource.creatorId);
    const attributed = resource.attributedToUserId ? userMap.get(resource.attributedToUserId) : null;

    return {
      resource: {
        ...resource,
        creatorName: creator?.displayName ?? creator?.name ?? 'Teammate',
        creatorInitials: creator?.avatarInitials ?? 'T',
        attributedToName: attributed ? attributed.displayName ?? attributed.name : null,
        coverUrl: resource.coverFileId ? `/api/files/${resource.coverFileId}/content?inline=1` : null,
        isBookmarked: Boolean(bookmark),
        isSubscribed: Boolean(subscription),
        downloadedVersionLabel: lastDownload?.versionLabel ?? null,
        hasUpdate: Boolean(
          lastDownload?.versionLabel &&
            resource.currentVersionLabel &&
            compareVersions(resource.currentVersionLabel, lastDownload.versionLabel) > 0
        ),
        publishedAt: resource.publishedAt?.toISOString() ?? null,
        createdAt: resource.createdAt.toISOString(),
        updatedAt: resource.updatedAt.toISOString(),
      },
      versions: versions.map((v) => ({
        ...v,
        createdAt: v.createdAt.toISOString(),
        authorName: userMap.get(v.createdBy)?.displayName ?? userMap.get(v.createdBy)?.name ?? 'Teammate',
        files: filesByVersion.get(v.id) ?? [],
      })),
      draftFiles: draftFilesRows.map((df) => ({
        id: df.file.id,
        originalName: df.file.originalName,
        mimeType: df.file.mimeType,
        sizeBytes: df.file.sizeBytes,
        sha256: df.file.sha256,
        scanStatus: df.file.scanStatus,
        isExecutable: df.file.isExecutable,
        role: df.role,
      })),
      comments: comments.map((c) => ({
        ...c,
        authorName: userMap.get(c.userId)?.displayName ?? userMap.get(c.userId)?.name ?? 'Teammate',
        authorInitials: userMap.get(c.userId)?.avatarInitials ?? 'T',
        createdAt: c.createdAt.toISOString(),
      })),
      presets,
      related: relatedRows,
    };
  });

  // ── Update Draft / Metadata (NEVER modifies published version snapshots) ─
  app.patch('/api/marketplace/resources/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || resource.deletedAt) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    if (resource.creatorId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });

    const parsed = ResourcePatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    const d = parsed.data;

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (d.title !== undefined) patch.title = d.title;
    if (d.shortDescription !== undefined) patch.shortDescription = d.shortDescription;
    if (d.categorySlug !== undefined) patch.categorySlug = d.categorySlug;
    if (d.resourceType !== undefined) patch.resourceType = d.resourceType;
    if (d.audienceScope !== undefined) patch.audienceScope = d.audienceScope;
    if (d.isFeatured !== undefined) patch.isFeatured = d.isFeatured;
    if (d.iconValue !== undefined) patch.iconValue = d.iconValue;
    if (d.coverFileId !== undefined) patch.coverFileId = d.coverFileId;
    if (d.externalUrl !== undefined) patch.externalUrl = sanitizeUrl(d.externalUrl);
    if (d.repoUrl !== undefined) patch.repoUrl = sanitizeUrl(d.repoUrl);
    if (d.demoVideoUrl !== undefined) patch.demoVideoUrl = sanitizeUrl(d.demoVideoUrl);
    if (d.durationLabel !== undefined) patch.durationLabel = d.durationLabel;
    if (d.tags !== undefined) patch.tags = d.tags;
    if (d.compatibilityTags !== undefined) patch.compatibilityTags = d.compatibilityTags;
    if (d.platforms !== undefined) patch.platforms = d.platforms;
    if (d.modelCompatibility !== undefined) patch.modelCompatibility = d.modelCompatibility;
    if (d.promptTemplate !== undefined) patch.promptTemplate = d.promptTemplate;
    if (d.promptVariables !== undefined) patch.promptVariables = d.promptVariables;
    if (d.promptSteps !== undefined) patch.promptSteps = d.promptSteps;
    if (d.exampleIo !== undefined) patch.exampleIo = d.exampleIo;
    if (d.hasSkillMd !== undefined) patch.hasSkillMd = d.hasSkillMd;
    if (d.markdownBody !== undefined) patch.markdownBody = d.markdownBody;
    if (d.installInstructions !== undefined) patch.installInstructions = d.installInstructions;
    if (d.usageExamples !== undefined) patch.usageExamples = d.usageExamples;
    if (d.requirements !== undefined) patch.requirements = d.requirements;
    if (d.knownLimitations !== undefined) patch.knownLimitations = d.knownLimitations;
    if (d.dependencies !== undefined) patch.dependencies = d.dependencies;
    if (d.authorNotes !== undefined) patch.authorNotes = d.authorNotes;

    const [updated] = await db
      .update(marketplaceResources)
      .set(patch)
      .where(eq(marketplaceResources.id, id))
      .returning();

    return { resource: updated };
  });

  // ── Upload Asset Strictly to MARKETPLACE_PERMANENT (expires_at = NULL) ──
  app.post('/api/marketplace/resources/:id/upload', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || resource.deletedAt) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    if (resource.creatorId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });
    if (!request.isMultipart()) return reply.code(400).send({ error: 'MULTIPART_REQUIRED' });

    const contentLengthHeader = Number(request.headers['content-length'] ?? 0);
    const reserveEstimate = Number.isFinite(contentLengthHeader) && contentLengthHeader > 0
      ? Math.min(contentLengthHeader, maxMpFileBytes)
      : 1024;
    const quota = await reserveStorageQuota(db, config, user.userId, 'MARKETPLACE_PERMANENT', reserveEstimate);
    if (!quota.allowed) {
      return reply.code(quota.reason === 'FILE_TOO_LARGE' ? 413 : 507).send({
        error: quota.reason,
        message: quota.message,
      });
    }

    let role = 'asset';
    let savedMeta: Awaited<ReturnType<typeof saveMultipartFile>> | null = null;
    try {
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          savedMeta = await saveMultipartFile({
            uploadDir: config.UPLOAD_DIR,
            filePart: part,
            maxBytes: maxMpFileBytes,
            storageClass: 'MARKETPLACE_PERMANENT',
            subdir: `${MARKETPLACE_SUBDIR}/${sanitizeStorageSegment(resource.id)}/assets`,
            clam: {
              host: config.CLAMAV_HOST,
              port: config.CLAMAV_PORT,
              timeoutMs: config.CLAMAV_TIMEOUT_MS,
            },
          });
        } else if (part.fieldname === 'role') {
          const r = String(part.value ?? '').trim();
          if (['asset', 'screenshot', 'doc', 'package', 'skill_md', 'cover'].includes(r)) {
            role = r;
          }
        }
      }
    } catch (err: unknown) {
      await releaseStorageReservation(db, quota.reservationId);
      if ((err as Error & { code?: string }).code === 'FILE_TOO_LARGE') {
        return reply.code(413).send({
          error: 'FILE_TOO_LARGE',
          message: `Maximum Marketplace file size is ${config.MAX_MARKETPLACE_FILE_MB} MB.`,
        });
      }
      throw err;
    } finally {
      await releaseStorageReservation(db, quota.reservationId);
    }

    if (!savedMeta) return reply.code(400).send({ error: 'FILE_REQUIRED' });

    const [savedFile] = await db
      .insert(storedFiles)
      .values({
        uploaderId: user.userId,
        storageKey: savedMeta.storageKey,
        storageClass: 'MARKETPLACE_PERMANENT',
        storageSubdir: savedMeta.storageSubdir,
        originalName: savedMeta.originalName,
        mimeType: savedMeta.mimeType,
        sizeBytes: savedMeta.sizeBytes,
        sha256: savedMeta.sha256,
        scanStatus: savedMeta.scanStatus,
        scanDetail: savedMeta.scanDetail,
        isExecutable: savedMeta.isExecutable,
        purpose: 'marketplace',
        sourceType: 'marketplace_asset',
        sourceId: resource.id,
        audienceScope: resource.audienceScope,
        expiresAt: null, // strictly NULL for MARKETPLACE_PERMANENT
      })
      .returning();

    if (savedMeta.scanStatus === 'BLOCKED') {
      return reply.code(422).send({
        error: 'FILE_QUARANTINED',
        message: `"${savedMeta.originalName}" was blocked by the malware scanner and quarantined.`,
        scanStatus: savedMeta.scanStatus,
      });
    }

    await db.insert(marketplaceDraftFiles).values({
      resourceId: resource.id,
      fileId: savedFile.id,
      role,
    });

    if (savedMeta.originalName.toLowerCase() === 'skill.md') {
      await db.update(marketplaceResources).set({ hasSkillMd: true }).where(eq(marketplaceResources.id, resource.id));
    }
    if (role === 'cover') {
      await db.update(marketplaceResources).set({ coverFileId: savedFile.id }).where(eq(marketplaceResources.id, resource.id));
    }

    return reply.code(201).send({
      file: {
        id: savedFile.id,
        originalName: savedFile.originalName,
        mimeType: savedFile.mimeType,
        sizeBytes: savedFile.sizeBytes,
        sha256: savedFile.sha256,
        scanStatus: savedFile.scanStatus,
        isExecutable: savedFile.isExecutable,
        storageClass: savedFile.storageClass,
        expiresAt: null,
        role,
      },
    });
  });

  // ── Transactional Immutable Version Publish ──────────────────────────────
  app.post('/api/marketplace/resources/:id/versions', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || resource.deletedAt) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    if (resource.creatorId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });

    const parsed = PublishVersionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });

    const versionLabel = normalizeSemverLike(parsed.data.versionLabel);
    if (!versionLabel) return reply.code(400).send({ error: 'INVALID_VERSION' });

    const [dup] = await db
      .select({ id: marketplaceVersions.id })
      .from(marketplaceVersions)
      .where(and(eq(marketplaceVersions.resourceId, resource.id), eq(marketplaceVersions.versionLabel, versionLabel)))
      .limit(1);
    if (dup) {
      return reply.code(409).send({
        error: 'VERSION_EXISTS',
        message: `Version ${versionLabel} already exists. Published versions are immutable — choose a new version number.`,
      });
    }

    const now = new Date();
    const isUpdate = Boolean(resource.currentVersionId);

    const version = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(marketplaceVersions)
        .values({
          resourceId: resource.id,
          versionLabel,
          releaseNotes: parsed.data.releaseNotes || null,
          titleSnapshot: resource.title,
          shortDescriptionSnapshot: resource.shortDescription,
          markdownSnapshot: resource.markdownBody,
          installInstructionsSnapshot: resource.installInstructions,
          usageExamplesSnapshot: resource.usageExamples,
          requirementsSnapshot: resource.requirements,
          dependenciesSnapshot: resource.dependencies,
          compatibilitySnapshot: resource.compatibilityTags,
          platformsSnapshot: resource.platforms,
          modelCompatibilitySnapshot: resource.modelCompatibility,
          knownLimitationsSnapshot: resource.knownLimitations,
          authorNotesSnapshot: resource.authorNotes,
          promptTemplateSnapshot: resource.promptTemplate,
          promptVariablesSnapshot: resource.promptVariables,
          promptStepsSnapshot: resource.promptSteps,
          exampleIoSnapshot: resource.exampleIo,
          externalUrlSnapshot: resource.externalUrl,
          repoUrlSnapshot: resource.repoUrl,
          demoVideoUrlSnapshot: resource.demoVideoUrl,
          createdBy: user.userId,
          createdAt: now,
        })
        .returning();

      const fileLinks: Array<{ fileId: string; role: string; sha256: string | null }> = [];

      if (parsed.data.fileIds && parsed.data.fileIds.length > 0) {
        const chosen = await tx
          .select()
          .from(storedFiles)
          .where(and(inArray(storedFiles.id, parsed.data.fileIds), eq(storedFiles.storageClass, 'MARKETPLACE_PERMANENT')));
        for (const f of chosen) {
          fileLinks.push({ fileId: f.id, role: 'asset', sha256: f.sha256 });
        }
      } else {
        const draftFiles = await tx
          .select({ fileId: marketplaceDraftFiles.fileId, role: marketplaceDraftFiles.role, sha256: storedFiles.sha256 })
          .from(marketplaceDraftFiles)
          .innerJoin(storedFiles, eq(storedFiles.id, marketplaceDraftFiles.fileId))
          .where(eq(marketplaceDraftFiles.resourceId, resource.id));
        for (const df of draftFiles) {
          fileLinks.push(df);
        }
      }

      if (parsed.data.carryForwardPreviousFiles && resource.currentVersionId) {
        const prevFiles = await tx
          .select()
          .from(marketplaceVersionFiles)
          .where(eq(marketplaceVersionFiles.versionId, resource.currentVersionId));
        const seen = new Set(fileLinks.map((f) => f.fileId));
        for (const pf of prevFiles) {
          if (!seen.has(pf.fileId)) {
            fileLinks.push({ fileId: pf.fileId, role: pf.role, sha256: pf.sha256 });
          }
        }
      }

      for (let i = 0; i < fileLinks.length; i++) {
        await tx
          .insert(marketplaceVersionFiles)
          .values({
            versionId: created.id,
            fileId: fileLinks[i].fileId,
            role: fileLinks[i].role,
            sha256: fileLinks[i].sha256,
            sortOrder: i,
          })
          .onConflictDoNothing();
      }

      await tx.delete(marketplaceDraftFiles).where(eq(marketplaceDraftFiles.resourceId, resource.id));

      await tx
        .update(marketplaceResources)
        .set({
          status: 'published',
          currentVersionId: created.id,
          currentVersionLabel: versionLabel,
          publishedAt: resource.publishedAt ?? now,
          updatedAt: now,
        })
        .where(eq(marketplaceResources.id, resource.id));

      return created;
    });

    // Notify subscribers (or whole team on new publish if notifyTeam = true)
    if (resource.audienceScope === 'workspace') {
      const subs = await db
        .select({ userId: marketplaceSubscriptions.userId })
        .from(marketplaceSubscriptions)
        .where(eq(marketplaceSubscriptions.resourceId, resource.id));
      const targets = new Set(subs.map((s) => s.userId));
      if (parsed.data.notifyTeam) {
        const allUsers = await db.select({ id: users.id }).from(users);
        for (const u of allUsers) targets.add(u.id);
      }
      targets.delete(user.userId);
      if (targets.size > 0) {
        await notificationService.dispatchToMany([...targets], {
          type: isUpdate ? 'marketplace_update' : 'marketplace_published',
          title: isUpdate
            ? `${resource.title} updated to v${versionLabel}`
            : `${user.name} published ${resource.title} (v${versionLabel})`,
          body: parsed.data.releaseNotes?.slice(0, 200) || `Open Marketplace to view or download v${versionLabel}.`,
          actorId: user.userId,
          dedupePrefix: `mp_ver:${version.id}`,
          sendEmail: false,
        });
      }
    }

    hub.emitWorkspace('marketplace:updated', { resourceId: resource.id, versionId: version.id, versionLabel });
    return reply.code(201).send({ version });
  });

  // ── Restore Previous Version as a NEW Release ────────────────────────────
  app.post('/api/marketplace/resources/:id/versions/:versionId/restore', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id, versionId } = request.params as { id: string; versionId: string };
    const body = (request.body ?? {}) as { versionLabel?: string; releaseNotes?: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || resource.deletedAt) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    if (resource.creatorId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });

    const [source] = await db
      .select()
      .from(marketplaceVersions)
      .where(and(eq(marketplaceVersions.id, versionId), eq(marketplaceVersions.resourceId, id)))
      .limit(1);
    if (!source) return reply.code(404).send({ error: 'VERSION_NOT_FOUND' });

    const newLabel = normalizeSemverLike(body.versionLabel || `${source.versionLabel}-restored-${Date.now().toString(36).slice(-3)}`);
    const now = new Date();

    const restored = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(marketplaceVersions)
        .values({
          resourceId: resource.id,
          versionLabel: newLabel,
          releaseNotes: body.releaseNotes || `Restored from v${source.versionLabel}.`,
          restoredFromVersionId: source.id,
          titleSnapshot: source.titleSnapshot,
          shortDescriptionSnapshot: source.shortDescriptionSnapshot,
          markdownSnapshot: source.markdownSnapshot,
          installInstructionsSnapshot: source.installInstructionsSnapshot,
          usageExamplesSnapshot: source.usageExamplesSnapshot,
          requirementsSnapshot: source.requirementsSnapshot,
          dependenciesSnapshot: source.dependenciesSnapshot,
          compatibilitySnapshot: source.compatibilitySnapshot,
          platformsSnapshot: source.platformsSnapshot,
          modelCompatibilitySnapshot: source.modelCompatibilitySnapshot,
          knownLimitationsSnapshot: source.knownLimitationsSnapshot,
          authorNotesSnapshot: source.authorNotesSnapshot,
          promptTemplateSnapshot: source.promptTemplateSnapshot,
          promptVariablesSnapshot: source.promptVariablesSnapshot,
          promptStepsSnapshot: source.promptStepsSnapshot,
          exampleIoSnapshot: source.exampleIoSnapshot,
          externalUrlSnapshot: source.externalUrlSnapshot,
          repoUrlSnapshot: source.repoUrlSnapshot,
          demoVideoUrlSnapshot: source.demoVideoUrlSnapshot,
          createdBy: user.userId,
          createdAt: now,
        })
        .returning();

      const oldFiles = await tx.select().from(marketplaceVersionFiles).where(eq(marketplaceVersionFiles.versionId, source.id));
      for (const f of oldFiles) {
        await tx.insert(marketplaceVersionFiles).values({
          versionId: created.id,
          fileId: f.fileId,
          role: f.role,
          sha256: f.sha256,
          sortOrder: f.sortOrder,
        });
      }

      await tx
        .update(marketplaceResources)
        .set({
          title: source.titleSnapshot,
          shortDescription: source.shortDescriptionSnapshot,
          markdownBody: source.markdownSnapshot,
          installInstructions: source.installInstructionsSnapshot,
          usageExamples: source.usageExamplesSnapshot,
          promptTemplate: source.promptTemplateSnapshot,
          promptVariables: source.promptVariablesSnapshot,
          promptSteps: source.promptStepsSnapshot,
          exampleIo: source.exampleIoSnapshot,
          currentVersionId: created.id,
          currentVersionLabel: newLabel,
          updatedAt: now,
        })
        .where(eq(marketplaceResources.id, resource.id));

      return created;
    });

    return reply.code(201).send({ version: restored });
  });

  // ── Version Comparison ───────────────────────────────────────────────────
  app.get('/api/marketplace/resources/:id/compare', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const q = request.query as { from?: string; to?: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    if (!q.from || !q.to) return reply.code(400).send({ error: 'FROM_AND_TO_REQUIRED' });

    const [fromVer] = await db.select().from(marketplaceVersions).where(and(eq(marketplaceVersions.id, q.from), eq(marketplaceVersions.resourceId, id))).limit(1);
    const [toVer] = await db.select().from(marketplaceVersions).where(and(eq(marketplaceVersions.id, q.to), eq(marketplaceVersions.resourceId, id))).limit(1);
    if (!fromVer || !toVer) return reply.code(404).send({ error: 'VERSION_NOT_FOUND' });

    const fields: Array<[string, keyof typeof fromVer]> = [
      ['Title', 'titleSnapshot'],
      ['Description', 'shortDescriptionSnapshot'],
      ['Documentation', 'markdownSnapshot'],
      ['Install instructions', 'installInstructionsSnapshot'],
      ['Usage examples', 'usageExamplesSnapshot'],
      ['Prompt template', 'promptTemplateSnapshot'],
      ['Dependencies', 'dependenciesSnapshot'],
      ['Known limitations', 'knownLimitationsSnapshot'],
      ['Requirements', 'requirementsSnapshot'],
    ];

    const changes = fields
      .filter(([, key]) => String(fromVer[key] ?? '') !== String(toVer[key] ?? ''))
      .map(([label, key]) => ({
        field: label,
        before: String(fromVer[key] ?? ''),
        after: String(toVer[key] ?? ''),
      }));

    return {
      from: { id: fromVer.id, versionLabel: fromVer.versionLabel, createdAt: fromVer.createdAt.toISOString() },
      to: { id: toVer.id, versionLabel: toVer.versionLabel, createdAt: toVer.createdAt.toISOString() },
      changes,
    };
  });

  // ── Download Specific Version File (tracks downloaded version, never installed) ─
  app.get('/api/marketplace/resources/:id/versions/:versionId/files/:fileId/download', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id, versionId, fileId } = request.params as { id: string; versionId: string; fileId: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });

    const [version] = await db.select().from(marketplaceVersions).where(and(eq(marketplaceVersions.id, versionId), eq(marketplaceVersions.resourceId, id))).limit(1);
    if (!version) return reply.code(404).send({ error: 'VERSION_NOT_FOUND' });

    const [vf] = await db.select().from(marketplaceVersionFiles).where(and(eq(marketplaceVersionFiles.versionId, versionId), eq(marketplaceVersionFiles.fileId, fileId))).limit(1);
    if (!vf) return reply.code(404).send({ error: 'FILE_NOT_FOUND' });

    const [fileRow] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (!fileRow || fileRow.deletedAt) return reply.code(404).send({ error: 'FILE_MISSING' });
    if (fileRow.scanStatus === 'BLOCKED') return reply.code(403).send({ error: 'FILE_QUARANTINED' });

    await db.insert(marketplaceUserDownloads).values({
      userId: user.userId,
      resourceId: resource.id,
      versionId: version.id,
      versionLabel: version.versionLabel,
    });
    await db.insert(marketplaceUsageEvents).values({ resourceId: resource.id, userId: user.userId, action: 'download' });
    await db.insert(fileDownloads).values({ fileId: fileRow.id, userId: user.userId, via: 'marketplace' });
    await db.update(marketplaceResources).set({ usageCount: sql`${marketplaceResources.usageCount} + 1` }).where(eq(marketplaceResources.id, resource.id));

    const stream = await openStoredFileStream(config.UPLOAD_DIR, fileRow.storageKey);
    return reply
      .header('Content-Type', fileRow.mimeType || 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${sanitizeHeaderName(fileRow.originalName)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Scan-Status', fileRow.scanStatus)
      .header('X-Executable-Warning', fileRow.isExecutable ? '1' : '0')
      .header('X-SHA256', fileRow.sha256 ?? '')
      .send(stream);
  });

  // ── Download All Files for a Version (Streaming ZIP) ─────────────────────
  app.get('/api/marketplace/resources/:id/versions/:versionId/download-all', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id, versionId } = request.params as { id: string; versionId: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    const [version] = await db.select().from(marketplaceVersions).where(and(eq(marketplaceVersions.id, versionId), eq(marketplaceVersions.resourceId, id))).limit(1);
    if (!version) return reply.code(404).send({ error: 'VERSION_NOT_FOUND' });

    const rows = await db
      .select({ file: storedFiles })
      .from(marketplaceVersionFiles)
      .innerJoin(storedFiles, eq(storedFiles.id, marketplaceVersionFiles.fileId))
      .where(and(eq(marketplaceVersionFiles.versionId, versionId), isNull(storedFiles.deletedAt)))
      .orderBy(asc(marketplaceVersionFiles.sortOrder));
    const valid = rows.map((r) => r.file).filter((f) => f.scanStatus !== 'BLOCKED');
    if (valid.length === 0) return reply.code(404).send({ error: 'NO_FILES' });

    await db.insert(marketplaceUserDownloads).values({
      userId: user.userId,
      resourceId: resource.id,
      versionId: version.id,
      versionLabel: version.versionLabel,
    });
    await db.update(marketplaceResources).set({ usageCount: sql`${marketplaceResources.usageCount} + 1` }).where(eq(marketplaceResources.id, resource.id));

    if (valid.length === 1) {
      const stream = await openStoredFileStream(config.UPLOAD_DIR, valid[0].storageKey);
      return reply
        .header('Content-Type', valid[0].mimeType || 'application/octet-stream')
        .header('Content-Disposition', `attachment; filename*=UTF-8''${sanitizeHeaderName(valid[0].originalName)}`)
        .header('X-Content-Type-Options', 'nosniff')
        .send(stream);
    }

    const zipStream = createStreamingZip(
      valid.map((f) => ({
        name: f.originalName,
        modifiedAt: f.createdAt,
        stream: () => openStoredFileStream(config.UPLOAD_DIR, f.storageKey),
      }))
    );
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${sanitizeHeaderName(`${resource.slug}-v${version.versionLabel}.zip`)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .send(zipStream);
  });

  // ── Duplicate & Customize (preserves creator attribution) ────────────────
  app.post('/api/marketplace/resources/:id/duplicate', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [source] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!source || !canViewResource(source, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });

    const [copy] = await db
      .insert(marketplaceResources)
      .values({
        slug: makeSlug(`${source.title} copy`),
        title: `${source.title} (Custom)`,
        shortDescription: source.shortDescription,
        categorySlug: source.categorySlug,
        resourceType: source.resourceType,
        creatorId: user.userId,
        attributedToUserId: source.creatorId,
        status: 'draft',
        audienceScope: 'private',
        iconValue: source.iconValue,
        tags: source.tags,
        compatibilityTags: source.compatibilityTags,
        platforms: source.platforms,
        modelCompatibility: source.modelCompatibility,
        promptTemplate: source.promptTemplate,
        promptVariables: source.promptVariables,
        promptSteps: source.promptSteps,
        exampleIo: source.exampleIo,
        markdownBody: source.markdownBody,
        installInstructions: source.installInstructions,
        usageExamples: source.usageExamples,
        requirements: source.requirements,
        knownLimitations: source.knownLimitations,
        dependencies: source.dependencies,
      })
      .returning();

    return reply.code(201).send({ resource: copy });
  });

  // ── Archive / Delete ─────────────────────────────────────────────────────
  app.post('/api/marketplace/resources/:id/archive', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    if (resource.creatorId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });
    const [updated] = await db.update(marketplaceResources).set({ status: 'archived', updatedAt: new Date() }).where(eq(marketplaceResources.id, id)).returning();
    return { resource: updated };
  });

  app.delete('/api/marketplace/resources/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    if (resource.creatorId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });

    const assetFiles = await db
      .select()
      .from(storedFiles)
      .where(and(eq(storedFiles.sourceType, 'marketplace_asset'), eq(storedFiles.sourceId, resource.id)));

    const now = new Date();
    for (const f of assetFiles) {
      await deleteStoredFile(config.UPLOAD_DIR, f.storageKey).catch(() => {});
      await db.update(storedFiles).set({ deletedAt: now }).where(eq(storedFiles.id, f.id));
    }
    await db.update(marketplaceResources).set({ deletedAt: now, status: 'archived' }).where(eq(marketplaceResources.id, id));
    return { ok: true };
  });

  // ── Bookmark, Subscribe, Usage Events, Comments, Share ───────────────────
  app.post('/api/marketplace/resources/:id/bookmark', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    const [existing] = await db.select().from(marketplaceBookmarks).where(and(eq(marketplaceBookmarks.userId, user.userId), eq(marketplaceBookmarks.resourceId, id))).limit(1);
    if (existing) {
      await db.delete(marketplaceBookmarks).where(and(eq(marketplaceBookmarks.userId, user.userId), eq(marketplaceBookmarks.resourceId, id)));
      return { bookmarked: false };
    }
    await db.insert(marketplaceBookmarks).values({ userId: user.userId, resourceId: id });
    return { bookmarked: true };
  });

  app.post('/api/marketplace/resources/:id/subscribe', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    const [existing] = await db.select().from(marketplaceSubscriptions).where(and(eq(marketplaceSubscriptions.userId, user.userId), eq(marketplaceSubscriptions.resourceId, id))).limit(1);
    if (existing) {
      await db.delete(marketplaceSubscriptions).where(and(eq(marketplaceSubscriptions.userId, user.userId), eq(marketplaceSubscriptions.resourceId, id)));
      return { subscribed: false };
    }
    await db.insert(marketplaceSubscriptions).values({ userId: user.userId, resourceId: id });
    return { subscribed: true };
  });

  app.post('/api/marketplace/resources/:id/use', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { action?: string };
    const action = ['view', 'copy_prompt', 'download', 'open_link'].includes(body.action || '') ? body.action! : 'view';
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    await db.insert(marketplaceUsageEvents).values({ resourceId: id, userId: user.userId, action });
    await db.update(marketplaceResources).set({ usageCount: sql`${marketplaceResources.usageCount} + 1` }).where(eq(marketplaceResources.id, id));
    return { ok: true };
  });

  app.post('/api/marketplace/resources/:id/comments', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { body?: string; kind?: string; parentId?: string | null };
    if (!body.body?.trim()) return reply.code(400).send({ error: 'BODY_REQUIRED' });
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
    const kind = ['discussion', 'improvement', 'issue'].includes(body.kind || '') ? body.kind! : 'discussion';
    const [created] = await db
      .insert(marketplaceComments)
      .values({ resourceId: id, userId: user.userId, kind, parentId: body.parentId ?? null, body: body.body.trim().slice(0, 6000) })
      .returning();
    return reply.code(201).send({ comment: created });
  });

  // ── Private Prompt Variable Presets (NEVER auto-persists sensitive values) ─
  app.post('/api/marketplace/resources/:id/presets', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const parsed = PromptPresetSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR' });
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, id)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });

    const sensitiveKeys = new Set(
      (resource.promptVariables as Array<{ key?: string; sensitive?: boolean }>)
        .filter((v) => v.sensitive && v.key)
        .map((v) => v.key!)
    );
    const cleanValues: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.data.values)) {
      if (!sensitiveKeys.has(k)) cleanValues[k] = v;
    }

    const [preset] = await db
      .insert(marketplacePromptPresets)
      .values({ userId: user.userId, resourceId: id, name: parsed.data.name, valuesJson: cleanValues })
      .returning();
    return reply.code(201).send({ preset });
  });

  // ── Marketplace Update Centre ────────────────────────────────────────────
  app.get('/api/marketplace/updates', { preHandler: authenticateRequest }, async (request) => {
    const user = request.authUser!;
    const downloads = await db
      .select()
      .from(marketplaceUserDownloads)
      .where(eq(marketplaceUserDownloads.userId, user.userId))
      .orderBy(desc(marketplaceUserDownloads.downloadedAt));

    const seen = new Map<string, { versionId: string; versionLabel: string; downloadedAt: Date }>();
    for (const dl of downloads) {
      if (!seen.has(dl.resourceId)) {
        seen.set(dl.resourceId, { versionId: dl.versionId, versionLabel: dl.versionLabel, downloadedAt: dl.downloadedAt });
      }
    }

    const updates: Array<Record<string, unknown>> = [];
    for (const [resId, dl] of seen.entries()) {
      const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, resId)).limit(1);
      if (!resource || !canViewResource(resource, user.userId) || !resource.currentVersionId || !resource.currentVersionLabel) continue;
      if (compareVersions(resource.currentVersionLabel, dl.versionLabel) <= 0) continue;

      const [latestVer] = await db.select().from(marketplaceVersions).where(eq(marketplaceVersions.id, resource.currentVersionId)).limit(1);
      updates.push({
        resourceId: resource.id,
        title: resource.title,
        categorySlug: resource.categorySlug,
        resourceType: resource.resourceType,
        downloadedVersionId: dl.versionId,
        downloadedVersionLabel: dl.versionLabel,
        downloadedAt: dl.downloadedAt.toISOString(),
        latestVersionId: resource.currentVersionId,
        latestVersionLabel: resource.currentVersionLabel,
        releaseNotes: latestVer?.releaseNotes ?? null,
        releasedAt: latestVer?.createdAt.toISOString() ?? resource.updatedAt.toISOString(),
        downloadAllUrl: `/api/marketplace/resources/${resource.id}/versions/${resource.currentVersionId}/download-all`,
      });
    }

    return { updates };
  });

  // ── Collections (private or team; NEVER bypasses resource permissions) ───
  app.get('/api/marketplace/collections', { preHandler: authenticateRequest }, async (request) => {
    const user = request.authUser!;
    const rows = await db
      .select()
      .from(marketplaceCollections)
      .where(or(eq(marketplaceCollections.ownerId, user.userId), eq(marketplaceCollections.visibility, 'team')))
      .orderBy(desc(marketplaceCollections.updatedAt));

    const result = [];
    for (const c of rows) {
      const items = await db
        .select({
          sortOrder: marketplaceCollectionItems.sortOrder,
          resource: marketplaceResources,
        })
        .from(marketplaceCollectionItems)
        .innerJoin(marketplaceResources, eq(marketplaceResources.id, marketplaceCollectionItems.resourceId))
        .where(eq(marketplaceCollectionItems.collectionId, c.id))
        .orderBy(asc(marketplaceCollectionItems.sortOrder));

      // Enforce per-resource permissions strictly
      const visibleResources = items
        .filter((i) => canViewResource(i.resource, user.userId))
        .map((i) => ({
          id: i.resource.id,
          title: i.resource.title,
          categorySlug: i.resource.categorySlug,
          resourceType: i.resource.resourceType,
          currentVersionLabel: i.resource.currentVersionLabel,
          sortOrder: i.sortOrder,
        }));

      result.push({
        ...c,
        isOwner: c.ownerId === user.userId,
        resources: visibleResources,
      });
    }
    return { collections: result };
  });

  app.post('/api/marketplace/collections', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const parsed = CollectionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR' });
    const [created] = await db
      .insert(marketplaceCollections)
      .values({
        ownerId: user.userId,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        icon: parsed.data.icon,
        visibility: parsed.data.visibility,
      })
      .returning();
    return reply.code(201).send({ collection: created });
  });

  app.patch('/api/marketplace/collections/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [col] = await db.select().from(marketplaceCollections).where(eq(marketplaceCollections.id, id)).limit(1);
    if (!col) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (col.ownerId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });
    const parsed = CollectionSchema.partial().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR' });
    const [updated] = await db
      .update(marketplaceCollections)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(marketplaceCollections.id, id))
      .returning();
    return { collection: updated };
  });

  app.delete('/api/marketplace/collections/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [col] = await db.select().from(marketplaceCollections).where(eq(marketplaceCollections.id, id)).limit(1);
    if (!col) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (col.ownerId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });
    await db.delete(marketplaceCollections).where(eq(marketplaceCollections.id, id));
    return { ok: true };
  });

  app.post('/api/marketplace/collections/:id/items', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { resourceId?: string };
    if (!body.resourceId) return reply.code(400).send({ error: 'RESOURCE_ID_REQUIRED' });
    const [col] = await db.select().from(marketplaceCollections).where(eq(marketplaceCollections.id, id)).limit(1);
    if (!col) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (col.ownerId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });
    const [resource] = await db.select().from(marketplaceResources).where(eq(marketplaceResources.id, body.resourceId)).limit(1);
    if (!resource || !canViewResource(resource, user.userId)) return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });

    await db.insert(marketplaceCollectionItems).values({ collectionId: id, resourceId: body.resourceId }).onConflictDoNothing();
    return reply.code(201).send({ ok: true });
  });

  app.delete('/api/marketplace/collections/:id/items/:resourceId', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id, resourceId } = request.params as { id: string; resourceId: string };
    const [col] = await db.select().from(marketplaceCollections).where(eq(marketplaceCollections.id, id)).limit(1);
    if (!col) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (col.ownerId !== user.userId) return reply.code(403).send({ error: 'FORBIDDEN' });
    await db.delete(marketplaceCollectionItems).where(and(eq(marketplaceCollectionItems.collectionId, id), eq(marketplaceCollectionItems.resourceId, resourceId)));
    return { ok: true };
  });

  // ── Request Board ────────────────────────────────────────────────────────
  app.get('/api/marketplace/requests', { preHandler: authenticateRequest }, async () => {
    const rows = await db.select().from(marketplaceRequests).orderBy(desc(marketplaceRequests.createdAt));
    const allUsers = await db.select({ id: users.id, name: users.name, displayName: users.displayName, avatarInitials: users.avatarInitials }).from(users);
    const userMap = new Map(allUsers.map((u) => [u.id, u]));
    const comments = await db.select().from(marketplaceRequestComments).orderBy(asc(marketplaceRequestComments.createdAt));
    const commentsByReq = new Map<string, Array<Record<string, unknown>>>();
    for (const c of comments) {
      const list = commentsByReq.get(c.requestId) ?? [];
      list.push({
        ...c,
        authorName: userMap.get(c.userId)?.displayName ?? userMap.get(c.userId)?.name ?? 'Teammate',
        createdAt: c.createdAt.toISOString(),
      });
      commentsByReq.set(c.requestId, list);
    }

    return {
      requests: rows.map((r) => ({
        ...r,
        requesterName: userMap.get(r.requesterId)?.displayName ?? userMap.get(r.requesterId)?.name ?? 'Teammate',
        assigneeName: r.assignedTo ? userMap.get(r.assignedTo)?.displayName ?? userMap.get(r.assignedTo)?.name ?? null : null,
        comments: commentsByReq.get(r.id) ?? [],
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
    };
  });

  app.post('/api/marketplace/requests', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const parsed = CreateRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });

    const [created] = await db
      .insert(marketplaceRequests)
      .values({
        title: parsed.data.title,
        description: parsed.data.description,
        requesterId: user.userId,
        categorySlug: parsed.data.categorySlug,
        priority: parsed.data.priority,
        targetDate: parsed.data.targetDate ?? null,
        attachmentFileIds: parsed.data.attachmentFileIds,
        status: 'requested',
      })
      .returning();

    const peers = (await db.select({ id: users.id }).from(users)).map((u) => u.id).filter((id) => id !== user.userId);
    await notificationService.dispatchToMany(peers, {
      type: 'marketplace_request',
      title: `${user.name} requested: ${created.title}`,
      body: created.description.slice(0, 180),
      actorId: user.userId,
      dedupePrefix: `mp_req:${created.id}`,
      sendEmail: false,
    });

    return reply.code(201).send({ request: created });
  });

  app.patch('/api/marketplace/requests/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      status?: string;
      linkedResourceId?: string | null;
      assignedTo?: string | null;
    };
    const [existing] = await db.select().from(marketplaceRequests).where(eq(marketplaceRequests.id, id)).limit(1);
    if (!existing) return reply.code(404).send({ error: 'NOT_FOUND' });
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (body.status && (REQUEST_STATUSES as readonly string[]).includes(body.status)) patch.status = body.status;
    if (body.linkedResourceId !== undefined) patch.linkedResourceId = body.linkedResourceId;
    if (body.assignedTo !== undefined) patch.assignedTo = body.assignedTo;
    const [updated] = await db.update(marketplaceRequests).set(patch).where(eq(marketplaceRequests.id, id)).returning();
    return { request: updated };
  });

  app.post('/api/marketplace/requests/:id/claim', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const [existing] = await db.select().from(marketplaceRequests).where(eq(marketplaceRequests.id, id)).limit(1);
    if (!existing) return reply.code(404).send({ error: 'NOT_FOUND' });
    const [updated] = await db
      .update(marketplaceRequests)
      .set({ assignedTo: user.userId, status: 'claimed', updatedAt: new Date() })
      .where(eq(marketplaceRequests.id, id))
      .returning();
    return { request: updated };
  });

  app.post('/api/marketplace/requests/:id/convert-to-task', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { confirm?: boolean; assigneeId?: string; dueAt?: string; expectedMinutes?: number };
    if (!body.confirm) {
      return reply.code(400).send({ error: 'CONFIRMATION_REQUIRED', message: 'Explicit confirmation is required to create an accountability task.' });
    }
    const [reqRow] = await db.select().from(marketplaceRequests).where(eq(marketplaceRequests.id, id)).limit(1);
    if (!reqRow) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (reqRow.convertedTaskId) return reply.code(409).send({ error: 'ALREADY_CONVERTED', taskId: reqRow.convertedTaskId });

    const dueAt = body.dueAt ? new Date(body.dueAt) : new Date(Date.now() + 2 * 24 * 3_600_000);
    const [createdTask] = await db
      .insert(tasks)
      .values({
        title: `Build: ${reqRow.title}`,
        description: reqRow.description,
        category: 'general',
        creatorId: user.userId,
        assigneeId: body.assigneeId || reqRow.assignedTo || user.userId,
        status: 'committed_today',
        dueAt,
        originalDueAt: dueAt,
        expectedMinutes: body.expectedMinutes ?? 60,
        originalExpectedMinutes: body.expectedMinutes ?? 60,
      })
      .returning();

    const [updatedReq] = await db
      .update(marketplaceRequests)
      .set({ convertedTaskId: createdTask.id, status: 'in_development', assignedTo: createdTask.assigneeId, updatedAt: new Date() })
      .where(eq(marketplaceRequests.id, id))
      .returning();

    return reply.code(201).send({ task: createdTask, request: updatedReq });
  });

  app.post('/api/marketplace/requests/:id/comments', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { body?: string };
    if (!body.body?.trim()) return reply.code(400).send({ error: 'BODY_REQUIRED' });
    const [created] = await db
      .insert(marketplaceRequestComments)
      .values({ requestId: id, userId: user.userId, body: body.body.trim().slice(0, 4000) })
      .returning();
    return reply.code(201).send({ comment: created });
  });
}
