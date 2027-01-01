'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, Circle, X } from 'lucide-react';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';

export function SetupAssistantCard() {
  const { currentUserId, members, connectionMode } = useWorkspace();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed || connectionMode !== 'live' || !currentUserId) return null;
  const me = members.find((m) => m.id === currentUserId);
  const tracking = me?.trackingStatus;
  if (!tracking) return null;

  const desktopOk = tracking.desktop.state === 'connected';
  const extOk = tracking.extension.state === 'connected';
  if (desktopOk && extOk) return null; // Auto-removes once both are connected!

  const count = (desktopOk ? 1 : 0) + (extOk ? 1 : 0);

  return (
    <section className="surface-l2 flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h2 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
            Finish setting up Cadence
          </h2>
          <span className="tabular-nums rounded-full bg-[var(--status-approval-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-approval)]">
            {count} of 2 companions connected
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1">
            <Check className="h-3.5 w-3.5 text-[var(--status-completed)]" />
            <span>Account created</span>
          </span>
          <span className="inline-flex items-center gap-1">
            {desktopOk ? (
              <Check className="h-3.5 w-3.5 text-[var(--status-completed)]" />
            ) : (
              <Circle className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
            )}
            <span>Windows Focus Island</span>
          </span>
          <span className="inline-flex items-center gap-1">
            {extOk ? (
              <Check className="h-3.5 w-3.5 text-[var(--status-completed)]" />
            ) : (
              <Circle className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
            )}
            <span>Chromium extension</span>
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Link
          href={`/onboarding?step=${!desktopOk ? 'desktop' : 'extension'}`}
          className="inline-flex h-8 items-center rounded-[9px] bg-[var(--action-primary)] px-3.5 text-[12px] font-semibold text-[var(--action-primary-fg)]"
        >
          Continue setup
        </Link>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss setup reminder temporarily"
          className="flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
}
