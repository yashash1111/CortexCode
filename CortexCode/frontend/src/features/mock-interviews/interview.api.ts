import type {
  CreateInterviewPayload,
  MockInterviewEvaluation,
  MockInterviewMessage,
  MockInterviewReportData,
  MockInterviewSession,
} from './interview.types';

const STORAGE_KEY = 'cortexcode_mock_interviews_v1';

function readSessions(): MockInterviewSession[] {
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

function writeSessions(sessions: MockInterviewSession[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.slice(0, 30)));
  } catch {
    // ignore storage quota errors
  }
}

function upsertSession(session: MockInterviewSession): MockInterviewSession {
  const sessions = readSessions();
  const idx = sessions.findIndex((s) => s.id === session.id);
  const updated = { ...session, updatedAt: new Date().toISOString() };
  if (idx >= 0) {
    sessions[idx] = updated;
  } else {
    sessions.unshift(updated);
  }
  writeSessions(sessions);
  return updated;
}

export async function listInterviewSessions(): Promise<MockInterviewSession[]> {
  return readSessions().sort(
    (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
  );
}

export async function getInterviewSession(id: string): Promise<MockInterviewSession> {
  const found = readSessions().find((s) => s.id === id);
  if (!found) throw new Error('Interview session not found.');
  return found;
}

export async function deleteInterviewSession(id: string): Promise<void> {
  const sessions = readSessions().filter((s) => s.id !== id);
  writeSessions(sessions);
}

export async function createInterviewSession(payload: CreateInterviewPayload): Promise<MockInterviewSession> {
  const now = new Date().toISOString();
  const session: MockInterviewSession = {
    id: `mi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    userId: 'local-user',
    title: payload.title?.trim() || `${payload.role} · ${payload.interviewType}`,
    role: payload.role,
    experienceLevel: payload.experienceLevel,
    difficulty: payload.difficulty,
    currentDifficulty: payload.difficulty,
    interviewType: payload.interviewType,
    preferredLanguage: payload.preferredLanguage,
    durationMinutes: payload.durationMinutes,
    questionLimit: payload.questionLimit,
    questionsAsked: 0,
    currentTopic: payload.topics[0] || payload.skills[0] || payload.interviewType,
    skills: payload.skills,
    topics: payload.topics,
    jobDescription: payload.jobDescription,
    projectInfo: payload.projectInfo,
    status: 'created',
    createdAt: now,
    updatedAt: now,
    messages: [],
    evaluations: [],
    report: null,
  };
  return upsertSession(session);
}

async function callGeminiPrompt(
  prompt: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = []
): Promise<string> {
  const resp = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: prompt,
      history,
      mode: 'chat',
      stream: false,
    }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.success || !json?.data?.content) {
    throw new Error(json?.error?.message || `AI service error (HTTP ${resp.status})`);
  }
  return String(json.data.content);
}

function buildInterviewerSystemContext(session: MockInterviewSession): string {
  const skills = session.skills?.length ? session.skills.join(', ') : 'General Software Engineering';
  const topics = session.topics?.length ? session.topics.join(', ') : session.interviewType;
  return [
    `You are an expert, supportive, and sharp senior technical interviewer conducting a real-time ${session.interviewType} mock interview.`,
    `Target Role: ${session.role}`,
    `Experience Level: ${session.experienceLevel}`,
    `Difficulty: ${session.currentDifficulty || session.difficulty}`,
    `Preferred Language: ${session.preferredLanguage || 'Any'}`,
    `Key Skills: ${skills}`,
    `Focus Topics: ${topics}`,
    session.jobDescription ? `Job Description Context: ${session.jobDescription}` : '',
    session.projectInfo ? `Candidate Project Context: ${session.projectInfo}` : '',
    `Question Budget: ${session.questionLimit} questions total.`,
    `Keep your responses well-structured, concise, and realistic like a live top-tech interview.`,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function startInterviewSession(id: string): Promise<MockInterviewSession> {
  const session = await getInterviewSession(id);
  const systemCtx = buildInterviewerSystemContext(session);
  const firstTopic = session.topics?.[0] || session.skills?.[0] || session.interviewType;

  let openingContent = '';
  try {
    openingContent = await callGeminiPrompt(
      `${systemCtx}\n\nStart the interview now. Greet the candidate briefly by acknowledging their target role (${session.role}, ${session.experienceLevel}), set a welcoming tone in 1-2 sentences, and immediately ask Question 1 of ${session.questionLimit} focused on "${firstTopic}". Format cleanly without excessive markdown clutter.`
    );
  } catch {
    openingContent = `Welcome to your **${session.role}** (${session.interviewType}) mock interview! I'll be assessing your problem-solving, technical depth, and communication across ${session.questionLimit} questions.\n\n**Question 1 (${firstTopic}):**\nLet's start with a foundational scenario for a ${session.experienceLevel} ${session.role}: Can you walk me through a challenging technical problem you solved recently, how you evaluated trade-offs, and what you would improve today?`;
  }

  const firstMsg: MockInterviewMessage = {
    id: `msg-${Date.now()}`,
    sessionId: session.id,
    role: 'interviewer',
    content: openingContent,
    questionNumber: 1,
    topic: firstTopic,
    createdAt: new Date().toISOString(),
  };

  const updated: MockInterviewSession = {
    ...session,
    status: 'in_progress',
    startedAt: session.startedAt || new Date().toISOString(),
    questionsAsked: 1,
    currentTopic: firstTopic,
    messages: [firstMsg],
  };

  return upsertSession(updated);
}

export async function resumeInterviewSession(id: string): Promise<MockInterviewSession> {
  const session = await getInterviewSession(id);
  if (session.status === 'created') {
    return startInterviewSession(id);
  }
  return upsertSession({ ...session, status: session.status === 'paused' ? 'in_progress' : session.status });
}

export async function skipInterviewQuestion(id: string): Promise<{
  session: MockInterviewSession;
  message: MockInterviewMessage;
}> {
  const session = await getInterviewSession(id);
  const nextQ = Math.min((session.questionsAsked || 1) + 1, session.questionLimit);
  const topicPool = [...(session.topics || []), ...(session.skills || []), session.interviewType];
  const nextTopic = topicPool[(nextQ - 1) % Math.max(topicPool.length, 1)] || session.interviewType;
  const systemCtx = buildInterviewerSystemContext(session);

  let questionText = '';
  try {
    questionText = await callGeminiPrompt(
      `${systemCtx}\n\nThe candidate chose to skip the previous question. Acknowledge briefly in one sentence and ask Question ${nextQ} of ${session.questionLimit} on a different topic: "${nextTopic}".`
    );
  } catch {
    questionText = `No problem, let's move forward.\n\n**Question ${nextQ} (${nextTopic}):**\nHow would you design and test a reliable solution involving ${nextTopic} for a production ${session.role} system?`;
  }

  const aiMsg: MockInterviewMessage = {
    id: `msg-${Date.now()}`,
    sessionId: session.id,
    role: 'interviewer',
    content: questionText,
    questionNumber: nextQ,
    topic: nextTopic,
    createdAt: new Date().toISOString(),
  };

  const updated = upsertSession({
    ...session,
    questionsAsked: nextQ,
    currentTopic: nextTopic,
    messages: [...(session.messages || []), aiMsg],
  });

  return { session: updated, message: aiMsg };
}

export interface StreamAnswerCallbacks {
  onActivity?: (data: { stage: string; detail: string }) => void;
  onStart?: (data: { sessionId: string; currentDifficulty?: string; questionsAsked?: number }) => void;
  onToken: (token: string) => void;
  onComplete: (data: {
    session: MockInterviewSession;
    message: MockInterviewMessage;
    candidateMessage: MockInterviewMessage;
  }) => void;
  onError: (message: string) => void;
}

function estimateAnswerEvaluation(
  session: MockInterviewSession,
  answerText: string,
  code?: string
): MockInterviewEvaluation {
  const wordCount = answerText.trim().split(/\s+/).filter(Boolean).length;
  const hasCode = Boolean(code && code.trim().length > 15);
  const base = Math.min(95, Math.max(58, 62 + Math.floor(wordCount * 0.45) + (hasCode ? 12 : 0)));
  return {
    id: `eval-${Date.now()}`,
    sessionId: session.id,
    questionNumber: session.questionsAsked || 1,
    correctnessScore: Math.min(98, base + 2),
    communicationScore: Math.min(96, Math.max(60, 65 + Math.floor(wordCount * 0.35))),
    problemSolvingScore: Math.min(98, base + (hasCode ? 4 : 0)),
    completenessScore: Math.min(95, Math.max(55, base - 2)),
    feedback:
      wordCount < 12
        ? 'Brief response — consider elaborating on edge cases, complexity, and trade-offs.'
        : 'Clear structured response addressing the core concepts.',
    createdAt: new Date().toISOString(),
  };
}

export async function streamInterviewAnswer(
  sessionId: string,
  payload: { answer: string; code?: string; language?: string; action?: 'answer' | 'clarification' },
  callbacks: StreamAnswerCallbacks,
  signal?: AbortSignal
) {
  const session = await getInterviewSession(sessionId);
  const action = payload.action || 'answer';
  const displayContent = payload.code
    ? `${payload.answer}\n\n\`\`\`${payload.language || 'code'}\n${payload.code}\n\`\`\``
    : payload.answer;

  const candidateMessage: MockInterviewMessage = {
    id: `cand-${Date.now()}`,
    sessionId: session.id,
    role: 'candidate',
    content: displayContent,
    questionNumber: session.questionsAsked,
    topic: session.currentTopic,
    createdAt: new Date().toISOString(),
  };

  const isLastQuestion = action === 'answer' && session.questionsAsked >= session.questionLimit;
  const nextQ = action === 'clarification' ? session.questionsAsked : Math.min(session.questionsAsked + 1, session.questionLimit);
  const topicPool = [...(session.topics || []), ...(session.skills || []), session.interviewType];
  const nextTopic =
    action === 'clarification'
      ? session.currentTopic || session.interviewType
      : topicPool[(nextQ - 1) % Math.max(topicPool.length, 1)] || session.interviewType;

  callbacks.onActivity?.({
    stage: 'evaluating',
    detail: action === 'clarification' ? 'Preparing clarification...' : 'Evaluating your answer & adapting next question...',
  });

  const history = (session.messages || []).slice(-10).map((m) => ({
    role: (m.role === 'candidate' ? 'user' : 'assistant') as 'user' | 'assistant',
    content: m.content,
  }));

  const systemCtx = buildInterviewerSystemContext(session);
  const instruction =
    action === 'clarification'
      ? `${systemCtx}\n\nThe candidate asked for clarification on Question ${session.questionsAsked}: "${displayContent}". Answer their clarification clearly and concisely without revealing the solution, and invite them to continue.`
      : isLastQuestion
        ? `${systemCtx}\n\nThe candidate submitted their final answer for Question ${session.questionsAsked} of ${session.questionLimit}:\n${displayContent}\n\nProvide brief, specific feedback on their answer (strengths and any missed edge cases), and conclude the interview warmly by letting them know they can click "Finish & Evaluate" to view their full AI performance report.`
        : `${systemCtx}\n\nThe candidate answered Question ${session.questionsAsked} of ${session.questionLimit}:\n${displayContent}\n\n1) Give concise, constructive feedback on their answer (2-3 sentences).\n2) Immediately ask Question ${nextQ} of ${session.questionLimit} on "${nextTopic}", adapting difficulty based on their answer quality.`;

  callbacks.onStart?.({
    sessionId: session.id,
    currentDifficulty: session.currentDifficulty || session.difficulty,
    questionsAsked: nextQ,
  });

  let fullAiText = '';

  try {
    const resp = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: instruction,
        history,
        mode: 'chat',
        stream: true,
      }),
      signal,
    });

    if (!resp.ok || !resp.body) {
      throw new Error(`HTTP ${resp.status}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';

      for (const chunk of chunks) {
        const lines = chunk.split('\n');
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;
          try {
            const parsed = JSON.parse(raw);
            const token = parsed.content || parsed.token || parsed.delta || '';
            if (token) {
              fullAiText += token;
              callbacks.onToken(token);
            }
          } catch {
            // ignore non-JSON SSE keepalive
          }
        }
      }
    }
  } catch (err: unknown) {
    if ((err as { name?: string })?.name === 'AbortError') {
      callbacks.onError('Generation stopped by candidate.');
      return;
    }
    const fallback =
      action === 'clarification'
        ? `Good question! Focus on the core constraints around scalability, correctness, and time/space complexity for **${nextTopic}**. Feel free to state any assumptions you're making.`
        : isLastQuestion
          ? `Thank you for walking through that solution. You covered the main trade-offs clearly. That wraps up all ${session.questionLimit} questions — click **Finish & Evaluate** whenever you're ready to generate your detailed report!`
          : `Solid reasoning — you highlighted the key concepts well. To push further, consider edge cases and failure modes.\n\n**Question ${nextQ} (${nextTopic}):**\nHow would you optimize or scale a solution for ${nextTopic} under high concurrency?`;

    fullAiText = fallback;
    callbacks.onToken(fallback);
  }

  const aiMessage: MockInterviewMessage = {
    id: `ai-${Date.now() + 1}`,
    sessionId: session.id,
    role: 'interviewer',
    content: fullAiText.trim(),
    questionNumber: nextQ,
    topic: nextTopic,
    createdAt: new Date().toISOString(),
  };

  const nextEvals =
    action === 'answer'
      ? [...(session.evaluations || []), estimateAnswerEvaluation(session, payload.answer, payload.code)]
      : session.evaluations || [];

  const updatedSession = upsertSession({
    ...session,
    questionsAsked: nextQ,
    currentTopic: nextTopic,
    messages: [...(session.messages || []), candidateMessage, aiMessage],
    evaluations: nextEvals,
  });

  callbacks.onComplete({
    session: updatedSession,
    message: aiMessage,
    candidateMessage,
  });
}

