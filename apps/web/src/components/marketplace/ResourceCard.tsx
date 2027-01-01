'use client';

import React from 'react';
import {
  Bookmark,
  BookOpen,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  Globe,
  MessageSquareCode,
  Package,
  Sparkles,
} from 'lucide-react';
import { getPrimaryActionForResourceType, isSafeHttpUrl } from '@tracker/shared';

export interface MarketplaceResourceCardItem {
  id: string;
  slug: string;
  title: string;
  shortDescription: string;
  categorySlug: string;
  resourceType: string;
  creatorName: string;
  creatorInitials: string;
  status: string;
  iconValue: string | null;
  coverUrl: string | null;
  externalUrl: string | null;
  repoUrl: string | null;
  durationLabel: string | null;
  tags: string[];
  compatibilityTags: string[];
  platforms: string[];
  promptPreview: string | null;
  currentVersionId: string | null;
  currentVersionLabel: string | null;
  isBookmarked: boolean;
  hasUpdate: boolean;
  updatedAt: string;
}

interface ResourceCardProps {
  item: MarketplaceResourceCardItem;
  onOpen: (id: string) => void;
  onToggleBookmark: (id: string) => void;
  onCopyPrompt?: (item: MarketplaceResourceCardItem) => void;
}

function getDomain(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function TypeIcon({ type }: { type: string }) {
  switch (type) {
    case 'prompt':
      return <MessageSquareCode className="h-4 w-4" />;
    case 'skill':
      return <Sparkles className="h-4 w-4" />;
    case 'website':
      return <Globe className="h-4 w-4" />;
    case 'tutorial':
      return <BookOpen className="h-4 w-4" />;
    case 'repository':
      return <GitBranch className="h-4 w-4" />;
    default:
      return <Package className="h-4 w-4" />;
  }
}

export function ResourceCard({ item, onOpen, onToggleBookmark, onCopyPrompt }: ResourceCardProps) {
  const primary = getPrimaryActionForResourceType(item.resourceType);
  const domain = getDomain(item.externalUrl);

  const handlePrimary = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (primary.action === 'copy_prompt' && onCopyPrompt) {
      onCopyPrompt(item);
      return;
    }
    if ((primary.action === 'open_website' || primary.action === 'open_repo') && isSafeHttpUrl(item.externalUrl || item.repoUrl)) {
      window.open((item.externalUrl || item.repoUrl)!, '_blank', 'noopener,noreferrer');
      return;
    }
    if (primary.action === 'download' && item.currentVersionId) {
      window.location.href = `/api/marketplace/resources/${item.id}/versions/${item.currentVersionId}/download-all`;
      return;
    }
    onOpen(item.id);
  };

  return (
    <article
      onClick={() => onOpen(item.id)}
      className="glass-primary group flex cursor-pointer flex-col justify-between rounded-[22px] p-5 transition-all hover:translate-y-[-2px]"
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-primary)]">
              <TypeIcon type={item.resourceType} />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                {item.title}
              </h3>
              <p className="text-[11.5px] text-[var(--text-tertiary)]">
                {item.categorySlug.replace(/_/g, ' ')}
                {item.currentVersionLabel ? ` · v${item.currentVersionLabel}` : ''}
                {item.durationLabel && item.resourceType === 'tutorial' ? ` · ${item.durationLabel}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleBookmark(item.id);
            }}
            aria-label={item.isBookmarked ? 'Remove bookmark' : 'Bookmark'}
            className={`shrink-0 rounded-[9px] p-1.5 transition-transform active:scale-90 ${
              item.isBookmarked
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-tertiary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Bookmark className={`h-4 w-4 ${item.isBookmarked ? 'fill-current' : ''}`} />
          </button>
        </div>

        {/* Category-specific body preview */}
        {item.resourceType === 'prompt' && item.promptPreview ? (
          <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/70 p-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--text-secondary)] line-clamp-3">
            {item.promptPreview}
          </div>
        ) : item.resourceType === 'website' && domain ? (
          <div className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 px-2.5 py-1 text-[12px] text-[var(--text-secondary)]">
            <Globe className="h-3.5 w-3.5" /> {domain}
          </div>
        ) : (
          <p className="line-clamp-2 text-[13px] leading-snug text-[var(--text-secondary)]">
            {item.shortDescription || 'No description provided.'}
          </p>
        )}

        {(item.compatibilityTags.length > 0 || item.platforms.length > 0) && (
          <div className="flex flex-wrap gap-1.5">
            {[...item.compatibilityTags, ...item.platforms].slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
        <div className="flex min-w-0 items-center gap-2 text-[12px] text-[var(--text-tertiary)]">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[10.5px] font-semibold text-[var(--text-primary)]">
            {item.creatorInitials}
          </span>
          <span className="truncate">{item.creatorName}</span>
          {item.hasUpdate && (
            <span className="shrink-0 rounded-full bg-[var(--status-approval)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-approval)]">
              Update
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={handlePrimary}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)] transition-transform active:scale-95"
        >
          {primary.action === 'copy_prompt' && <Copy className="h-3.5 w-3.5" />}
          {primary.action === 'download' && <Download className="h-3.5 w-3.5" />}
          {(primary.action === 'open_website' || primary.action === 'open_repo') && <ExternalLink className="h-3.5 w-3.5" />}
          <span>{primary.label}</span>
        </button>
      </div>
    </article>
  );
}
