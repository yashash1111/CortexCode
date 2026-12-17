import test from 'node:test';
import assert from 'node:assert/strict';
import { executeCandidateCode } from '../services/codeExecutionService';
import { EvaluationService } from '../services/evaluationService';
import { AssessmentController } from '../controllers/assessment.controller';

function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64');
}

function createMockRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test('executeCandidateCode fails closed (serviceUnavailable) when JUDGE0_API_URL is unset', async () => {
  const prevUrl = process.env.JUDGE0_API_URL;
  delete process.env.JUDGE0_API_URL;
  try {
    const res = await executeCandidateCode('console.log(42)', 'javascript', [
      { input: '', expectedOutput: '42' },
    ]);
    assert.equal(res.success, false);
    assert.equal(res.serviceUnavailable, true);
    assert.equal(res.statusLabel, 'Execution Service Unavailable');
    assert.equal(res.passedCount, 0);
    assert.equal(res.totalCount, 1);
  } finally {
    if (prevUrl !== undefined) process.env.JUDGE0_API_URL = prevUrl;
  }
});

test('executeCandidateCode rejects empty code and unsupported languages', async () => {
  const emptyRes = await executeCandidateCode('   ', 'javascript', []);
  assert.equal(emptyRes.success, false);
  assert.equal(emptyRes.error, 'Empty code submitted');

  const prevUrl = process.env.JUDGE0_API_URL;
  process.env.JUDGE0_API_URL = 'https://judge0.local.test';
  try {
    const badLang = await executeCandidateCode('print(1)', 'brainfuck', []);
    assert.equal(badLang.success, false);
    assert.match(badLang.error || '', /Unsupported language/i);
  } finally {
    if (prevUrl === undefined) delete process.env.JUDGE0_API_URL;
    else process.env.JUDGE0_API_URL = prevUrl;
  }
});