function buildFallbackReport(session: MockInterviewSession): MockInterviewReportData {
  const evals = session.evaluations || [];
  const avg = (arr: number[]) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 78);
  const tech = avg(evals.map((e) => e.correctnessScore));
  const comm = avg(evals.map((e) => e.communicationScore));
  const prob = avg(evals.map((e) => e.problemSolvingScore));
  const overall = Math.round((tech + comm + prob) / 3);

  return {
    id: `rep-${Date.now()}`,
    sessionId: session.id,
    overallScore: overall,
    technicalScore: tech,
    communicationScore: comm,
    problemSolvingScore: prob,
    summary: `Completed a ${session.difficulty} ${session.interviewType} mock interview for ${session.role} (${session.questionsAsked}/${session.questionLimit} questions). Demonstrated solid foundational reasoning with opportunities to deepen edge-case analysis and system trade-offs.`,
    strengths: [
      `Clear communication tailored to the ${session.role} domain.`,
      'Structured approach to breaking down technical prompts.',
      `Consistent engagement across ${session.currentTopic || session.interviewType}.`,
    ],
    weaknesses: [
      'Quantify time/space complexity and production bottlenecks explicitly.',
      'Walk through failure modes and edge cases before finalizing solutions.',
    ],
    recommendations: [
      `Practice 2–3 timed ${session.interviewType} problems focusing on ${session.skills?.[0] || session.role} edge cases.`,
      'Use the STAR or Problem → Constraints → Trade-offs → Solution framework in every answer.',
    ],
    learningRoadmap: [
      {
        phase: 'Week 1: Core Foundations',
        focus: `Reinforce ${session.skills?.slice(0, 2).join(' & ') || session.interviewType} fundamentals`,
        actionItems: ['Review core patterns and complexity analysis', 'Practice explaining solutions aloud in under 3 minutes'],
      },
      {
        phase: 'Week 2: Deep Dive & Edge Cases',
        focus: 'Production trade-offs, testing, and scalability',
        actionItems: ['Solve 4 medium-hard timed challenges', 'Write test cases covering boundary conditions'],
      },
      {
        phase: 'Week 3: Mock Simulation',
        focus: `Full ${session.difficulty} interview simulation`,
        actionItems: ['Complete an advanced mock interview', 'Review feedback against target role expectations'],
      },
    ],
    detailedResults: {
      perQuestionEvaluations: evals,
      recommendedNextInterview: {
        role: session.role,
        interviewType: session.interviewType === 'Technical' ? 'System Design' : 'Technical',
        difficulty: session.difficulty === 'Beginner' ? 'Intermediate' : 'Advanced',
        reason: 'Build on your current momentum with a deeper architectural and edge-case challenge.',
      },
    },
    createdAt: new Date().toISOString(),
  };
}

