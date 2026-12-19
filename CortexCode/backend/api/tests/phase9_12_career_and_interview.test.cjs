const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-phase912-32-chars-min';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-phase912-32-chars';

const prisma = require('../dist/config/prisma').default;
const { INDIA_LOCATIONS, validateIndianLocation } = require('../dist/modules/profile/data/indiaLocations');
const { INDIA_EMPLOYER_PORTALS } = require('../dist/modules/resume-analyzer/data/indiaCompanies');
const { findLiveMatchingJobs } = require('../dist/modules/resume-analyzer/services/liveJobMatcher');
const { MockInterviewService } = require('../dist/modules/mock-interviews/services/mockInterview.service');
const { MockInterviewAIService } = require('../dist/modules/mock-interviews/services/mockInterviewAI.service');
const { MockInterviewEvaluationService } = require('../dist/modules/mock-interviews/services/mockInterviewEvaluation.service');

test('INDIA_LOCATIONS includes all 28 States and 8 Union Territories and validates State/City pairs', () => {
  const states = INDIA_LOCATIONS.filter((r) => r.type === 'State');
  const uts = INDIA_LOCATIONS.filter((r) => r.type === 'Union Territory');

  assert.equal(states.length, 28, 'Expected 28 Indian States');
  assert.equal(uts.length, 8, 'Expected 8 Union Territories');
  assert.equal(INDIA_LOCATIONS.length, 36);

  const blr = validateIndianLocation('Karnataka', 'Bengaluru');
  assert.equal(blr.valid, true);
  assert.equal(blr.formatted, 'Bengaluru, Karnataka, India');

  const delhi = validateIndianLocation('Delhi', 'New Delhi');
  assert.equal(delhi.valid, true);
  assert.equal(delhi.formatted, 'New Delhi, Delhi, India');

  const kochi = validateIndianLocation('Kerala', 'Kochi');
  assert.equal(kochi.valid, true);
  assert.equal(kochi.formatted, 'Kochi, Kerala, India');

  const mismatch = validateIndianLocation('Karnataka', 'Mumbai');
  assert.equal(mismatch.valid, false);
  assert.ok(mismatch.message);

  const badState = validateIndianLocation('Narnia', 'Bengaluru');
  assert.equal(badState.valid, false);
});

test('findLiveMatchingJobs prioritizes India employers with honest official portal metadata and no fabricated salaries', async () => {
  assert.ok(INDIA_EMPLOYER_PORTALS.length >= 30, 'Expected at least 30 India-priority employers');

  const profile = {
    skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker'],
    roles: ['Full Stack Engineer', 'Software Engineer'],
    experienceYears: 2,
    experienceLevel: 'Mid-Level',
    education: ['B.Tech Computer Science'],
    preferredLocations: ['Bengaluru, Karnataka, India'],
    keywords: ['TypeScript', 'React', 'Node.js', 'REST APIs'],
    summary: 'Full-stack engineer building scalable Node.js and React applications in India.',
  };

  const { jobs, sourcesQueried } = await findLiveMatchingJobs(profile, 45);
  assert.ok(Array.isArray(sourcesQueried) && sourcesQueried.length >= 1);
  assert.ok(jobs.length >= 20, `Expected >= 20 recommendations, got ${jobs.length}`);

  const portalJobs = jobs.filter((j) => j.isOfficialCareerPortal);
  assert.ok(portalJobs.length >= 20, 'Expected India official career portal matches');

  const companyNames = new Set(portalJobs.map((j) => j.company));
  for (const expected of ['TCS (Tata Consultancy Services)', 'Infosys', 'Zoho', 'Razorpay', 'Flipkart', 'Google India']) {
    assert.ok(companyNames.has(expected), `Expected ${expected} in India employer recommendations`);
  }

  for (const portal of portalJobs) {
    assert.equal(portal.countryPriority, 'india');
    assert.equal(portal.availabilityStatus, 'official_portal_unverified');
    assert.equal(portal.salaryRange, null, 'Official portals must not fabricate salary ranges');
    assert.ok(portal.applyUrl.startsWith('https://'), `Invalid career portal URL for ${portal.company}`);
    assert.ok(portal.state, `Expected Indian state for ${portal.company}`);
  }
});