test('executeCandidateCode encodes base64 and handles Accepted, Wrong Answer, Compile Error, TLE, MLE, Runtime Error, and Polling', async () => {
  const prevUrl = process.env.JUDGE0_API_URL;
  const prevKey = process.env.JUDGE0_API_KEY;
  const origFetch = globalThis.fetch;

  process.env.JUDGE0_API_URL = 'https://judge0.local.test';
  process.env.JUDGE0_API_KEY = 'test-token-123';

  try {
    // 1. Accepted + base64 verification
    globalThis.fetch = (async (url: any, init: any) => {
      assert.equal(String(url), 'https://judge0.local.test/submissions?base64_encoded=true&wait=true');
      assert.equal(init.headers['X-Auth-Token'], 'test-token-123');
      const body = JSON.parse(init.body);
      assert.equal(Buffer.from(body.source_code, 'base64').toString('utf8'), 'print(input())');
      assert.equal(Buffer.from(body.stdin, 'base64').toString('utf8'), 'hello');
      assert.equal(body.enable_network, false);
      return new Response(
        JSON.stringify({
          stdout: b64('hello\n'),
          stderr: null,
          compile_output: null,
          time: '0.02',
          memory: 4096,
          status: { id: 3, description: 'Accepted' },
        }),
        { status: 200 }
      );
    }) as any;

    const ok = await executeCandidateCode('print(input())', 'python', [
      { input: 'hello', expectedOutput: 'hello' },
    ]);
    assert.equal(ok.success, true);
    assert.equal(ok.statusLabel, 'Accepted');
    assert.equal(ok.passedCount, 1);

    // 2. Wrong Answer
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          stdout: b64('999'),
          status: { id: 3, description: 'Accepted' },
          time: '0.01',
          memory: 2048,
        }),
        { status: 200 }
      )) as any;
    const wa = await executeCandidateCode('console.log(999)', 'javascript', [
      { input: '', expectedOutput: '42' },
    ]);
    assert.equal(wa.success, false);
    assert.equal(wa.statusLabel, 'Wrong Answer');
    assert.equal(wa.passedCount, 0);

    // 3. Compilation Error fails fast across multiple test cases
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          compile_output: b64('error: expected ;'),
          status: { id: 6, description: 'Compilation Error' },
        }),
        { status: 200 }
      );
    }) as any;
    const ce = await executeCandidateCode('int main() { return 0 }', 'cpp', [
      { input: '1', expectedOutput: '1' },
      { input: '2', expectedOutput: '2' },
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(ce.success, false);
    assert.equal(ce.statusLabel, 'Compilation Error');
    assert.equal(ce.totalCount, 2);

    // 4. Time Limit Exceeded
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ status: { id: 5, description: 'Time Limit Exceeded' }, time: '2.00' }),
        { status: 200 }
      )) as any;
    const tle = await executeCandidateCode('while(true){}', 'javascript', [{ input: '', expectedOutput: '1' }]);
    assert.equal(tle.statusLabel, 'Time Limit Exceeded');

    // 5. Memory Limit Exceeded
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          stderr: b64('std::bad_alloc'),
          memory: 128000,
          status: { id: 12, description: 'Runtime Error (Other)' },
        }),
        { status: 200 }
      )) as any;
    const mle = await executeCandidateCode('new Array(1e9)', 'cpp', [{ input: '', expectedOutput: '1' }]);
    assert.equal(mle.statusLabel, 'Memory Limit Exceeded');

    // 6. Runtime Error
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          stderr: b64('ZeroDivisionError: division by zero'),
          memory: 3000,
          status: { id: 11, description: 'Runtime Error (NZEC)' },
        }),
        { status: 200 }
      )) as any;
    const re = await executeCandidateCode('1/0', 'python', [{ input: '', expectedOutput: '1' }]);
    assert.equal(re.statusLabel, 'Runtime Error');

    // 7. Async Polling (status 1 -> status 3)
    let pollCalls = 0;
    globalThis.fetch = (async (url: any) => {
      pollCalls += 1;
      if (String(url).includes('wait=true')) {
        return new Response(
          JSON.stringify({ token: 'tok_abc', status: { id: 1, description: 'In Queue' } }),
          { status: 201 }
        );
      }
      return new Response(
        JSON.stringify({ stdout: b64('done'), status: { id: 3, description: 'Accepted' }, time: '0.01', memory: 1024 }),
        { status: 200 }
      );
    }) as any;
    const polled = await executeCandidateCode('print("done")', 'python', [{ input: '', expectedOutput: 'done' }]);
    assert.equal(pollCalls, 2);
    assert.equal(polled.success, true);
    assert.equal(polled.statusLabel, 'Accepted');

    // 8. Provider HTTP 500 -> serviceUnavailable
    globalThis.fetch = (async () => new Response('Bad Gateway', { status: 502 })) as any;
    const down = await executeCandidateCode('console.log(1)', 'javascript', [{ input: '', expectedOutput: '1' }]);
    assert.equal(down.serviceUnavailable, true);
    assert.equal(down.statusLabel, 'Execution Service Unavailable');
  } finally {
    globalThis.fetch = origFetch;
    if (prevUrl === undefined) delete process.env.JUDGE0_API_URL;
    else process.env.JUDGE0_API_URL = prevUrl;
    if (prevKey === undefined) delete process.env.JUDGE0_API_KEY;
    else process.env.JUDGE0_API_KEY = prevKey;
  }
});

test('EvaluationService.evaluateCoding awards 0 marks when Judge0 is unavailable', async () => {
  const prevUrl = process.env.JUDGE0_API_URL;
  delete process.env.JUDGE0_API_URL;
  try {
    const detail = await EvaluationService.evaluateCoding(
      { id: 'q-code-1', points: 30, testCases: [{ input: '1', expectedOutput: '1' }] },
      { codeAnswer: 'console.log(1)', codeLanguage: 'javascript' }
    );
    assert.equal(detail.marksAwarded, 0);
    assert.equal(detail.compilationStatus, 'ERROR');
    assert.equal(detail.passedTests, 0);
    assert.equal(detail.aiCodeReview.codeQualityScore, 0);
  } finally {
    if (prevUrl !== undefined) process.env.JUDGE0_API_URL = prevUrl;
  }
});

