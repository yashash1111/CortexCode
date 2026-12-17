/**
 * CortexCode Isolated Code Execution Engine
 * Strictly delegates untrusted candidate code to an external isolated Judge0
 * sandbox (cgroups/namespaces, non-root, network disabled, CPU/memory/process limits).
 * Never executes untrusted code inside the Express API process.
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
  serviceUnavailable?: boolean;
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

const MAX_OUTPUT_CHARS = 16_384;

function truncateOutput(text?: string | null): string {
  const s = (text || '').trim();
  return s.length > MAX_OUTPUT_CHARS ? `${s.slice(0, MAX_OUTPUT_CHARS)}\n...[truncated]` : s;
}

async function runViaJudge0(
  code: string,
  languageId: number,
  stdin: string
): Promise<{
  stdout: string;
  stderr: string;
  compileOutput: string;
  timedOut: boolean;
  statusDescription: string;
  runtimeMs: number;
  memoryKb: number;
}> {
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
      memory_limit: 128_000,
      max_processes_and_or_threads: 30,
      max_file_size: 1024,
      enable_network: false,
    }),
    signal: AbortSignal.timeout(12_000),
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
    stdout: truncateOutput(data.stdout),
    stderr: truncateOutput(data.stderr),
    compileOutput: truncateOutput(data.compile_output),
    timedOut: data.status?.id === 5,
    statusDescription: data.status?.description || 'Unknown',
    runtimeMs: data.time ? Math.round(Number(data.time) * 1000) : Date.now() - t0,
    memoryKb: Number(data.memory || 0),
  };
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

  if (!judge0Url) {
    const msg = 'Secure isolated code execution service (Judge0) is not configured (JUDGE0_API_URL missing).';
    return {
      success: false,
      serviceUnavailable: true,
      passedCount: 0,
      totalCount: testCases.length,
      runtimeMs: 0,
      memoryMb: 0,
      output: msg,
      results: testCases.map((tc) => ({
        input: tc.input || '',
        expectedOutput: String(tc.expectedOutput ?? tc.output ?? ''),
        actualOutput: 'Execution service unavailable',
        passed: false,
        runtimeMs: 0,
      })),
      error: msg,
    };
  }

  if (!judge0LangId) {
    const msg = `Unsupported language: ${lang}. Supported languages: ${Object.keys(JUDGE0_LANG_IDS).join(', ')}.`;
    return {
      success: false,
      passedCount: 0,
      totalCount: testCases.length,
      runtimeMs: 0,
      memoryMb: 0,
      output: msg,
      results: [],
      error: msg,
    };
  }

  const casesToRun: TestCase[] =
    testCases.length > 0 ? testCases : [{ input: '', expectedOutput: '' }];
  const results: TestCaseResult[] = [];
  let passedCount = 0;
  let lastError: string | undefined;
  let runnerUnavailable = false;
  let maxMemoryKb = 0;

  for (const tc of casesToRun) {
    const expected = String(tc.expectedOutput ?? tc.output ?? '').trim();
    const stdin = String(tc.input ?? '');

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
      runnerUnavailable = true;
      const msg = err?.message || 'Judge0 execution service unavailable';
      lastError = msg;
      results.push({
        input: stdin,
        expectedOutput: expected,
        actualOutput: 'Execution service unavailable',
        passed: false,
        runtimeMs: Date.now() - startTime,
      });
    }
  }

  const totalRuntimeMs = Math.max(1, Date.now() - startTime);
  const memoryMb = maxMemoryKb > 0 ? Math.round(maxMemoryKb / 1024) : 0;

  return {
    success: !lastError && passedCount === results.length,
    ...(runnerUnavailable ? { serviceUnavailable: true } : {}),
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
