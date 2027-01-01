'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, FolderPlus, Plus, RefreshCw, Search } from 'lucide-react';
import { DEFAULT_MARKETPLACE_CATEGORIES } from '@tracker/shared';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { AnimatedSegmentedControl } from '@/components/motion/AnimatedSegmentedControl';
import { ResourceCard, type MarketplaceResourceCardItem } from './ResourceCard';
import { PublishResourceWizard } from './PublishResourceWizard';
import { RequestBoard } from './RequestBoard';
import { ThemedSelect } from '@/components/ui/ThemedSelect';

type MarketplaceTab = 'discover' | 'saved' | 'mine' | 'requests' | 'updates';

const MP_TABS = [
  { id: 'discover', label: 'Discover' },
  { id: 'saved', label: 'Saved' },
  { id: 'mine', label: 'My publications' },
  { id: 'requests', label: 'Requests' },
  { id: 'updates', label: 'Updates' },
] as const;

interface UpdateItem {
  resourceId: string;
  title: string;
  downloadedVersionLabel: string;
  latestVersionLabel: string;
  releaseNotes: string | null;
  downloadAllUrl: string;
}

interface CollectionItem {
  id: string;
  name: string;
  visibility: 'private' | 'team';
  isOwner: boolean;
  resources: Array<{ id: string; title: string }>;
}

