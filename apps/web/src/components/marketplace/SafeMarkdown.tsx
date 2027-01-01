'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isSafeHttpUrl } from '@tracker/shared';

interface SafeMarkdownProps {
  content: string | null | undefined;
  className?: string;
}

/**
 * Strictly safe Markdown renderer:
 * - skipHtml enabled (never parses raw HTML)
 * - No dangerouslySetInnerHTML anywhere
 * - Strict URL protocol validation (https:, http:, mailto:)
 * - External links open safely in a new tab with rel="noopener noreferrer"
 */
export function SafeMarkdown({ content, className = '' }: SafeMarkdownProps) {
  if (!content || !content.trim()) return null;

  return (
    <div className={`prose-cadence text-[13.5px] leading-relaxed text-[var(--text-primary)] ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url) => (isSafeHttpUrl(url) ? url : '')}
        components={{
          h1: ({ children }) => (
            <h1 className="mb-2 mt-4 text-[18px] font-semibold tracking-[-0.02em] first:mt-0">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="mb-1.5 mt-4 text-[15.5px] font-semibold tracking-[-0.015em] first:mt-0">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="mb-1 mt-3 text-[14px] font-semibold first:mt-0">{children}</h3>
          ),
          p: ({ children }) => <p className="mb-2.5 last:mb-0 text-[var(--text-secondary)]">{children}</p>,
          ul: ({ children }) => <ul className="mb-2.5 ml-5 list-disc space-y-1 text-[var(--text-secondary)]">{children}</ul>,
          ol: ({ children }) => <ol className="mb-2.5 ml-5 list-decimal space-y-1 text-[var(--text-secondary)]">{children}</ol>,
          a: ({ href, children }) =>
            href && isSafeHttpUrl(href) ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-[var(--border-subtle)] underline-offset-2 text-[var(--text-primary)] hover:decoration-[var(--text-primary)]"
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          code: ({ className: codeClass, children }) => {
            const isBlock = Boolean(codeClass && codeClass.includes('language-'));
            if (isBlock) {
              return (
                <code className="block overflow-x-auto rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 font-mono text-[12px] text-[var(--text-primary)]">
                  {children}
                </code>
              );
            }
            return (
              <code className="rounded-[6px] bg-[var(--surface-secondary)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--text-primary)]">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <pre className="mb-3 overflow-x-auto">{children}</pre>,
          blockquote: ({ children }) => (
            <blockquote className="mb-2.5 border-l-2 border-[var(--border-subtle)] pl-3 italic text-[var(--text-secondary)]">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="mb-3 overflow-x-auto rounded-[10px] border border-[var(--border-subtle)]">
              <table className="w-full border-collapse text-left text-[12.5px]">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-1.5 font-medium">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-[var(--border-subtle)] px-3 py-1.5 last:border-b-0">{children}</td>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
