'use client';

import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, LoaderCircle, Upload, X } from 'lucide-react';
import {
  DEFAULT_MARKETPLACE_CATEGORIES,
  formatBytesCompact,
  RESOURCE_TYPES,
} from '@tracker/shared';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { PageDropOverlay, usePageFileDrop } from '@/components/ui/PageDropOverlay';

interface PublishResourceWizardProps {
  open: boolean;
  onClose: () => void;
  onPublished: (resourceId: string) => void;
}

export function PublishResourceWizard({
  open,
  onClose,
  onPublished,
}: PublishResourceWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [categorySlug, setCategorySlug] = useState('ai_skills');
  const [resourceType, setResourceType] = useState<(typeof RESOURCE_TYPES)[number]>('skill');
  const [shortDescription, setShortDescription] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [promptTemplate, setPromptTemplate] = useState('');
  const [markdownBody, setMarkdownBody] = useState('');
  const [installInstructions, setInstallInstructions] = useState('');
  const [requirements, setRequirements] = useState('');
  const [versionLabel, setVersionLabel] = useState('1.0.0');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [notifyTeam, setNotifyTeam] = useState(true);
  const [uploadedFiles, setUploadedFiles] = useState<
    Array<{ id: string; originalName: string; sizeBytes: number; scanStatus: string }>
  >([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    fileName: string;
    fileIndex: number;
    totalFiles: number;
    loadedBytes: number;
    totalBytes: number;
    percent: number;
    processing: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const ensureDraft = async (): Promise<string> => {
    const tags = tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const payload = {
      title: title.trim() || 'Untitled resource',
      categorySlug,
      resourceType,
      shortDescription,
      tags,
      externalUrl: externalUrl.trim() || null,
      repoUrl: repoUrl.trim() || null,
      promptTemplate: promptTemplate.trim() || null,
      markdownBody: markdownBody.trim() || null,
      installInstructions: installInstructions.trim() || null,
      requirements: requirements.trim() || null,
    };
    if (draftId) {
      await apiFetch(`/api/marketplace/resources/${draftId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      return draftId;
    }
    const res = await apiFetch<{ resource: { id: string } }>('/api/marketplace/resources', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setDraftId(res.resource.id);
    return res.resource.id;
  };

  const uploadSingleFileWithProgress = (
    url: string,
    form: FormData,
    token: string | null,
    file: File,
    fileIndex: number,
    totalFiles: number
  ): Promise<{ file: { id: string; originalName: string; sizeBytes: number; scanStatus: string } }> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.withCredentials = true;
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (evt) => {
        const total = evt.lengthComputable && evt.total > 0 ? evt.total : file.size;
        const loaded = Math.min(evt.loaded, total || evt.loaded);
        const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
        setUploadProgress({
          fileName: file.name,
          fileIndex,
          totalFiles,
          loadedBytes: loaded,
          totalBytes: total,
          percent: pct,
          processing: pct >= 100,
        });
      };

      xhr.onload = () => {
        let data: {
          file?: { id: string; originalName: string; sizeBytes: number; scanStatus: string };
          message?: string;
          error?: string;
        } = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300 && data.file) {
          resolve({ file: data.file });
        } else {
          reject(new Error(data.message || data.error || `Failed to upload ${file.name}`));
        }
      };

      xhr.onerror = () => reject(new Error(`Network error while uploading ${file.name}`));
      xhr.onabort = () => reject(new Error(`Upload cancelled for ${file.name}`));
      xhr.send(form);
    });

  const handleUploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const id = await ensureDraft();
      const token = window.localStorage.getItem('tracker_token');
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        setUploadProgress({
          fileName: file.name,
          fileIndex: i + 1,
          totalFiles: files.length,
          loadedBytes: 0,
          totalBytes: file.size,
          percent: 0,
          processing: false,
        });
        const form = new FormData();
        form.append('role', file.name.toLowerCase() === 'skill.md' ? 'skill_md' : 'package');
        form.append('file', file);
        const data = await uploadSingleFileWithProgress(
          `/api/marketplace/resources/${id}/upload`,
          form,
          token,
          file,
          i + 1,
          files.length
        );
        setUploadedFiles((prev) => [...prev, data.file]);
      }
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const pageDrop = usePageFileDrop({
    enabled: open && step === 2 && !busy && !uploading,
    priority: 125,
    onDrop: (files) => {
      void handleUploadFiles(files);
    },
  });

  if (!open || typeof document === 'undefined') return null;

  const handleNext = async () => {
    setError(null);
    if (step === 1 && !title.trim()) {
      setError('Enter a title before continuing.');
      return;
    }
    try {
      await ensureDraft();
      setStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4);
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  };

  const handlePublish = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = await ensureDraft();
      await apiFetch(`/api/marketplace/resources/${id}/versions`, {
        method: 'POST',
        body: JSON.stringify({
          versionLabel: versionLabel.trim() || '1.0.0',
          releaseNotes,
          notifyTeam,
          fileIds: uploadedFiles.map((f) => f.id),
        }),
      });
      onPublished(id);
      onClose();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[125] flex items-center justify-center p-4"
      style={{ background: 'rgba(18, 22, 30, 0.30)', backdropFilter: 'blur(14px)' }}
      onClick={() => !busy && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[620px] overflow-hidden rounded-[26px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-2xl"
      >
        <div className="border-b border-[var(--border-subtle)] px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[16px] font-semibold">Publish resource</h2>
              <p className="text-[12px] text-[var(--text-tertiary)]">
                Stored permanently in Marketplace (never auto-deleted after 7 days)
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg p-1.5 hover:bg-[var(--surface-secondary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {([
              { id: 1, label: '1. Details' },
              { id: 2, label: '2. Files & Links' },
              { id: 3, label: '3. Docs' },
              { id: 4, label: '4. Publish' },
            ] as const).map((s) => (
              <span
                key={s.id}
                className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
                  step === s.id
                    ? 'bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
                    : step > s.id
                      ? 'bg-[var(--status-productive-soft)] text-[var(--status-productive)]'
                      : 'bg-[var(--surface-secondary)] text-[var(--text-tertiary)]'
                }`}
              >
                {s.label}
              </span>
            ))}
          </div>
        </div>

        <div className="max-h-[65vh] space-y-4 overflow-y-auto px-6 py-5">
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--text-secondary)]">
                  Title <span className="text-[var(--status-overdue)]">*</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="e.g. Social Media Connector Skill"
                  className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3.5 text-[14px] font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--border-hover)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--text-secondary)]">
                    Category
                  </label>
                  <ThemedSelect
                    value={categorySlug}
                    onChange={(val) => {
                      setCategorySlug(val);
                      const found = DEFAULT_MARKETPLACE_CATEGORIES.find((c) => c.slug === val);
                      if (found) setResourceType(found.defaultType);
                    }}
                    options={DEFAULT_MARKETPLACE_CATEGORIES.map((c) => ({
                      value: c.slug,
                      label: c.label,
                    }))}
                    ariaLabel="Category"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--text-secondary)]">
                    Resource type
                  </label>
                  <ThemedSelect
                    value={resourceType}
                    onChange={(val) => setResourceType(val as (typeof RESOURCE_TYPES)[number])}
                    options={RESOURCE_TYPES.map((t) => ({
                      value: t,
                      label: t.charAt(0).toUpperCase() + t.slice(1),
                    }))}
                    ariaLabel="Resource type"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--text-secondary)]">
                  Short summary
                </label>
                <textarea
                  rows={2}
                  value={shortDescription}
                  onChange={(e) => setShortDescription(e.target.value)}
                  placeholder="One or two lines describing what this does…"
                  className="w-full resize-none rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3.5 py-2.5 text-[13px] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--border-hover)]"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--text-secondary)]">
                  Tags
                </label>
                <input
                  type="text"
                  value={tagsRaw}
                  onChange={(e) => setTagsRaw(e.target.value)}
                  placeholder="Comma-separated, e.g. antigravity, codex, automation"
                  className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3.5 text-[13px] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--border-hover)]"
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input
                  type="url"
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  placeholder="Website URL (https://…)"
                  className="h-10 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13px] outline-none"
                />
                <input
                  type="url"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="Repository URL (https://github.com/…)"
                  className="h-10 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13px] outline-none"
                />
              </div>
              <textarea
                rows={5}
                value={promptTemplate}
                onChange={(e) => setPromptTemplate(e.target.value)}
                placeholder="Optional prompt template (supports {{project_name}}, {{objective}} variables)…"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 font-mono text-[12.5px] outline-none"
              />
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="font-medium">Files & packages ({uploadedFiles.length})</span>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:underline"
                  >
                    {uploading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    {uploading && uploadProgress ? `Uploading ${uploadProgress.percent}%` : 'Upload files'}
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadFiles(Array.from(e.target.files ?? []));
                      e.target.value = '';
                    }}
                  />
                </div>
                {uploadProgress && (
                  <div className="space-y-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/70 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {uploadProgress.totalFiles > 1
                          ? `[${uploadProgress.fileIndex}/${uploadProgress.totalFiles}] `
                          : ''}
                        {uploadProgress.fileName}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-[var(--status-progress)]">
                        {uploadProgress.processing ? 'Processing…' : `${uploadProgress.percent}%`}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-primary)]">
                      <div
                        className="h-full rounded-full transition-all duration-150"
                        style={{
                          width: `${uploadProgress.percent}%`,
                          backgroundColor: 'var(--status-progress)',
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] tabular-nums text-[var(--text-tertiary)]">
                      <span>
                        {formatBytesCompact(uploadProgress.loadedBytes)} /{' '}
                        {formatBytesCompact(uploadProgress.totalBytes)}
                      </span>
                      <span>
                        {uploadProgress.processing ? 'Saving & scanning file…' : 'Uploading…'}
                      </span>
                    </div>
                  </div>
                )}
                {uploadedFiles.length === 0 ? (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="flex w-full items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 px-3 py-4 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Drag & drop files anywhere on this page, or click to browse</span>
                  </button>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)] rounded-[12px] border border-[var(--border-subtle)]">
                    {uploadedFiles.map((f) => (
                      <div key={f.id} className="flex items-center justify-between px-3 py-2 text-[12.5px]">
                        <span className="truncate font-medium">{f.originalName}</span>
                        <span className="text-[11.5px] text-[var(--text-tertiary)] tabular-nums">
                          {formatBytesCompact(f.sizeBytes)} · {f.scanStatus}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <textarea
                rows={5}
                value={markdownBody}
                onChange={(e) => setMarkdownBody(e.target.value)}
                placeholder="Detailed documentation (Markdown supported, HTML skipped)…"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-[13px] outline-none"
              />
              <textarea
                rows={3}
                value={installInstructions}
                onChange={(e) => setInstallInstructions(e.target.value)}
                placeholder="Installation instructions…"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-[13px] outline-none"
              />
              <input
                type="text"
                value={requirements}
                onChange={(e) => setRequirements(e.target.value)}
                placeholder="Requirements / compatibility (e.g. Node 22+, Windows 11)"
                className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13px] outline-none"
              />
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              <input
                type="text"
                value={versionLabel}
                onChange={(e) => setVersionLabel(e.target.value)}
                placeholder="Version (e.g. 1.0.0)"
                className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13.5px] outline-none"
              />
              <textarea
                rows={3}
                value={releaseNotes}
                onChange={(e) => setReleaseNotes(e.target.value)}
                placeholder="Release notes for this immutable snapshot…"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-[13px] outline-none"
              />
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={notifyTeam}
                  onChange={(e) => setNotifyTeam(e.target.checked)}
                  className="h-4 w-4 accent-[var(--action-primary)]"
                />
                <span>Notify teammates when published</span>
              </label>
            </div>
          )}

          {error && <p className="text-[12.5px] font-medium text-[var(--status-overdue)]">{error}</p>}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-6 py-3.5">
          <button
            type="button"
            disabled={step === 1 || busy}
            onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)}
            className="h-9 rounded-[11px] border border-[var(--border-subtle)] px-4 text-[13px] font-medium disabled:opacity-40"
          >
            Back
          </button>
          {step < 4 ? (
            <button
              type="button"
              disabled={uploading}
              onClick={() => void handleNext()}
              className="h-9 rounded-[11px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
            >
              Continue
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePublish()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[11px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
            >
              {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Publish v{versionLabel || '1.0.0'}
            </button>
          )}
        </div>
      </div>
      <PageDropOverlay
        visible={pageDrop.isDragging}
        dragOffset={pageDrop.dragOffset}
        title="Drop to upload resource files"
        subtitle="Release anywhere on the page · Stored permanently in Marketplace"
      />
    </div>,
    document.body
  );
}
