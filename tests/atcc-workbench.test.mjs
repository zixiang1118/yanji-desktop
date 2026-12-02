import test from 'node:test';
import assert from 'node:assert/strict';
import { isAtccRequest, resolveAtccQuery, safeAtccSearch } from '../public/atcc-workbench.js';

test('route explicit catalog requests without taking over local evidence or literature questions', () => {
  for (const question of ['ATCC HeLa', 'CCL-2', '请在 ATCC 检索 HeLa 细胞', '帮我找人乳腺癌细胞系']) {
    assert.equal(isAtccRequest(question), true, question);
  }
  for (const question of ['帮我找 HeLa 细胞的论文', '在知识库中查找 HeLa 细胞', '不要联网，帮我查一下细胞 A549',
    '不要查询 ATCC，查找细胞资料', '帮我绘制 HeLa 细胞示意图', '什么是 ATCC？']) {
    assert.equal(isAtccRequest(question), false, question);
  }
});

test('explicit cell names and catalog variants bypass the language model', async () => {
  assert.equal(await resolveAtccQuery('请在 ATCC 检索一下 A549 细胞'), 'A549');
  assert.equal(await resolveAtccQuery('ATCC 检索：HEK 293'), 'HEK 293');
  assert.equal(await resolveAtccQuery('在 ATCC 查询 CRM–CCL-2'), 'CRM-CCL-2');
  assert.equal(await resolveAtccQuery('Search for HeLa cell lines in ATCC'), 'HeLa');
  assert.equal(await resolveAtccQuery('ATCC 细胞库查找 HeLa'), 'HeLa');
});

test('cell queries distinguish external catalog targets from saved entries and general biology', () => {
  for (const question of ['ATCC 细胞库查找 HeLa', '查找人乳腺癌细胞系', '帮我查一下 293T 细胞',
    '帮我在 ATCC 查找 HeLa 并保存到我的细胞库']) {
    assert.equal(isAtccRequest(question), true, question);
  }
  for (const question of ['在我的细胞库中查找 HeLa 细胞', '从细胞库查询 ATCC CCL-2',
    '请只查本地条目，帮我找 293T 细胞', '帮我查一下细胞凋亡的机制', '查找 HeLa 细胞周期停滞的原因',
    '帮我查询如何培养 293T 细胞']) {
    assert.equal(isAtccRequest(question), false, question);
  }
});

test('Chinese descriptions go through the configured model and return a catalog query only', async () => {
  let received;
  const query=await resolveAtccQuery('ATCC 检索：帮我找人肺腺癌细胞系',{
    model:{baseUrl:'https://model.example.test',model:'model'},apiKey:'session-key',
    translate:async options=>{received=options;return '{"query":"human lung adenocarcinoma"}';}
  });
  assert.equal(query, 'human lung adenocarcinoma');
  assert.match(received.messages.at(-1).content, /人肺腺癌/);
  assert.equal(received.apiKey, 'session-key');
  assert.equal(JSON.stringify(received.messages).includes('session-key'), false);
  await assert.rejects(resolveAtccQuery('查找人肺腺癌细胞'), /设置对话模型/);
});

test('saved conversation cards retain matching official links and discard mismatches and unsafe URLs', () => {
  const cell={catalog:'CCL-2',name:'HeLa',sourceUrl:'https://www.atcc.org/products/ccl-2',referenceUrl:'https://www.cellosaurus.org/CVCL_0030'};
  const search=safeAtccSearch({query:'HeLa',results:[cell,{...cell,sourceUrl:'https://www.atcc.org/products/CCL-22'},{...cell,referenceUrl:'javascript:alert(1)'}]});
  assert.equal(search.results.length,1);
  assert.equal(search.results[0].sourceUrl, cell.sourceUrl);
  assert.equal(safeAtccSearch({query:'x',results:'invalid'}), undefined);
});
