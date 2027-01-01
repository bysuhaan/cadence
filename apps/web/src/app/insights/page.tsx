'use client';

import React, { useEffect, useState } from 'react';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { AnimatedSegmentedControl } from '@/components/motion/AnimatedSegmentedControl';
import { LeaderboardView } from '@/components/insights/LeaderboardView';
import { TeamMomentumCard } from '@/components/insights/TeamMomentumCard';
import { TimeDebtPanel } from '@/components/planning/TimeDebtPanel';
import {
  EndOfDayReceipt,
  type DailyReceiptData,
} from '@/components/analytics/EndOfDayReceipt';
import { ActivityView } from '@/components/analytics/ActivityView';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { LoadingBoundary } from '@/components/skeletons/LoadingBoundary';
import { InsightsSkeleton } from '@/components/skeletons/PageSkeletons';

type InsightsTab = 'standing' | 'activity' | 'debt' | 'receipt';

export default function InsightsPage() {
  const [tab, setTab] = useState<InsightsTab>('standing');
  const {
    currentUserName,
    backendSyncStatus,
    leaderboard,
    weeklySummary,
    momentum,
    debt,
    receipt,
    setReceipt,
    domainStates,
    refreshInsights,
    pushToast,
    prefetchRouteData,
  } = useWorkspace();

  useEffect(() => {
    if (backendSyncStatus === 'live') {
      prefetchRouteData('/insights');
    }
  }, [backendSyncStatus, prefetchRouteData]);

  return (
    <LoadingBoundary
      isLoading={domainStates.insights.status === 'loading'}
      hasData={domainStates.insights.hasLoadedOnce}
      error={domainStates.insights.error}
      onRetry={() => void refreshInsights({ force: true })}
      skeleton={({ paused }) => <InsightsSkeleton paused={paused} />}
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[32px] font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
          Leaderboard
        </h1>

        <AnimatedSegmentedControl
          layoutGroupId="insights-tabs"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'standing', label: 'Team & Standings' },
            { value: 'activity', label: 'Activity' },
            { value: 'debt', label: 'Time Debt' },
            { value: 'receipt', label: 'Daily Receipt' },
          ]}
        />
      </div>

      {tab === 'standing' && (
        <div className="space-y-8">
          <TeamMomentumCard data={momentum} />
          <LeaderboardView entries={leaderboard} weeklySummary={weeklySummary} />
        </div>
      )}

      {tab === 'activity' && (
        <ActivityView
          onOpenReceiptDate={async (dateStr) => {
            try {
              const res = await apiFetch<{ receipt: DailyReceiptData }>('/api/receipts/daily?date=' + encodeURIComponent(dateStr));
              setReceipt(res.receipt);
              setTab('receipt');
            } catch (error) {
              pushToast({ type: 'error', title: apiErrorMessage(error) });
            }
          }}
        />
      )}

      {tab === 'debt' && <TimeDebtPanel debt={debt} />}

      {tab === 'receipt' && (
        <EndOfDayReceipt
          receipt={receipt}
          userName={currentUserName}
          onShareWithTeam={async () => {
            const { savedReceipt } = await apiFetch<{ savedReceipt: { payloadJson: DailyReceiptData } }>('/api/receipts/daily/generate', {
              method: 'POST',
              body: JSON.stringify({ date: receipt.date, sharedWithTeam: true }),
            });
            setReceipt(savedReceipt.payloadJson);
          }}
        />
      )}
    </LoadingBoundary>
  );
}