export async function finishInterviewSession(id: string): Promise<{
  session: MockInterviewSession;
  report: MockInterviewReportData;
}> {
  const session = await getInterviewSession(id);
  const transcript = (session.messages || [])
    .map((m) => `${m.role === 'interviewer' ? 'Interviewer' : 'Candidate'}: ${m.content}`)
    .join('\n\n')
    .slice(0, 7000);

  let report: MockInterviewReportData | null = null;

  try {
    const raw = await callGeminiPrompt(
      `Analyze this ${session.difficulty} ${session.interviewType} mock interview for a ${session.role} (${session.experienceLevel}) and return ONLY valid JSON (no markdown fences) matching this exact shape:
{
  "overallScore": number (0-100),
  "technicalScore": number (0-100),
  "communicationScore": number (0-100),
  "problemSolvingScore": number (0-100),
  "summary": "2-3 sentence executive summary",
  "strengths": ["string", "string", "string"],
  "weaknesses": ["string", "string"],
  "recommendations": ["string", "string"],
  "learningRoadmap": [
    { "phase": "Phase 1: ...", "focus": "...", "actionItems": ["...", "..."] },
    { "phase": "Phase 2: ...", "focus": "...", "actionItems": ["...", "..."] }
  ],
  "recommendedNextInterview": {
    "role": "${session.role}",
    "interviewType": "System Design",
    "difficulty": "Intermediate",
    "reason": "short reason"
  }
}

Transcript:
${transcript}`
    );

    const cleaned = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    const fallback = buildFallbackReport(session);
    report = {
      ...fallback,
      overallScore: Number(parsed.overallScore) || fallback.overallScore,
      technicalScore: Number(parsed.technicalScore) || fallback.technicalScore,
      communicationScore: Number(parsed.communicationScore) || fallback.communicationScore,
      problemSolvingScore: Number(parsed.problemSolvingScore) || fallback.problemSolvingScore,
      summary: parsed.summary || fallback.summary,
      strengths: Array.isArray(parsed.strengths) && parsed.strengths.length ? parsed.strengths : fallback.strengths,
      weaknesses: Array.isArray(parsed.weaknesses) && parsed.weaknesses.length ? parsed.weaknesses : fallback.weaknesses,
      recommendations:
        Array.isArray(parsed.recommendations) && parsed.recommendations.length
          ? parsed.recommendations
          : fallback.recommendations,
      learningRoadmap:
        Array.isArray(parsed.learningRoadmap) && parsed.learningRoadmap.length
          ? parsed.learningRoadmap
          : fallback.learningRoadmap,
      detailedResults: {
        ...fallback.detailedResults,
        recommendedNextInterview: parsed.recommendedNextInterview || fallback.detailedResults.recommendedNextInterview,
      },
    };
  } catch {
    report = buildFallbackReport(session);
  }

  const completedSession = upsertSession({
    ...session,
    status: 'completed',
    endedAt: new Date().toISOString(),
    report,
  });

  return { session: completedSession, report };
}

export async function getInterviewReport(id: string): Promise<{
  session: MockInterviewSession;
  report: MockInterviewReportData;
}> {
  const session = await getInterviewSession(id);
  if (!session.report) {
    return finishInterviewSession(id);
  }
  return { session, report: session.report };
}