test('AssessmentController enforces auth, input bounds, fail-closed 503, and no fake fallback results', async () => {
  const prevUrl = process.env.JUDGE0_API_URL;
  delete process.env.JUDGE0_API_URL;
  try {
    // Unauthenticated runCode -> 401
    const res401 = createMockRes();
    await AssessmentController.runCode({ params: { sessionId: 's1' }, body: {} } as any, res401);
    assert.equal(res401.statusCode, 401);

    // Oversized code -> 400
    const res400 = createMockRes();
    await AssessmentController.runCode(
      {
        user: { userId: 'u-test-1' },
        params: { sessionId: 's1' },
        body: { code: 'x'.repeat(100_001), language: 'javascript' },
      } as any,
      res400
    );
    assert.equal(res400.statusCode, 400);

    // Fail-closed 503 when Judge0 unset
    const res503 = createMockRes();
    await AssessmentController.runCode(
      {
        user: { userId: 'u-test-1' },
        params: { sessionId: 's1' },
        body: { code: 'console.log(1)', language: 'javascript', testCases: [{ input: '', expectedOutput: '1' }] },
      } as any,
      res503
    );
    assert.equal(res503.statusCode, 503);
    assert.equal(res503.body.data.result.serviceUnavailable, true);

    // getResult for nonexistent session -> 404 (no fake 84% fallback)
    const res404 = createMockRes();
    await AssessmentController.getResult(
      { user: { userId: 'u-test-1' }, params: { sessionId: 'nonexistent-sess' } } as any,
      res404
    );
    assert.equal(res404.statusCode, 404);
  } finally {
    if (prevUrl !== undefined) process.env.JUDGE0_API_URL = prevUrl;
  }
});

test('AssessmentController enforces creator/candidate RBAC, hides answer keys, and prevents cross-user access', async () => {
  const creatorReq = { user: { userId: 'creator-u1', name: 'Creator' } };
  const otherReq = { user: { userId: 'other-u2', name: 'Other' } };

  // Create assessment as creator-u1
  const createRes = createMockRes();
  await AssessmentController.create(
    {
      ...creatorReq,
      body: {
        title: 'Security Audit Exam',
        durationMinutes: 30,
        status: 'PUBLISHED',
        questions: [
          {
            id: 'q-sec-1',
            type: 'MCQ',
            prompt: '2+2?',
            options: [{ id: 'A', text: '3' }, { id: 'B', text: '4' }],
            correctAnswer: 'B',
            hiddenTests: [{ input: 'secret', expectedOutput: '4' }],
            points: 10,
          },
        ],
      },
    } as any,
    createRes
  );
  assert.equal(createRes.statusCode, 201);
  const asmId = createRes.body.data.assessment.id;

  // Non-creator requesting view=creator -> 403
  const creatorView403 = createMockRes();
  await AssessmentController.getById(
    { ...otherReq, params: { id: asmId }, query: { view: 'creator' } } as any,
    creatorView403
  );
  assert.equal(creatorView403.statusCode, 403);

  // Candidate view strips correctAnswer & hiddenTests
  const candView = createMockRes();
  await AssessmentController.getById(
    { ...otherReq, params: { id: asmId }, query: { view: 'candidate' } } as any,
    candView
  );
  assert.equal(candView.statusCode, 200);
  const q0 = candView.body.data.assessment.questions[0];
  assert.equal(q0.correctAnswer, undefined);
  assert.equal(q0.hiddenTests, undefined);

  // Non-creator cannot update, publish, analytics, or export -> 403
  const upd403 = createMockRes();
  await AssessmentController.update({ ...otherReq, params: { id: asmId }, body: { title: 'Hacked' } } as any, upd403);
  assert.equal(upd403.statusCode, 403);

  const pub403 = createMockRes();
  await AssessmentController.publish({ ...otherReq, params: { id: asmId } } as any, pub403);
  assert.equal(pub403.statusCode, 403);

  const ana403 = createMockRes();
  await AssessmentController.getAssessmentAnalytics({ ...otherReq, params: { id: asmId } } as any, ana403);
  assert.equal(ana403.statusCode, 403);

  const exp403 = createMockRes();
  await AssessmentController.exportResults({ ...otherReq, params: { id: asmId }, query: {} } as any, exp403);
  assert.equal(exp403.statusCode, 403);

  // Start session as other-u2
  const startRes = createMockRes();
  await AssessmentController.startSession({ ...otherReq, params: { id: asmId } } as any, startRes);
  assert.equal(startRes.statusCode, 200);
  const sessionId = startRes.body.data.session.id;

  // creator-u1 cannot hijack other-u2's session or proctoring -> 403
  const crossGet = createMockRes();
  await AssessmentController.getSession({ ...creatorReq, params: { sessionId } } as any, crossGet);
  assert.equal(crossGet.statusCode, 403);

  const crossProctor = createMockRes();
  await AssessmentController.recordProctoringViolation(
    { ...creatorReq, params: { sessionId }, body: { type: 'TAB_SWITCH' } } as any,
    crossProctor
  );
  assert.equal(crossProctor.statusCode, 403);
});

