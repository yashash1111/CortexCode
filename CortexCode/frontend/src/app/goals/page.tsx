'use client';

import { WorkspaceModuleShell } from '@/features/workspace/WorkspaceModuleShell';
import GoalTracker from '@/features/workspace/GoalTracker';

export default function GoalsPage() {
  return (
    <WorkspaceModuleShell title="Goal Roadmap" subtitle="Track milestones, coding sprints, and learning targets">
      <GoalTracker />
    </WorkspaceModuleShell>
  );
}
