'use client';

import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Briefcase,
  Bug,
  Check,
  ChevronRight,
  Code2,
  FileText,
  FlaskConical,
  Layers,
  Megaphone,
  Palette,
  Pencil,
  Plus,
  Rocket,
  Scale,
  Search,
  Settings,
  Shield,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import { slugifyCategory, type TaskCategoryRecord } from '@tracker/shared';
import { apiFetch } from '@/lib/api';
import { MOTION_SPRING } from '@/styles/motion';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  'code-2': Code2,
  palette: Palette,
  search: Search,
  bug: Bug,
  'flask-conical': FlaskConical,
  rocket: Rocket,
  'file-text': FileText,
  megaphone: Megaphone,
  briefcase: Briefcase,
  users: Users,
  scale: Scale,
  settings: Settings,
  user: User,
  layers: Layers,
  shield: Shield,
  sparkles: Sparkles,
};

const ICON_CHOICES = [
  'code-2',
  'palette',
  'search',
  'bug',
  'flask-conical',
  'rocket',
  'file-text',
  'briefcase',
  'users',
  'shield',
  'settings',
  'layers',
];

const ACCENT_COLORS = [
  '#3B6FD8',
  '#2E7D5B',
  '#5F7A68',
  '#B469A4',
  '#B7791F',
  '#C94A3E',
  '#6E639B',
  '#686B65',
];

export function CategoryIcon({
  name,
  className = 'h-3.5 w-3.5',
}: {
  name: string;
  className?: string;
}) {
  const Icon = ICON_MAP[name] ?? Layers;
  return <Icon className={className} />;
}

interface TaskCategoryPickerProps {
  categories: TaskCategoryRecord[];
  setCategories: React.Dispatch<React.SetStateAction<TaskCategoryRecord[]>>;
  selectedCategoryId: string;
  selectedSubcategoryId: string | null;
  isLive: boolean;
  onSelect: (categoryId: string, subcategoryId: string | null, subcategoryName: string | null) => void;
}

