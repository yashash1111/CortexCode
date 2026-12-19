'use client';

import { WorkspaceModuleShell } from '@/features/workspace/WorkspaceModuleShell';
import MultiAgentView from '@/features/workspace/MultiAgentView';

export default function MultiAgentPage() {
  return (
    <WorkspaceModuleShell title="Multi-Agent Studio" subtitle="Parallel specialized AI agents for architecture, review, and debugging">
      <MultiAgentView />
    </WorkspaceModuleShell>
  );
}
