import type {
  CreateInterviewPayload,
  MockInterviewEvaluation,
  MockInterviewMessage,
  MockInterviewReportData,
  MockInterviewSession,
  StrictQuestionEvaluation,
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
  if (idx >= 0) sessions[idx] = updated;
  else sessions.unshift(updated);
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

async function generateSingleQuestion(session: MockInterviewSession, questionNumber: number) {
  const previousQuestions = (session.messages || [])
    .filter((m) => m.role === 'interviewer' && !m.metadata?.evaluation && !m.metadata?.clarification)
    .map((m) => m.content.slice(0, 200));

  const resp = await fetch('/api/mock-interviews/question', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      role: session.role,
      experienceLevel: session.experienceLevel,
      difficulty: session.currentDifficulty || session.difficulty,
      interviewType: session.interviewType,
      preferredLanguage: session.preferredLanguage,
      questionNumber,
      questionLimit: session.questionLimit,
      skills: session.skills || [],
      topics: session.topics || [],
      previousQuestions,
    }),
  });

  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.success || !json?.data?.questionText) {
    throw new Error(json?.error?.message || `Question generation failed (HTTP ${resp.status})`);
  }

  return json.data as {
    questionText: string;
    topic: string;
    isCodingQuestion: boolean;
    expectedLanguage: string;
    rubric: Record<string, unknown>;
    referenceAnswer: string;
    testCases: Array<{ name: string; inputExpr: string; expectedOutput: string }>;
  };
}

export async function startInterviewSession(id: string): Promise<MockInterviewSession> {
  const session = await getInterviewSession(id);
  const q1 = await generateSingleQuestion(session, 1);

  const firstMsg: MockInterviewMessage = {
    id: `msg-${Date.now()}`,
    sessionId: session.id,
    role: 'interviewer',
    content: q1.questionText,
    questionNumber: 1,
    topic: q1.topic,
    metadata: {
      isQuestion: true,
      isCodingQuestion: q1.isCodingQuestion,
      expectedLanguage: q1.expectedLanguage,
      rubric: q1.rubric,
      referenceAnswer: q1.referenceAnswer,
      testCases: q1.testCases,
    },
    createdAt: new Date().toISOString(),
  };

  return upsertSession({
    ...session,
    status: 'in_progress',
    startedAt: session.startedAt || new Date().toISOString(),
    questionsAsked: 1,
    currentTopic: q1.topic,
    messages: [firstMsg],
  });
}

export async function resumeInterviewSession(id: string): Promise<MockInterviewSession> {
  const session = await getInterviewSession(id);
  if (session.status === 'created') {
    return startInterviewSession(id);
  }
  return upsertSession({ ...session, status: session.status === 'paused' ? 'in_progress' : session.status });
}

export async function advanceToNextQuestion(id: string): Promise<{
  session: MockInterviewSession;
  message: MockInterviewMessage;
}> {
  const session = await getInterviewSession(id);
  const nextQ = (session.questionsAsked || 0) + 1;
  if (nextQ > session.questionLimit) {
    throw new Error('All questions for this interview have already been asked.');
  }

  const nextData = await generateSingleQuestion(session, nextQ);
  const aiMsg: MockInterviewMessage = {
    id: `msg-${Date.now()}`,
    sessionId: session.id,
    role: 'interviewer',
    content: nextData.questionText,
    questionNumber: nextQ,
    topic: nextData.topic,
    metadata: {
      isQuestion: true,
      isCodingQuestion: nextData.isCodingQuestion,
      expectedLanguage: nextData.expectedLanguage,
      rubric: nextData.rubric,
      referenceAnswer: nextData.referenceAnswer,
      testCases: nextData.testCases,
    },
    createdAt: new Date().toISOString(),
  };

  const updated = upsertSession({
    ...session,
    questionsAsked: nextQ,
    currentTopic: nextData.topic,
    messages: [...(session.messages || []), aiMsg],
  });

  return { session: updated, message: aiMsg };
}

export async function skipInterviewQuestion(id: string): Promise<{
  session: MockInterviewSession;
  message: MockInterviewMessage;
}> {
  return advanceToNextQuestion(id);
}

