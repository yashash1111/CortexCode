import { apiClient } from '@/lib/apiClient';
import type {
  ResumeAnalysisRecord,
  ResumeJobMatchItem,
} from './resume.types';

function extractErr(err: unknown, fallback: string): Error {
  const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
  const msg = apiErr?.response?.data?.error?.message || apiErr?.message || fallback;
  return new Error(msg);
}

export async function listSavedResumeAnalyses(): Promise<ResumeAnalysisRecord[]> {
  try {
    const res = await apiClient.get('/api/resume-analyzer/analyses', { timeout: 45000 });
    return Array.isArray(res.data?.data) ? res.data.data : [];
  } catch (err) {
    throw extractErr(err, 'Failed to load saved resume analyses.');
  }
}

export async function getResumeAnalysisById(
  id: string,
  signal?: AbortSignal
): Promise<ResumeAnalysisRecord> {
  try {
    const res = await apiClient.get(`/api/resume-analyzer/analyses/${id}`, {
      timeout: 45000,
      signal,
    });
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to load resume analysis.');
  }
}

export async function deleteSavedResumeAnalysis(id: string): Promise<void> {
  try {
    await apiClient.delete(`/api/resume-analyzer/analyses/${id}`);
  } catch (err) {
    throw extractErr(err, 'Failed to delete resume analysis.');
  }
}

export async function refreshLiveJobsForAnalysis(id: string): Promise<{
  jobMatches: ResumeJobMatchItem[];
  sourcesQueried?: Array<{ name: string; count: number }>;
}> {
  try {
    const res = await apiClient.post(`/api/resume-analyzer/analyses/${id}/refresh-jobs`, {}, { timeout: 60000 });
    const data = res.data?.data;
    return {
      jobMatches: Array.isArray(data?.jobMatches) ? data.jobMatches : Array.isArray(data) ? data : [],
      sourcesQueried: data?.sourcesQueried,
    };
  } catch (err) {
    throw extractErr(err, 'Failed to refresh live job matches.');
  }
}

export async function uploadAndAnalyzeResume(
  file: File,
  onStage?: (stage: { progress: number; label: string; status?: string }) => void,
  signal?: AbortSignal
): Promise<ResumeAnalysisRecord> {
  onStage?.({ progress: 5, label: 'Uploading PDF to secure analysis pipeline...', status: 'queued' });

  const formData = new FormData();
  formData.append('resume', file);

  let analysisId: string;
  try {
    const uploadRes = await apiClient.post('/api/resume-analyzer/upload', formData, {
      timeout: 60000,
      signal,
    });
    const created = uploadRes.data?.data?.analysis;
    if (!created?.id) {
      throw new Error('Server did not return a resume analysis ID.');
    }
    analysisId = created.id;
    onStage?.({
      progress: created.progress ?? 10,
      label: created.stageDetail || 'Queued for PDF extraction and AI analysis...',
      status: created.status,
    });
  } catch (err) {
    throw extractErr(err, 'Failed to upload resume PDF.');
  }

  // Poll real database processing progress until completed or failed
  const maxPolls = 90;
  for (let i = 0; i < maxPolls; i++) {
    if (signal?.aborted) {
      throw new Error('Analysis cancelled.');
    }
    await new Promise((r) => setTimeout(r, 1200));
    if (signal?.aborted) {
      throw new Error('Analysis cancelled.');
    }

    let latest: (ResumeAnalysisRecord & { stageDetail?: string; errorMessage?: string }) | null = null;
    try {
      latest = (await getResumeAnalysisById(analysisId, signal)) as ResumeAnalysisRecord & {
        stageDetail?: string;
        errorMessage?: string;
      };
    } catch (pollErr: unknown) {
      if (signal?.aborted) {
        throw new Error('Analysis cancelled.');
      }
      // Tolerate transient poll timeouts/502s while backend worker continues processing
      if (i < maxPolls - 1) {
        continue;
      }
      throw pollErr;
    }

    onStage?.({
      progress: latest.progress ?? Math.min(95, 15 + i * 3),
      label: latest.stageDetail || `Processing (${latest.status})...`,
      status: latest.status,
    });

    if (latest.status === 'completed') {
      return latest;
    }
    if (latest.status === 'failed') {
      throw new Error(latest.errorMessage || 'Resume analysis failed during processing.');
    }
  }

  throw new Error('Resume analysis timed out. You can check its status in Saved History shortly.');
}
