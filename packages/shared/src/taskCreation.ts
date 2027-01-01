import { z } from 'zod';

export const TaskPriorityLevelSchema = z.enum(['urgent', 'high', 'normal', 'low']);
export type PriorityLevel = z.infer<typeof TaskPriorityLevelSchema>;

export const ProofTypeSchema = z.enum(['any', 'note', 'link', 'screenshot', 'document']);
export type ProofType = z.infer<typeof ProofTypeSchema>;

export const RecurrenceRuleSchema = z.enum([
  'none',
  'daily',
  'weekdays',
  'weekly',
  'biweekly',
  'monthly',
]);
export type RecurrenceRule = z.infer<typeof RecurrenceRuleSchema>;

export const SubtaskDraftSchema = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(200),
  done: z.boolean().default(false),
});
export type SubtaskDraft = z.infer<typeof SubtaskDraftSchema>;

export interface TaskCategoryRecord {
  id: string;
  slug: string;
  name: string;
  parentId: string | null;
  icon: string;
  color: string;
  sortOrder: number;
  usageCount: number;
  isDefault: boolean;
  isArchived: boolean;
}

export interface TaskTemplateRecord {
  id: string;
  name: string;
  titlePrefix: string | null;
  descriptionTemplate: string | null;
  categoryId: string;
  subcategoryId: string | null;
  expectedMinutes: number;
  priorityLevel: PriorityLevel;
  requireProof: boolean;
  proofType: ProofType;
  requirePeerSignoff: boolean;
  checklist: string[];
  usageCount: number;
  isDefault: boolean;
  isArchived: boolean;
}

export const CreateCategorySchema = z.object({
  name: z.string().trim().min(1).max(60),
  parentId: z.string().trim().max(64).nullable().optional(),
  icon: z.string().trim().min(1).max(32).default('layers'),
  color: z.string().trim().min(3).max(24).default('#5F7A68'),
});

export const UpdateCategorySchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  icon: z.string().trim().min(1).max(32).optional(),
  color: z.string().trim().min(3).max(24).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isArchived: z.boolean().optional(),
});

export const CreateTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  titlePrefix: z.string().trim().max(120).nullable().optional(),
  descriptionTemplate: z.string().trim().max(4000).nullable().optional(),
  categoryId: z.string().trim().min(1).max(64).default('development'),
  subcategoryId: z.string().trim().max(64).nullable().optional(),
  expectedMinutes: z.number().int().min(5).max(1440).default(30),
  priorityLevel: TaskPriorityLevelSchema.default('normal'),
  requireProof: z.boolean().default(false),
  proofType: ProofTypeSchema.default('any'),
  requirePeerSignoff: z.boolean().default(false),
  checklist: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
});

export const UpdateTemplateSchema = CreateTemplateSchema.partial().extend({
  isArchived: z.boolean().optional(),
});

