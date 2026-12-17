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
      if (where.id !== sessId || dbStatus !== where.status) return { count: 0 };
      if (where.OR) return { count: 0 }; // lease is fresh, not stale
      dbStatus = data.status;
      return { count: 1 };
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
      if (where.id !== sessId || dbStatus !== where.status) return { count: 0 };
      if (where.OR) return { count: 0 }; // lease is fresh, not stale
      dbStatus = data.status;
      return { count: 1 };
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

test('Admin permission matrix: locked secondary admin denied, analytics.read != sessions.manage, sessions.manage != analytics.read', async () => {
  const origUserFind = prisma.user.findUnique;
  try {
    (prisma.user as any).findUnique = async ({ where }: any) => {
      if (where.id === 'sec-locked') {
        return {
          id: 'sec-locked',
          email: 'locked@example.com',
          name: 'Locked Admin',
          role: 'ADMIN',
          emailVerified: true,
          accountStatus: 'active',
          adminRole: {
            level: 'SECONDARY_ADMIN',
            status: 'active',
            sessionLockedAt: new Date(),
            permissions: [{ permission: 'analytics.read' }, { permission: 'sessions.manage' }],
          },
        };
      }
      if (where.id === 'sec-analytics-only') {
        return {
          id: 'sec-analytics-only',
          email: 'analytics@example.com',
          name: 'Analytics Admin',
          role: 'ADMIN',
          emailVerified: true,
          accountStatus: 'active',
          adminRole: {
            level: 'SECONDARY_ADMIN',
            status: 'active',
            sessionLockedAt: null,
            permissions: [{ permission: 'analytics.read' }],
          },
        };
      }
      if (where.id === 'sec-sessions-only') {
        return {
          id: 'sec-sessions-only',
          email: 'sessions@example.com',
          name: 'Sessions Admin',
          role: 'ADMIN',
          emailVerified: true,
          accountStatus: 'active',
          adminRole: {
            level: 'SECONDARY_ADMIN',
            status: 'active',
            sessionLockedAt: null,
            permissions: [{ permission: 'sessions.manage' }],
          },
        };
      }
      return null;
    };

    // 1. Locked secondary admin is denied everywhere -> 403
    const lockedAnalytics = createMockRes();
    await AssessmentController.getAssessmentAnalytics(
      { user: { userId: 'sec-locked' }, params: { id: 'asm-101' } } as any,
      lockedAnalytics
    );
    assert.equal(lockedAnalytics.statusCode, 403);

    const lockedUpdate = createMockRes();
    await AssessmentController.update(
      { user: { userId: 'sec-locked' }, params: { id: 'asm-101' }, body: { title: 'X' } } as any,
      lockedUpdate
    );
    assert.equal(lockedUpdate.statusCode, 403);

    // 2. analytics.read ONLY -> 200 on analytics, 403 on publish/update
    const anaAllowed = createMockRes();
    await AssessmentController.getAssessmentAnalytics(
      { user: { userId: 'sec-analytics-only' }, params: { id: 'asm-101' } } as any,
      anaAllowed
    );
    assert.equal(anaAllowed.statusCode, 200);

    const anaDeniedPublish = createMockRes();
    await AssessmentController.publish(
      { user: { userId: 'sec-analytics-only' }, params: { id: 'asm-101' } } as any,
      anaDeniedPublish
    );
    assert.equal(anaDeniedPublish.statusCode, 403);

    // 3. sessions.manage ONLY -> 403 on analytics/export
    const sessDeniedAnalytics = createMockRes();
    await AssessmentController.getAssessmentAnalytics(
      { user: { userId: 'sec-sessions-only' }, params: { id: 'asm-101' } } as any,
      sessDeniedAnalytics
    );
    assert.equal(sessDeniedAnalytics.statusCode, 403);

    const sessDeniedExport = createMockRes();
    await AssessmentController.exportResults(
      { user: { userId: 'sec-sessions-only' }, params: { id: 'asm-101' }, query: {} } as any,
      sessDeniedExport
    );
    assert.equal(sessDeniedExport.statusCode, 403);
  } finally {
    (prisma.user as any).findUnique = origUserFind;
  }
});

