import { count, eq } from 'drizzle-orm';
import { DEFAULT_TASK_CATEGORIES, DEFAULT_TASK_TEMPLATES } from '@tracker/shared';
import type { Database } from './index.js';
import { focusRules, taskCategories, taskTemplates, users, workspaceInvites } from './schema.js';
import { generateShortCode, hashPassword, sha256Hex } from '../lib/crypto.js';

export const DEFAULT_FOCUS_RULES: Array<{
  pattern: string;
  matchType: 'domain' | 'app';
  category: 'productive' | 'neutral' | 'distracting';
}> = [
  { pattern: 'code', matchType: 'app', category: 'productive' },
  { pattern: 'cursor', matchType: 'app', category: 'productive' },
  { pattern: 'figma', matchType: 'app', category: 'productive' },
  { pattern: 'winword', matchType: 'app', category: 'productive' },
  { pattern: 'excel', matchType: 'app', category: 'productive' },
  { pattern: 'terminal', matchType: 'app', category: 'productive' },
  { pattern: 'windowsterminal', matchType: 'app', category: 'productive' },
  { pattern: 'iterm2', matchType: 'app', category: 'productive' },
  { pattern: 'github.com', matchType: 'domain', category: 'productive' },
  { pattern: 'docs.google.com', matchType: 'domain', category: 'productive' },
  { pattern: 'notion.so', matchType: 'domain', category: 'productive' },
  { pattern: 'figma.com', matchType: 'domain', category: 'productive' },
  { pattern: 'stackoverflow.com', matchType: 'domain', category: 'productive' },
  { pattern: 'linear.app', matchType: 'domain', category: 'productive' },
  { pattern: 'youtube.com', matchType: 'domain', category: 'distracting' },
  { pattern: 'reddit.com', matchType: 'domain', category: 'distracting' },
  { pattern: 'instagram.com', matchType: 'domain', category: 'distracting' },
  { pattern: 'x.com', matchType: 'domain', category: 'distracting' },
  { pattern: 'twitter.com', matchType: 'domain', category: 'distracting' },
  { pattern: 'netflix.com', matchType: 'domain', category: 'distracting' },
  { pattern: 'twitch.tv', matchType: 'domain', category: 'distracting' },
  { pattern: 'discord', matchType: 'app', category: 'neutral' },
  { pattern: 'slack', matchType: 'app', category: 'neutral' },
];

export async function ensureDefaultFocusRules(db: Database): Promise<void> {
  const [{ total }] = await db.select({ total: count() }).from(focusRules);
  if (total > 0) return;
  await db.insert(focusRules).values(
    DEFAULT_FOCUS_RULES.map((r) => ({
      pattern: r.pattern,
      matchType: r.matchType,
      category: r.category,
    }))
  );
}

export async function ensureDefaultCategoriesAndTemplates(db: Database): Promise<void> {
  await db
    .insert(taskCategories)
    .values(
      DEFAULT_TASK_CATEGORIES.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        parentId: c.parentId,
        icon: c.icon,
        color: c.color,
        sortOrder: c.sortOrder,
        usageCount: c.usageCount,
        isDefault: c.isDefault,
        isArchived: c.isArchived,
      }))
    )
    .onConflictDoNothing();

  await db
    .insert(taskTemplates)
    .values(
      DEFAULT_TASK_TEMPLATES.map((t) => ({
        id: t.id,
        name: t.name,
        titlePrefix: t.titlePrefix,
        descriptionTemplate: t.descriptionTemplate,
        categoryId: t.categoryId,
        subcategoryId: t.subcategoryId,
        expectedMinutes: t.expectedMinutes,
        priorityLevel: t.priorityLevel,
        requireProof: t.requireProof,
        proofType: t.proofType,
        requirePeerSignoff: t.requirePeerSignoff,
        checklist: t.checklist,
        usageCount: t.usageCount,
        isDefault: t.isDefault,
        isArchived: t.isArchived,
      }))
    )
    .onConflictDoNothing();
}

export async function bootstrapWorkspace(
  db: Database,
  options?: { email: string; name: string; password: string }
): Promise<{ adminCreated: boolean; inviteCodes: string[] }> {
  await ensureDefaultFocusRules(db);
  await ensureDefaultCategoriesAndTemplates(db);
  const [{ total }] = await db.select({ total: count() }).from(users);
  if (total > 0) {
    return { adminCreated: false, inviteCodes: [] };
  }

  const email = (options?.email ?? process.env.BOOTSTRAP_ADMIN_EMAIL ?? 'owner@example.com').toLowerCase();
  const name = options?.name ?? process.env.BOOTSTRAP_ADMIN_NAME ?? 'Workspace owner';
  const password = options?.password ?? process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  if (!options && password.trim().length < 16) {
    throw new Error('First start requires BOOTSTRAP_ADMIN_PASSWORD of at least 16 characters.');
  }

  const [admin] = await db
    .insert(users)
    .values({
      email,
      name,
      passwordHash: await hashPassword(password),
      timezone: 'UTC',
    })
    .returning();

  const inviteCodes: string[] = [];
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  // Only explicit programmatic bootstraps receive invite codes. Users issue their own on demand.
  for (let i = 0; options && i < 2; i++) {
    const rawCode = generateShortCode(8);
    inviteCodes.push(rawCode);
    await db.insert(workspaceInvites).values({
      codeHash: sha256Hex(rawCode),
      createdBy: admin.id,
      expiresAt,
    });
  }
  await db
    .update(users)
    .set({ landscapeTheme: 'sage_hills' })
    .where(eq(users.id, admin.id));

  return { adminCreated: true, inviteCodes };
}