export const DEFAULT_TASK_CATEGORIES: TaskCategoryRecord[] = [
  // 14 Primary Categories
  { id: 'development', slug: 'development', name: 'Development', parentId: null, icon: 'code-2', color: '#3B6FD8', sortOrder: 1, usageCount: 12, isDefault: true, isArchived: false },
  { id: 'design', slug: 'design', name: 'Design', parentId: null, icon: 'palette', color: '#B469A4', sortOrder: 2, usageCount: 8, isDefault: true, isArchived: false },
  { id: 'research', slug: 'research', name: 'Research', parentId: null, icon: 'search', color: '#5F7A68', sortOrder: 3, usageCount: 6, isDefault: true, isArchived: false },
  { id: 'bug_fixes', slug: 'bug-fixes', name: 'Bug fixes', parentId: null, icon: 'bug', color: '#C94A3E', sortOrder: 4, usageCount: 7, isDefault: true, isArchived: false },
  { id: 'testing', slug: 'testing', name: 'Testing', parentId: null, icon: 'flask-conical', color: '#2E7D5B', sortOrder: 5, usageCount: 5, isDefault: true, isArchived: false },
  { id: 'deployment', slug: 'deployment', name: 'Deployment', parentId: null, icon: 'rocket', color: '#B7791F', sortOrder: 6, usageCount: 4, isDefault: true, isArchived: false },
  { id: 'documentation', slug: 'documentation', name: 'Documentation', parentId: null, icon: 'file-text', color: '#5D6674', sortOrder: 7, usageCount: 4, isDefault: true, isArchived: false },
  { id: 'marketing', slug: 'marketing', name: 'Marketing', parentId: null, icon: 'megaphone', color: '#C46C3B', sortOrder: 8, usageCount: 2, isDefault: true, isArchived: false },
  { id: 'business', slug: 'business', name: 'Business', parentId: null, icon: 'briefcase', color: '#4E6B84', sortOrder: 9, usageCount: 3, isDefault: true, isArchived: false },
  { id: 'meetings', slug: 'meetings', name: 'Meetings', parentId: null, icon: 'users', color: '#6E639B', sortOrder: 10, usageCount: 3, isDefault: true, isArchived: false },
  { id: 'legal', slug: 'legal', name: 'Legal', parentId: null, icon: 'scale', color: '#6D6860', sortOrder: 11, usageCount: 1, isDefault: true, isArchived: false },
  { id: 'operations', slug: 'operations', name: 'Operations', parentId: null, icon: 'settings', color: '#5A736E', sortOrder: 12, usageCount: 4, isDefault: true, isArchived: false },
  { id: 'personal', slug: 'personal', name: 'Personal', parentId: null, icon: 'user', color: '#7D6A58', sortOrder: 13, usageCount: 2, isDefault: true, isArchived: false },
  { id: 'general', slug: 'other', name: 'Other', parentId: null, icon: 'layers', color: '#686B65', sortOrder: 14, usageCount: 1, isDefault: true, isArchived: false },

  // Subcategories — Development
  { id: 'sub-dev-frontend', slug: 'frontend', name: 'Frontend', parentId: 'development', icon: 'layout', color: '#3B6FD8', sortOrder: 101, usageCount: 6, isDefault: true, isArchived: false },
  { id: 'sub-dev-backend', slug: 'backend', name: 'Backend', parentId: 'development', icon: 'server', color: '#3B6FD8', sortOrder: 102, usageCount: 7, isDefault: true, isArchived: false },
  { id: 'sub-dev-api', slug: 'api', name: 'API', parentId: 'development', icon: 'webhook', color: '#3B6FD8', sortOrder: 103, usageCount: 5, isDefault: true, isArchived: false },
  { id: 'sub-dev-database', slug: 'database', name: 'Database', parentId: 'development', icon: 'database', color: '#3B6FD8', sortOrder: 104, usageCount: 4, isDefault: true, isArchived: false },
  { id: 'sub-dev-mobile', slug: 'mobile', name: 'Mobile', parentId: 'development', icon: 'smartphone', color: '#3B6FD8', sortOrder: 105, usageCount: 2, isDefault: true, isArchived: false },
  { id: 'sub-dev-infra', slug: 'infrastructure', name: 'Infrastructure', parentId: 'development', icon: 'cloud', color: '#3B6FD8', sortOrder: 106, usageCount: 3, isDefault: true, isArchived: false },

  // Subcategories — Design
  { id: 'sub-design-ui', slug: 'ui', name: 'UI', parentId: 'design', icon: 'component', color: '#B469A4', sortOrder: 201, usageCount: 4, isDefault: true, isArchived: false },
  { id: 'sub-design-ux', slug: 'ux', name: 'UX', parentId: 'design', icon: 'sparkles', color: '#B469A4', sortOrder: 202, usageCount: 4, isDefault: true, isArchived: false },
  { id: 'sub-design-proto', slug: 'prototyping', name: 'Prototyping', parentId: 'design', icon: 'layers', color: '#B469A4', sortOrder: 203, usageCount: 2, isDefault: true, isArchived: false },
  { id: 'sub-design-brand', slug: 'branding', name: 'Branding', parentId: 'design', icon: 'stamp', color: '#B469A4', sortOrder: 204, usageCount: 1, isDefault: true, isArchived: false },

  // Subcategories — Testing
  { id: 'sub-test-manual', slug: 'manual', name: 'Manual', parentId: 'testing', icon: 'hand', color: '#2E7D5B', sortOrder: 301, usageCount: 2, isDefault: true, isArchived: false },
  { id: 'sub-test-auto', slug: 'automation', name: 'Automation', parentId: 'testing', icon: 'bot', color: '#2E7D5B', sortOrder: 302, usageCount: 3, isDefault: true, isArchived: false },
  { id: 'sub-test-reg', slug: 'regression', name: 'Regression', parentId: 'testing', icon: 'repeat', color: '#2E7D5B', sortOrder: 303, usageCount: 2, isDefault: true, isArchived: false },
  { id: 'sub-test-perf', slug: 'performance', name: 'Performance', parentId: 'testing', icon: 'gauge', color: '#2E7D5B', sortOrder: 304, usageCount: 2, isDefault: true, isArchived: false },

  // Subcategories — Research
  { id: 'sub-res-tech', slug: 'technical', name: 'Technical', parentId: 'research', icon: 'cpu', color: '#5F7A68', sortOrder: 401, usageCount: 3, isDefault: true, isArchived: false },
  { id: 'sub-res-market', slug: 'market', name: 'Market', parentId: 'research', icon: 'trending-up', color: '#5F7A68', sortOrder: 402, usageCount: 2, isDefault: true, isArchived: false },
  { id: 'sub-res-legal', slug: 'legal-research', name: 'Legal', parentId: 'research', icon: 'scale', color: '#5F7A68', sortOrder: 403, usageCount: 1, isDefault: true, isArchived: false },
  { id: 'sub-res-comp', slug: 'competitive', name: 'Competitive', parentId: 'research', icon: 'radar', color: '#5F7A68', sortOrder: 404, usageCount: 2, isDefault: true, isArchived: false },
];

