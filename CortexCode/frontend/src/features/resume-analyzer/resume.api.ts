import type {
  ResumeAnalysisRecord,
  ResumeJobMatchItem,
  ResumeParsedProfile,
} from './resume.types';

const STORAGE_KEY = 'cortexcode_resume_analyses_v1';

export function listSavedResumeAnalyses(): ResumeAnalysisRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveResumeAnalysis(record: ResumeAnalysisRecord): ResumeAnalysisRecord[] {
  const existing = listSavedResumeAnalyses().filter((r) => r.id !== record.id);
  const next = [record, ...existing].slice(0, 20);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota error
    }
  }
  return next;
}

export function deleteSavedResumeAnalysis(id: string): ResumeAnalysisRecord[] {
  const next = listSavedResumeAnalyses().filter((r) => r.id !== id);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota error
    }
  }
  return next;
}

export async function uploadAndAnalyzeResume(
  file: File,
  onStage?: (stage: { progress: number; label: string }) => void
): Promise<ResumeAnalysisRecord> {
  onStage?.({ progress: 15, label: 'Validating PDF & extracting text (with OCR fallback for scanned PDFs)...' });

  const formData = new FormData();
  formData.append('resume', file);

  const analyzeRes = await fetch('/api/resume-analyzer/analyze', {
    method: 'POST',
    body: formData,
  });

  const analyzeJson = await analyzeRes.json().catch(() => ({}));
  if (!analyzeRes.ok || !analyzeJson?.success || !analyzeJson?.data) {
    throw new Error(analyzeJson?.error?.message || `Resume analysis failed (HTTP ${analyzeRes.status})`);
  }

  onStage?.({ progress: 72, label: 'Fetching live job opportunities & computing resume match scores...' });

  const baseRecord = analyzeJson.data as Omit<ResumeAnalysisRecord, 'jobMatches'>;
  const jobsResult = await fetchLiveJobsForProfile(baseRecord.parsedProfile);

  onStage?.({ progress: 100, label: 'Analysis & live job matching complete!' });

  const fullRecord: ResumeAnalysisRecord = {
    ...baseRecord,
    jobMatches: jobsResult.jobMatches,
    sourcesQueried: jobsResult.sourcesQueried,
  };

  saveResumeAnalysis(fullRecord);
  return fullRecord;
}

export async function fetchLiveJobsForProfile(parsedProfile: ResumeParsedProfile): Promise<{
  jobMatches: ResumeJobMatchItem[];
  sourcesQueried: Array<{ name: string; count: number }>;
}> {
  const res = await fetch('/api/resume-analyzer/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parsedProfile }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.success || !json?.data) {
    throw new Error(json?.error?.message || `Live job fetch failed (HTTP ${res.status})`);
  }

  return json.data;
}
