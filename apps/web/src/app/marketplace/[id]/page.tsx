'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Bell,
  Bookmark,
  Copy,
  Download,
  ExternalLink,
  History,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { formatBytesCompact, isSafeHttpUrl, type PromptVariableDef } from '@tracker/shared';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { SafeMarkdown } from '@/components/marketplace/SafeMarkdown';
import { PromptPlayground } from '@/components/marketplace/PromptPlayground';
import { AnimatedSegmentedControl } from '@/components/motion/AnimatedSegmentedControl';

interface VersionFile {
  id: string;
  originalName: string;
  sizeBytes: number;
  sha256: string | null;
  scanStatus: string;
  isExecutable: boolean;
  downloadUrl: string;
}

interface ResourceDetailResponse {
  resource: {
    id: string;
    title: string;
    shortDescription: string;
    categorySlug: string;
    resourceType: string;
    creatorId: string;
    creatorName: string;
    attributedToName: string | null;
    status: string;
    externalUrl: string | null;
    repoUrl: string | null;
    markdownBody: string | null;
    installInstructions: string | null;
    usageExamples: string | null;
    requirements: string | null;
    dependencies: string | null;
    knownLimitations: string | null;
    promptTemplate: string | null;
    promptVariables: PromptVariableDef[];
    currentVersionId: string | null;
    currentVersionLabel: string | null;
    isBookmarked: boolean;
    isSubscribed: boolean;
    tags: string[];
  };
  versions: Array<{
    id: string;
    versionLabel: string;
    releaseNotes: string | null;
    authorName: string;
    createdAt: string;
    files: VersionFile[];
  }>;
  comments: Array<{
    id: string;
    kind: string;
    authorName: string;
    body: string;
    createdAt: string;
  }>;
  presets: Array<{ id: string; name: string; valuesJson: Record<string, string> }>;
}

