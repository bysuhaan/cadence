'use client';

import React, { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { FileHubWorkspace, type FileHubTab } from '@/components/files/FileHubWorkspace';

function FilesContent() {
  const params = useSearchParams();
  const raw = params.get('tab');
  const valid: FileHubTab[] = ['all', 'received', 'sent', 'reports', 'expiring', 'storage'];
  const initialTab: FileHubTab = raw && valid.includes(raw as FileHubTab) ? (raw as FileHubTab) : 'all';
  return <FileHubWorkspace initialTab={initialTab} />;
}

export default function FilesPage() {
  return (
    <Suspense fallback={null}>
      <FilesContent />
    </Suspense>
  );
}
