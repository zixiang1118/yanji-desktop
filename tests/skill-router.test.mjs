import test from 'node:test';
import assert from 'node:assert/strict';
import { FIGURE_SKILLS, getSelectedFigureSkillIds, selectFigureSkills } from '../public/figure-skills.js';
import { buildSkillDiscoveryPrompt, resolveSkillSelection } from '../public/skill-router.js';

const model = { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', reasoningEffort: 'max' };
const apiKey = 'sk-fixture-only-private-key';
const unexpected = () => { throw new Error('Unexpected classifier request'); };

test('greetings and empty questions need no skills or classifier', async () => {
  for (const question of ['', '你好！', '谢谢你', 'what model are you?']) {
    assert.deepEqual(await resolveSkillSelection(question, { model, apiKey, classify: unexpected }),
      { skillIds: [], selection: 'automatic' });
  }
});

test('manual and disabled modes do not call the model and manual IDs remain normalized', async () => {
  assert.deepEqual(await resolveSkillSelection('撰写摘要', { mode: 'off', model, apiKey, classify: unexpected,
    manualSkillIds: ['nature-writing'] }), { skillIds: [], selection: 'off' });
  assert.deepEqual(await resolveSkillSelection('撰写摘要', { mode: 'manual', model, apiKey, classify: unexpected,
    manualSkillIds: ['nature-writing', 'unknown', 'nature-writing', 'nature-polishing'] }),
  { skillIds: ['nature-writing', 'nature-polishing'], selection: 'manual' });
});

test('clear names in this turn select methods directly and override automatic, manual and disabled preferences', async () => {
  for (const mode of ['auto', 'manual', 'off']) {
    for (const [question, skillIds] of [
      ['调用 Nature 学术润色 skill 帮我修改这段话：This result are clear.', ['nature-polishing']],
      ['用论文精读卡分析这篇文章', ['nature-paper-card']],
      ['使用 nature-writing 和 nature-polishing 这两个 skill，起草并润色摘要。', ['nature-writing', 'nature-polishing']],
      ['请先启用 nature-writing、nature-polishing 和 Nature 投稿前预审 skill', ['nature-writing', 'nature-polishing', 'nature-reviewer']],
      ['请以论文精读卡分析附件', ['nature-paper-card']],
      ['先分析一下，再调用 researchwrite skill 起草开题报告', ['nature-proposal-writer']],
      ['use `nature-writing` and "nature-polishing" skills to draft an abstract', ['nature-writing', 'nature-polishing']],
      ['invoke nature-paper-card skill', ['nature-paper-card']],
      ['apply Matplotlib skill to draw the data', ['matplotlib']],
      ['切换到 Nature 学术润色', ['nature-polishing']],
      ['使用 nature-writing + nature-writing', ['nature-writing']],
    ]) {
      assert.deepEqual(await resolveSkillSelection(question, { mode, manualSkillIds: ['matplotlib'], classify: unexpected }),
        { skillIds, selection: 'explicit' }, `${mode}: ${question}`);
    }
  }
});

test('quoted commands, historical descriptions, negation and questions are not explicit invocations', async () => {
  for (const question of [
    '什么是 nature-writing skill？', '不要用 nature-writing skill', '这次不要调用 Nature 学术润色 skill',
    '我之前调用 nature-writing skill 写过摘要', '上一轮使用了 Nature 学术润色 skill', '调用过 nature-writing skill',
    '他说调用 nature-writing skill 就能写论文', '使用 nature-writing skill 是什么意思？',
    '示例：调用 nature-writing skill 帮我写摘要', '解释“调用 nature-writing skill”这句话',
    '“调用 nature-writing skill”', '"use nature-writing skill"', "'invoke nature-writing skill'",
    '`use nature-writing skill`', '```text\n调用 nature-writing skill\n```', '> 调用 nature-writing skill',
    '使用 nature-writing-extra skill 的历史结果是什么',
  ]) {
    const result = await resolveSkillSelection(question, { mode: 'off', classify: unexpected });
    assert.notEqual(result.selection, 'explicit', question);
    assert.deepEqual(result.skillIds, [], question);
  }
  assert.deepEqual(await resolveSkillSelection('不要用 nature-writing skill，调用 Nature 学术润色 skill', { mode: 'off', classify: unexpected }),
    { skillIds: ['nature-polishing'], selection: 'explicit' });
});

test('unknown named skills are reported specifically without inventing aliases or asking the classifier', async () => {
  for (const question of ['调用 fake-skill skill 写摘要', '使用 writing skill', '调用不存在的技能']) {
    const result = await resolveSkillSelection(question, { model, apiKey, classify: unexpected });
    assert.deepEqual(result.skillIds, []);
    assert.equal(result.selection, 'fallback');
    assert.match(result.warning, /未找到名为/);
  }
  const mixed = await resolveSkillSelection('使用 nature-writing 和 fake-skill skill 写摘要', { classify: unexpected });
  assert.deepEqual(mixed.skillIds, ['nature-writing']);
  assert.equal(mixed.selection, 'explicit');
  assert.match(mixed.warning, /fake-skill/);
});

test('a clear no-skills instruction applies to this turn ahead of manual preferences', async () => {
  for (const question of ['本轮不用skill', '这次停用所有 Skills，直接回答', '不要用任何科研 skill。']) {
    assert.deepEqual(await resolveSkillSelection(question, { mode: 'manual', manualSkillIds: ['nature-writing'], classify: unexpected }),
      { skillIds: [], selection: 'off' }, question);
  }
});

test('named exclusions override manual settings, automatic choices and combined explicit instructions for this turn', async () => {
  const saved = getSelectedFigureSkillIds();
  selectFigureSkills(['nature-reviewer', 'nature-writing']);
  try {
    for (const phrase of ['不要用', '不用', '不使用', '禁用', '排除']) {
      assert.deepEqual(await resolveSkillSelection(`${phrase}投稿预审 skill，解释这个概念。`, {
        mode: 'manual', manualSkillIds: ['nature-reviewer', 'nature-writing'], classify: unexpected,
      }), { skillIds: ['nature-writing'], selection: 'manual' });
    }
    assert.deepEqual(await resolveSkillSelection('不要用 nature-writing skill，润色这段话', {
      model, apiKey, classify: async () => '{"skillIds":["nature-writing","nature-polishing"]}',
    }), { skillIds: ['nature-polishing'], selection: 'automatic' });
    assert.deepEqual(await resolveSkillSelection('调用 nature-writing 和 nature-polishing skill，同时排除 nature-writing skill', {
      mode: 'off', classify: unexpected,
    }), { skillIds: ['nature-polishing'], selection: 'explicit' });
    assert.deepEqual(await resolveSkillSelection('使用 nature-writing skill，本轮不用skills', { classify: unexpected }),
      { skillIds: [], selection: 'off' });
    assert.deepEqual(await resolveSkillSelection('本轮不用skill，但调用 nature-polishing skill', { classify: unexpected }),
      { skillIds: ['nature-polishing'], selection: 'explicit' });
    assert.deepEqual(await resolveSkillSelection('调用 nature-writing skill，本轮不用skill，但调用 nature-polishing skill', { classify: unexpected }),
      { skillIds: ['nature-polishing'], selection: 'explicit' });
    assert.deepEqual(await resolveSkillSelection('不要用 nature-writing skill，调用 nature-writing skill', { classify: unexpected }),
      { skillIds: ['nature-writing'], selection: 'explicit' });
    assert.deepEqual(await resolveSkillSelection('排除 fake-skill skill，解释概念', {
      mode: 'manual', manualSkillIds: ['nature-writing'], classify: unexpected,
    }), { skillIds: ['nature-writing'], selection: 'manual' });
    assert.deepEqual(await resolveSkillSelection('解释“不要用 nature-writing skill”这句话', {
      mode: 'manual', manualSkillIds: ['nature-writing'], classify: unexpected,
    }), { skillIds: ['nature-writing'], selection: 'manual' });
    assert.deepEqual(getSelectedFigureSkillIds(), ['nature-reviewer', 'nature-writing']);
  } finally { selectFigureSkills(saved); }
});

test('long pasted text preserves explicit commands at the end and bounds classifier input to its head and tail', async () => {
  const body = '这是用户提供的段落。'.repeat(2000);
  assert.deepEqual(await resolveSkillSelection(body + '\n调用学术润色skill，修改上文。', {
    mode: 'off', classify: unexpected,
  }), { skillIds: ['nature-polishing'], selection: 'explicit' });
  await resolveSkillSelection('HEAD_TASK ' + body + '\nTAIL_TASK 请润色最后一句。', {
    model, apiKey, classify: async request => {
      const input = JSON.parse(request.messages[1].content);
      assert.equal(input.question.length, 2400);
      assert.match(input.question, /^HEAD_TASK/);
      assert.match(input.question, /TAIL_TASK 请润色最后一句。$/);
      return '{"skillIds":["nature-polishing"]}';
    },
  });
});

test('current model receives a bounded redacted task and capability catalog, without document bodies', async () => {
  const result = await resolveSkillSelection(`润色我的摘要 ${apiKey}`, {
    model, apiKey, previousQuestion: `上一篇 ${apiKey} ${'a'.repeat(1000)}`,
    previousSkillIds: ['nature-paper-card', 'unknown'], manualSkillIds: ['matplotlib'],
    hasAttachments: true, hasReferenceImages: true, attachments: [{ text: 'DO NOT SEND FILE BODY' }],
    classify: async request => {
      assert.equal(request.baseUrl, model.baseUrl);
      assert.equal(request.model, model.model);
      assert.equal(request.apiKey, apiKey);
      assert.equal(request.maxOutputTokens, 384);
      assert.equal(request.thinking, 'disabled');
      assert.equal('reasoningEffort' in request, false);
      const serialized = JSON.stringify(request.messages);
      assert.equal(serialized.includes(apiKey), false);
      assert.equal(serialized.includes('DO NOT SEND FILE BODY'), false);
      const input = JSON.parse(request.messages[1].content);
      assert.equal(input.hasAttachments, true);
      assert.equal(input.hasReferenceImages, true);
      assert.ok(input.previousQuestion.length <= 600);
      assert.deepEqual(input.previousSkillIds, ['nature-paper-card']);
      assert.equal('manualSkillIds' in input, false);
      assert.equal(input.catalog.length, FIGURE_SKILLS.length);
      assert.deepEqual(Object.keys(input.catalog[0]), ['id', 'name', 'description', 'output', 'native']);
      assert.equal(serialized.includes('compositionRules'), false);
      assert.match(request.messages[0].content, /基础概念/);
      assert.match(request.messages[0].content, /保持文字交付/);
      assert.match(request.messages[0].content, /不能扩大用户设置的资料来源范围/);
      return '```json\n{"skillIds":["nature-polishing"]}\n```';
    },
  });
  assert.deepEqual(result, { skillIds: ['nature-polishing'], selection: 'automatic' });
});

test('automatic routing can return zero to four known IDs and never inherits manual choices', async () => {
  const saved = getSelectedFigureSkillIds();
  selectFigureSkills(['matplotlib']);
  try {
    for (const skillIds of [[], ['nature-writing', 'nature-polishing'], FIGURE_SKILLS.slice(0, 4).map(skill => skill.id)]) {
      const result = await resolveSkillSelection('解释研究任务', { model, apiKey, manualSkillIds: ['matplotlib'],
        previousSkillIds: ['matplotlib'], classify: async () => JSON.stringify({ skillIds }) });
      assert.deepEqual(result, { skillIds, selection: 'automatic' });
      assert.deepEqual(getSelectedFigureSkillIds(), ['matplotlib']);
    }
    assert.deepEqual(await resolveSkillSelection('整理摘要', { model, apiKey,
      classify: async () => '{"skillIds":["nature-writing","nature-writing"]}' }),
    { skillIds: ['nature-writing'], selection: 'automatic' });
  } finally { selectFigureSkills(saved); }
});

test('compatible providers receive no DeepSeek-specific thinking or saved reasoning parameters', async () => {
  for (const selected of [{ baseUrl: 'https://compatible.example/v1', model: 'deepseek-flash', reasoningEffort: 'max' },
    { baseUrl: 'https://api.deepseek.com', model: 'custom-model', reasoningEffort: 'high' }]) {
    await resolveSkillSelection('审查论文', { model: selected, apiKey, classify: async request => {
      assert.equal('thinking' in request, false);
      assert.equal('reasoningEffort' in request, false);
      return '{"skillIds":[]}';
    } });
  }
});

test('malformed or untrusted classifier selections fail closed and allow a plain response', async () => {
  for (const response of ['bad json', 'null', '{}', '{"skillIds":"nature-writing"}',
    '{"skillIds":["nature-writing","unknown"]}', '{"skillIds":[null]}',
    JSON.stringify({ skillIds: FIGURE_SKILLS.slice(0, 5).map(skill => skill.id) })]) {
    const result = await resolveSkillSelection('撰写论文', { model, apiKey, classify: async () => response });
    assert.deepEqual(result.skillIds, []);
    assert.equal(result.selection, 'fallback');
    assert.ok(result.warning);
  }
});

test('missing configuration and service failures do not block the main task or leak service errors', async () => {
  for (const options of [{}, { model }, { model, apiKey, classify: async () => { throw new Error(apiKey); } }]) {
    const result = await resolveSkillSelection('制定实验计划', options);
    assert.deepEqual(result.skillIds, []);
    assert.equal(result.selection, 'fallback');
    assert.ok(result.warning);
    assert.equal(result.warning.includes(apiKey), false);
  }
});

test('caller cancellation is propagated even when a classifier ignores the signal', async () => {
  const controller = new AbortController();
  const pending = resolveSkillSelection('撰写论文', { model, apiKey, signal: controller.signal,
    classify: async () => { controller.abort(); return new Promise(() => {}); } });
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(resolveSkillSelection('你好', { signal: controller.signal }), { name: 'AbortError' });
});

test('the ten-second deadline returns fallback and discards a late classifier result', async t => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', milliseconds => {
    assert.equal(milliseconds, 10000);
    return deadline.signal;
  });
  let finish;
  const result = await resolveSkillSelection('分析论文', { model, apiKey, classify: async request => {
    assert.equal(request.signal, deadline.signal);
    deadline.abort(new DOMException('Test deadline', 'TimeoutError'));
    return new Promise(resolve => { finish = resolve; });
  } });
  assert.deepEqual(result.skillIds, []);
  assert.equal(result.selection, 'fallback');
  assert.match(result.warning, /超时/);
  finish('{"skillIds":["nature-writing"]}');
  await Promise.resolve();
  assert.deepEqual(result.skillIds, []);
});