export default function MarketplaceResourceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { currentUserId, pushToast } = useWorkspace();
  const [data, setData] = useState<ResourceDetailResponse | null>(null);
  const [tab, setTab] = useState<'overview' | 'prompt' | 'files' | 'versions' | 'discussion'>('overview');
  const [commentBody, setCommentBody] = useState('');
  const [commentKind, setCommentKind] = useState<'discussion' | 'improvement' | 'issue'>('discussion');
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [diffResult, setDiffResult] = useState<Array<{ field: string; before: string; after: string }> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<ResourceDetailResponse>(`/api/marketplace/resources/${id}`);
      setData(res);
      if (res.resource.promptTemplate) {
        setTab((prev) => (prev === 'overview' && res.resource.resourceType === 'prompt' ? 'prompt' : prev));
      }
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div className="mx-auto max-w-[900px] px-4 py-12">
        <p className="text-[14px] text-[var(--status-overdue)]">{error}</p>
        <Link href="/marketplace" className="mt-3 inline-flex items-center gap-1 text-[13px] underline">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Marketplace
        </Link>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-[960px] px-4 py-12 text-[13px] text-[var(--text-secondary)]">
        Loading resource…
      </div>
    );
  }

  const { resource, versions, comments, presets } = data;
  const currentVersion = versions.find((v) => v.id === resource.currentVersionId) ?? versions[0];
  const isOwner = resource.creatorId === currentUserId;

  const toggleBookmark = async () => {
    await apiFetch(`/api/marketplace/resources/${resource.id}/bookmark`, { method: 'POST', body: '{}' });
    await load();
  };

  const toggleSubscribe = async () => {
    await apiFetch(`/api/marketplace/resources/${resource.id}/subscribe`, { method: 'POST', body: '{}' });
    await load();
  };

  const handleDuplicate = async () => {
    const res = await apiFetch<{ resource: { id: string } }>(
      `/api/marketplace/resources/${resource.id}/duplicate`,
      { method: 'POST', body: '{}' }
    );
    pushToast({ type: 'marketplace_duplicated', title: 'Duplicated to private draft' });
    router.push(`/marketplace/${res.resource.id}`);
  };

  const handleDelete = async () => {
    if (
      !window.confirm(
        `Delete "${resource.title}" from the Marketplace? This permanently removes it and its attached files.`
      )
    ) {
      return;
    }
    setDeleting(true);
    try {
      await apiFetch(`/api/marketplace/resources/${resource.id}`, {
        method: 'DELETE',
      });
      pushToast({ type: 'marketplace_deleted', title: 'Deleted from Marketplace' });
      router.push('/marketplace');
    } catch (e) {
      pushToast({ type: 'error', title: apiErrorMessage(e) });
      setDeleting(false);
    }
  };

  const handleRestore = async (versionId: string, versionLabel: string) => {
    if (!window.confirm(`Restore v${versionLabel} by creating a new release?`)) return;
    await apiFetch(`/api/marketplace/resources/${resource.id}/versions/${versionId}/restore`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    pushToast({ type: 'marketplace_restored', title: `Restored from v${versionLabel}` });
    await load();
  };

  const handleCompare = async (fromId: string, toId: string) => {
    const res = await apiFetch<{ changes: Array<{ field: string; before: string; after: string }> }>(
      `/api/marketplace/resources/${resource.id}/compare?from=${fromId}&to=${toId}`
    );
    setDiffResult(res.changes);
  };

  const postComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentBody.trim()) return;
    await apiFetch(`/api/marketplace/resources/${resource.id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: commentBody, kind: commentKind }),
    });
    setCommentBody('');
    await load();
  };

  const detailTabs = [
    { id: 'overview', label: 'Overview' },
    ...(resource.promptTemplate ? [{ id: 'prompt', label: 'Prompt Playground' }] : []),
    { id: 'files', label: `Files (${currentVersion?.files.length ?? 0})` },
    { id: 'versions', label: `Versions (${versions.length})` },
    { id: 'discussion', label: `Discussion (${comments.length})` },
  ];

  return (
    <div className="mx-auto w-full max-w-[1000px] space-y-5 px-4 pt-6 pb-16 sm:px-6">
      <Link
        href="/marketplace"
        className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Marketplace
      </Link>

      <div className="glass-primary rounded-[26px] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[26px] font-semibold tracking-[-0.03em]">{resource.title}</h1>
              {resource.currentVersionLabel && (
                <span className="rounded-full bg-[var(--surface-secondary)] px-2.5 py-0.5 text-[12px] font-medium">
                  v{resource.currentVersionLabel}
                </span>
              )}
              <span className="rounded-full border border-[var(--border-subtle)] px-2.5 py-0.5 text-[11.5px] text-[var(--text-secondary)]">
                Permanent storage
              </span>
            </div>
            <p className="text-[14px] text-[var(--text-secondary)]">{resource.shortDescription}</p>
            <p className="text-[12px] text-[var(--text-tertiary)]">
              By {resource.creatorName}
              {resource.attributedToName ? ` · Adapted from ${resource.attributedToName}` : ''}
              {` · ${resource.categorySlug.replace(/_/g, ' ')}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleBookmark()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] px-3 text-[12.5px] font-medium"
            >
              <Bookmark className={`h-3.5 w-3.5 ${resource.isBookmarked ? 'fill-current' : ''}`} />
              {resource.isBookmarked ? 'Saved' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => void toggleSubscribe()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] px-3 text-[12.5px] font-medium"
            >
              <Bell className={`h-3.5 w-3.5 ${resource.isSubscribed ? 'fill-current' : ''}`} />
              {resource.isSubscribed ? 'Following' : 'Notify me'}
            </button>
            <button
              type="button"
              onClick={() => void handleDuplicate()}
              title="Creates a private editable copy of this listing"
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] px-3 text-[12.5px] font-medium"
            >
              <Copy className="h-3.5 w-3.5" /> Duplicate draft
            </button>
            {isOwner && (
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDelete()}
                title="Delete this resource from the Marketplace"
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--status-overdue)]/30 px-3 text-[12.5px] font-medium text-[var(--status-overdue)] transition-colors hover:bg-[var(--status-overdue-soft)] disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            )}
            {currentVersion && currentVersion.files.length > 0 && (
              <a
                href={`/api/marketplace/resources/${resource.id}/versions/${currentVersion.id}/download-all`}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
              >
                <Download className="h-3.5 w-3.5" />
                {currentVersion.files.length === 1
                  ? `Download ${currentVersion.files[0].originalName}`
                  : `Download all (${currentVersion.files.length})`}
              </a>
            )}
            {isSafeHttpUrl(resource.externalUrl) && (
              <a
                href={resource.externalUrl!}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] px-3.5 text-[12.5px] font-medium"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Open
              </a>
            )}
          </div>
        </div>
      </div>

      <AnimatedSegmentedControl
        options={detailTabs.map((t) => ({ value: t.id, label: t.label }))}
        value={tab}
        onChange={(v) => setTab(v as typeof tab)}
        layoutGroupId="mp-detail-tabs"
      />

      {tab === 'overview' && (
        <div className="glass-primary space-y-5 rounded-[24px] p-6">
          {resource.markdownBody ? (
            <SafeMarkdown content={resource.markdownBody} />
          ) : (
            <p className="text-[13.5px] text-[var(--text-tertiary)]">No documentation provided yet.</p>
          )}
          {resource.installInstructions && (
            <div className="border-t border-[var(--border-subtle)] pt-4">
              <h3 className="mb-2 text-[14px] font-semibold">Installation</h3>
              <SafeMarkdown content={resource.installInstructions} />
            </div>
          )}
          {resource.requirements && (
            <div className="border-t border-[var(--border-subtle)] pt-4 text-[13px] text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">Requirements:</strong> {resource.requirements}
            </div>
          )}
        </div>
      )}

      {tab === 'prompt' && resource.promptTemplate && (
        <div className="glass-primary rounded-[24px] p-6">
          <PromptPlayground
            resourceId={resource.id}
            template={resource.promptTemplate}
            variableDefs={resource.promptVariables}
            initialPresets={presets}
          />
        </div>
      )}

      {tab === 'files' && (
        <div className="glass-primary divide-y divide-[var(--border-subtle)] rounded-[24px] p-2">
          {!currentVersion || currentVersion.files.length === 0 ? (
            <p className="p-8 text-center text-[13px] text-[var(--text-tertiary)]">No files attached to this version.</p>
          ) : (
            currentVersion.files.map((f) => (
              <div key={f.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-[13px]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{f.originalName}</span>
                    {f.isExecutable && (
                      <span className="inline-flex items-center gap-1 rounded bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-approval)]">
                        <ShieldAlert className="h-3 w-3" /> {f.scanStatus} executable
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-tertiary)]">
                    {formatBytesCompact(f.sizeBytes)} · Scan: {f.scanStatus}
                    {f.sha256 ? ` · SHA-256: ${f.sha256.slice(0, 16)}…` : ''}
                  </p>
                </div>
                <a
                  href={f.downloadUrl}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </a>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'versions' && (
        <div className="space-y-3">
          {versions.map((v, idx) => (
            <div key={v.id} className="glass-primary rounded-[20px] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-[var(--text-tertiary)]" />
                  <span className="text-[14.5px] font-semibold">v{v.versionLabel}</span>
                  <span className="text-[12px] text-[var(--text-tertiary)]">
                    by {v.authorName} · {new Date(v.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {idx > 0 && versions[0] && (
                    <button
                      type="button"
                      onClick={() => void handleCompare(v.id, versions[0].id)}
                      className="h-8 rounded-[9px] border border-[var(--border-subtle)] px-2.5 text-[12px]"
                    >
                      Compare to latest
                    </button>
                  )}
                  {isOwner && idx > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleRestore(v.id, v.versionLabel)}
                      className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--border-subtle)] px-2.5 text-[12px]"
                    >
                      <RotateCcw className="h-3 w-3" /> Restore
                    </button>
                  )}
                  {v.files.length > 0 && (
                    <a
                      href={`/api/marketplace/resources/${resource.id}/versions/${v.id}/download-all`}
                      className="inline-flex h-8 items-center gap-1 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                    >
                      <Download className="h-3 w-3" /> Download
                    </a>
                  )}
                </div>
              </div>
              {v.releaseNotes && <p className="mt-2 text-[13px] text-[var(--text-secondary)]">{v.releaseNotes}</p>}
            </div>
          ))}

          {diffResult && (
            <div className="glass-primary space-y-2 rounded-[20px] p-5">
              <h3 className="text-[14px] font-semibold">Version comparison</h3>
              {diffResult.length === 0 ? (
                <p className="text-[13px] text-[var(--text-tertiary)]">No text changes between these snapshots.</p>
              ) : (
                diffResult.map((d) => (
                  <div key={d.field} className="rounded-[12px] border border-[var(--border-subtle)] p-3 text-[12.5px]">
                    <p className="font-semibold">{d.field}</p>
                    <p className="mt-1 text-[var(--status-overdue)] line-through">{d.before || '(empty)'}</p>
                    <p className="mt-1 text-[var(--status-productive)]">{d.after || '(empty)'}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'discussion' && (
        <div className="glass-primary space-y-4 rounded-[24px] p-6">
          <form onSubmit={postComment} className="space-y-2">
            <div className="flex gap-2">
              {(['discussion', 'improvement', 'issue'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setCommentKind(k)}
                  className={`rounded-full border px-3 py-1 text-[12px] capitalize ${
                    commentKind === k
                      ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--surface-primary)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Write a comment, improvement idea, or issue report…"
                className="h-10 flex-1 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13px] outline-none"
              />
              <button
                type="submit"
                className="inline-flex h-10 items-center gap-1.5 rounded-[11px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)]"
              >
                <MessageSquare className="h-3.5 w-3.5" /> Post
              </button>
            </div>
          </form>

          <div className="divide-y divide-[var(--border-subtle)]">
            {comments.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-[var(--text-tertiary)]">No comments yet.</p>
            ) : (
              comments.map((c) => (
                <div key={c.id} className="py-3 text-[13px]">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{c.authorName}</span>
                    <span className="rounded bg-[var(--surface-secondary)] px-1.5 py-0.5 text-[10.5px] capitalize text-[var(--text-secondary)]">
                      {c.kind}
                    </span>
                    <span className="text-[11.5px] text-[var(--text-tertiary)]">
                      {new Date(c.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 text-[var(--text-secondary)]">{c.body}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
