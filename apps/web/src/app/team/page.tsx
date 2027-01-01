'use client';

import React, { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AnimatedSegmentedControl } from '@/components/motion/AnimatedSegmentedControl';
import { AccountabilityBoardWorkspace } from '@/components/board/AccountabilityBoardWorkspace';
import { TeamUpdatesFeed } from '@/components/collaboration/TeamUpdatesFeed';
import { PinnedAnnouncementBanner } from '@/components/collaboration/PinnedAnnouncementBanner';
import { ProjectCollaborationWorkspace } from '@/components/projects/ProjectCollaborationWorkspace';

type TeamTab = 'board' | 'projects' | 'updates' | 'pinned';

function TeamPageInner() {
  const searchParams = useSearchParams();
  const initialParam = searchParams.get('tab');
  const initial: TeamTab =
    initialParam === 'projects' || initialParam === 'updates' || initialParam === 'pinned'
      ? initialParam
      : 'board';
  const [tab, setTab] = useState<TeamTab>(initial);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Team</h1>
          <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
            Shared accountability board, collaborative projects, updates, and pinned announcements.
          </p>
        </div>

        <AnimatedSegmentedControl
          layoutGroupId="team-workspace-tabs"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'board', label: 'Live board' },
            { value: 'projects', label: 'Projects' },
            { value: 'updates', label: 'Updates' },
            { value: 'pinned', label: 'Pinned' },
          ]}
        />
      </div>

      {tab === 'board' && (
        <div className="space-y-5">
          <PinnedAnnouncementBanner compact />
          <AccountabilityBoardWorkspace mode="live" embedded />
        </div>
      )}

      {tab === 'projects' && <ProjectCollaborationWorkspace />}

      {tab === 'updates' && <TeamUpdatesFeed />}

      {tab === 'pinned' && <PinnedAnnouncementBanner showAllMode />}
    </div>
  );
}

export default function TeamPage() {
  return (
    <Suspense
      fallback={
        <div className="glass-primary p-10 text-center text-[13.5px] text-[var(--text-tertiary)]">
          Loading team workspace…
        </div>
      }
    >
      <TeamPageInner />
    </Suspense>
  );
}
