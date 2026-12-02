import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanWritingDraft, stripWritingReasoning} from '../public/writing-draft-hygiene.js';
import {checkWritingProject,createWritingProject,requestAcademicDirectEdit,reviseWritingSection,setWritingSources,writingProjectText} from '../public/writing-workflow.js';
import {findJournalTemplate} from '../public/writing-journals.js';

const createReview = () => createWritingProject({title:'Memory review',language:'English',academic:{template:findJournalTemplate('generic')}});

test('discards explicit reasoning around a draft and the structured response', () => {
  const response = '<think>Plan the response.\n<analysis>Draft quietly.</analysis>\n</think>\n{"text":"The review examines design evidence."}';
  assert.deepEqual(JSON.parse(stripWritingReasoning(response)), {text:'The review examines design evidence.'});
  const envelope = '<analysis>Write a response.</analysis>\n{"text":"<think>Unmatched tag inside a serialized string"}';
  assert.deepEqual(JSON.parse(stripWritingReasoning(envelope)), {text:'<think>Unmatched tag inside a serialized string'});
  const draft = cleanWritingDraft('<reasoning>Write the abstract.\n\nFinal answer: The review examines design evidence.');
  assert.equal(draft.text,'The review examines design evidence.');
  assert.deepEqual(draft.notes.map(note => note.kind), ['reasoning']);
  const literal = 'The protocol requires a literal `<think>` tag.';
  assert.equal(cleanWritingDraft(literal).text,literal);
});

test('separates process narration while keeping actual review methods and author voice', () => {
  const draft = cleanWritingDraft([
    '# Abstract',
    'I searched arXiv to write this abstract. We synthesized evidence from four sources.',
    '为了完善摘要，我检索了可用的文献。研究覆盖两种任务。',
    '## Drafting notes\n\nRead the full methods before submission.',
    '## Review method\n\nWe searched PubMed and arXiv on June 1 using the predefined keywords. We plan to assess remaining studies.',
    '## 检索过程\n\n我们检索了知网与 PubMed。',
  ].join('\n\n'));
  assert.equal(draft.text, '# Abstract\n\nWe synthesized evidence from four sources.\n\n研究覆盖两种任务。\n\n## Review method\n\nWe searched PubMed and arXiv on June 1 using the predefined keywords. We plan to assess remaining studies.\n\n## 检索过程\n\n我们检索了知网与 PubMed。');
  assert.equal(draft.notes.filter(note => note.kind === 'editorial').length,3);
  const bareHeading = cleanWritingDraft('**Writing process:**\n\nI first reviewed PDFs. I chose a narrative form.\n\nAbstract\nWe synthesized four sources.');
  assert.equal(bareHeading.text,'Abstract\nWe synthesized four sources.');
  assert.match(bareHeading.notes[0].text,/I first reviewed PDFs/);
});

test('keeps intact claims and flags sentences whose citation stands in for prose', () => {
  const orphan = 'A review reports that [来源:S2｜The effect differed by measure.] while examining other outcomes.';
  const valid = 'Effects varied across outcomes [来源:S2｜The effect differed by measure.].';
  const qualified = 'The evidence that [来源:S2｜Retention from week 2.] memory persists requires follow-up.';
  const draft = cleanWritingDraft(`${orphan} ${valid} ${qualified}`);
  assert.equal(draft.text, `${valid} ${qualified}`);
  assert.deepEqual(draft.notes, [{kind:'incomplete', text:orphan}]);
});

test('keeps placeholders in the editor and excludes editorial gaps from a clean export', () => {
  const inline = 'Memory performance [待核实：核对 Fig. 2] varied across tasks.';
  const gap = 'The study included [待补充：number] participants.';
  const text = `${inline} ${gap}\n\n[待补充：verified results]\n\nTask-level outcomes differed.`;
  assert.equal(cleanWritingDraft(text).text,text);
  const exported = cleanWritingDraft(text,{removePending:true});
  assert.equal(exported.text,'Memory performance varied across tasks.\n\nTask-level outcomes differed.');
  assert.equal(exported.notes.filter(note => note.kind === 'pending').length,3);
  assert.ok(exported.notes.some(note => note.kind === 'incomplete' && note.text === gap));
});

test('cleans a saved academic draft on export and leaves the reviewable record intact', () => {
  const paper = createReview();
  setWritingSources(paper,[{id:'study',title:'Memory evidence',kind:'literature',text:'Performance differed by task.'}]);
  const abstract = 'I searched arXiv to write this abstract. A study reports that [来源:study｜Performance differed by task.] while evaluating retrieval. Performance differed by task [来源:study｜Performance differed by task.].';
  reviseWritingSection(paper,'abstract',abstract);
  reviseWritingSection(paper,'methods','We searched two databases using predefined terms.\n\n[待核实：search date]');
  reviseWritingSection(paper,'results','[待补充：verified results]');
  const snapshot = structuredClone(paper);
  const omitted = [];
  const text = writingProjectText(paper,{clean:true,onEditorialNote:(note,id) => omitted.push([id,note.kind])});
  assert.match(text,/## Abstract\n\nPerformance differed by task \[1\]\./);
  assert.match(text,/We searched two databases using predefined terms\./);
  assert.match(text,/## References\n\n\[1\] Memory evidence/);
  assert.doesNotMatch(text,/I searched|reports that|待核实|待补充|## Results/);
  assert.ok(omitted.some(([id,kind]) => id === 'abstract' && kind === 'incomplete'));
  assert.ok(checkWritingProject(paper).some(issue => issue.sectionId === 'abstract' && /完整论断/.test(issue.message)));
  assert.deepEqual(paper,snapshot);
});

test('direct editing reads the structured answer without placing reasoning or process remarks in the paper', async () => {
  const paper = createReview();
  const result = await requestAcademicDirectEdit(paper,'abstract',{
    model:{baseUrl:'https://model.example.test/v1',model:'fixture'},apiKey:'test',instruction:'Rewrite the abstract.',
    request:async () => '<think>Compare the drafts.</think>\n' + JSON.stringify({status:'edited',sectionId:'abstract',
      text:'<think>Write concisely.</think> I searched arXiv to write this abstract. The review examines memory evidence.'}),
  });
  assert.equal(result.text,'The review examines memory evidence.');
});
