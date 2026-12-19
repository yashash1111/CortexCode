'use client';

import { WorkspaceModuleShell } from '@/features/workspace/WorkspaceModuleShell';
import MockInterviewHub from '@/features/mock-interviews/MockInterviewHub';

export default function MockInterviewPage() {
  return (
    <WorkspaceModuleShell title="AI Mock Interview" subtitle="Real-time technical, coding, HR, and behavioral interview practice">
      <MockInterviewHub />
    </WorkspaceModuleShell>
  );
}