export function MarketplaceWorkspace() {
  const router = useRouter();
  const { pushToast } = useWorkspace();
  const [tab, setTab] = useState<MarketplaceTab>('discover');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('updated');
  const [items, setItems] = useState<MarketplaceResourceCardItem[]>([]);
  const [updates, setUpdates] = useState<UpdateItem[]>([]);
  const [collections, setCollections] = useState<CollectionItem[]>([]);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [newCollectionVis, setNewCollectionVis] = useState<'private' | 'team'>('private');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);

  const load = useCallback(async () => {
    if (tab === 'requests') return;
    setLoading(true);
    setError(null);
    try {
      if (tab === 'updates') {
        const res = await apiFetch<{ updates: UpdateItem[] }>('/api/marketplace/updates');
        setUpdates(res.updates);
      } else {
        const qs = new URLSearchParams({ view: tab, sort });
        if (search.trim()) qs.set('search', search.trim());
        if (category !== 'all') qs.set('category', category);
        const res = await apiFetch<{ items: MarketplaceResourceCardItem[] }>(
          `/api/marketplace/resources?${qs.toString()}`
        );
        setItems(res.items);
        if (tab === 'saved') {
          const cols = await apiFetch<{ collections: CollectionItem[] }>('/api/marketplace/collections');
          setCollections(cols.collections);
        }
      }
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [tab, search, category, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleBookmark = async (id: string) => {
    try {
      const res = await apiFetch<{ bookmarked: boolean }>(`/api/marketplace/resources/${id}/bookmark`, {
        method: 'POST',
        body: '{}',
      });
      setItems((prev) =>
        prev.map((it) => (it.id === id ? { ...it, isBookmarked: res.bookmarked } : it))
      );
      if (tab === 'saved' && !res.bookmarked) {
        setItems((prev) => prev.filter((it) => it.id !== id));
      }
    } catch (e) {
      pushToast({ type: 'error', title: 'Bookmark failed', subtitle: apiErrorMessage(e) });
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCollectionName.trim()) return;
    await apiFetch('/api/marketplace/collections', {
      method: 'POST',
      body: JSON.stringify({ name: newCollectionName.trim(), visibility: newCollectionVis }),
    });
    setNewCollectionName('');
    void load();
  };

  return (
    <div className="mx-auto w-full max-w-[1220px] space-y-5 px-4 pt-6 pb-16 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
            Marketplace
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Private team library of AI skills, prompts, apps, workflows, and permanent packages.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setPublishOpen(true)}
          className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)] shadow-sm transition-transform active:scale-[0.97]"
        >
          <Plus className="h-4 w-4" /> Publish resource
        </button>
      </header>

      <AnimatedSegmentedControl
        options={MP_TABS.map((t) => ({ value: t.id, label: t.label }))}
        value={tab}
        onChange={(v) => setTab(v as MarketplaceTab)}
        layoutGroupId="marketplace-tabs"
      />

      {tab === 'requests' ? (
        <RequestBoard
          onConverted={() =>
            pushToast({ type: 'task_created', title: 'Request converted to task' })
          }
        />
      ) : tab === 'updates' ? (
        loading ? (
          <div className="glass-primary rounded-[20px] p-8 text-center text-[13px] text-[var(--text-secondary)]">
            Checking for updates…
          </div>
        ) : updates.length === 0 ? (
          <div className="glass-primary rounded-[20px] p-12 text-center text-[13px] text-[var(--text-tertiary)]">
            Everything you have downloaded is up to date.
          </div>
        ) : (
          <div className="space-y-3">
            {updates.map((u) => (
              <div
                key={u.resourceId}
                className="glass-primary flex flex-wrap items-center justify-between gap-3 rounded-[20px] p-5"
              >
                <div>
                  <h3 className="text-[15px] font-semibold">{u.title}</h3>
                  <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                    Downloaded v{u.downloadedVersionLabel} → Latest{' '}
                    <strong>v{u.latestVersionLabel}</strong>
                  </p>
                  {u.releaseNotes && (
                    <p className="mt-1 text-[12.5px] text-[var(--text-tertiary)]">{u.releaseNotes}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => router.push(`/marketplace/${u.resourceId}`)}
                    className="h-9 rounded-[10px] border border-[var(--border-subtle)] px-3 text-[12.5px] font-medium"
                  >
                    Compare
                  </button>
                  <a
                    href={u.downloadAllUrl}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
                  >
                    <Download className="h-3.5 w-3.5" /> Download v{u.latestVersionLabel}
                  </a>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search skills, prompts, apps, tags…"
                className="h-9 w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] pl-9 pr-3 text-[13px] outline-none"
              />
            </div>
            <ThemedSelect
              value={category}
              onChange={setCategory}
              size="sm"
              options={[
                { value: 'all', label: 'All categories' },
                ...DEFAULT_MARKETPLACE_CATEGORIES.map((c) => ({ value: c.slug, label: c.label })),
              ]}
              ariaLabel="Filter by category"
              className="w-[175px]"
            />
            <ThemedSelect
              value={sort}
              onChange={setSort}
              size="sm"
              searchable={false}
              options={[
                { value: 'updated', label: 'Recently updated' },
                { value: 'newest', label: 'Recently published' },
                { value: 'frequent', label: 'Frequently used' },
                { value: 'title', label: 'Alphabetical' },
              ]}
              ariaLabel="Sort resources"
              className="w-[170px]"
            />
          </div>

          {tab === 'saved' && (
            <div className="glass-primary space-y-3 rounded-[20px] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold">Collections</h2>
                <form onSubmit={handleCreateCollection} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newCollectionName}
                    onChange={(e) => setNewCollectionName(e.target.value)}
                    placeholder="New collection…"
                    className="h-8 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12.5px] outline-none"
                  />
                  <ThemedSelect
                    value={newCollectionVis}
                    onChange={(val) => setNewCollectionVis(val as 'private' | 'team')}
                    size="sm"
                    searchable={false}
                    options={[
                      { value: 'private', label: 'Private' },
                      { value: 'team', label: 'Team' },
                    ]}
                    ariaLabel="Collection visibility"
                    className="w-[105px]"
                  />
                  <button
                    type="submit"
                    className="inline-flex h-8 items-center gap-1 rounded-[9px] bg-[var(--action-primary)] px-2.5 text-[12px] font-medium text-[var(--action-primary-fg)]"
                  >
                    <FolderPlus className="h-3.5 w-3.5" /> Create
                  </button>
                </form>
              </div>
              {collections.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {collections.map((c) => (
                    <span
                      key={c.id}
                      className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-1 text-[12px]"
                    >
                      {c.name} ({c.resources.length}) · {c.visibility}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {loading ? (
            <div className="glass-primary rounded-[22px] p-8 text-center text-[13px] text-[var(--text-secondary)]">
              Loading resources…
            </div>
          ) : error ? (
            <div className="glass-primary flex items-center justify-between rounded-[22px] p-6 text-[13px]">
              <span className="text-[var(--status-overdue)]">{error}</span>
              <button
                type="button"
                onClick={load}
                className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] px-3 py-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Retry
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="glass-primary rounded-[22px] p-12 text-center">
              <p className="text-[14px] font-medium text-[var(--text-primary)]">No resources found</p>
              <p className="mt-1 text-[12.5px] text-[var(--text-tertiary)]">
                Publish your first AI skill, prompt template, script, or tool for the team.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <ResourceCard
                  key={item.id}
                  item={item}
                  onOpen={(id) => router.push(`/marketplace/${id}`)}
                  onToggleBookmark={(id) => void handleToggleBookmark(id)}
                  onCopyPrompt={(it) => router.push(`/marketplace/${it.id}?tab=prompt`)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <PublishResourceWizard
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        onPublished={(id) => {
          pushToast({ type: 'marketplace_published', title: 'Resource published' });
          router.push(`/marketplace/${id}`);
        }}
      />
    </div>
  );
}
