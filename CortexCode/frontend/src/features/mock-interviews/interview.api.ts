import { apiClient } from '@/lib/apiClient';
import { getApiUrl } from '@/lib/apiConfig';
import type {
  CreateInterviewPayload,
  MockInterviewEvaluation,
  MockInterviewMessage,
  MockInterviewReportData,
  MockInterviewSession,
} from './interview.types';

function extractErr(err: unknown, fallback: string): Error {
  const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
  const msg = apiErr?.response?.data?.error?.message || apiErr?.message || fallback;
  return new Error(msg);
}

export async function listInterviewSessions(): Promise<MockInterviewSession[]> {
  try {
    const res = await apiClient.get('/api/mock-interviews/sessions');
    return Array.isArray(res.data?.data) ? res.data.data : [];
  } catch (err) {
    throw extractErr(err, 'Failed to load mock interview sessions.');
  }
}

export async function getInterviewSession(id: string): Promise<MockInterviewSession> {
  try {
    const res = await apiClient.get(`/api/mock-interviews/sessions/${id}`);
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to load interview session.');
  }
}

export async function deleteInterviewSession(id: string): Promise<void> {
  try {
    await apiClient.delete(`/api/mock-interviews/sessions/${id}`);
  } catch (err) {
    throw extractErr(err, 'Failed to delete interview session.');
  }
}

export async function createInterviewSession(payload: CreateInterviewPayload): Promise<MockInterviewSession> {
  try {
    const res = await apiClient.post('/api/mock-interviews/sessions', payload);
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to create interview session.');
  }
}

export async function startInterviewSession(id: string): Promise<MockInterviewSession> {
  try {
    const res = await apiClient.post(`/api/mock-interviews/sessions/${id}/start`, {}, { timeout: 60000 });
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to start interview session.');
  }
}

export async function pauseInterviewSession(id: string): Promise<MockInterviewSession> {
  try {
    const res = await apiClient.post(`/api/mock-interviews/sessions/${id}/pause`);
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to pause interview session.');
  }
}

export async function restartInterviewSession(id: string): Promise<MockInterviewSession> {
  try {
    const res = await apiClient.post(`/api/mock-interviews/sessions/${id}/restart`, {}, { timeout: 60000 });
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to restart interview session.');
  }
}

export async function resumeInterviewSession(id: string): Promise<MockInterviewSession> {
  try {
    const res = await apiClient.post(`/api/mock-interviews/sessions/${id}/resume`);
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to resume interview session.');
  }
}

export async function skipInterviewQuestion(id: string): Promise<{
  session: MockInterviewSession;
  message: MockInterviewMessage;
}> {
  try {
    const res = await apiClient.post(`/api/mock-interviews/sessions/${id}/skip`, {}, { timeout: 60000 });
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to skip question.');
  }
}

export async function advanceToNextQuestion(id: string): Promise<{
  session: MockInterviewSession;
  message?: MockInterviewMessage;
  completed: boolean;
}> {
  const session = await getInterviewSession(id);
  return {
    session,
    completed: session.status === 'completed',
  };
}

export async function submitAndEvaluateAnswer(
  sessionId: string,
  payload: { answer: string; code?: string; language?: string; action: 'answer' | 'clarification' }
): Promise<{
  session: MockInterviewSession;
  candidateMessage: MockInterviewMessage;
  message: MockInterviewMessage;
  isEvaluation: boolean;
  codeExecutionSummary?: string;
}> {
  try {
    const res = await apiClient.post(
      `/api/mock-interviews/sessions/${sessionId}/answer`,
      payload,
      { timeout: 60000 }
    );
    const data = res.data?.data;
    return {
      session: data.session,
      candidateMessage: data.candidateMessage,
      message: data.message,
      isEvaluation: payload.action === 'answer',
      codeExecutionSummary: data.codeExecutionSummary,
    };
  } catch (err) {
    throw extractErr(err, 'Failed to evaluate answer.');
  }
}

export interface StreamAnswerCallbacks {
  onActivity?: (stage: string, detail: string) => void;
  onToken?: (chunk: string) => void;
  onComplete?: (payload: {
    session: MockInterviewSession;
    message: MockInterviewMessage;
    candidateMessage: MockInterviewMessage;
    codeExecutionSummary?: string;
  }) => void;
  signal?: AbortSignal;
}

export async function streamInterviewAnswer(
  sessionId: string,
  payload: { answer: string; code?: string; language?: string; action: 'answer' | 'clarification' },
  callbacks: StreamAnswerCallbacks
): Promise<void> {
  const token =
    typeof window !== 'undefined'
      ? sessionStorage.getItem('accessToken') || localStorage.getItem('accessToken')
      : null;
  const url = `${getApiUrl().replace(/\/$/, '')}/api/mock-interviews/sessions/${sessionId}/answer/stream`;

  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    signal: callbacks.signal,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok || !res.body) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson?.error?.message || `Streaming request failed (HTTP ${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let currentEvent = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        currentEvent = '';
        continue;
      }
      if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        const dataStr = line.slice(5).trim();
        if (!dataStr) continue;
        try {
          const parsed = JSON.parse(dataStr);
          if (currentEvent === 'activity') {
            callbacks.onActivity?.(parsed.stage || 'thinking', parsed.detail || 'Thinking...');
          } else if (currentEvent === 'token' && typeof parsed.content === 'string') {
            callbacks.onToken?.(parsed.content);
          } else if (currentEvent === 'message_complete') {
            callbacks.onComplete?.(parsed);
          } else if (currentEvent === 'error') {
            throw new Error(parsed.message || 'Interview streaming failed.');
          }
        } catch (parseErr: unknown) {
          if (currentEvent === 'error') throw parseErr;
        }
      }
    }
  }
}

export async function finishInterviewSession(id: string): Promise<{
  session: MockInterviewSession;
  report: MockInterviewReportData;
}> {
  try {
    const res = await apiClient.post(`/api/mock-interviews/sessions/${id}/finish`, {}, { timeout: 90000 });
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to generate final interview report.');
  }
}

export async function getInterviewReport(id: string): Promise<{
  session: MockInterviewSession;
  report: MockInterviewReportData;
  evaluations: MockInterviewEvaluation[];
}> {
  try {
    const res = await apiClient.get(`/api/mock-interviews/sessions/${id}/report`);
    return res.data?.data;
  } catch (err) {
    throw extractErr(err, 'Failed to load interview report.');
  }
}
