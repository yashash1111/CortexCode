const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { runIsolatedCodeValidation } = require(
  path.resolve(__dirname, '../dist/modules/mock-interviews/services/codeSandbox.service.js')
);

test('sandbox executes correct JavaScript function against visible and edge test cases', () => {
  const res = runIsolatedCodeValidation({
    language: 'javascript',
    code: `function twoSum(nums, target) {
      const map = new Map();
      for (let i = 0; i < nums.length; i++) {
        const comp = target - nums[i];
        if (map.has(comp)) return [map.get(comp), i];
        map.set(nums[i], i);
      }
      return [];
    }`,
    testCases: [
      { name: 'Basic case', inputExpr: '[2,7,11,15], 9', expectedOutput: '[0,1]' },
      { name: 'Negative numbers', inputExpr: '[-3,4,3,90], 0', expectedOutput: '[0,2]' },
      { name: 'No solution edge case', inputExpr: '[1,2,3], 10', expectedOutput: '[]' },
    ],
  });

  assert.equal(res.executed, true);
  assert.equal(res.mode, 'sandbox_executed');
  assert.equal(res.syntaxValid, true);
  assert.equal(res.totalCount, 3);
  assert.equal(res.passedCount, 3);
});

test('sandbox catches incorrect logic and reports expected vs actual output', () => {
  const res = runIsolatedCodeValidation({
    language: 'javascript',
    code: `function twoSum(nums, target) { return [0, 0]; }`,
    testCases: [
      { name: 'Basic case', inputExpr: '[2,7,11,15], 9', expectedOutput: '[0,1]' },
    ],
  });

  assert.equal(res.executed, true);
  assert.equal(res.syntaxValid, true);
  assert.equal(res.passedCount, 0);
  assert.equal(res.testResults[0].passed, false);
  assert.equal(res.testResults[0].expected, '[0,1]');
  assert.equal(res.testResults[0].actual, '[0,0]');
});

test('sandbox detects syntax errors without crashing', () => {
  const res = runIsolatedCodeValidation({
    language: 'javascript',
    code: `function broken(a, b { return a + b; }`,
    testCases: [{ name: 'Add', inputExpr: '1, 2', expectedOutput: '3' }],
  });

  assert.equal(res.executed, true);
  assert.equal(res.syntaxValid, false);
  assert.ok(res.syntaxError);
  assert.equal(res.passedCount, 0);
});

test('sandbox terminates infinite loops safely via timeout', () => {
  const res = runIsolatedCodeValidation({
    language: 'javascript',
    code: `function spin() { while (true) {} }`,
    testCases: [{ name: 'Loop', inputExpr: '', expectedOutput: '0' }],
  });

  assert.equal(res.executed, true);
  assert.equal(res.passedCount, 0);
  assert.equal(res.testResults[0].passed, false);
  assert.ok(res.testResults[0].error);
});

test('non-JS language explicitly reports static_analysis_only and executed=false', () => {
  const res = runIsolatedCodeValidation({
    language: 'python',
    code: `def add(a, b):\n    return a + b`,
    testCases: [{ name: 'Add', inputExpr: '1, 2', expectedOutput: '3' }],
  });

  assert.equal(res.executed, false);
  assert.equal(res.mode, 'static_analysis_only');
});
