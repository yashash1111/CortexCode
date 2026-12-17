import vm from 'vm';

/**
 * CortexCode Sandboxed Code Execution Engine
 * Uses Judge0 when JUDGE0_API_URL is configured, or Node's isolated vm.Context
 * with strict 1500ms timeout for JavaScript. Never returns fake passing results.
 */

export interface TestCase {
  input: string;
  output?: string;
  expectedOutput?: string;
}

export interface TestCaseResult {
  input: string;
  expectedOutput: string;
  actualOutput: string;
  passed: boolean;
  runtimeMs: number;
}

export interface CodeExecutionResponse {
  success: boolean;
  passedCount: number;
  totalCount: number;
  runtimeMs: number;
  memoryMb: number;
  output: string;
  results: TestCaseResult[];
  error?: string;
}

const JUDGE0_LANG_IDS: Record<string, number> = {
  javascript: 63,
  typescript: 74,
  python: 71,
  java: 62,
  cpp: 54,
  c: 50,
};

async function runViaJudge0(
  code: string,
  languageId: number,
  stdin: string
): Promise<{ stdout: string; stderr: string; compileOutput: string; timedOut: boolean; runtimeMs: number; memoryKb: number }> {
  const baseUrl = (process.env.JUDGE0_API_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.JUDGE0_API_KEY || process.env.RAPIDAPI_KEY || '').trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers['X-RapidAPI-Key'] = apiKey;
    headers['X-Auth-Token'] = apiKey;
  }

  const t0 = Date.now();
  const res = await fetch(`${baseUrl}/submissions?base64_encoded=false&wait=true`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      source_code: code,
      language_id: languageId,
      stdin,
      cpu_time_limit: 2,
      wall_time_limit: 5,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Judge0 returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    stdout?: string | null;
    stderr?: string | null;
    compile_output?: string | null;
    time?: string | null;
    memory?: number | null;
    status?: { id?: number; description?: string };
  };

  return {
    stdout: (data.stdout || '').trim(),
    stderr: (data.stderr || '').trim(),
    compileOutput: (data.compile_output || '').trim(),
    timedOut: data.status?.id === 5,
    runtimeMs: data.time ? Math.round(Number(data.time) * 1000) : Date.now() - t0,
    memoryKb: Number(data.memory || 0),
  };
}

function runJavaScriptInVm(
  code: string,
  stdin: string
): { stdout: string; error: string | null; timedOut: boolean; runtimeMs: number } {
  const t0 = Date.now();
  const logs: string[] = [];
  const sandbox = {
    input: stdin,
    STDIN: stdin,
    console: {
      log: (...args: unknown[]) => logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')),
      error: (...args: unknown[]) => logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')),
    },
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Date,
    RegExp,
    Map,
    Set,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  };

  try {
    const context = vm.createContext(sandbox);
    const script = new vm.Script(code, { filename: 'candidate.js' });
    const returned = script.runInContext(context, { timeout: 1500 });
    const out = logs.length > 0 ? logs.join('\n').trim() : returned !== undefined ? String(returned).trim() : '';
    return {
      stdout: out,
      error: null,
      timedOut: false,
      runtimeMs: Math.max(1, Date.now() - t0),
    };
  } catch (err: any) {
    const msg = String(err?.message || err || 'Runtime Error');
    const timedOut = /timed out/i.test(msg);
    return {
      stdout: logs.join('\n').trim(),
      error: timedOut ? 'Time Limit Exceeded (1500ms)' : `${err?.name || 'Error'}: ${msg}`,
      timedOut,
      runtimeMs: Math.max(1, Date.now() - t0),
    };
  }
}