export function TaskCategoryPicker({
  categories,
  setCategories,
  selectedCategoryId,
  selectedSubcategoryId,
  isLive,
  onSelect,
}: TaskCategoryPickerProps) {
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [expandedParentId, setExpandedParentId] = useState<string | null>(selectedCategoryId);
  const [manageMode, setManageMode] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createParentId, setCreateParentId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newIcon, setNewIcon] = useState('layers');
  const [newColor, setNewColor] = useState('#3B6FD8');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const selectedParent = selectedCategoryId
    ? categories.find((c) => c.id === selectedCategoryId) ?? null
    : null;
  const selectedSub = selectedSubcategoryId
    ? categories.find((c) => c.id === selectedSubcategoryId) ?? null
    : null;

  const activeParents = useMemo(
    () =>
      categories
        .filter((c) => !c.parentId && (manageMode || !c.isArchived))
        .sort((a, b) => b.usageCount - a.usageCount || a.sortOrder - b.sortOrder),
    [categories, manageMode]
  );

  const subByParent = useMemo(() => {
    const map = new Map<string, TaskCategoryRecord[]>();
    for (const c of categories) {
      if (!c.parentId) continue;
      if (!manageMode && c.isArchived) continue;
      const list = map.get(c.parentId) ?? [];
      list.push(c);
      map.set(c.parentId, list);
    }
    return map;
  }, [categories, manageMode]);

  const filteredParents = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return activeParents;
    return activeParents.filter((parent) => {
      if (parent.name.toLowerCase().includes(q)) return true;
      const subs = subByParent.get(parent.id) ?? [];
      return subs.some((s) => s.name.toLowerCase().includes(q));
    });
  }, [activeParents, subByParent, query]);

  const handleCreateCategory = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Enter a category name.');
      return;
    }
    const slug = slugifyCategory(trimmed);
    const duplicate = categories.some(
      (c) =>
        !c.isArchived &&
        c.parentId === createParentId &&
        (c.slug === slug || c.name.toLowerCase() === trimmed.toLowerCase())
    );
    if (duplicate) {
      setError(`"${trimmed}" already exists here.`);
      return;
    }
    setError(null);

    if (isLive) {
      try {
        const res = await apiFetch<{ category: TaskCategoryRecord }>('/api/categories', {
          method: 'POST',
          body: JSON.stringify({
            name: trimmed,
            parentId: createParentId,
            icon: newIcon,
            color: newColor,
          }),
        });
        setCategories((prev) => [res.category, ...prev]);
        if (res.category.parentId) {
          onSelect(res.category.parentId, res.category.id, res.category.name);
        } else {
          onSelect(res.category.id, null, null);
        }
      } catch (err: unknown) {
        setError((err as Error)?.message || 'Could not create category');
        return;
      }
    } else {
      const created: TaskCategoryRecord = {
        id: `${createParentId ? 'sub' : 'cat'}-${slug}-${Date.now().toString(36)}`,
        slug,
        name: trimmed,
        parentId: createParentId,
        icon: newIcon,
        color: newColor,
        sortOrder: 500,
        usageCount: 1,
        isDefault: false,
        isArchived: false,
      };
      setCategories((prev) => [created, ...prev]);
      if (created.parentId) {
        onSelect(created.parentId, created.id, created.name);
      } else {
        onSelect(created.id, null, null);
      }
    }

    setNewName('');
    setShowCreateForm(false);
    setCreateParentId(null);
    setOpen(false);
  };

  const updateCategoryField = async (
    id: string,
    patch: Partial<Pick<TaskCategoryRecord, 'name' | 'icon' | 'color' | 'sortOrder' | 'isArchived'>>
  ) => {
    setCategories((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, ...patch, slug: patch.name ? slugifyCategory(patch.name) : c.slug }
          : c
      )
    );
    if (isLive) {
      await apiFetch(`/api/categories/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }).catch(() => {});
    }
  };

  const moveCategoryOrder = async (cat: TaskCategoryRecord, dir: -1 | 1) => {
    const idx = activeParents.findIndex((p) => p.id === cat.id);
    const swapIdx = idx + dir;
    if (idx === -1 || swapIdx < 0 || swapIdx >= activeParents.length) return;
    const neighbor = activeParents[swapIdx];
    const orderA = neighbor.sortOrder;
    const orderB = cat.sortOrder;
    await Promise.all([
      updateCategoryField(cat.id, { sortOrder: orderA, }),
      updateCategoryField(neighbor.id, { sortOrder: orderB }),
    ]);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Choose category"
        className="inline-flex h-9 items-center gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)]"
      >
        <span
          className="flex h-5 w-5 items-center justify-center rounded-[7px]"
          style={{
            backgroundColor: `${selectedParent?.color ?? '#686B65'}1F`,
            color: selectedParent?.color ?? 'var(--text-secondary)',
          }}
        >
          <CategoryIcon name={selectedParent?.icon ?? 'layers'} className="h-3 w-3" />
        </span>
        <span>{selectedParent?.name ?? 'Category'}</span>
        {selectedSub && (
          <span className="text-[12px] text-[var(--text-secondary)]">
            · {selectedSub.name}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <>
            <div
              className="fixed inset-0 z-20"
              onClick={() => setOpen(false)}
              aria-hidden="true"
            />
            <motion.div
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.92 }}
              animate={
                reducedMotion
                  ? { opacity: 1 }
                  : { opacity: 1, y: 0, scale: [0.92, 1.015, 1] }
              }
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 3, scale: 0.94 }}
              transition={MOTION_SPRING.snappy}
              style={{ transformOrigin: 'top left' }}
              className="modal-surface absolute left-0 top-full z-30 mt-2 w-[min(340px,88vw)] overflow-hidden !rounded-[20px] p-3 shadow-xl"
            >
              {/* Search & Manage Bar */}
              <div className="flex items-center gap-2 border-b border-[var(--hairline)] pb-2.5">
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search categories or #sub…"
                  autoFocus
                  className="w-full bg-transparent text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
                />
                <button
                  type="button"
                  onClick={() => setManageMode((v) => !v)}
                  className="shrink-0 rounded-[8px] px-2 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                >
                  {manageMode ? 'Done' : 'Manage'}
                </button>
              </div>

              {/* Scrollable Categories List */}
              <div className="mt-2 max-h-60 space-y-1 overflow-y-auto pr-0.5">
                {filteredParents.map((cat) => {
                  const subs = (subByParent.get(cat.id) ?? []).filter(
                    (s) =>
                      !query.trim() ||
                      s.name.toLowerCase().includes(query.trim().toLowerCase()) ||
                      cat.name.toLowerCase().includes(query.trim().toLowerCase())
                  );
                  const isExpanded = expandedParentId === cat.id || Boolean(query.trim() && subs.length > 0);
                  const isSelected = selectedCategoryId === cat.id && !selectedSubcategoryId;

                  return (
                    <div key={cat.id} className={cat.isArchived ? 'opacity-50' : ''}>
                      <div className="flex items-center justify-between gap-1 rounded-[11px] px-2 py-1.5 hover:bg-[var(--surface-secondary)]">
                        {editingId === cat.id ? (
                          <div
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                e.stopPropagation();
                                if (editName.trim()) {
                                  void updateCategoryField(cat.id, { name: editName.trim() });
                                }
                                setEditingId(null);
                              }
                            }}
                            className="flex flex-1 items-center gap-1.5"
                          >
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              autoFocus
                              className="h-7 flex-1 rounded-[7px] border bg-transparent px-2 text-[12.5px] outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (editName.trim()) {
                                  void updateCategoryField(cat.id, { name: editName.trim() });
                                }
                                setEditingId(null);
                              }}
                              className="rounded-[7px] bg-[var(--action-primary)] px-2 py-1 text-[11px] font-medium text-[var(--action-primary-fg)]"
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              onSelect(cat.id, null, null);
                              if (subs.length === 0 && !manageMode) {
                                setOpen(false);
                              } else {
                                setExpandedParentId(cat.id);
                              }
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <span
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px]"
                              style={{ backgroundColor: `${cat.color}1F`, color: cat.color }}
                            >
                              <CategoryIcon name={cat.icon} className="h-3.5 w-3.5" />
                            </span>
                            <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                              {cat.name}
                            </span>
                            {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-completed)]" />}
                          </button>
                        )}

                        <div className="flex shrink-0 items-center gap-0.5">
                          {manageMode ? (
                            <>
                              <button
                                type="button"
                                title="Move up"
                                onClick={() => void moveCategoryOrder(cat, -1)}
                                className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title="Move down"
                                onClick={() => void moveCategoryOrder(cat, 1)}
                                className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title="Rename"
                                onClick={() => {
                                  setEditingId(cat.id);
                                  setEditName(cat.name);
                                }}
                                className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title={cat.isArchived ? 'Restore' : 'Archive'}
                                onClick={() =>
                                  void updateCategoryField(cat.id, { isArchived: !cat.isArchived })
                                }
                                className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--status-overdue)]"
                              >
                                <Archive className="h-3 w-3" />
                              </button>
                            </>
                          ) : (
                            (subs.length > 0 || !cat.isArchived) && (
                              <button
                                type="button"
                                aria-label={`Toggle subcategories for ${cat.name}`}
                                onClick={() =>
                                  setExpandedParentId((p) => (p === cat.id ? null : cat.id))
                                }
                                className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                              >
                                <ChevronRight
                                  className={`h-3.5 w-3.5 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                                />
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      {/* Nested Subcategories */}
                      {isExpanded && (
                        <div className="mt-1 mb-1.5 ml-8 flex flex-wrap gap-1.5">
                          {subs.map((sub) => {
                            const subSelected = selectedSubcategoryId === sub.id;
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => {
                                  onSelect(cat.id, sub.id, sub.name);
                                  setOpen(false);
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-[9px] border px-2 text-[12px] font-medium transition-colors"
                                style={{
                                  borderColor: subSelected ? cat.color : 'var(--border-subtle)',
                                  backgroundColor: subSelected ? `${cat.color}18` : 'transparent',
                                  color: subSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                                }}
                              >
                                <span>{sub.name}</span>
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => {
                              setCreateParentId(cat.id);
                              setNewColor(cat.color);
                              setNewIcon(cat.icon);
                              setShowCreateForm(true);
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-[9px] border border-dashed border-[var(--border-hover)] px-2 text-[11.5px] font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Subcategory</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Inline Create Category / Subcategory */}
              <div className="mt-2 border-t border-[var(--hairline)] pt-2.5">
                {showCreateForm ? (
                  <div
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        void handleCreateCategory(e);
                      }
                    }}
                    className="space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-[12px] font-medium text-[var(--text-secondary)]">
                      <span>
                        {createParentId
                          ? `New subcategory under ${
                              categories.find((c) => c.id === createParentId)?.name ?? ''
                            }`
                          : 'New category'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setShowCreateForm(false);
                          setCreateParentId(null);
                          setError(null);
                        }}
                        className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder={createParentId ? 'e.g. GraphQL' : 'e.g. Security Audits'}
                      autoFocus
                      className="h-9 w-full rounded-[10px] border bg-transparent px-2.5 text-[13px] outline-none focus:border-[var(--border-hover)]"
                    />
                    {!createParentId && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1">
                          {ICON_CHOICES.slice(0, 8).map((iconName) => (
                            <button
                              key={iconName}
                              type="button"
                              onClick={() => setNewIcon(iconName)}
                              className="flex h-6 w-6 items-center justify-center rounded-[7px] border"
                              style={{
                                borderColor:
                                  newIcon === iconName
                                    ? 'var(--text-primary)'
                                    : 'transparent',
                                backgroundColor:
                                  newIcon === iconName
                                    ? 'var(--surface-secondary)'
                                    : 'transparent',
                              }}
                            >
                              <CategoryIcon name={iconName} className="h-3 w-3" />
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-1">
                          {ACCENT_COLORS.slice(0, 6).map((clr) => (
                            <button
                              key={clr}
                              type="button"
                              aria-label={`Color ${clr}`}
                              onClick={() => setNewColor(clr)}
                              className="h-4 w-4 rounded-full"
                              style={{
                                backgroundColor: clr,
                                outline:
                                  newColor === clr ? '2px solid var(--text-primary)' : 'none',
                                outlineOffset: '2px',
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {error && (
                      <p className="text-[11.5px] font-medium text-[var(--status-overdue)]">
                        {error}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={(e) => void handleCreateCategory(e)}
                      className="flex h-8 w-full items-center justify-center rounded-[10px] bg-[var(--action-primary)] text-[12.5px] font-medium text-[var(--action-primary-fg)]"
                    >
                      Save {createParentId ? 'subcategory' : 'category'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCreateParentId(null);
                      setShowCreateForm(true);
                      setError(null);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create new category</span>
                  </button>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
