import test from 'node:test';
import assert from 'node:assert/strict';
import {applyParagraphSupplement, paragraphDraftMarkup, paragraphSupplements, requestParagraphSupplement} from '../public/academic-supplements.js';
import {academicCitationBody} from '../public/academic-citations.js';
import {consumeChatResponse} from '../public/model-client.js';
import {locateCitationEvidence} from '../public/writing-citations.js';
import {findJournalTemplate} from '../public/writing-journals.js';
import {academicIdeaBasis, academicIdeaIsCurrent, createWritingProject, reviseWritingSection, updateWritingProject} from '../public/writing-workflow.js';

const marker = '[待补充：对照组]';
const setup = () => createWritingProject({title:'留存率评估',topic:'留存率评估',academic:{template:findJournalTemplate('generic')}});
const model = {baseUrl:'https://model.example.test/v1',model:'mock'};
const revise = (task, options) => requestParagraphSupplement({task, model, apiKey:'test-key', ...options});

test('a repeated marker in code or a link label cannot redirect the visible marker', () => {
  const text = `\`${marker}\`\n\n[用法 ${marker}](https://example.test)\n\n第一段 ${marker}\r\n\r\n第二段 ${marker}`;
  const tasks = paragraphSupplements(text);
  const html = paragraphDraftMarkup(text,'methods',academicCitationBody,{scope:'section',revision:5});
  assert.equal(tasks.length,4);
  assert.deepEqual([...html.matchAll(/data-offset="(\d+)" data-revision="5"/g)].map(match => Number(match[1])), tasks.slice(2).map(task => task.offset));
  assert.doesNotMatch(html,/YANJIPARAGRAPHOFFSET/);
});

test('compact preview markers display short labels and retain escaped requirements at the original offsets', () => {
  const text = '第一项 [待补充：补上 "术语" & <示例>]。第二项 [待核实:核对阈值]。第三项 [TODO]。';
  const tasks = paragraphSupplements(text);
  const html = paragraphDraftMarkup(text,'methods',academicCitationBody,{scope:'section',revision:8,compactMarkers:true});
  assert.match(html,/data-academic-action="copy-paragraph-requirement" data-requirement="补上 &quot;术语&quot; &amp; &lt;示例&gt;" data-scope="section" data-section="methods"/);
  assert.deepEqual([...html.matchAll(/data-offset="(\d+)" data-revision="8"/g)].map(match => Number(match[1])),
    tasks.map(task => task.offset));
  assert.match(html,/title="核对阈值" aria-label="待核实，复制要求：核对阈值">待核实<\/button>/);
  assert.match(html,/title="\[TODO\]" aria-label="待补充，复制要求：\[TODO\]">待补充<\/button>/);
  assert.equal((html.match(/>待补充<\/button>/g) || []).length,2);
  assert.doesNotMatch(html,/open-paragraph-supplement|YANJIPARAGRAPHOFFSET|<示例>/);
  assert.match(paragraphDraftMarkup(text,'methods',academicCitationBody),/open-paragraph-supplement/);
});

test('compact translated markers can be copied without exposing edit coordinates', () => {
  const html = paragraphDraftMarkup('The study uses [待补充：对照组].','methods',academicCitationBody,{
    scope:'section',revision:8,compactMarkers:true,readOnly:true,
  });
  assert.match(html,/data-academic-action="copy-paragraph-requirement" data-requirement="对照组" data-readonly="true"/);
  assert.match(html,/>待补充<\/button>/);
  assert.doesNotMatch(html,/data-(?:scope|section|offset|revision)=|open-paragraph-supplement/);
});

test('typed evidence changes only the selected paragraph and preserves history', async () => {
  const paper = setup();
  const base = `第一处 ${marker}\r\n\r\n第二处 ${marker}\r\n\r\n第三段保留。`;
  reviseWritingSection(paper,'methods',base);
  reviseWritingSection(paper,'results','依赖旧方法的正文。');
  const task = paragraphSupplements(base)[1];
  const proposal = await revise(task,{input:'使用同样本随机对照组。',request:async options => {
    assert.match(options.messages[0].content,/YANJI_PARAGRAPH_SUPPLEMENT/);
    assert.equal(JSON.parse(options.messages[1].content).paragraph,`第二处 ${marker}`);
    return JSON.stringify({paragraph:'第二处使用同样本随机对照组。',quote:''});
  }});
  const proposalReview = {scope:'section',sectionId:'methods',task,base,proposal,revision:paper.revision};
  applyParagraphSupplement(paper,proposalReview);
  assert.equal(paper.sections.methods.text,`第一处 ${marker}\r\n\r\n第二处使用同样本随机对照组。\r\n\r\n第三段保留。`);
  assert.equal(paper.sections.methods.history.at(-1).text,base);
  assert.equal(paper.sections.results.stale,true);
  assert.throws(() => applyParagraphSupplement(paper,proposalReview),/已更新/);
});