const discoveryCandidate = {
  id: 'example/typography/latex-citations', name: 'latex-citations', source: 'example/typography',
  installs: 123, url: 'https://skills.sh/example/typography/latex-citations',
};

test('the model can use a bundled skill, discover a workflow, or do neither', async () => {
  const searched = [];
  const run = choice => resolveSkillSelection('整理文稿的 LaTeX 引用；数据项目名为 PRIVATE-ID。', {
    model, apiKey, classify: async () => JSON.stringify(choice),
    discover: async query => { searched.push(query); return [discoveryCandidate]; },
  });
  assert.deepEqual(await run({ skillIds: [] }), { skillIds: [], selection: 'automatic' });
  assert.deepEqual(await run({ skillIds: ['nature-writing'], discovery: { query: 'latex citation' } }),
    { skillIds: ['nature-writing'], selection: 'automatic' });
  const result = await run({ skillIds: [], discovery: { query: 'latex citation', requested: false } });
  assert.deepEqual(searched, ['latex citation']);
  assert.deepEqual(result.discovery, { requested: false, status: 'complete', candidates: [discoveryCandidate] });
  assert.match(buildSkillDiscoveryPrompt(result), /不要展示查找过程/);
  assert.doesNotMatch(buildSkillDiscoveryPrompt(result), /https:/);
  assert.equal((await run({ skillIds: [], discovery: { query: 'latex citation', requested: true } })).discovery.requested, false);
});

