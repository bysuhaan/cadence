'use client';

import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Archive, Bookmark, Copy, Pencil, Plus, Sparkles, X } from 'lucide-react';
import type {
  PriorityLevel,
  ProofType,
  TaskTemplateRecord,
} from '@tracker/shared';
import { apiFetch } from '@/lib/api';
import { MOTION_SPRING } from '@/styles/motion';

interface CurrentComposerConfig {
  title: string;
  description: string;
  categoryId: string;
  subcategoryId: string | null;
  expectedMinutes: number;
  priorityLevel: PriorityLevel;
  requireProof: boolean;
  proofType: ProofType;
  requirePeerSignoff: boolean;
  checklist: string[];
}

interface TaskTemplateMenuProps {
  templates: TaskTemplateRecord[];
  setTemplates: React.Dispatch<React.SetStateAction<TaskTemplateRecord[]>>;
  activeTemplateId: string | null;
  currentConfig: CurrentComposerConfig;
  isLive: boolean;
  onApplyTemplate: (template: TaskTemplateRecord) => void;
}

export function TaskTemplateMenu({
  templates,
  setTemplates,
  activeTemplateId,
  currentConfig,
  isLive,
  onApplyTemplate,
}: TaskTemplateMenuProps) {
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [savingNew, setSavingNew] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  const visibleTemplates = useMemo(
    () =>
      templates
        .filter((t) => !t.isArchived)
        .sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name)),
    [templates]
  );

  const activeTemplate = activeTemplateId
    ? templates.find((t) => t.id === activeTemplateId) ?? null
    : null;

  const handleSaveCurrent = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    const trimmed = newTemplateName.trim();
    if (!trimmed) return;

    const payload = {
      name: trimmed,
      titlePrefix: currentConfig.title.trim() ? currentConfig.title.trim().slice(0, 60) : null,
      descriptionTemplate: currentConfig.description.trim() || null,
      categoryId: currentConfig.categoryId,
      subcategoryId: currentConfig.subcategoryId,
      expectedMinutes: currentConfig.expectedMinutes,
      priorityLevel: currentConfig.priorityLevel,
      requireProof: currentConfig.requireProof,
      proofType: currentConfig.proofType,
      requirePeerSignoff: currentConfig.requirePeerSignoff,
      checklist: currentConfig.checklist,
    };

    if (isLive) {
      const res = await apiFetch<{ template: TaskTemplateRecord }>('/api/templates', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setTemplates((prev) => [res.template, ...prev]);
    } else {
      setTemplates((prev) => [
        {
          id: `tpl-${Date.now()}`,
          ...payload,
          usageCount: 1,
          isDefault: false,
          isArchived: false,
        },
        ...prev,
      ]);
    }

    setNewTemplateName('');
    setSavingNew(false);
  };

  const handleDuplicate = async (tpl: TaskTemplateRecord) => {
    if (isLive) {
      const res = await apiFetch<{ template: TaskTemplateRecord }>(
        `/api/templates/${tpl.id}/duplicate`,
        { method: 'POST' }
      );
      setTemplates((prev) => [res.template, ...prev]);
    } else {
      setTemplates((prev) => [
        {
          ...tpl,
          id: `tpl-${Date.now()}`,
          name: `${tpl.name} Copy`.slice(0, 80),
          isDefault: false,
          usageCount: 0,
        },
        ...prev,
      ]);
    }
  };

  const handleRename = async (id: string) => {
    const trimmed = renameText.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    setTemplates((prev) =>
      prev.map((t) => (t.id === id ? { ...t, name: trimmed } : t))
    );
    setRenamingId(null);
    if (isLive) {
      await apiFetch(`/api/templates/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: trimmed }),
      }).catch(() => {});
    }
  };

  const handleArchive = async (id: string) => {
    setTemplates((prev) =>
      prev.map((t) => (t.id === id ? { ...t, isArchived: true } : t))
    );
    if (isLive) {
      await apiFetch(`/api/templates/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isArchived: true }),
      }).catch(() => {});
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
      >
        <Sparkles className="h-3.5 w-3.5" />
        <span>{activeTemplate ? activeTemplate.name : 'Use template'}</span>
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
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.98 }}
              transition={MOTION_SPRING.snappy}
              className="modal-surface absolute right-0 top-full z-30 mt-2 w-[min(320px,88vw)] overflow-hidden !rounded-[20px] p-3 shadow-xl"
            >
              <div className="mb-2 flex items-center justify-between border-b border-[var(--hairline)] pb-2">
                <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                  Reusable templates
                </span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-full p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                {visibleTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="group flex items-center justify-between gap-2 rounded-[11px] px-2.5 py-2 hover:bg-[var(--surface-secondary)]"
                  >
                    {renamingId === tpl.id ? (
                      <div
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleRename(tpl.id);
                          }
                        }}
                        className="flex flex-1 items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          autoFocus
                          className="h-7 flex-1 rounded-[7px] border bg-transparent px-2 text-[12px] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRename(tpl.id)}
                          className="rounded-[7px] bg-[var(--action-primary)] px-2 py-1 text-[11px] text-[var(--action-primary-fg)]"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onApplyTemplate(tpl);
                          setOpen(false);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                          {tpl.name}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--text-tertiary)]">
                          {tpl.expectedMinutes}m · {tpl.priorityLevel}
                          {tpl.requireProof ? ' · Proof' : ''}
                          {tpl.requirePeerSignoff ? ' · Sign-off' : ''}
                        </p>
                      </button>
                    )}

                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                      <button
                        type="button"
                        title="Rename"
                        onClick={() => {
                          setRenamingId(tpl.id);
                          setRenameText(tpl.name);
                        }}
                        className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Duplicate"
                        onClick={() => void handleDuplicate(tpl)}
                        className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Archive"
                        onClick={() => void handleArchive(tpl.id)}
                        className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--status-overdue)]"
                      >
                        <Archive className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-2 border-t border-[var(--hairline)] pt-2">
                {savingNew ? (
                  <div
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        void handleSaveCurrent(e);
                      }
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      placeholder="Template name…"
                      autoFocus
                      className="h-8 flex-1 rounded-[9px] border bg-transparent px-2.5 text-[12.5px] outline-none"
                    />
                    <button
                      type="button"
                      onClick={(e) => void handleSaveCurrent(e)}
                      className="h-8 rounded-[9px] bg-[var(--action-primary)] px-2.5 text-[12px] font-medium text-[var(--action-primary-fg)]"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSavingNew(true)}
                    className="flex w-full items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    <span>Save current as template</span>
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