test('AssessmentController prevents concurrent duplicate submissions, enforces state transitions, and strips forged scores', async () => {
  const userReq = { user: { userId: `cand-${Date.now()}`, name: 'Candidate' } };
  const startRes = createMockRes();
  await AssessmentController.startSession({ ...userReq, params: { id: 'asm-101' } } as any, startRes);
  assert.equal(startRes.statusCode, 200);
  const sessionId = startRes.body.data.session.id;

  // Invalid proctoring event -> 400
  const badProctor = createMockRes();
  await AssessmentController.recordProctoringViolation(
    { ...userReq, params: { sessionId }, body: { type: 'FORGED_EVENT' } } as any,
    badProctor
  );
  assert.equal(badProctor.statusCode, 400);

  // Concurrent submitAssessment calls -> both resolve cleanly to the exact same result ID
  const subRes1 = createMockRes();
  const subRes2 = createMockRes();
  await Promise.all([
    AssessmentController.submitAssessment(
      {
        ...userReq,
        params: { sessionId },
        body: {
          answers: [
            {
              questionId: 'q-dsa-1',
              selectedOption: 'A', // wrong answer on asm-101
              marksAwarded: 999, // forged score attempt
              overallScore: 100,
            },
          ],
        },
      } as any,
      subRes1
    ),
    AssessmentController.submitAssessment(
      { ...userReq, params: { sessionId }, body: { answers: [] } } as any,
      subRes2
    ),
  ]);

  assert.equal(subRes1.statusCode, 200);
  assert.equal(subRes2.statusCode, 200);
  assert.equal(subRes1.body.data.result.id, subRes2.body.data.result.id);
  // Forged marksAwarded: 999 must not inflate mcqScore
  assert.equal(subRes1.body.data.result.mcqScore < 100, true);

  // Post-submission saveAnswer -> 409
  const postSave = createMockRes();
  await AssessmentController.saveAnswer(
    { ...userReq, params: { sessionId }, body: { questionId: 'q-dsa-1', selectedOption: 'B' } } as any,
    postSave
  );
  assert.equal(postSave.statusCode, 409);

  // Non-creator cannot call reviewAssessment -> 403
  const rev403 = createMockRes();
  await AssessmentController.reviewAssessment(
    { ...userReq, params: { sessionId }, body: { newScore: 100 } } as any,
    rev403
  );
  assert.equal(rev403.statusCode, 403);

  // getHistory only returns this user's own submitted result (no hardcoded fake items)
  const histRes = createMockRes();
  await AssessmentController.getHistory(userReq as any, histRes);
  assert.equal(histRes.statusCode, 200);
  assert.equal(histRes.body.data.history.length, 1);
  assert.equal(histRes.body.data.history[0].sessionId, sessionId);
});

test('Proctoring violations terminate session at 3 violations and block further submission', async () => {
  const userReq = { user: { userId: `proctor-${Date.now()}`, name: 'ProctorCand' } };
  const startRes = createMockRes();
  await AssessmentController.startSession({ ...userReq, params: { id: 'asm-101' } } as any, startRes);
  const sessionId = startRes.body.data.session.id;

  const eventTypes = ['TAB_SWITCH', 'FULLSCREEN_EXIT', 'TAB_SWITCH'];
  for (let i = 0; i < 3; i++) {
    if (i === 2) {
      await new Promise((res) => setTimeout(res, 2100));
    }
    const r = createMockRes();
    await AssessmentController.recordProctoringViolation(
      { ...userReq, params: { sessionId }, body: { type: eventTypes[i], details: `Violation #${i + 1}` } } as any,
      r
    );
    assert.equal(r.statusCode, 200);
    if (i === 2) assert.equal(r.body.data.terminated, true);
  }

  const subBlocked = createMockRes();
  await AssessmentController.submitAssessment({ ...userReq, params: { sessionId }, body: {} } as any, subBlocked);
  assert.equal(subBlocked.statusCode, 409);
});