export async function submitAndEvaluateAnswer(
  sessionId: string,
  payload: { answer: string; code?: string; language?: string; action: 'answer' | 'clarification' }
): Promise<{
  session: MockInterviewSession;
  candidateMessage: MockInterviewMessage;
  message: MockInterviewMessage;
  isEvaluation: boolean;
}> {
  const session = await getInterviewSession(sessionId);
  const currentQNum = session.questionsAsked || 1;

  // Prevent duplicate grading on the same question
  if (
    payload.action === 'answer' &&
    (session.evaluations || []).some((e) => e.questionNumber === currentQNum)
  ) {
    throw new Error(`Question ${currentQNum} has already been evaluated. Advance to the next question.`);
  }

  const activeQuestionMsg = [...(session.messages || [])]
    .reverse()
    .find((m) => m.role === 'interviewer' && m.metadata?.isQuestion);

  const displayContent = payload.code
    ? `${payload.answer}\n\n\`\`\`${payload.language || 'javascript'}\n${payload.code}\n\`\`\``
    : payload.answer;

  const candidateMessage: MockInterviewMessage = {
    id: `cand-${Date.now()}`,
    sessionId: session.id,
    role: 'candidate',
    content: displayContent,
    questionNumber: currentQNum,
    topic: session.currentTopic,
    createdAt: new Date().toISOString(),
  };

  const resp = await fetch('/api/mock-interviews/evaluate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      role: session.role,
      experienceLevel: session.experienceLevel,
      difficulty: session.currentDifficulty || session.difficulty,
      interviewType: session.interviewType,
      questionText: activeQuestionMsg?.content || '',
      rubric: activeQuestionMsg?.metadata?.rubric || {},
      referenceAnswer: activeQuestionMsg?.metadata?.referenceAnswer || '',
      testCases: activeQuestionMsg?.metadata?.testCases || [],
      answer: payload.answer,
      code: payload.code,
      language: payload.language || (activeQuestionMsg?.metadata?.expectedLanguage as string) || session.preferredLanguage,
      action: payload.action,
    }),
  });

  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.success || !json?.data) {
    throw new Error(json?.error?.message || `Evaluation failed (HTTP ${resp.status})`);
  }

  if (json.data.type === 'clarification') {
    const clarMsg: MockInterviewMessage = {
      id: `ai-${Date.now() + 1}`,
      sessionId: session.id,
      role: 'interviewer',
      content: String(json.data.clarificationText || ''),
      questionNumber: currentQNum,
      topic: session.currentTopic,
      metadata: { clarification: true },
      createdAt: new Date().toISOString(),
    };
    const updated = upsertSession({
      ...session,
      messages: [...(session.messages || []), candidateMessage, clarMsg],
    });
    return { session: updated, candidateMessage, message: clarMsg, isEvaluation: false };
  }

  const strictEval = json.data.evaluation as StrictQuestionEvaluation;
  const evalMessage: MockInterviewMessage = {
    id: `eval-msg-${Date.now() + 1}`,
    sessionId: session.id,
    role: 'interviewer',
    content: `Score: ${strictEval.scoreOutOf5.toFixed(1)} / 5.0 — ${strictEval.correctExplanation}`,
    questionNumber: currentQNum,
    topic: session.currentTopic,
    metadata: { evaluation: strictEval },
    createdAt: new Date().toISOString(),
  };

  const evalRecord: MockInterviewEvaluation = {
    id: `eval-${Date.now()}`,
    sessionId: session.id,
    messageId: evalMessage.id,
    questionNumber: currentQNum,
    scoreOutOf5: strictEval.scoreOutOf5,
    correctnessScore: Math.round(strictEval.breakdown.technicalCorrectness * 20),
    communicationScore: Math.round(strictEval.breakdown.explanation * 20),
    problemSolvingScore: Math.round(strictEval.breakdown.reasoning * 20),
    completenessScore: Math.round(strictEval.breakdown.implementation * 20),
    feedback: strictEval.correctExplanation,
    strengths: strictEval.whatGotRight,
    weaknesses: [...strictEval.whatIsWrong, ...strictEval.whatIsMissing],
    strictEvaluation: strictEval,
    createdAt: new Date().toISOString(),
  };

  const updated = upsertSession({
    ...session,
    messages: [...(session.messages || []), candidateMessage, evalMessage],
    evaluations: [...(session.evaluations || []), evalRecord],
  });

  return { session: updated, candidateMessage, message: evalMessage, isEvaluation: true };
}

export async function finishInterviewSession(id: string): Promise<{
  session: MockInterviewSession;
  report: MockInterviewReportData;
}> {
  const session = await getInterviewSession(id);
  const evals = session.evaluations || [];
  const avg = (arr: number[]) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);

  const tech = avg(evals.map((e) => e.correctnessScore));
  const comm = avg(evals.map((e) => e.communicationScore));
  const prob = avg(evals.map((e) => e.problemSolvingScore));
  const overall = evals.length ? Math.round((tech + comm + prob) / 3) : 0;

  const strengths = Array.from(new Set(evals.flatMap((e) => e.strengths || []))).slice(0, 6);
  const weaknesses = Array.from(new Set(evals.flatMap((e) => e.weaknesses || []))).slice(0, 6);

  const report: MockInterviewReportData = {
    id: `rep-${Date.now()}`,
    sessionId: session.id,
    overallScore: overall,
    technicalScore: tech,
    communicationScore: comm,
    problemSolvingScore: prob,
    summary:
      evals.length > 0
        ? `Completed ${evals.length} evaluated question(s) in this ${session.difficulty} ${session.interviewType} interview for ${session.role}. Average rubric score: ${(overall / 20).toFixed(1)} / 5.0 (${overall}%).`
        : 'Interview ended before any answers were evaluated.',
    strengths: strengths.length ? strengths : ['No verified technical strengths recorded yet.'],
    weaknesses: weaknesses.length ? weaknesses : ['No major gaps flagged in evaluated responses.'],
    recommendations: Array.from(
      new Set(evals.flatMap((e) => e.strictEvaluation?.suggestionsToImprove || []))
    ).slice(0, 5),
    learningRoadmap: [
      {
        phase: 'Phase 1: Address Identified Gaps',
        focus: weaknesses[0] || `Core ${session.interviewType} fundamentals`,
        actionItems: [
          'Review each evaluation card and compare your answers against the reference implementations.',
          'Practice writing edge-case tests before finalizing solutions.',
        ],
      },
      {
        phase: 'Phase 2: Complexity & Edge Cases',
        focus: 'Time/space trade-offs and boundary validation',
        actionItems: ['Analyze Big-O complexity aloud for every coding prompt', 'Test empty, single-element, and large inputs'],
      },
    ],
    detailedResults: {
      perQuestionEvaluations: evals,
      recommendedNextInterview: {
        role: session.role,
        interviewType: session.interviewType === 'Technical' ? 'DSA and Problem Solving' : 'Technical',
        difficulty: overall >= 80 ? 'Advanced' : session.difficulty,
        reason: 'Continue practicing strict rubric-graded rounds to strengthen consistency.',
      },
    },
    createdAt: new Date().toISOString(),
  };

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
  if (!session.report) return finishInterviewSession(id);
  return { session, report: session.report };
}