test('Crash recovery: stale SUBMITTING lease (>90s) is reclaimed, and existing AssessmentResult heals SUBMITTING -> SUBMITTED without re-eval', async () => {
  const sessId = `crash-sess-${Date.now()}`;
  const userId = 'crash-user-1';
  let dbStatus = 'SUBMITTING';
  let dbLeaseExpiresAt: Date | null = new Date(Date.now() - 30_000); // expired 30s ago
  let dbResult: any = null;
  let evalCount = 0;

  const origFindSess = prisma.assessmentSession.findUnique;
  const origUpdateMany = prisma.assessmentSession.updateMany;
  const origFindRes = prisma.assessmentResult.findUnique;
  const origTx = prisma.$transaction;
  const origEval = EvaluationService.evaluateAssessmentSubmission;

  try {
    (prisma.assessmentSession as any).findUnique = async ({ where }: any) =>
      where.id === sessId
        ? { id: sessId, userId, assessmentId: 'asm-101', status: dbStatus, submissionLeaseExpiresAt: dbLeaseExpiresAt }
        : null;

    (prisma.assessmentSession as any).updateMany = async ({ where, data }: any) => {
      if (where.id !== sessId || dbStatus !== where.status) return { count: 0 };
      if (where.OR && dbLeaseExpiresAt && dbLeaseExpiresAt >= where.OR[0].submissionLeaseExpiresAt.lt) {
        return { count: 0 };
      }
      dbStatus = data.status;
      if (data.submissionLeaseExpiresAt !== undefined) dbLeaseExpiresAt = data.submissionLeaseExpiresAt;
      return { count: 1 };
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
      evalCount += 1;
      return {
        overallScore: 75,
        totalMarks: 100,
        obtainedMarks: 75,
        mcqScore: 75,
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
        aiReport: 'recovered',
        evaluationStatus: 'COMPLETED',
        evaluatorVersion: 'test',
        auditTrail: [],
      };
    };

    // 1. Reclaim stale SUBMITTING lease (>90s)
    const r1 = createMockRes();
    await AssessmentController.submitAssessment({ user: { userId }, params: { sessionId: sessId }, body: {} } as any, r1);
    assert.equal(r1.statusCode, 200);
    assert.equal(evalCount, 1);
    assert.equal(dbStatus, 'SUBMITTED');

    // 2. Simulate process restart (fresh sessionId not in inMemorySessions) after result persisted but before session updated to SUBMITTED
    const sessId2 = `crash-heal-${Date.now()}`;
    let dbStatus2 = 'SUBMITTING';
    const dbResult2 = { id: `res-${sessId2}`, sessionId: sessId2, userId, overallScore: 80 };
    (prisma.assessmentSession as any).findUnique = async ({ where }: any) =>
      where.id === sessId2
        ? { id: sessId2, userId, assessmentId: 'asm-101', status: dbStatus2, submittedAt: new Date() }
        : null;
    (prisma.assessmentSession as any).updateMany = async ({ where, data }: any) => {
      if (where.id === sessId2 && dbStatus2 === where.status) {
        dbStatus2 = data.status;
        return { count: 1 };
      }
      return { count: 0 };
    };
    (prisma.assessmentResult as any).findUnique = async ({ where }: any) =>
      where.sessionId === sessId2 ? dbResult2 : null;

    const r2 = createMockRes();
    await AssessmentController.submitAssessment({ user: { userId }, params: { sessionId: sessId2 }, body: {} } as any, r2);
    assert.equal(r2.statusCode, 200);
    assert.equal(evalCount, 1); // MUST NOT re-evaluate
    assert.equal(dbStatus2, 'SUBMITTED');
  } finally {
    (prisma.assessmentSession as any).findUnique = origFindSess;
    (prisma.assessmentSession as any).updateMany = origUpdateMany;
    (prisma.assessmentResult as any).findUnique = origFindRes;
    (prisma as any).$transaction = origTx;
    (EvaluationService as any).evaluateAssessmentSubmission = origEval;
  }
});