test('MockInterviewService.prepareAnswerTurn does not block on slow evaluation and returns runBackgroundEvaluation', async () => {
  const origFindFirst = prisma.mockInterviewSession.findFirst;
  const origMsgCreate = prisma.mockInterviewMessage.create;
  const origEvalCreate = prisma.mockInterviewEvaluation.create;
  const origSessionUpdate = prisma.mockInterviewSession.update;
  const origEvaluateAnswer = MockInterviewEvaluationService.evaluateAnswer;

  let evaluationCalled = false;
  let evaluationResolved = false;

  try {
    prisma.mockInterviewSession.findFirst = async ({ where }) => {
      if (where.id !== 'sess-1' || where.userId !== 'user-1') return null;
      return {
        id: 'sess-1',
        userId: 'user-1',
        targetRole: 'Backend Engineer',
        interviewType: 'technical',
        difficulty: 'Intermediate',
        currentDifficulty: 'Intermediate',
        experienceLevel: '1-3 years',
        focusTopics: ['Node.js', 'PostgreSQL'],
        preferredLanguage: 'typescript',
        durationMinutes: 30,
        status: 'active',
        questionsAsked: 1,
        currentTopic: 'Node.js',
        overallScore: null,
        completedAt: null,
        messages: [
          {
            id: 'msg-q1',
            sessionId: 'sess-1',
            role: 'interviewer',
            content: 'Explain how Node.js event loop phases work.',
            questionNumber: 1,
            topic: 'Node.js',
            createdAt: new Date(),
          },
        ],
        evaluations: [],
        report: null,
      };
    };

    prisma.mockInterviewMessage.create = async ({ data }) => ({
      id: 'msg-a1',
      ...data,
      createdAt: new Date(),
    });

    prisma.mockInterviewEvaluation.create = async ({ data }) => ({
      id: 'eval-1',
      ...data,
      createdAt: new Date(),
    });

    prisma.mockInterviewSession.update = async ({ where, data }) => ({
      id: where.id,
      ...data,
    });

    MockInterviewEvaluationService.evaluateAnswer = async () => {
      evaluationCalled = true;
      await new Promise((r) => setTimeout(r, 250));
      evaluationResolved = true;
      return {
        correctnessScore: 84,
        communicationScore: 85,
        problemSolvingScore: 83,
        completenessScore: 82,
        feedback: 'Solid understanding of event loop phases.',
        strengths: ['Clear explanation'],
        weaknesses: ['Could mention timers vs check phase'],
        difficultyAdjustment: 'maintain',
        topic: 'Node.js',
      };
    };

    const startedAt = Date.now();
    const prep = await MockInterviewService.prepareAnswerTurn('user-1', 'sess-1', {
      answer: 'The event loop processes timers, I/O callbacks, poll, check, and close phases.',
      action: 'answer',
    });
    const elapsedMs = Date.now() - startedAt;

    assert.ok(elapsedMs < 150, `prepareAnswerTurn blocked for ${elapsedMs}ms instead of running evaluation in background`);
    assert.equal(evaluationCalled, false, 'Evaluation must not run before runBackgroundEvaluation is invoked');
    assert.equal(typeof prep.runBackgroundEvaluation, 'function');

    // Now invoke background evaluation and verify it completes
    const evalPromise = prep.runBackgroundEvaluation();
    assert.equal(evaluationCalled, true);
    assert.equal(evaluationResolved, false);
    const evalResult = await evalPromise;
    assert.equal(evaluationResolved, true);
    assert.equal(evalResult.correctnessScore, 84);
  } finally {
    prisma.mockInterviewSession.findFirst = origFindFirst;
    prisma.mockInterviewMessage.create = origMsgCreate;
    prisma.mockInterviewEvaluation.create = origEvalCreate;
    prisma.mockInterviewSession.update = origSessionUpdate;
    MockInterviewEvaluationService.evaluateAnswer = origEvaluateAnswer;
  }
});

