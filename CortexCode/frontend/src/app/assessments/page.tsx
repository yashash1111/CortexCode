'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import AssessmentHub from '@/features/assessments/AssessmentHub';

export default function AssessmentsPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] text-neutral-300 flex items-center justify-center gap-2 text-sm font-mono">
        <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
        <span>Loading Assessments...</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0a0a0a] flex flex-col">
      <div className="h-12 px-4 sm:px-6 border-b border-[#1f1f1f] bg-[#111111] flex items-center justify-between">
        <Link
          href="/workspace"
          className="inline-flex items-center gap-1.5 text-xs font-mono text-neutral-400 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Workspace</span>
        </Link>
        <span className="text-[11px] font-mono text-neutral-500 truncate max-w-[200px]">
          {user.email}
        </span>
      </div>
      <div className="flex-1">
        <AssessmentHub />
      </div>
    </div>
  );
}