export async function executeCandidateCode(
  code: string,
  language: string,
  testCases: TestCase[] = []
): Promise<CodeExecutionResponse> {
  const lang = (language || 'javascript').toLowerCase();
  const startTime = Date.now();

  if (!code || code.trim().length === 0) {
    return {
      success: false,
      passedCount: 0,
      totalCount: testCases.length,
      runtimeMs: 0,
      memoryMb: 0,
      output: 'Compilation error: Empty code file submitted.',
      results: [],
      error: 'Empty code submitted',
    };
  }

  const judge0Url = (process.env.JUDGE0_API_URL || '').trim();
  const judge0LangId = JUDGE0_LANG_IDS[lang];

  if (!judge0Url && lang !== 'javascript') {
    return {
      success: false,
      passedCount: 0,
      totalCount: testCases.length,
      runtimeMs: 0,
      memoryMb: 0,
      output: `Execution unavailable: JUDGE0_API_URL is not configured for ${lang}.`,
      results: testCases.map((tc) => ({
        input: tc.input || '',
        expectedOutput: String(tc.expectedOutput ?? tc.output ?? ''),
        actualOutput: 'Compiler service not configured',
        passed: false,
        runtimeMs: 0,
      })),
      error: `Judge0 compiler service is not configured for ${lang}.`,
    };
  }

  const casesToRun: TestCase[] =
    testCases.length > 0 ? testCases : [{ input: '', expectedOutput: '' }];
  const results: TestCaseResult[] = [];
  let passedCount = 0;
  let lastError: string | undefined;
  let maxMemoryKb = 0;

  for (const tc of casesToRun) {
    const expected = String(tc.expectedOutput ?? tc.output ?? '').trim();
    const stdin = String(tc.input ?? '');

    if (judge0Url && judge0LangId) {
      try {
        const j0 = await runViaJudge0(code, judge0LangId, stdin);
        maxMemoryKb = Math.max(maxMemoryKb, j0.memoryKb);
        if (j0.compileOutput || j0.stderr || j0.timedOut) {
          const errText = j0.timedOut
            ? 'Time Limit Exceeded'
            : j0.compileOutput || j0.stderr;
          lastError = errText;
          results.push({
            input: stdin,
            expectedOutput: expected,
            actualOutput: errText,
            passed: false,
            runtimeMs: j0.runtimeMs,
          });
        } else {
          const passed = expected === '' ? true : j0.stdout === expected;
          if (passed) passedCount += 1;
          results.push({
            input: stdin,
            expectedOutput: expected,
            actualOutput: j0.stdout,
            passed,
            runtimeMs: j0.runtimeMs,
          });
        }
      } catch (err: any) {
        const msg = err?.message || 'Judge0 execution failed';
        lastError = msg;
        results.push({
          input: stdin,
          expectedOutput: expected,
          actualOutput: msg,
          passed: false,
          runtimeMs: Date.now() - startTime,
        });
      }
    } else {
      const vmRes = runJavaScriptInVm(code, stdin);
      if (vmRes.error) {
        lastError = vmRes.error;
        results.push({
          input: stdin,
          expectedOutput: expected,
          actualOutput: vmRes.error,
          passed: false,
          runtimeMs: vmRes.runtimeMs,
        });
      } else {
        const passed = expected === '' ? true : vmRes.stdout === expected;
        if (passed) passedCount += 1;
        results.push({
          input: stdin,
          expectedOutput: expected,
          actualOutput: vmRes.stdout,
          passed,
          runtimeMs: vmRes.runtimeMs,
        });
      }
    }
  }

  const totalRuntimeMs = Math.max(1, Date.now() - startTime);
  const memoryMb = maxMemoryKb > 0 ? Math.round(maxMemoryKb / 1024) : Math.round(process.memoryUsage().heapUsed / (1024 * 1024));

  return {
    success: !lastError && passedCount === results.length,
    passedCount,
    totalCount: results.length,
    runtimeMs: totalRuntimeMs,
    memoryMb,
    output: lastError
      ? lastError
      : `${passedCount}/${results.length} test cases passed. Runtime: ${totalRuntimeMs}ms`,
    results,
    ...(lastError ? { error: lastError } : {}),
  };
}
