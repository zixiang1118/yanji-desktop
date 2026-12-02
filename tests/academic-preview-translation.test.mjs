import assert from 'node:assert/strict';
import {test} from 'node:test';
import {academicPreviewLanguage,requestAcademicPreviewTranslation} from '../public/academic-preview-translation.js';

const model = {baseUrl:'https://model.example.test/v1',model:'mock-translator'};
const baseOptions = {targetLanguage:'中文',model,apiKey:'synthetic-key'};

test('draft preview identifies the chapter prose language independently of the authoring setting', () => {
  const english = 'A controlled study was conducted. [待补充：请填写实际执行的试验与分析步骤] [来源:S1｜保留完整原文证据]';
  assert.equal(academicPreviewLanguage(english,'中文'),'English');
  const chinese = '本节比较标准化条件下的材料性能。 `some technical instructions` https://example.test/very-long-page-path';
  assert.equal(academicPreviewLanguage(chinese,'English'),'中文');
  const onlyStructure = '~~~js\nconst variableName = 1\n~~~\n\n[待核实：说明分析方法]';
  assert.equal(academicPreviewLanguage(onlyStructure,'中文'),'中文');
  assert.equal(academicPreviewLanguage(onlyStructure,'English'),'English');
});

test('draft translation preserves citations, unresolved markers, Markdown and source line endings', async () => {
  const source = '## Design\r\nThe **same condition** applies [来源:S1｜Control conditions] [待核实：补测]。\r\n\r\n- Keep `p_value` and $p<0.05$ intact.';
  const output = await requestAcademicPreviewTranslation({...baseOptions,text:source,request:async options => {
    const {text,targetLanguage} = JSON.parse(options.messages[1].content);
    assert.equal(targetLanguage,'中文');
    assert.equal(options.maxContinuations,0);
    assert.ok(options.maxOutputTokens > 0);
    assert.doesNotMatch(text,/Control conditions|补测|p_value|p<0.05/);
    return text.replace('Design','设计').replace('The ','在').replace('same condition','相同条件')
      .replace(' applies','下进行').replace('Keep ','保留').replace(' and ','与').replace(' intact.','。');
  }});
  assert.equal(output,'## 设计\r\n在**相同条件**下进行 [来源:S1｜Control conditions] [待核实：补测]。\r\n\r\n- 保留`p_value`与$p<0.05$。');
});

test('long preview translations assemble all chunks and reject a late failed model request', async () => {
  const paragraph = 'Method and conditions. '.repeat(130).trim();
  const source = [paragraph,paragraph,paragraph].join('\n\n');
  const received = [];
  const request = async ({messages}) => {
    const {text} = JSON.parse(messages[1].content);
    received.push(text);
    return text.replaceAll('Method and conditions.','方法与条件。');
  };
  assert.equal(await requestAcademicPreviewTranslation({...baseOptions,text:source,request}),
    source.replaceAll('Method and conditions.','方法与条件。'));
  assert.equal(received.length,3);
  const failure = Error('synthetic model failure');
  let calls = 0;
  await assert.rejects(requestAcademicPreviewTranslation({...baseOptions,text:source,request:async requestOptions => {
    if (++calls === 2) throw failure;
    return request(requestOptions);
  }}),error => error === failure);
});

test('missing protected markers and abort prevent any translated preview from resolving', async () => {
  await assert.rejects(requestAcademicPreviewTranslation({...baseOptions,text:'Evidence [来源:S1｜a supporting quote].',
    request:async () => '未保留引文的译文。'}), /原文标记/);
  const controller = new AbortController();
  const entered = Promise.withResolvers();
  const translating = requestAcademicPreviewTranslation({...baseOptions,text:'Evidence.',
    signal:controller.signal,request:() => { entered.resolve(); return new Promise(() => {}); }});
  await entered.promise;
  controller.abort();
  await assert.rejects(translating,{name:'AbortError'});
});
