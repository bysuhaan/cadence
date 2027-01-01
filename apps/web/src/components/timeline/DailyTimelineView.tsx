'use client';

import React, { useState } from 'react';
import { Shield, ZoomIn, ZoomOut } from 'lucide-react';
import { formatCompactDuration } from '@/lib/time';
import { ThemedSelect } from '@/components/ui/ThemedSelect';

export interface TimelineEntryItem {
  id: string;
  kind: 'session' | 'break' | 'untracked' | 'blocker' | 'activity';
  startedAt: string;
  endedAt: string;
  label: string;
  taskId?: string;
  category?: string;
  appName?: string;
  domain?: string | null;
  isBackgroundAudio?: boolean;
}

export interface ActivitySegmentItem {
  id: string;
  sessionId: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  appName: string;
  domain: string | null;
  category: string;
  isIdle: boolean;
  isBackgroundAudio: boolean;
}

interface DailyTimelineViewProps {
  entries: TimelineEntryItem[];
  segments: ActivitySegmentItem[];
  privacyInfo?: {
    neverCollected: string[];
    storedFields: string[];
    peerVisibleSummary: string[];
  };
}

const KIND_COLOR: Record<string, string> = {
  session: 'var(--status-progress)',
  productive: 'var(--status-productive)',
  neutral: 'var(--status-progress)',
  distracting: 'var(--status-distracted)',
  idle: 'var(--status-idle)',
  unverified: 'var(--status-approval)',
  break: 'var(--border-hover)',
  blocker: 'var(--status-overdue)',
  untracked: 'var(--surface-secondary)',
};

export function DailyTimelineView({
  entries,
  segments,
  privacyInfo,
}: DailyTimelineViewProps) {
  const [zoom, setZoom] = useState<1 | 2 | 4>(1);
  const [filterApp, setFilterApp] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showPrivacy, setShowPrivacy] = useState(false);

  const uniqueApps = Array.from(new Set(segments.map((s) => s.appName))).slice(0, 12);
  const filteredSegments =
    filterApp === 'all' ? segments : segments.filter((s) => s.appName === filterApp);

  const selectedEntry = entries.find((e) => e.id === selectedId) ?? null;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold tracking-[-0.015em]">Daily activity timeline</h2>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Recorded only inside active task sessions. Time outside active tasks stays untracked—never labelled idle or distracted.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {uniqueApps.length > 0 && (
            <ThemedSelect
              ariaLabel="Filter by application"
              size="sm"
              value={filterApp}
              onChange={setFilterApp}
              className="min-w-[130px]"
              options={[
                { value: 'all', label: 'All apps' },
                ...uniqueApps.map((app) => ({ value: app, label: app })),
              ]}
            />
          )}

          <div className="inline-flex items-center rounded-[var(--radius-control)] border bg-[var(--surface-primary)] p-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => (z === 4 ? 2 : 1))}
              aria-label="Zoom out timeline"
              className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="tabular-nums px-1.5 text-[11.5px] font-medium">{zoom}×</span>
            <button
              type="button"
              onClick={() => setZoom((z) => (z === 1 ? 2 : 4))}
              aria-label="Zoom in timeline"
              className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowPrivacy((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <Shield className="h-3.5 w-3.5" />
            <span>What&apos;s collected</span>
          </button>
        </div>
      </div>

      {showPrivacy && (
        <div className="grid grid-cols-1 gap-4 rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-4 text-[12.5px] sm:grid-cols-2">
          <div>
            <p className="font-semibold text-[var(--text-primary)]">Never collected</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[var(--text-secondary)]">
              {(privacyInfo?.neverCollected ?? [
                'Keystrokes or keylogging',
                'Automatic screenshots',
                'Clipboard contents',
                'Passwords or sensitive URL query parameters',
              ]).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-semibold text-[var(--text-primary)]">Visible to teammates</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[var(--text-secondary)]">
              {(privacyInfo?.peerVisibleSummary ?? [
                'Focus Score % per active task',
                'Productive / Distracted / Idle totals',
                'App & domain summary during active tasks',
              ]).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Desktop Horizontal Zoomable Timeline */}
      <div className="glass-primary hidden overflow-x-auto p-5 md:block">
        <div style={{ minWidth: `${zoom * 100}%` }} className="space-y-3">
          {entries.length === 0 ? (
            <p className="py-6 text-center text-[13.5px] text-[var(--text-tertiary)]">
              No active task sessions recorded for this day yet.
            </p>
          ) : (
            <div className="flex h-11 items-stretch gap-1 rounded-[var(--radius-control)] bg-[var(--surface-secondary)] p-1">
              {entries.map((entry) => {
                const durMin = Math.max(
                  5,
                  Math.round(
                    (new Date(entry.endedAt).getTime() - new Date(entry.startedAt).getTime()) /
                      60_000
                  )
                );
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setSelectedId(entry.id)}
                    title={`${entry.label} (${durMin}m)`}
                    style={{
                      flexGrow: durMin,
                      backgroundColor: KIND_COLOR[entry.kind] ?? 'var(--status-progress)',
                      color: entry.kind === 'untracked' ? 'var(--text-secondary)' : '#ffffff',
                    }}
                    className="flex min-w-[44px] items-center justify-center truncate rounded-[6px] px-2 text-[11.5px] font-medium transition-opacity hover:opacity-90"
                  >
                    <span className="truncate">{entry.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {filteredSegments.length > 0 && (
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
              {filteredSegments.map((seg) => (
                <div
                  key={seg.id}
                  style={{
                    flexGrow: Math.max(1, seg.durationSec),
                    backgroundColor: KIND_COLOR[seg.category] ?? 'var(--status-progress)',
                  }}
                  title={`${seg.appName}${seg.domain ? ` (${seg.domain})` : ''}${seg.isBackgroundAudio ? ' [bg audio]' : ''} — ${formatCompactDuration(seg.durationSec)}`}
                />
              ))}
            </div>
          )}

          {selectedEntry && (
            <div className="rounded-[var(--radius-control)] border bg-[var(--surface-secondary)] px-4 py-2.5 text-[12.5px]">
              <strong>{selectedEntry.label}</strong> ·{' '}
              {new Date(selectedEntry.startedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              –{' '}
              {new Date(selectedEntry.endedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Vertical Chronology */}
      <div className="glass-primary divide-y divide-[var(--hairline)] overflow-hidden md:hidden">
        {entries.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13.5px] text-[var(--text-tertiary)]">
            No sessions recorded today.
          </p>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="flex items-center gap-3 px-4 py-3 text-[13px]">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: KIND_COLOR[entry.kind] ?? 'var(--status-progress)' }}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{entry.label}</p>
                <p className="tabular-nums text-[11.5px] text-[var(--text-secondary)]">
                  {new Date(entry.startedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  –{' '}
                  {new Date(entry.endedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