test('MockInterviewService.pauseSession and restartSession enforce ownership and state rules', async () => {
  const origFindFirst = prisma.mockInterviewSession.findFirst;
  const origUpdate = prisma.mockInterviewSession.update;
  const origMsgCreate = prisma.mockInterviewMessage.create;
  const origTx = prisma.$transaction;
  const origGenOpening = MockInterviewAIService.generateOpeningQuestion;

  try {
    // 404 for missing/non-owned session
    prisma.mockInterviewSession.findFirst = async () => null;
    await assert.rejects(
      () => MockInterviewService.pauseSession('other-user', 'sess-1'),
      (err) => err.status === 404
    );

    // 400 when pausing a completed session
    prisma.mockInterviewSession.findFirst = async () => ({ id: 'sess-1', status: 'completed' });
    await assert.rejects(
      () => MockInterviewService.pauseSession('user-1', 'sess-1'),
      (err) => err.status === 400
    );

    // Valid pause transitions to paused
    let updatedStatus = null;
    prisma.mockInterviewSession.findFirst = async () => ({
      id: 'sess-1',
      userId: 'user-1',
      status: updatedStatus || 'active',
      messages: [],
      evaluations: [],
      report: null,
    });
    prisma.mockInterviewSession.update = async ({ data }) => {
      updatedStatus = data.status;
      return { id: 'sess-1', status: data.status };
    };

    const paused = await MockInterviewService.pauseSession('user-1', 'sess-1');
    assert.equal(updatedStatus, 'paused');
    assert.equal(paused.status, 'paused');

    // Valid restart resets messages, evaluations, reports, and status to created
    let restartedData = null;
    prisma.mockInterviewSession.findFirst = async () => ({
      id: 'sess-1',
      userId: 'user-1',
      targetRole: 'Backend Engineer',
      interviewType: 'technical',
      difficulty: 'Intermediate',
      experienceLevel: '1-3 years',
      focusTopics: ['Node.js'],
      status: 'created',
      questionsAsked: 0,
      messages: [],
      evaluations: [],
      report: null,
    });
    prisma.mockInterviewMessage.create = async ({ data }) => ({
      id: 'msg-open-1',
      ...data,
      createdAt: new Date(),
    });
    MockInterviewAIService.generateOpeningQuestion = async () => ({
      question: 'Welcome! Tell me about your Node.js experience.',
      topic: 'Node.js',
      provider: 'test',
      model: 'test-model',
    });
    let resetCallData = null;
    const txUpdates = [];
    prisma.$transaction = async (fn) => {
      const tx = {
        mockInterviewEvaluation: { deleteMany: async () => ({ count: 1 }) },
        mockInterviewMessage: {
          deleteMany: async () => ({ count: 4 }),
          create: async ({ data }) => ({ id: 'msg-open-1', ...data, createdAt: new Date() }),
        },
        mockInterviewReport: { deleteMany: async () => ({ count: 0 }) },
        mockInterviewSession: {
          update: async ({ data }) => {
            txUpdates.push(data);
            resetCallData = txUpdates[0];
            return { id: 'sess-1', ...data };
          },
        },
      };
      return fn(tx);
    };

    await MockInterviewService.restartSession('user-1', 'sess-1');
    assert.equal(resetCallData.status, 'created');
    assert.equal(resetCallData.questionsAsked, 0);
    assert.equal(txUpdates[txUpdates.length - 1].status, 'in_progress');
    assert.equal(txUpdates[txUpdates.length - 1].questionsAsked, 1);
  } finally {
    prisma.mockInterviewSession.findFirst = origFindFirst;
    prisma.mockInterviewSession.update = origUpdate;
    prisma.mockInterviewMessage.create = origMsgCreate;
    prisma.$transaction = origTx;
    MockInterviewAIService.generateOpeningQuestion = origGenOpening;
  }
});
