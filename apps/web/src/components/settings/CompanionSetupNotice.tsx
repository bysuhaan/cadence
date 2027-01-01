'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Laptop, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface IntegritySummary {
  overallState: 'both_connected' | 'partial_tracking' | 'tracking_unavailable';
  partialDetail: 'desktop_only' | 'extension_only' | null;
}

export function CompanionSetupNotice({ enabled }: { enabled: boolean }) {
  const [integrity, setIntegrity] = useState<IntegritySummary | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    apiFetch<{ integrity?: IntegritySummary }>('/api/auth/devices')
      .then((res) => {
        if (active && res.integrity) setIntegrity(res.integrity);
      })
      .catch(() => {
        // stay quiet if offline/unauthenticated
      });
    return () => {
      active = false;
    };
  }, [enabled]);

  if (!enabled || dismissed || !integrity || integrity.overallState === 'both_connected') {
    return null;
  }

  const msg =
    integrity.overallState === 'partial_tracking'
      ? integrity.partialDetail === 'desktop_only'
        ? 'Chromium Extension is not connected — browser domains will show as unverified.'
        : 'Windows Focus Island is not connected — desktop apps & OS idle won’t be verified.'
      : 'Pair Windows Focus Island & the Chromium Extension to enable verified focus tracking.';

  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-4 py-2.5 text-[12.5px]">
      <div className="flex items-center gap-2 text-[var(--text-secondary)]">
        <Laptop className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
        <span>{msg}</span>
      </div>
      <div className="flex items-center gap-2">
        <Link
          href="/settings"
          className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:underline"
        >
          <span>Connected Devices</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss setup notice"
          className="rounded-md p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
