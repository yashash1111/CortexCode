'use client';

import { WorkspaceModuleShell } from '@/features/workspace/WorkspaceModuleShell';
import ResumeAnalyzerView from '@/features/resume-analyzer/ResumeAnalyzerView';

export default function ResumeAnalyzerPage() {
  return (
    <WorkspaceModuleShell title="AI Resume Analyzer & India Jobs" subtitle="ATS scoring, skill gap analysis, and India-first career opportunities">
      <ResumeAnalyzerView />
    </WorkspaceModuleShell>
  );
}