test('a selected source must have unique original-text evidence before it can be applied to a draft', async () => {
  const paper = setup(), base = `设计使用 ${marker}。`;
  const ideaDraft = {basis:academicIdeaBasis(paper),directions:'比较留存率',adopted:false,
    chapters:[{id:'methods',text:base,guidance:''}]};
  updateWritingProject(paper,{academic:{ideaDraft}});
  const task = paragraphSupplements(base)[0];
  const quote = '对照组采用同一数据集和相同评估时间窗。';
  const source = {id:'exp-study',title:'评估记录',kind:'experiment',locator:'实验记录',text:`预注册记录。\n\n${quote}`};
  const request = async () => JSON.stringify({paragraph:'设计使用同数据集、同评估时间窗的对照组。',quote});
  await assert.rejects(revise(task,{source:{...source,text:''},request}),/没有可核对/);
  await assert.rejects(revise(task,{source:{...source,text:`${quote}\n\n${quote}`},request}),/未定位/);
  const proposal = await revise(task,{source,request});
  assert.equal(paper.sources.length,0);
  applyParagraphSupplement(paper,{scope:'idea',sectionId:'methods',task,base,proposal,revision:paper.revision});
  assert.equal(paper.sources[0].id,'exp-study');
  assert.match(paper.academic.ideaDraft.chapters.find(chapter => chapter.id === 'methods').text,/来源:exp-study｜/);
  assert.equal(locateCitationEvidence(paper.sources[0],quote).status,'located');
  assert.equal(academicIdeaIsCurrent(paper),true);
  assert.equal(paper.sections.methods.text,'');
});

test('the model cannot silently remove any other requirement in the selected paragraph', async () => {
  const base = `模型对照 ${marker}，测试数据 [待核实：原始数据]。`;
  const task = paragraphSupplements(base)[0];
  const request = async () => JSON.stringify({paragraph:'对照使用相同测试数据。',quote:''});
  await assert.rejects(revise(task,{input:'使用相同数据集。',request}),/未准确处理选中的缺项/);
});

test('a truncated source-based revision gets one larger request and validates only its complete response', async () => {
  const task = paragraphSupplements(`设计使用 ${marker}。`)[0];
  const quote = 'The control group was evaluated on the same dataset and time window.';
  const source = {id:'pdf-study',title:'评估记录.pdf',kind:'attachment',locator:'评估记录.pdf',text:quote};
  const reasoningModel = {baseUrl:'https://api.deepseek.com/v1',model:'deepseek-v4-flash',reasoningEffort:'max'};
  const budgets = [];
  const proposal = await revise(task,{source,model:reasoningModel,request:async options => {
    const {messages,maxOutputTokens,maxContinuations,thinking,reasoningEffort} = options;
    budgets.push(maxOutputTokens);
    assert.equal(maxContinuations,0);
    assert.equal(thinking,'enabled');
    assert.equal(reasoningEffort,'max');
    assert.equal(JSON.parse(messages[1].content).selectedSource.excerpt,quote);
    const first = budgets.length === 1;
    return consumeChatResponse(Response.json({choices:[{
      message:{content:JSON.stringify({paragraph:first ? '实际不得使用这段截断结果。' : '设计使用在相同数据集和时间窗评估的对照组。',quote})},
      finish_reason:first ? 'length' : 'stop',
    }]}), {apiKey:options.apiKey});
  }});
  assert.deepEqual(budgets,[4_096,16_384]);
  assert.equal(proposal.paragraph,`设计使用在相同数据集和时间窗评估的对照组。 [来源:pdf-study｜${quote}]`);
});

test('a second cutoff reports a focused error and cancellation prevents retry', async () => {
  const task = paragraphSupplements(`设计使用 ${marker}。`)[0];
  const cutoff = Object.assign(Error('mock cutoff'),{name:'ModelTruncatedError',partialText:'{"paragraph":"DO NOT USE'});
  const budgets = [];
  await assert.rejects(revise(task,{input:'相同数据集',request:async ({maxOutputTokens}) => {
    budgets.push(maxOutputTokens);
    throw cutoff;
  }}), {name:'ModelTruncatedError',message:/当前段落和所选材料已保留/});
  assert.deepEqual(budgets,[4_096,8_192]);

  const controller = new AbortController();
  let attempts = 0;
  await assert.rejects(revise(task,{input:'相同数据集',signal:controller.signal,request:async () => {
    attempts++;
    controller.abort();
    throw cutoff;
  }}),{name:'AbortError'});
  assert.equal(attempts,1);
});
