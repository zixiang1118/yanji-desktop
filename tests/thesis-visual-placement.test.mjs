import assert from 'node:assert/strict';
import test from 'node:test';
import { blockId, thesisHeading, thesisParagraph, thesisTable } from '../public/thesis-document.js';
import { directThesisVisualPlan, locateThesisVisual, placeThesisVisual } from '../public/thesis-visual-placement.js';

const paragraph = thesisParagraph('编码器先处理输入，再将结果传给解码器。','passage');
const after = thesisParagraph('下一段讨论评估方法。','following');
const heading = thesisHeading({ id:'design', level:1, title:'模型设计', role:'design' });
const paper = (...blocks) => ({ doc:{ type:'doc', content:[heading,...blocks] }, materials:[] });
const figure = { type:'thesisFigure', attrs:{ thesisId:'new-figure', caption:'编码流程' } };

test('only an affirmative insertion takes the direct manuscript path', () => {
  assert.equal(directThesisVisualPlan('基于这个插入一个架构图').kind,'figure');
  assert.equal(directThesisVisualPlan('请给这段配一张表格。').kind,'table');
  for (const question of ['建议插入一个架构图吗？','先不要插入一个架构图','解释“基于这个插入一个架构图”']) {
    assert.equal(directThesisVisualPlan(question),null);
  }
});

test('a unique quoted passage pins the insertion, even when other text changes', () => {
  const original = paper(paragraph,after);
  const request = { kind:'figure', question:'请在“编码器先处理输入”前面插入图。', before:true };
  const placement = locateThesisVisual(original,request);
  const edited = thesisParagraph('下一段的作者修改。','following');
  const { doc } = placeThesisVisual(paper(paragraph,edited),request,placement,figure);
  assert.deepEqual(doc.content,[heading,figure,paragraph,edited]);
  assert.throws(() => placeThesisVisual(paper(thesisParagraph('已删除原句。','passage'),after),request,placement,figure), /定位/);
  assert.throws(() => locateThesisVisual(paper(paragraph,thesisParagraph(paragraph.content[0].text,'repeat')),request), /唯一/);
});

test('a multi-paragraph selection keeps its exact chapter and insertion boundary', () => {
  const selected = [paragraph,after];
  const request = { kind:'table', question:'请插入可编辑表格', selectedExcerpt:{ text:'输入…评估', blockIds:selected.map(blockId) },
    selectionRanges:selected.map(node => ({ id:blockId(node), original:JSON.stringify(node), chapterId:'design' })) };
  const placement = locateThesisVisual(paper(...selected),request);
  assert.equal(placement.targetId,'following');
  assert.throws(() => locateThesisVisual(paper(paragraph,figure,after),request), /连续/);
  assert.throws(() => placeThesisVisual(paper(...selected,figure),request,placement,thesisTable([['项目'],['模型']])), /位置已变化/);
  const moved = thesisHeading({ id:'other', level:1, title:'其他章' });
  assert.throws(() => locateThesisVisual(paper(moved,...selected),request), /重新选中/);
});

test('a named pending table is filled in place, retaining original cells, links and identity', () => {
  const pending = thesisTable([['模块','作用'],['编码器','待补']], { thesisId:'existing', caption:'模块说明', missing:'补齐作用' });
  pending.content[0].content[1].content[0].content[0].content[0].marks = [{type:'bold'}];
  const request = { kind:'table', question:'生成并填入待补表“模块说明”。' };
  const original = paper(paragraph,pending,after);
  const placement = locateThesisVisual(original,request);
  const filled = thesisTable([['模块','作用'],['编码器','处理输入']], {caption:'模块说明'});
  const { doc,id } = placeThesisVisual(original,request,placement,filled);
  assert.equal(id,'existing');
  assert.deepEqual(doc.content.map(blockId),original.doc.content.map(blockId));
  assert.equal(doc.content[2].content[0].content[1].content[0], pending.content[0].content[1].content[0]);
  const duplicate = { ...pending, attrs:{...pending.attrs,thesisId:'other-table'} };
  assert.throws(() => locateThesisVisual(paper(paragraph,pending,duplicate),request), /同名/);
});
