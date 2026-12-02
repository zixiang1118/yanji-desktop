import test from 'node:test';
import assert from 'node:assert/strict';
import {PAPER_CHAT_MODES,normalizePaperSection,paperChatMetadata,paperChatInstructions,paperModeMarkup,paperSkillSourcesMarkup,paperMessageBadge} from '../public/paper-chat.js';
import {getWritingSectionSkills} from '../public/writing-skills.js';

test('all six paper chat modes inject their actual section skill rules', () => {
  assert.deepEqual(PAPER_CHAT_MODES.map(mode => mode.id), ['abstract','introduction','methods','results','discussion','conclusion']);
  const prompts = PAPER_CHAT_MODES.map(mode => paperChatInstructions(mode.id));
  assert.equal(new Set(prompts).size, 6);
  for (const mode of PAPER_CHAT_MODES) {
    const prompt = paperChatInstructions(mode.id);
    assert.ok(prompt.includes(`[YANJI_PAPER_CHAT:${mode.id}]`));
    assert.ok(prompt.includes(`[YANJI_WRITING_SKILLS:${mode.id}]`));
    for (const skill of getWritingSectionSkills(mode.id)) assert.ok(prompt.includes(skill.id));
    assert.match(prompt, /本轮模式优先于历史轮次/);
    assert.match(prompt, /默认直接给出可使用的学术正文/);
    assert.match(prompt, /本聊天没有独立的论文档案或章节确认流程/);
    assert.match(prompt, /历史助手回复是待核对草稿/);
    assert.match(prompt, /不输出文稿编辑器所用的 JSON/);
    assert.match(prompt, /\[待补来源\]/);
    assert.ok(mode.placeholder && mode.description && mode.prompt);
  }
  assert.match(prompts[0], /同一指标、单位、分析人群、分母、时间点/);
  assert.match(prompts[1], /具体研究缺口/);
  assert.match(prompts[2], /不根据结果倒推方法/);
  assert.match(prompts[3], /不显著写成无效、等效/);
  assert.match(prompts[4], /替代解释/);
  assert.match(prompts[5], /研究目标—结果—解释—结论/);
});

test('unknown modes and inherited fields cannot activate skills or paper metadata', () => {
  for (const value of [undefined,null,'','constructor','__proto__','toString','unknown',{},[],42,'<img src=x onerror=alert(1)>']) {
    assert.equal(normalizePaperSection(value), 'abstract');
    assert.equal(normalizePaperSection(value, ''), '');
    assert.equal(normalizePaperSection(value, 'results'), 'results');
    assert.equal(paperChatInstructions(value), '');
    assert.equal(paperSkillSourcesMarkup(value), '');
    assert.deepEqual(paperChatMetadata({workspace:'paper',paperSection:value}), {});
    assert.equal(paperMessageBadge({workspace:'paper',paperSection:value}), '');
  }
  assert.equal(normalizePaperSection('unknown','constructor'), '');
  for (const value of [null,undefined,{}, {paperSection:'abstract'}, {workspace:'daily',paperSection:'abstract'}, Object.create({workspace:'paper',paperSection:'abstract'})]) assert.deepEqual(paperChatMetadata(value), {});
  assert.deepEqual(paperChatMetadata({workspace:'paper',paperSection:'discussion',apiKey:'do-not-copy',untrusted:'<script>'}), {workspace:'paper',paperSection:'discussion'});
  assert.ok(Object.isFrozen(PAPER_CHAT_MODES));
  assert.ok(PAPER_CHAT_MODES.every(Object.isFrozen));
});

test('mode controls retain exactly one accessible choice and disable all controls while busy', () => {
  for (const mode of PAPER_CHAT_MODES) {
    const markup = paperModeMarkup(mode.id);
    assert.equal((markup.match(/aria-pressed="true"/g) || []).length, 1);
    assert.ok(markup.includes(`data-section="${mode.id}" aria-pressed="true"`));
    assert.equal((markup.match(/data-action="paper-mode"/g) || []).length, 6);
    assert.match(markup, /aria-label="论文写作模式"/);
    assert.equal((paperModeMarkup(mode.id,{busy:true}).match(/ disabled/g) || []).length, 6);
  }
  const untrusted = '<img src=x onerror=alert(1)>';
  assert.ok(!paperModeMarkup(untrusted).includes(untrusted));
  assert.match(paperModeMarkup(untrusted), /data-section="abstract" aria-pressed="true"/);
});

test('skill provenance uses only each selected section source and badges use saved turn metadata', () => {
  for (const mode of PAPER_CHAT_MODES) {
    const sources = paperSkillSourcesMarkup(mode.id);
    const skills = getWritingSectionSkills(mode.id);
    assert.equal((sources.match(/<li>/g) || []).length, skills.length);
    for (const skill of skills) {
      assert.ok(sources.includes(skill.url));
      assert.ok(sources.includes(skill.name));
      assert.ok(sources.includes(skill.checkedAt));
      assert.ok(sources.includes(new Intl.NumberFormat('zh-CN').format(skill.stars)));
    }
    assert.match(sources, /GitHub stars（仓库级）/);
    assert.match(sources, /rel="noopener noreferrer"/);
    const badge = paperMessageBadge({workspace:'paper',paperSection:mode.id});
    assert.ok(badge.includes(`${mode.label}模式`));
    assert.ok(badge.includes(`data-paper-section="${mode.id}"`));
  }
  assert.equal(paperMessageBadge({workspace:'daily',paperSection:'abstract'}), '');
});