export const DEFAULT_TASK_TEMPLATES: TaskTemplateRecord[] = [
  {
    id: '11111111-1111-4111-8111-111111111001',
    name: 'Quick Task',
    titlePrefix: null,
    descriptionTemplate: null,
    categoryId: 'general',
    subcategoryId: null,
    expectedMinutes: 15,
    priorityLevel: 'normal',
    requireProof: false,
    proofType: 'any',
    requirePeerSignoff: false,
    checklist: [],
    usageCount: 5,
    isDefault: true,
    isArchived: false,
  },
  {
    id: '11111111-1111-4111-8111-111111111002',
    name: 'Bug Fix',
    titlePrefix: 'Fix ',
    descriptionTemplate: 'Root cause & regression check:',
    categoryId: 'bug_fixes',
    subcategoryId: null,
    expectedMinutes: 30,
    priorityLevel: 'high',
    requireProof: true,
    proofType: 'any',
    requirePeerSignoff: false,
    checklist: ['Reproduce failure', 'Implement fix', 'Verify edge cases'],
    usageCount: 4,
    isDefault: true,
    isArchived: false,
  },
  {
    id: '11111111-1111-4111-8111-111111111003',
    name: 'Code Review',
    titlePrefix: 'Review ',
    descriptionTemplate: 'Check correctness, tests, and edge cases.',
    categoryId: 'development',
    subcategoryId: null,
    expectedMinutes: 30,
    priorityLevel: 'normal',
    requireProof: false,
    proofType: 'link',
    requirePeerSignoff: true,
    checklist: ['Inspect diff', 'Verify tests pass', 'Approve or request changes'],
    usageCount: 3,
    isDefault: true,
    isArchived: false,
  },
  {
    id: '11111111-1111-4111-8111-111111111004',
    name: 'Research',
    titlePrefix: 'Research ',
    descriptionTemplate: 'Synthesize findings and attach summary document.',
    categoryId: 'research',
    subcategoryId: 'sub-res-tech',
    expectedMinutes: 60,
    priorityLevel: 'normal',
    requireProof: true,
    proofType: 'document',
    requirePeerSignoff: false,
    checklist: ['Collect primary sources', 'Summarize trade-offs', 'Share report'],
    usageCount: 2,
    isDefault: true,
    isArchived: false,
  },
  {
    id: '11111111-1111-4111-8111-111111111005',
    name: 'Design Task',
    titlePrefix: 'Design ',
    descriptionTemplate: 'Review contrast, spacing, and mobile responsiveness.',
    categoryId: 'design',
    subcategoryId: 'sub-design-ui',
    expectedMinutes: 90,
    priorityLevel: 'normal',
    requireProof: true,
    proofType: 'screenshot',
    requirePeerSignoff: false,
    checklist: ['Draft desktop + mobile states', 'Verify dark mode contrast', 'Attach screenshot'],
    usageCount: 2,
    isDefault: true,
    isArchived: false,
  },
  {
    id: '11111111-1111-4111-8111-111111111006',
    name: 'Deployment',
    titlePrefix: 'Deploy ',
    descriptionTemplate: 'Confirm migrations, healthcheck, and rollback plan.',
    categoryId: 'deployment',
    subcategoryId: null,
    expectedMinutes: 45,
    priorityLevel: 'high',
    requireProof: true,
    proofType: 'link',
    requirePeerSignoff: true,
    checklist: ['Run production build & tests', 'Apply DB migrations', 'Verify healthcheck'],
    usageCount: 2,
    isDefault: true,
    isArchived: false,
  },
];

