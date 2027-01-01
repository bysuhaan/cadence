'use client';

import { apiErrorMessage } from '@/lib/api';
import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Download, Flame, Printer, Share2 } from 'lucide-react';
import type { FocusStatus, LandscapeTheme, TimeDebtSummary } from '@tracker/shared';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { LivingLandscape } from '@/components/landscape/LivingLandscape';
import { formatCompactDuration } from '@/lib/time';
import { MOTION_EASING } from '@/styles/motion';

export interface DailyReceiptData {
  date: string;
  userId: string;
  commitmentsDelivered: number;
  commitmentsTotal: number;
  awaitingVerificationCount: number;
  carriedForwardCount: number;
  totalTrackedSessionSeconds: number;
  productiveSeconds: number;
  neutralSeconds: number;
  distractedSeconds: number;
  idleSeconds: number;
  unverifiedSeconds: number;
  trackingCoveragePct: number;
  focusStatus: FocusStatus;
  focusPct: number | null;
  strictFocusPct?: number | null;
  slipsCount: number;
  blockedSeconds: number;
  timeDebt: TimeDebtSummary;
  estimationAccuracyPct: number;
  reliabilityScore: number;
  activeStreakDays: number;
  longestFocusSessionSeconds: number;
  strongestFocusHourUtc: number | null;
  observations: string[];
}

interface EndOfDayReceiptProps {
  receipt: DailyReceiptData;
  userName: string;
  landscapeTheme?: LandscapeTheme;
  onShareWithTeam?: () => Promise<void>;
}

