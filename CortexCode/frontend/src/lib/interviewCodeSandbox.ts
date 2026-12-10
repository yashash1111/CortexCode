import vm from 'vm';

export interface SandboxTestCase {
  name: string;
  inputExpr: string;
  expectedOutput: string;
}

export interface SandboxTestResult {
  name: string;
  input: string;
  expected: string;
  actual: string;
  passed: boolean;
  error?: string;
}

export interface CodeValidationResult {
  executed: boolean;
  mode: 'sandbox_executed' | 'static_analysis_only' | 'not_applicable';
  language: string;
  syntaxValid: boolean;
  syntaxError?: string;
  passedCount: number;
  totalCount: number;
  testResults: SandboxTestResult[];
  summary: string;
}

function normalizeLanguage(lang?: string): string {
  const l = (lang || '').trim().toLowerCase();
  if (l === 'js' || l === 'javascript') return 'javascript';
  if (l === 'ts' || l === 'typescript') return 'typescript';
  if (l === 'py' || l === 'python') return 'python';
  return l || 'unknown';
}

function stripBasicTypeScriptTypes(code: string): string {
  return code
    .replace(/:\s*(?:string|number|boolean|any|void|unknown|never|object)(?:\[\])?(?=[,\)\s=;])/g, '')
    .replace(/\s+as\s+[A-Za-z0-9_<>\[\]|&]+/g, '');
}

function extractEntryFunctionName(code: string): string | null {
  const fnMatch = code.match(/function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/);
  if (fnMatch) return fnMatch[1];
  const arrowMatch = code.match(/(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/);
  if (arrowMatch) return arrowMatch[1];
  return null;
}

export function runIsolatedCodeValidation(params: {
  code?: string;
  language?: string;
  testCases?: SandboxTestCase[];
}): CodeValidationResult {
  const rawCode = (params.code || '').trim();
  const language = normalizeLanguage(params.language);

  if (!rawCode) {
    return {
      executed: false,
      mode: 'not_applicable',
      language,
      syntaxValid: false,
      passedCount: 0,
      totalCount: 0,
      testResults: [],
      summary: 'No code submitted.',
    };
  }

  // JavaScript / TypeScript isolated Node vm execution
  if (language === 'javascript' || language === 'typescript') {
    const jsCode = language === 'typescript' ? stripBasicTypeScriptTypes(rawCode) : rawCode;
    try {
      new vm.Script(jsCode);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Syntax error';
      return {
        executed: true,
        mode: 'sandbox_executed',
        language,
        syntaxValid: false,
        syntaxError: msg,
        passedCount: 0,
        totalCount: params.testCases?.length || 0,
        testResults: [],
        summary: `Syntax/Compilation Error: ${msg}`,
      };
    }

    const testCases = params.testCases || [];
    const fnName = extractEntryFunctionName(jsCode);
    if (!fnName || testCases.length === 0) {
      // Execute top-level script safely to check for runtime errors
      try {
        const ctx = vm.createContext({ Math, Array, Object, String, Number, Boolean, JSON, Map, Set });
        vm.runInContext(jsCode, ctx, { timeout: 1200 });
        return {
          executed: true,
          mode: 'sandbox_executed',
          language,
          syntaxValid: true,
          passedCount: 0,
          totalCount: 0,
          testResults: [],
          summary: 'Code syntax is valid and executed without runtime errors (no automated test cases bound).',
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Runtime error';
        return {
          executed: true,
          mode: 'sandbox_executed',
          language,
          syntaxValid: true,
          passedCount: 0,
          totalCount: 0,
          testResults: [],
          summary: `Runtime Error during isolated execution: ${msg}`,
        };
      }
    }

    const testResults: SandboxTestResult[] = [];
    for (const tc of testCases) {
      try {
        const ctx = vm.createContext({ Math, Array, Object, String, Number, Boolean, JSON, Map, Set });
        const harness = `${jsCode}\n;JSON.stringify(${fnName}(${tc.inputExpr}));`;
        const actualRaw = vm.runInContext(harness, ctx, { timeout: 1200 });
        const actual = typeof actualRaw === 'string' ? actualRaw : String(actualRaw);
        const norm = (s: string) => s.replace(/\s+/g, '');
        const passed = norm(actual) === norm(tc.expectedOutput);
        testResults.push({
          name: tc.name,
          input: tc.inputExpr,
          expected: tc.expectedOutput,
          actual,
          passed,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Runtime error';
        testResults.push({
          name: tc.name,
          input: tc.inputExpr,
          expected: tc.expectedOutput,
          actual: `Error: ${msg}`,
          passed: false,
          error: msg,
        });
      }
    }

    const passedCount = testResults.filter((t) => t.passed).length;
    return {
      executed: true,
      mode: 'sandbox_executed',
      language,
      syntaxValid: true,
      passedCount,
      totalCount: testResults.length,
      testResults,
      summary: `Executed ${testResults.length} sandbox test case(s): ${passedCount}/${testResults.length} passed.`,
    };
  }

  // Non-JS languages: honest static analysis only (no fabricated execution)
  const openBraces = (rawCode.match(/\{/g) || []).length;
  const closeBraces = (rawCode.match(/\}/g) || []).length;
  const openParens = (rawCode.match(/\(/g) || []).length;
  const closeParens = (rawCode.match(/\)/g) || []).length;
  const balanced = openBraces === closeBraces && openParens === closeParens;

  return {
    executed: false,
    mode: 'static_analysis_only',
    language,
    syntaxValid: balanced,
    syntaxError: balanced ? undefined : 'Unbalanced braces or parentheses detected in static check.',
    passedCount: 0,
    totalCount: params.testCases?.length || 0,
    testResults: [],
    summary: `Static analysis only (${language} runtime sandbox is unavailable in this environment).`,
  };
}
