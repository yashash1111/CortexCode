import test from 'node:test';
import assert from 'node:assert/strict';
import { capitalizeSentences } from './sentenceCase.mjs';

test('capitalizeSentences capitalizes first letter and after every full stop', () => {
  assert.equal(capitalizeSentences('hello world'), 'Hello world');
  assert.equal(capitalizeSentences('  leading space. second sentence'), '  Leading space. Second sentence');
  assert.equal(capitalizeSentences('first.second. third! fourth. fifth'), 'First.Second. Third! fourth. Fifth');
  assert.equal(capitalizeSentences('billing issue.   cannot download pdf.'), 'Billing issue.   Cannot download pdf.');
  assert.equal(capitalizeSentences(''), '');
});
