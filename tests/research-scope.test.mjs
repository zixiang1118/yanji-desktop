import assert from 'node:assert/strict';
import test from 'node:test';
import { hasLocalOnlyScope, usesProvidedMaterialsOnly, shouldSearchLiterature } from '../public/literature-search.js';

const screenshotQuestion = '请基于我提供的资料，确认其中是否包含与“长期记忆”相关的文献内容。请先给出明确结论；如有，请列出相关文献或片段，并注明所在位置及与“长期记忆”的关联；如没有，请明确说明未找到。检索范围仅限我提供的资料，不要补充资料外内容。';

test('截图中的资料范围覆盖学术检索 Skill 和强制检索', () => {
  assert.equal(usesProvidedMaterialsOnly(screenshotQuestion), true);
  assert.equal(hasLocalOnlyScope(screenshotQuestion), true);
  assert.equal(shouldSearchLiterature(screenshotQuestion, ['nature-academic-search']), false);
  assert.equal(shouldSearchLiterature(screenshotQuestion, ['nature-academic-search'], true), false);
});

test('中英文资料范围限制不外发，即使问题包含外部数据库名称', () => {
  for (const question of [
    '检索范围仅限我提供的资料，检索长期记忆文献',
    '检索范围限定在上传的资料中，查找长期记忆文献',
    '将检索范围限制在我上传的文件中，搜索文献',
    '搜索范围为我的附件，找相关论文',
    '只根据我提供的资料检索文献',
    '仅允许使用已上传的文献，找 transformer 论文',
    '只在我的资料里搜索长期记忆论文',
    '仅限资料库检索文献',
    '不要补充资料外内容，检索长期记忆文献',
    '不要引入附件之外的内容，搜索论文',
    '我提供的资料之外的文献不要引用，检索长期记忆',
    '仅使用附件，分析其中关于 PubMed 的论文',
    'Only use my uploaded documents to find memory papers',
    'Only search my provided papers for memory evidence',
    'Search only within the supplied materials for memory papers',
    'The search scope is limited to the uploaded files. Find memory papers.',
    'Do not add information outside the provided documents; find papers about memory.',
    'Do not use sources beyond my attached papers; find the Crossref study mentioned there.',
  ]) {
    assert.equal(usesProvidedMaterialsOnly(question), true, question);
    assert.equal(shouldSearchLiterature(question, ['nature-academic-search'], true), false, question);
  }
});

test('基于已提供材料的阅读任务默认本地，明确追加联网请求仍可联网', () => {
  for (const question of [
    '请基于我提供的材料，检索长期记忆相关的文献内容。',
    '根据已上传的资料，查找长期记忆文献。',
    '查找我提供的资料里的长期记忆文献。',
    'Search within the provided documents for papers discussing memory.',
    'Based on the supplied papers, find passages about long-term memory.',
  ]) {
    assert.equal(usesProvidedMaterialsOnly(question), true, question);
    assert.equal(shouldSearchLiterature(question, ['nature-academic-search']), false, question);
  }
  for (const question of [
    '基于我提供的资料，再联网搜索相关论文。',
    '请先分析附件，再在 PubMed 检索相关文献。',
    '根据我提供的材料，请在外部数据库搜索补充文献。',
    'Based on my uploaded papers, search PubMed for related literature.',
  ]) {
    assert.equal(usesProvidedMaterialsOnly(question), false, question);
    assert.equal(shouldSearchLiterature(question, ['nature-academic-search']), true, question);
  }
});

test('不联网不会误转成只能引用用户资料，资料和无关否定也不误拦截联网', () => {
  for (const question of ['不要联网，解释相对论。', 'Do not search the web; explain relativity.', 'Offline only: explain memory.']) {
    assert.equal(hasLocalOnlyScope(question), true, question);
    assert.equal(usesProvidedMaterialsOnly(question), false, question);
  }
  for (const question of [
    '不用担心格式，帮我联网找一篇 Transformer 论文',
    '不要生成表格，在 PubMed 检索相关论文',
    '我有一些资料，请联网搜索近期长期记忆论文',
    '仅检索近五年的文献，在 PubMed 搜索 memory',
    '只检索论文，不读全文，在 PubMed 搜索 memory',
    '搜索范围为文献，在 Crossref 检索 memory',
    'Please search the web for papers; do not include a table.',
    'Search only papers about memory in PubMed, not books.',
  ]) {
    assert.equal(hasLocalOnlyScope(question), false, question);
    assert.equal(shouldSearchLiterature(question, ['nature-academic-search']), true, question);
  }
});