export function EndOfDayReceipt({
  receipt,
  userName,
  landscapeTheme = 'sage_hills',
  onShareWithTeam,
}: EndOfDayReceiptProps) {
  const [shareState, setShareState] = useState<{ pending: boolean; text: string; error: boolean }>({ pending: false, text: '', error: false });
  async function shareReceipt() {
    if (!onShareWithTeam || shareState.pending) return;
    setShareState({ pending: true, text: '', error: false });
    try {
      await onShareWithTeam();
      setShareState({ pending: false, text: 'Receipt shared', error: false });
    } catch (error) {
      setShareState({ pending: false, text: apiErrorMessage(error), error: true });
    }
  }

  const cardRef = useRef<HTMLDivElement | null>(null);

  const exportPng = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#F7F7F5';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#E5E6E1';
    ctx.lineWidth = 2;
    ctx.fillRect(48, 48, 864, 544);
    ctx.strokeRect(48, 48, 864, 544);

    ctx.fillStyle = '#686B65';
    ctx.font = '600 16px sans-serif';
    ctx.fillText(`CADENCE END-OF-DAY RECEIPT · ${receipt.date}`, 88, 108);

    ctx.fillStyle = '#191A18';
    ctx.font = '600 34px sans-serif';
    ctx.fillText(`${userName} — Score ${receipt.reliabilityScore}`, 88, 156);

    const focusText =
      receipt.focusPct !== null
        ? `${receipt.focusPct}% focus (${receipt.trackingCoveragePct}% coverage)`
        : receipt.focusStatus === 'insufficient_data'
          ? `Insufficient data (${receipt.trackingCoveragePct}% coverage)`
          : 'Unverified';
    const lines = [
      `Commitments delivered: ${receipt.commitmentsDelivered}/${receipt.commitmentsTotal}`,
      `Verified productive: ${formatCompactDuration(receipt.productiveSeconds)} · ${focusText}`,
      `Neutral: ${formatCompactDuration(receipt.neutralSeconds)} · Unverified: ${formatCompactDuration(receipt.unverifiedSeconds)}`,
      `Distracted: ${formatCompactDuration(receipt.distractedSeconds)} · Idle: ${formatCompactDuration(receipt.idleSeconds)}`,
      `Estimation accuracy: ${receipt.estimationAccuracyPct}% · Active streak: ${receipt.activeStreakDays}d`,
      `Slips: ${receipt.slipsCount} · Deadline debt: ${receipt.timeDebt.deadlineDebtMinutes}m`,
    ];
    ctx.font = '400 20px sans-serif';
    lines.forEach((line, i) => {
      ctx.fillText(line, 88, 224 + i * 42);
    });

    ctx.fillStyle = '#686B65';
    ctx.font = '600 16px sans-serif';
    ctx.fillText('OBSERVATIONS', 88, 456);
    ctx.fillStyle = '#191A18';
    ctx.font = '400 17px sans-serif';
    receipt.observations.forEach((obs, i) => {
      ctx.fillText(`• ${obs}`, 88, 490 + i * 30);
    });

    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `cadence-receipt-${receipt.date}.png`;
    a.click();
  };

  const exportPdf = () => {
    window.print();
  };

  const deliveredPct =
    receipt.commitmentsTotal > 0
      ? Math.round((receipt.commitmentsDelivered / receipt.commitmentsTotal) * 100)
      : 0;
  const focusValueDisplay =
    receipt.focusPct !== null
      ? `${receipt.focusPct}%`
      : receipt.focusStatus === 'insufficient_data'
        ? 'Insufficient'
        : 'Unverified';

  return (
    <section
      ref={cardRef}
      className="glass-primary overflow-hidden"
    >
      {/* Header + Personal Landscape Horizon */}
      <div className="relative border-b px-6 py-6">
        <LivingLandscape
          theme={landscapeTheme}
          workState={
            receipt.commitmentsDelivered >= receipt.commitmentsTotal &&
            receipt.commitmentsTotal > 0
              ? 'all_completed'
              : 'completed'
          }
          className="absolute inset-0 opacity-25"
        />
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
              End-of-day receipt · {receipt.date}
            </p>
            <h2 className="mt-1 text-[26px] font-semibold tracking-[-0.02em]">
              {userName}&apos;s daily ledger
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={exportPng}
              className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 text-[12.5px] font-medium hover:bg-[var(--surface-secondary)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export PNG</span>
            </button>
            <button
              type="button"
              onClick={exportPdf}
              className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 text-[12.5px] font-medium hover:bg-[var(--surface-secondary)]"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Export PDF</span>
            </button>
            {onShareWithTeam && (
              <button
                type="button"
                disabled={shareState.pending}
                onClick={() => void shareReceipt()}
                className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>{shareState.pending ? 'Sharing…' : 'Share with team'}</span>
              </button>
            )}
            {shareState.text && <span role={shareState.error ? 'alert' : 'status'} className="text-xs">{shareState.text}</span>}
          </div>
        </div>
      </div>

      {/* Staggered Metrics Grid */}
      <div className="grid grid-cols-2 gap-4 p-6 sm:grid-cols-4">
        {[
          {
            label: 'Delivered',
            val: `${receipt.commitmentsDelivered}/${receipt.commitmentsTotal}`,
            sub: `${deliveredPct}% fulfilled`,
          },
          {
            label: 'Focus score',
            val: focusValueDisplay,
            sub: `${receipt.trackingCoveragePct}% coverage · ${formatCompactDuration(receipt.productiveSeconds)} productive`,
          },
          {
            label: 'Reliability',
            val: String(receipt.reliabilityScore),
            sub: `${receipt.estimationAccuracyPct}% est. accuracy`,
          },
          {
            label: 'Active streak',
            val: `${receipt.activeStreakDays}d`,
            sub: `${receipt.slipsCount} slips today`,
          },
        ].map((m, idx) => (
          <div
            key={m.label}
            className="rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-4"
          >
            <p className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
              {m.label}
            </p>
            <div className="mt-1.5 text-[26px] font-semibold text-[var(--text-primary)]">
              <OdometerNumber value={m.val} />
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{m.sub}</p>
          </div>
        ))}
      </div>

      {/* Secondary Metrics + Deterministic Observations */}
      <div className="grid grid-cols-1 gap-6 border-t px-6 py-5 sm:grid-cols-2">
        <div className="space-y-2 text-[13px]">
          <p className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
            Session &amp; debt detail
          </p>
          <div className="grid grid-cols-2 gap-y-1.5 tabular-nums text-[var(--text-secondary)]">
            <span>Total session duration</span>
            <span className="text-right font-medium text-[var(--text-primary)]">
              {formatCompactDuration(receipt.totalTrackedSessionSeconds)} ({receipt.trackingCoveragePct}% cov.)
            </span>
            <span>Productive / Neutral</span>
            <span className="text-right font-medium text-[var(--text-primary)]">
              {formatCompactDuration(receipt.productiveSeconds)} /{' '}
              {formatCompactDuration(receipt.neutralSeconds)}
            </span>
            <span>Distracted / Idle</span>
            <span className="text-right font-medium text-[var(--text-primary)]">
              {formatCompactDuration(receipt.distractedSeconds)} /{' '}
              {formatCompactDuration(receipt.idleSeconds)}
            </span>
            <span>Unverified duration</span>
            <span className="text-right font-medium text-[var(--status-approval)]">
              {formatCompactDuration(receipt.unverifiedSeconds)}
            </span>
            <span>Awaiting / Carried</span>
            <span className="text-right font-medium text-[var(--text-primary)]">
              {receipt.awaitingVerificationCount} / {receipt.carriedForwardCount}
            </span>
            <span>Blocked time</span>
            <span className="text-right font-medium text-[var(--text-primary)]">
              {formatCompactDuration(receipt.blockedSeconds)}
            </span>
            <span>Longest deep stretch</span>
            <span className="text-right font-medium text-[var(--text-primary)]">
              {formatCompactDuration(receipt.longestFocusSessionSeconds)}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <p className="inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
            <Flame className="h-3.5 w-3.5 text-[var(--status-approval)]" />
            <span>Key observations</span>
          </p>
          <ul className="space-y-1.5 text-[13.5px] text-[var(--text-secondary)]">
            {receipt.observations.length === 0 ? (
              <li>Complete and log sessions today to unlock deterministic insights.</li>
            ) : (
              receipt.observations.map((obs, i) => (
                <li key={i} className="leading-snug">
                  • {obs}
                </li>
              ))
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}
