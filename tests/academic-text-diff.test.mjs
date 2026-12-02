import assert from 'node:assert/strict';
import {test} from 'node:test';
import {academicTextDiff} from '../public/academic-text-diff.js';

test('compares whole English words and adjacent Han characters independently', () => {
  assert.deepEqual(academicTextDiff('The rapid模型使用高温。', 'The slow模型使用低温。'), [
    {type:'equal', text:'The '},
    {type:'delete', text:'rapid'},
    {type:'insert', text:'slow'},
    {type:'equal', text:'模型使用'},
    {type:'delete', text:'高'},
    {type:'insert', text:'低'},
    {type:'equal', text:'温。'},
  ]);
});

test('preserves line endings, whitespace and Unicode text in both reconstructions', () => {
  const before = '\tBefore\r\n\r\n  模型 x² 👋。\r\n';
  const after = '\tBefore\n\n 模型 x³ 📄。\n';
  const parts = academicTextDiff(before, after);
  assert.equal(parts.filter(part => part.type !== 'insert').map(part => part.text).join(''), before);
  assert.equal(parts.filter(part => part.type !== 'delete').map(part => part.text).join(''), after);
  assert.ok(parts.every((part, index) => part.text && part.type !== parts[index - 1]?.type));
  assert.deepEqual(academicTextDiff(before, before), [{type:'equal', text:before}]);
  assert.deepEqual(academicTextDiff('', after), [{type:'insert', text:after}]);
});

test('keeps common edges when a near-limit text rewrite exceeds the precise diff budget', () => {
  const start = '研究背景\n';
  const end = '\n参考文献';
  const size = 100_000 - start.length - end.length;
  const deleted = '甲'.repeat(size);
  const inserted = '乙'.repeat(size);
  assert.deepEqual(academicTextDiff(start + deleted + end, start + inserted + end), [
    {type:'equal', text:start},
    {type:'delete', text:deleted},
    {type:'insert', text:inserted},
    {type:'equal', text:end},
  ]);
});
