import test from 'node:test';
import assert from 'node:assert/strict';
import prisma from '../../../config/prisma';
import { AssessmentController } from '../controllers/assessment.controller';
import { EvaluationService } from '../services/evaluationService';

function createMockRes(): any {
  return {
    statusCode: 200,
    body: null as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
}

test('Distributed submission: DB atomic claim (ACTIVE -> SUBMITTING) prevents simultaneous double evaluation across processes', async () => {
  const sessId = `dist-sess-${Date.now()}`;
  const userId = 'dist-user-1';
  let dbStatus = 'ACTIVE';
  let dbResult: any = null;
  let evalCallCount = 0;

  const origFindSess = prisma.assessmentSession.findUnique;
  const origUpdateMany = prisma.assessmentSession.updateMany;
  const origFindRes = prisma.assessmentResult.findUnique;
  const origTx = prisma.$transaction;
  const origEval = EvaluationService.evaluateAssessmentSubmission;

  try {
    (prisma.assessmentSession as any).findUnique = async ({ where }: any) =>
      where.id === sessId ? { id: sessId, userId, assessmentId: 'asm-101', status: dbStatus } : null;

    (prisma.assessmentSession as any).updateMany = async ({ where, data }: any) => {
      if (where.id === sessId && dbStatus === where.status) {
        dbStatus = data.status;
        return { count: 1 };
      }
      return { count: 0 };
    };

    (prisma.assessmentResult as any).findUnique = async ({ where }: any) =>
      where.sessionId === sessId ? dbResult : null;

    (prisma as any).$transaction = async (fn: any) => {
      const tx = {
        assessmentResult: {
          upsert: async ({ create }: any) => {
            dbResult = create;
            return create;
          },
        },
        assessmentSession: {
          updateMany: async ({ where, data }: any) => {
            if (where.id === sessId && dbStatus === where.status) {
              dbStatus = data.status;
              return { count: 1 };
            }
            return { count: 0 };
          },
        },
      };
      return fn(tx);
    };

    (EvaluationService as any).evaluateAssessmentSubmission = async () => {
      evalCallCount += 1;
      await new Promise((r) => setTimeout(r, 40));
      return {
        overallScore: 90,
        totalMarks: 100,
        obtainedMarks: 90,
        mcqScore: 90,
        codingScore: 0,
        subjectiveScore: 0,
        comprehensionScore: 0,
        sectionScores: {},
        questionScores: {},
        subjectBreakdown: {},
        codingResults: [],
        subjectiveEvaluations: [],
        comprehensionEvaluations: [],
        topicAnalysis: [],
        knowledgeGaps: { strong: [], developing: [], needsImprovement: [] },
        recommendations: [],
        learningPath: {},
        integritySummary: {},
        strengths: [],
        weaknesses: [],
        aiReport: 'ok',
        evaluationStatus: 'COMPLETED',
        evaluatorVersion: 'test',
        auditTrail: [],
      };
    };

    // Simulate two separate Node processes calling submitAssessment simultaneously (without hitting inMemorySessions)
    const r1 = createMockRes();
    const r2 = createMockRes();
    await Promise.all([
      AssessmentController.submitAssessment({ user: { userId }, params: { sessionId: sessId }, body: {} } as any, r1),
      AssessmentController.submitAssessment({ user: { userId }, params: { sessionId: sessId }, body: {} } as any, r2),
    ]);

    assert.equal(evalCallCount, 1);
    const statuses = [r1.statusCode, r2.statusCode].sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(dbStatus, 'SUBMITTED');

    // Simulate process restart: third request on a SUBMITTED session returns 200 idempotently from DB
    const r3 = createMockRes();
    await AssessmentController.submitAssessment({ user: { userId }, params: { sessionId: sessId }, body: {} } as any, r3);
    assert.equal(r3.statusCode, 200);
    assert.equal(evalCallCount, 1);
  } finally {
    (prisma.assessmentSession as any).findUnique = origFindSess;
    (prisma.assessmentSession as any).updateMany = origUpdateMany;
    (prisma.assessmentResult as any).findUnique = origFindRes;
    (prisma as any).$transaction = origTx;
    (EvaluationService as any).evaluateAssessmentSubmission = origEval;
  }
});

test('Failed evaluation or DB transaction rollback resets SUBMITTING -> ACTIVE for safe recovery', async () => {
  const sessId = `rollback-sess-${Date.now()}`;
  const userId = 'rollback-user-1';
  let dbStatus = 'ACTIVE';

  const origFindSess = prisma.assessmentSession.findUnique;
  const origUpdateMany = prisma.assessmentSession.updateMany;
  const origTx = prisma.$transaction;
  const origEval = EvaluationService.evaluateAssessmentSubmission;

  try {
    (prisma.assessmentSession as any).findUnique = async ({ where }: any) =>
      where.id === sessId ? { id: sessId, userId, assessmentId: 'asm-101', status: dbStatus } : null;
    (prisma.assessmentSession as any).updateMany = async ({ where, data }: any) => {
      if (where.id === sessId && dbStatus === where.status) {
        dbStatus = data.status;
        return { count: 1 };
      }
      return { count: 0 };
    };
    (EvaluationService as any).evaluateAssessmentSubmission = async () => ({
      overallScore: 50,
      totalMarks: 100,
      obtainedMarks: 50,
      mcqScore: 50,
      codingScore: 0,
      subjectiveScore: 0,
      comprehensionScore: 0,
      sectionScores: {},
      questionScores: {},
      subjectBreakdown: {},
      codingResults: [],
      subjectiveEvaluations: [],
      comprehensionEvaluations: [],
      topicAnalysis: [],
      knowledgeGaps: { strong: [], developing: [], needsImprovement: [] },
      recommendations: [],
      learningPath: {},
      integritySummary: {},
      strengths: [],
      weaknesses: [],
      aiReport: 'ok',
      evaluationStatus: 'COMPLETED',
      evaluatorVersion: 'test',
      auditTrail: [],
    });
    (prisma as any).$transaction = async () => {
      throw new Error('Simulated DB write failure');
    };

    const r = createMockRes();
    await AssessmentController.submitAssessment({ user: { userId }, params: { sessionId: sessId }, body: {} } as any, r);
    assert.equal(r.statusCode, 500);
    assert.equal(dbStatus, 'ACTIVE');
  } finally {
    (prisma.assessmentSession as any).findUnique = origFindSess;
    (prisma.assessmentSession as any).updateMany = origUpdateMany;
    (prisma as any).$transaction = origTx;
    (EvaluationService as any).evaluateAssessmentSubmission = origEval;
  }
});

test('Secondary Admin without explicit permissions is denied (403) while Main Super Admin retains full authority', async () => {
  const origUserFind = prisma.user.findUnique;
  try {
    // 1. Secondary Admin with ONLY overview.read
    (prisma.user as any).findUnique = async ({ where }: any) =>
      where.id === 'sec-admin-limited'
        ? {
            id: 'sec-admin-limited',
            email: 'sec@example.com',
            name: 'Limited Sec Admin',
            role: 'ADMIN',
            emailVerified: true,
            accountStatus: 'active',
            adminRole: {
              level: 'SECONDARY_ADMIN',
              status: 'active',
              sessionLockedAt: null,
              permissions: [{ permission: 'overview.read' }],
            },
          }
        : {
            id: 'main-super-admin',
            email: 'yashashyashash1@gmail.com',
            name: 'Main Super Admin',
            role: 'SUPER_ADMIN',
            emailVerified: true,
            accountStatus: 'active',
            adminRole: {
              level: 'MAIN_SUPER_ADMIN',
              status: 'active',
              sessionLockedAt: null,
              permissions: [],
            },
          };

    const sec403Analytics = createMockRes();
    await AssessmentController.getAssessmentAnalytics(
      { user: { userId: 'sec-admin-limited' }, params: { id: 'asm-101' } } as any,
      sec403Analytics
    );
    assert.equal(sec403Analytics.statusCode, 403);

    const sec403CreatorView = createMockRes();
    await AssessmentController.getById(
      { user: { userId: 'sec-admin-limited' }, params: { id: 'asm-101' }, query: { view: 'creator' } } as any,
      sec403CreatorView
    );
    assert.equal(sec403CreatorView.statusCode, 403);

    const sec403Export = createMockRes();
    await AssessmentController.exportResults(
      { user: { userId: 'sec-admin-limited' }, params: { id: 'asm-101' }, query: {} } as any,
      sec403Export
    );
    assert.equal(sec403Export.statusCode, 403);

    // 2. Main Super Admin retains full authority
    const main200 = createMockRes();
    await AssessmentController.getAssessmentAnalytics(
      { user: { userId: 'main-super-admin' }, params: { id: 'asm-101' } } as any,
      main200
    );
    assert.equal(main200.statusCode, 200);
  } finally {
    (prisma.user as any).findUnique = origUserFind;
  }
});

test('Proctoring rejects forged sessionId (404), deduplicates rapid repeat events, and enforces rate limit (429)', async () => {
  const userId = `proc-sec-${Date.now()}`;

  // Forged nonexistent sessionId -> 404
  const res404 = createMockRes();
  await AssessmentController.recordProctoringViolation(
    { user: { userId }, params: { sessionId: 'forged-nonexistent-sess' }, body: { type: 'TAB_SWITCH' } } as any,
    res404
  );
  assert.equal(res404.statusCode, 404);

  // Start valid session
  const startRes = createMockRes();
  await AssessmentController.startSession({ user: { userId }, params: { id: 'asm-101' } } as any, startRes);
  const sessionId = startRes.body.data.session.id;

  // First TAB_SWITCH -> increments to 1
  const r1 = createMockRes();
  await AssessmentController.recordProctoringViolation(
    { user: { userId }, params: { sessionId }, body: { type: 'TAB_SWITCH' } } as any,
    r1
  );
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.body.data.totalViolations, 1);

  // Immediate duplicate TAB_SWITCH within 2s -> deduplicated, count stays 1
  const rDup = createMockRes();
  await AssessmentController.recordProctoringViolation(
    { user: { userId }, params: { sessionId }, body: { type: 'TAB_SWITCH' } } as any,
    rDup
  );
  assert.equal(rDup.statusCode, 200);
  assert.equal(rDup.body.deduplicated, true);
  assert.equal(rDup.body.data.totalViolations, 1);

  // Rate limit after 30 events/min -> 429
  let hit429 = false;
  for (let i = 0; i < 32; i++) {
    const r = createMockRes();
    await AssessmentController.recordProctoringViolation(
      { user: { userId }, params: { sessionId }, body: { type: 'COPY_PASTE' } } as any,
      r
    );
    if (r.statusCode === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true);
});
