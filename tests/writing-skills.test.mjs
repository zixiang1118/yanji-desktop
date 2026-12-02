import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {WRITING_SKILL_SOURCES, getWritingSectionSkills, writingSkillInstructions} from '../public/writing-skills.js';

const sections = ['introduction', 'methods', 'results', 'discussion', 'conclusion', 'abstract'];

test('each writing section receives attributable, distinct and bounded guidance', () => {
  const instructions = sections.map(id => writingSkillInstructions(id));
  assert.equal(new Set(instructions).size, sections.length);
  for (const id of sections) {
    const rules = writingSkillInstructions(id);
    const skills = getWritingSectionSkills(id);
    assert.match(rules, new RegExp(`\\[YANJI_WRITING_SKILLS:${id}\\]`));
    assert.ok(rules.length > 700 && rules.length < 3500, `${id} prompt budget`);
    assert.ok(skills.length >= 2 && skills.length <= 4);
    assert.equal(new Set(skills.map(skill => skill.id)).size, skills.length);
    for (const skill of skills) {
      assert.ok(rules.includes(skill.id));
      assert.match(skill.url, /github\.com\/K-Dense-AI\/scientific-agent-skills\/blob\/[0-9a-f]{40}\/skills\/[a-z-]+\/SKILL\.md$/);
      assert.equal(skill.license, 'MIT');
      assert.equal(skill.stars, 57471);
      assert.equal(skill.checkedAt, '2026-11-17');
    }
    assert.doesNotMatch(rules, /OPENROUTER_API_KEY|pip install|python scripts|parallel-cli|https:\/\//);
    assert.match(rules, /不编造/);
    assert.match(rules, /未执行分析/);
  }
  assert.match(writingSkillInstructions('results'), /不显著.*无效、等效/);
  assert.match(writingSkillInstructions('methods'), /不根据结果倒推方法/);
  assert.match(writingSkillInstructions('discussion'), /替代解释/);
  assert.match(writingSkillInstructions('abstract'), /同一指标、单位、分析人群、分母、时间点/);
});

test('unknown and inherited names cannot activate skills or mutate catalog', () => {
  for (const id of ['', 'unknown', 'constructor', '__proto__', null, undefined]) {
    assert.deepEqual(getWritingSectionSkills(id), []);
    assert.equal(writingSkillInstructions(id), '');
  }
  const selected = getWritingSectionSkills('results');
  selected.pop();
  assert.equal(getWritingSectionSkills('results').length, 3);
  assert.ok(Object.isFrozen(WRITING_SKILL_SOURCES));
  assert.ok(WRITING_SKILL_SOURCES.every(Object.isFrozen));
});

test('all vendored sources match pinned provenance hashes and retain MIT attribution', async () => {
  const base = new URL('../public/skill-sources/writing-workbench/', import.meta.url);
  const provenance = JSON.parse(await readFile(new URL('provenance.json', base), 'utf8'));
  assert.equal(provenance.repository, 'K-Dense-AI/scientific-agent-skills');
  assert.equal(provenance.commit, WRITING_SKILL_SOURCES[0].commit);
  assert.equal(provenance.stars, WRITING_SKILL_SOURCES[0].stars);
  for (const item of provenance.files) {
    const bytes = await readFile(new URL(`upstream/${item.path}`, base));
    assert.equal(bytes.length, item.bytes, item.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256, item.path);
    assert.ok(item.url.includes(`/${provenance.commit}/`));
  }
  for (const skill of WRITING_SKILL_SOURCES) {
    assert.ok(provenance.files.some(file => file.path === `skills/${skill.id}/SKILL.md`));
  }
  const license = await readFile(new URL('upstream/LICENSE.md', base), 'utf8');
  assert.match(license, /MIT License/);
  assert.match(license, /Copyright \(c\) 2025 K-Dense Inc\./);
});
