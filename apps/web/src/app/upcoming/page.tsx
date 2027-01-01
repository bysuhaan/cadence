'use client';

import React from 'react';
import { MyTasksWorkspace } from '@/components/workspace/MyTasksWorkspace';

export default function UpcomingPage() {
  return <MyTasksWorkspace initialTab="upcoming" />;
}