export interface SmartParsedTask {
  cleanTitle: string;
  assignee: {
    id: string | null;
    name: string;
    rawToken: string;
    confidence: 'exact' | 'ambiguous' | 'unknown';
  } | null;
  category: {
    categoryId: string;
    categoryName: string;
    subcategoryId: string | null;
    subcategoryName: string | null;
    rawToken: string;
  } | null;
  priority: {
    level: PriorityLevel;
    rawToken: string;
  } | null;
  duration: {
    minutes: number;
    label: string;
    rawToken: string;
  } | null;
  deadline: {
    dueAtIso: string;
    label: string;
    rawToken: string;
    isPast: boolean;
    isAmbiguous: boolean;
    ambiguityNote?: string;
  } | null;
  tokensRecognized: boolean;
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

export function formatMinutesCompact(totalMinutes: number): string {
  const m = Math.max(1, Math.round(totalMinutes));
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  if (hrs > 0 && rem > 0) return `${hrs}h ${rem}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${rem}m`;
}

export function slugifyCategory(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/**
 * Deterministic local natural-language parser for the Task Composer.
 * Recognizes @Name / "to Name", #Category / #Subcategory, !Priority,
 * compound & natural durations ("45m", "1h30m", "takes 1 hour"), and
 * relative/calendar deadlines ("tomorrow 6pm", "this Friday 5pm", "in 2 hours", "eod").
 */
export function parseSmartTaskInput(
  raw: string,
  members: Array<{ id: string; name: string }>,
  categories: TaskCategoryRecord[] = DEFAULT_TASK_CATEGORIES,
  baseDate = new Date()
): SmartParsedTask {
  let working = raw;
  let assignee: SmartParsedTask['assignee'] = null;
  let category: SmartParsedTask['category'] = null;
  let priority: SmartParsedTask['priority'] = null;
  let duration: SmartParsedTask['duration'] = null;
  let deadline: SmartParsedTask['deadline'] = null;

  // 1. @Name mention
  const atMatch = working.match(/(?:^|\s)(@[a-zA-Z0-9_-]{2,40})/);
  if (atMatch) {
    const token = atMatch[1];
    const q = token.slice(1).toLowerCase();
    const matches = members.filter((m) => m.name.toLowerCase().startsWith(q));
    if (matches.length === 1) {
      assignee = { id: matches[0].id, name: matches[0].name, rawToken: token, confidence: 'exact' };
    } else if (matches.length > 1) {
      assignee = { id: null, name: token.slice(1), rawToken: token, confidence: 'ambiguous' };
    } else {
      assignee = { id: null, name: token.slice(1), rawToken: token, confidence: 'unknown' };
    }
    working = working.replace(token, ' ');
  } else {
    // Natural phrase: "to Kabir", "for Riya", "assign to Aryan"
    for (const member of members) {
      const escaped = member.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const phraseRegex = new RegExp(
        `(?:^|\\s)((?:assign(?:ed)?\\s+to|to|for)\\s+${escaped})(?=\\b|\\s|,|$)`,
        'i'
      );
      const pm = working.match(phraseRegex);
      if (pm) {
        assignee = {
          id: member.id,
          name: member.name,
          rawToken: pm[1].trim(),
          confidence: 'exact',
        };
        working = working.replace(pm[1], ' ');
        break;
      }
    }
  }

  // 2. !Priority (!Urgent, !High, !Normal, !Low)
  const prioMatch = working.match(/(?:^|\s)(!(urgent|high|normal|low))\b/i);
  if (prioMatch) {
    const level = prioMatch[2].toLowerCase() as PriorityLevel;
    priority = { level, rawToken: prioMatch[1] };
    working = working.replace(prioMatch[1], ' ');
  }

  // 3. #Category or #Subcategory
  const hashMatch = working.match(/(?:^|\s)(#[a-zA-Z0-9_-]{2,40})/);
  if (hashMatch) {
    const token = hashMatch[1];
    const query = token.slice(1).toLowerCase().replace(/[_-]+/g, ' ');
    const activeCats = categories.filter((c) => !c.isArchived);
    const matched =
      activeCats.find(
        (c) =>
          c.slug.replace(/-/g, ' ') === query ||
          c.name.toLowerCase() === query ||
          c.name.toLowerCase().startsWith(query)
      ) ?? null;

    if (matched) {
      if (matched.parentId) {
        const parent = activeCats.find((p) => p.id === matched.parentId);
        category = {
          categoryId: parent?.id ?? matched.parentId,
          categoryName: parent?.name ?? matched.parentId,
          subcategoryId: matched.id,
          subcategoryName: matched.name,
          rawToken: token,
        };
      } else {
        category = {
          categoryId: matched.id,
          categoryName: matched.name,
          subcategoryId: null,
          subcategoryName: null,
          rawToken: token,
        };
      }
      working = working.replace(token, ' ');
    }
  }

  // 4. Relative deadline: "in 30 minutes", "in 1 hour", "in 2h", "+2h", "+45m"
  const relMatch = working.match(
    /\b(in\s+(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours))\b|(\+\s*(\d+)\s*(m|min|mins|h|hr|hrs))/i
  );
  if (relMatch) {
    const rawToken = relMatch[0].trim();
    const qty = Number(relMatch[2] ?? relMatch[5]);
    const unit = (relMatch[3] ?? relMatch[6]).toLowerCase();
    const mult = unit.startsWith('h') ? 3_600_000 : 60_000;
    const d = new Date(baseDate.getTime() + qty * mult);
    deadline = {
      dueAtIso: d.toISOString(),
      label: d.toLocaleString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
      rawToken,
      isPast: d.getTime() < baseDate.getTime(),
      isAmbiguous: false,
    };
    working = working.replace(relMatch[0], ' ');
  }

  // 5. Duration extraction: "1h30m", "1h 30m", "takes 1 hour", "45m", "1.5h"
  const compoundDurMatch = working.match(
    /(?:(?:takes|for)\s+)?\b(\d+)\s*(?:h|hr|hrs|hour|hours)\s*(\d+)\s*(?:m|min|mins|minutes)\b/i
  );
  if (compoundDurMatch) {
    const total = Number(compoundDurMatch[1]) * 60 + Number(compoundDurMatch[2]);
    const clamped = Math.max(5, Math.min(1440, total));
    duration = {
      minutes: clamped,
      label: formatMinutesCompact(clamped),
      rawToken: compoundDurMatch[0].trim(),
    };
    working = working.replace(compoundDurMatch[0], ' ');
  } else {
    const simpleDurMatch = working.match(
      /(?:(?:takes|for)\s+)?\b(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b/i
    );
    if (simpleDurMatch) {
      const val = Number(simpleDurMatch[1]);
      const unit = simpleDurMatch[2].toLowerCase();
      const mins = unit.startsWith('h') ? Math.round(val * 60) : Math.round(val);
      const clamped = Math.max(5, Math.min(1440, mins));
      duration = {
        minutes: clamped,
        label: formatMinutesCompact(clamped),
        rawToken: simpleDurMatch[0].trim(),
      };
      working = working.replace(simpleDurMatch[0], ' ');
    }
  }

  // 6. Calendar + time deadlines (when no relative deadline matched)
  if (!deadline) {
    const weekdayNames = Object.keys(WEEKDAYS).join('|');
    const dtRegex = new RegExp(
      `\\b(?:(today|tomorrow|tmr|next\\s+week|(?:this\\s+)?(?:${weekdayNames}))(?:\\s+(?:at|@))?\\s*)?(?:(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)|(eod|end\\s+of\\s+(?:day|working\\s+day)))\\b`,
      'i'
    );
    const dtMatch = working.match(dtRegex);
    if (dtMatch) {
      const dayToken = dtMatch[1]?.toLowerCase().replace(/^this\s+/, '').trim();
      const isEod = Boolean(dtMatch[5]);
      const target = new Date(baseDate);
      let isAmbiguous = false;
      let ambiguityNote: string | undefined;

      if (dayToken === 'tomorrow' || dayToken === 'tmr') {
        target.setDate(target.getDate() + 1);
      } else if (dayToken === 'next week') {
        const deltaToMonday = ((8 - target.getDay()) % 7) || 7;
        target.setDate(target.getDate() + deltaToMonday);
      } else if (dayToken && WEEKDAYS[dayToken] !== undefined) {
        const targetDow = WEEKDAYS[dayToken];
        let diff = (targetDow - target.getDay() + 7) % 7;
        if (diff === 0) {
          // Same weekday word without explicit future offset can refer to today or next week
          diff = 0;
        }
        target.setDate(target.getDate() + diff);
      }

      if (isEod) {
        target.setHours(18, 0, 0, 0);
      } else {
        let hr = Number(dtMatch[2]);
        const min = dtMatch[3] ? Number(dtMatch[3]) : 0;
        const mer = dtMatch[4]?.toLowerCase();
        if (mer === 'pm' && hr < 12) hr += 12;
        if (mer === 'am' && hr === 12) hr = 0;
        if (hr <= 23 && min <= 59) {
          target.setHours(hr, min, 0, 0);
        }
      }

      if (!dayToken && target.getTime() <= baseDate.getTime()) {
        // Explicit time like "6pm" already passed today -> move to tomorrow and note interpretation
        target.setDate(target.getDate() + 1);
        isAmbiguous = true;
        ambiguityNote = 'Time already passed today; interpreted as tomorrow.';
      }

      deadline = {
        dueAtIso: target.toISOString(),
        label: target.toLocaleString([], {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        }),
        rawToken: dtMatch[0].trim(),
        isPast: target.getTime() < baseDate.getTime(),
        isAmbiguous,
        ambiguityNote,
      };
      working = working.replace(dtMatch[0], ' ');
    } else {
      // Check standalone day keyword like "tomorrow" or "Friday" with NO time -> mark ambiguous (don't silently assume!)
      const dayOnlyMatch = working.match(
        new RegExp(`\\b(tomorrow|tmr|next\\s+week|(?:this\\s+)?(?:${weekdayNames}))\\b`, 'i')
      );
      if (dayOnlyMatch) {
        const dayToken = dayOnlyMatch[1].toLowerCase().replace(/^this\s+/, '').trim();
        const target = new Date(baseDate);
        if (dayToken === 'tomorrow' || dayToken === 'tmr') {
          target.setDate(target.getDate() + 1);
        } else if (dayToken === 'next week') {
          target.setDate(target.getDate() + (((8 - target.getDay()) % 7) || 7));
        } else if (WEEKDAYS[dayToken] !== undefined) {
          target.setDate(target.getDate() + ((WEEKDAYS[dayToken] - target.getDay() + 7) % 7 || 7));
        }
        target.setHours(17, 0, 0, 0);
        deadline = {
          dueAtIso: target.toISOString(),
          label: target.toLocaleString([], {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
          }),
          rawToken: dayOnlyMatch[0].trim(),
          isPast: target.getTime() < baseDate.getTime(),
          isAmbiguous: true,
          ambiguityNote: 'No time specified; confirm default 5:00 PM or pick an exact time.',
        };
        working = working.replace(dayOnlyMatch[0], ' ');
      }
    }
  }

  const cleanTitle = working
    .replace(/\s*,\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,-]+|[\s,-]+$/g, '')
    .trim();

  return {
    cleanTitle,
    assignee,
    category,
    priority,
    duration,
    deadline,
    tokensRecognized: Boolean(assignee || category || priority || duration || deadline),
  };
}