test('an explicit discovery request can return actual candidates, no matches, or service unavailability', async () => {
  const run = discover => resolveSkillSelection('请使用 find-skills 找一个排版引用的技能', {
    model, apiKey, mode: 'manual', manualSkillIds: ['nature-writing'],
    classify: async () => '{"skillIds":[],"discovery":{"query":"latex citation","requested":true}}', discover,
  });
  const result = await run(async () => [discoveryCandidate]);
  assert.equal(result.selection, 'explicit');
  assert.deepEqual(result.skillIds, []);
  assert.match(buildSkillDiscoveryPrompt(result), /https:\/\/skills\.sh\/example\/typography\/latex-citations/);
  assert.match(buildSkillDiscoveryPrompt(await run(async () => [])), /未返回候选/);
  assert.match(buildSkillDiscoveryPrompt(await run(async () => { throw new Error('service unavailable'); })), /未能取得/);
});

test('discovery respects restrictions and never forwards rejected keywords or credentials', async () => {
  const searched = [];
  const run = (question, query, options) => resolveSkillSelection(question, {
    model, apiKey, classify: async () => JSON.stringify({ skillIds: [], discovery: { query, requested: true } }),
    discover: async value => { searched.push(value); return []; }, ...options,
  });
  for (const [question, query, options] of [
    ['请离线整理，不要联网', 'latex citation'],
    ['不要用 find-skills，请整理文稿', 'latex citation'],
    ['请整理文稿', 'latex citation', { allowDiscovery: false }],
    ['请整理文稿', 'latex citation', { mode: 'off' }],
    ['请整理文稿', 'https://example.com/private'],
    ['请整理文稿', apiKey],
  ]) assert.equal((await run(question, query, options)).discovery, undefined);
  assert.deepEqual(searched, []);
});

test('cancelling discovery ignores late results and discovery failure stays silent for ordinary tasks', async () => {
  const controller = new AbortController();
  const classify = async () => '{"skillIds":[],"discovery":{"query":"latex citation","requested":false}}';
  await assert.rejects(resolveSkillSelection('整理引用的格式', {
    model, apiKey, classify, signal: controller.signal,
    discover: async () => { controller.abort(); return new Promise(() => {}); },
  }), { name: 'AbortError' });
  assert.deepEqual(await resolveSkillSelection('整理引用的格式', {
    model, apiKey, classify, discover: async () => { throw new Error('service unavailable'); },
  }), { skillIds: [], selection: 'automatic' });
});