test('Fencing token prevents expired lease owner from finalizing or overwriting after another worker reclaims lease', async () => {
  const sessId = `fence-sess-${Date.now()}`;
  const userId = 'fence-user-1';
  let dbStatus = 'ACTIVE';
  let dbLeaseToken: string | null = null;
  let dbLeaseExpiresAt: Date | null = null;
  let dbResult: any = null;
  let evalNumber = 0;

  const origFindSess = prisma.assessmentSession.findUnique;
  const origUpdateMany = prisma.assessmentSession.updateMany;
  const origFindRes = prisma.assessmentResult.findUnique;
  const origTx = prisma.$transaction;
  const origEval = EvaluationService.evaluateAssessmentSubmission;

  try {
    (prisma.assessmentSession as any).findUnique = async ({ where }: any) =>
      where.id === sessId
        ? { id: sessId, userId, assessmentId: 'asm-101', status: dbStatus, submissionLeaseExpiresAt: dbLeaseExpiresAt, submissionLeaseToken: dbLeaseToken }
        : null;

    (prisma.assessmentSession as any).updateMany = async ({ where, data }: any) => {
      if (where.id !== sessId || dbStatus !== where.status) return { count: 0 };
      if (where.submissionLeaseToken !== undefined && dbLeaseToken !== where.submissionLeaseToken) return { count: 0 };
      if (where.OR && dbLeaseExpiresAt && dbLeaseExpiresAt >= where.OR[0].submissionLeaseExpiresAt.lt) return { count: 0 };
      dbStatus = data.status;
      if (data.submissionLeaseExpiresAt !== undefined) dbLeaseExpiresAt = data.submissionLeaseExpiresAt;
      if (data.submissionLeaseToken !== undefined) dbLeaseToken = data.submissionLeaseToken;
      return { count: 1 };
    };

    (prisma.assessmentResult as any).findUnique = async ({ where }: any) =>
      where.sessionId === sessId ? dbResult : null;

    (prisma as any).$transaction = async (fn: any) => {
      const tx = {
        assessmentSession: {
          updateMany: async ({ where, data }: any) => {
            if (where.id !== sessId || dbStatus !== where.status) return { count: 0 };
            if (where.submissionLeaseToken !== undefined && dbLeaseToken !== where.submissionLeaseToken) return { count: 0 };
            dbStatus = data.status;
            if (data.submissionLeaseExpiresAt !== undefined) dbLeaseExpiresAt = data.submissionLeaseExpiresAt;
            if (data.submissionLeaseToken !== undefined) dbLeaseToken = data.submissionLeaseToken;
            return { count: 1 };
          },
        },
        assessmentResult: {
          upsert: async ({ create }: any) => {
            dbResult = create;
            return create;
          },
        },
      };
      return fn(tx);
    };

    (EvaluationService as any).evaluateAssessmentSubmission = async () => {
      evalNumber += 1;
      const myRun = evalNumber;
      if (myRun === 1) {
        // Worker 1 stalls; simulate lease expiry and Worker 2 reclaiming
        dbLeaseExpiresAt = new Date(Date.now() - 10_000);
        const r2 = createMockRes();
        await AssessmentController.submitAssessment({ user: { userId }, params: { sessionId: sessId }, body: {} } as any, r2);
        assert.equal(r2.statusCode, 200);
      }
      return {
        overallScore: myRun === 1 ? 10 : 95, // Worker 1 stale score 10 must NOT overwrite Worker 2 score 95
        totalMarks: 100,
        obtainedMarks: myRun === 1 ? 10 : 95,
        mcqScore: myRun === 1 ? 10 : 95,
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
        aiReport: `run-${myRun}`,
        evaluationStatus: 'COMPLETED',
        evaluatorVersion: 'test',
        auditTrail: [],
      };
    };

    const r1 = createMockRes();
    await AssessmentController.submitAssessment({ user: { userId }, params: { sessionId: sessId }, body: {} } as any, r1);
    assert.equal(r1.statusCode, 409);
    assert.equal(dbStatus, 'SUBMITTED');
    assert.equal(dbResult.overallScore, 95);
  } finally {
    (prisma.assessmentSession as any).findUnique = origFindSess;
    (prisma.assessmentSession as any).updateMany = origUpdateMany;
    (prisma.assessmentResult as any).findUnique = origFindRes;
    (prisma as any).$transaction = origTx;
    (EvaluationService as any).evaluateAssessmentSubmission = origEval;
  }
});
