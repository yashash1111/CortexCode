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

export type ExecutionStatusLabel =
  | 'Accepted'
  | 'Wrong Answer'
  | 'Compilation Error'
  | 'Runtime Error'
  | 'Time Limit Exceeded'
  | 'Memory Limit Exceeded'
  | 'Execution Service Unavailable';

export interface CodeExecutionResponse {
  success: boolean;
  serviceUnavailable?: boolean;
  statusLabel?: ExecutionStatusLabel;
  passedCount: number;
  totalCount: number;
  runtimeMs: number;
  memoryMb: number;
  output: string;
  results: TestCaseResult[];
  error?: string;
}

export const JUDGE0_LANG_IDS: Record<string, number> = {
  javascript: 63,
  typescript: 74,
  python: 71,
  java: 62,
  cpp: 54,
  c: 50,
};

const MAX_OUTPUT_CHARS = 16_384;
const MAX_POLL_ATTEMPTS = 10;
const POLL_INTERVAL_MS = 500;

function encodeBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function decodeBase64(b64?: string | null): string {
  if (!b64) return '';
  try {
    return Buffer.from(b64, 'base64').toString('utf8');
  } catch {
    return b64;
  }
}

function truncateOutput(text?: string | null): string {
  const s = (text || '').trim();
  return s.length > MAX_OUTPUT_CHARS ? `${s.slice(0, MAX_OUTPUT_CHARS)}\n...[truncated]` : s;
}

interface Judge0SubmissionResponse {
  token?: string;
  stdout?: string | null;
  stderr?: string | null;
  compile_output?: string | null;
  message?: string | null;
  time?: string | null;
  memory?: number | null;
  status?: { id?: number; description?: string };
}

function buildJudge0Headers(): Record<string, string> {
  const apiKey = (process.env.JUDGE0_API_KEY || process.env.RAPIDAPI_KEY || '').trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers['X-RapidAPI-Key'] = apiKey;
    headers['X-Auth-Token'] = apiKey;
  }
  return headers;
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
  memoryExceeded: boolean;
  isCompileError: boolean;
  isInternalError: boolean;
  statusDescription: string;
  runtimeMs: number;
  memoryKb: number;
}> {
  const baseUrl = (process.env.JUDGE0_API_URL || '').trim().replace(/\/+$/, '');
  const headers = buildJudge0Headers();

  const t0 = Date.now();
  const res = await fetch(`${baseUrl}/submissions?base64_encoded=true&wait=true`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      source_code: encodeBase64(code),
      language_id: languageId,
      stdin: encodeBase64(stdin),
      cpu_time_limit: 2,
      wall_time_limit: 5,
      memory_limit: 128_000,
      max_processes_and_or_threads: 30,
      max_file_size: 1024,
      enable_network: false,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    throw new Error(`Judge0 returned HTTP ${res.status}`);
  }

  let data = (await res.json()) as Judge0SubmissionResponse;

  // Poll if Judge0 queued the submission asynchronously (status 1 = In Queue, 2 = Processing)
  let attempts = 0;
  while (
    data.token &&
    (data.status?.id === 1 || data.status?.id === 2) &&
    attempts < MAX_POLL_ATTEMPTS
  ) {
    attempts += 1;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    const pollRes = await fetch(
      `${baseUrl}/submissions/${encodeURIComponent(data.token)}?base64_encoded=true`,
      { headers, signal: AbortSignal.timeout(10_000) }
    );
    if (!pollRes.ok) {
      throw new Error(`Judge0 poll returned HTTP ${pollRes.status}`);
    }
    data = (await pollRes.json()) as Judge0SubmissionResponse;
  }

  const statusId = data.status?.id ?? 0;
  const stdout = truncateOutput(decodeBase64(data.stdout));
  const stderr = truncateOutput(decodeBase64(data.stderr) || decodeBase64(data.message));
  const compileOutput = truncateOutput(decodeBase64(data.compile_output));
  const memoryKb = Number(data.memory || 0);
  const statusDesc = data.status?.description || 'Unknown';
  const memoryExceeded =
    memoryKb >= 128_000 || /memory limit/i.test(statusDesc) || /bad_alloc|out of memory/i.test(stderr);

  return {
    stdout,
    stderr,
    compileOutput,
    timedOut: statusId === 5,
    memoryExceeded,
    isCompileError: statusId === 6 || compileOutput.length > 0,
    isInternalError: statusId === 13 || statusId === 1 || statusId === 2,
    statusDescription: statusDesc,
    runtimeMs: data.time ? Math.round(Number(data.time) * 1000) : Date.now() - t0,
    memoryKb,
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
      statusLabel: 'Execution Service Unavailable',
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
  let statusLabel: ExecutionStatusLabel = 'Accepted';

  for (let i = 0; i < casesToRun.length; i++) {
    const tc = casesToRun[i];
    const expected = String(tc.expectedOutput ?? tc.output ?? '').trim();
    const stdin = String(tc.input ?? '');

    try {
      const j0 = await runViaJudge0(code, judge0LangId, stdin);
      maxMemoryKb = Math.max(maxMemoryKb, j0.memoryKb);

      if (j0.isInternalError) {
        runnerUnavailable = true;
        statusLabel = 'Execution Service Unavailable';
        lastError = `Judge0 internal status: ${j0.statusDescription}`;
        results.push({
          input: stdin,
          expectedOutput: expected,
          actualOutput: 'Execution service unavailable',
          passed: false,
          runtimeMs: j0.runtimeMs,
        });
        continue;
      }

      if (j0.isCompileError) {
        const compileMsg = j0.compileOutput || j0.statusDescription || 'Compilation Error';
        statusLabel = 'Compilation Error';
        lastError = compileMsg;
        // Fail fast on compilation errors so remaining test cases do not waste sandbox quota
        for (let k = i; k < casesToRun.length; k++) {
          results.push({
            input: String(casesToRun[k].input ?? ''),
            expectedOutput: String(casesToRun[k].expectedOutput ?? casesToRun[k].output ?? '').trim(),
            actualOutput: compileMsg,
            passed: false,
            runtimeMs: k === i ? j0.runtimeMs : 0,
          });
        }
        break;
      }

      if (j0.stderr || j0.timedOut || j0.memoryExceeded) {
        const errText = j0.timedOut
          ? 'Time Limit Exceeded'
          : j0.memoryExceeded
            ? 'Memory Limit Exceeded'
            : j0.stderr || j0.statusDescription;
        statusLabel = j0.timedOut
          ? 'Time Limit Exceeded'
          : j0.memoryExceeded
            ? 'Memory Limit Exceeded'
            : 'Runtime Error';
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

  if (runnerUnavailable) {
    statusLabel = 'Execution Service Unavailable';
  } else if (!lastError && passedCount < results.length) {
    statusLabel = 'Wrong Answer';
  }

  return {
    success: !lastError && passedCount === results.length,
    ...(runnerUnavailable ? { serviceUnavailable: true } : {}),
    statusLabel,
    passedCount,
    totalCount: results.length,
    runtimeMs: totalRuntimeMs,
    memoryMb,
    output: lastError
      ? lastError
      : results[0]?.actualOutput || `${passedCount}/${results.length} test cases passed (${totalRuntimeMs}ms).`,
    results,
    ...(lastError ? { error: lastError } : {}),
  };
}
