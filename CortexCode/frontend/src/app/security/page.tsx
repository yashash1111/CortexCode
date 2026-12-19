'use client';

import { WorkspaceModuleShell } from '@/features/workspace/WorkspaceModuleShell';
import SecuritySettingsView from '@/features/workspace/SecuritySettingsView';

export default function SecurityPage() {
  return (
    <WorkspaceModuleShell title="Security & Sessions" subtitle="Password hygiene, active sessions, and security event audit">
      <SecuritySettingsView />
    </WorkspaceModuleShell>
  );
}
