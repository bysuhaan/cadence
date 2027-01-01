'use client';

import React from 'react';
import { MyTasksWorkspace } from '@/components/workspace/MyTasksWorkspace';

export default function TasksPage() {
  return <MyTasksWorkspace initialTab="all" />;
}
