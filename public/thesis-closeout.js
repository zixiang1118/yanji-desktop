import { blockId, thesisAuthorTasks, thesisDocumentIndex, thesisModelText } from './thesis-document.js';
import { thesisBlockEntries } from './thesis-evidence.js';
import { applyThesisEdits, planThesisDialogue, reviseWithThesisDialogue } from './thesis-generation.js';
import { verifyThesisFigureChanges } from './thesis-visuals.js';

const proseTypes = new Set(['heading','paragraph','bulletList','orderedList','blockquote']);
function previewText(nodes, labels) {
  return nodes.filter(node => proseTypes.has(node.type)).map(thesisModelText).join('\n')
    .replace(/\[\[ref:([\w-]+)\]\]/g,(_,id) => labels.get(id)?.label || '（图表引用）')
    .replace(/\[\[cite:[^\]]+\]\]/g,'（文献引用）');
}

export async function previewThesisCloseout(paper, taskKeys, ask, { readFile, signal, onEdit, onInspect, onRepair } = {}) {
  const before = thesisDocumentIndex(paper.doc,paper.materials);
  const groups = thesisAuthorTasks(before.missing);
  const keys = new Set(taskKeys);
  const selected = groups.filter(group => keys.has(group.key));
  if (!selected.length || selected.length !== keys.size) throw Error('待补事项已变化，请重新选择。');

  const cancelled = selected.map(({ key,item,locations }) => ({
    key, label:item.label, detail:item.detail,
    locations:locations.map(({ id,anchorId,chapter,chapterId }) => ({ id,anchorId,chapter,chapterId }))
  }));
  const affectedIds = new Set(cancelled.flatMap(item => item.locations.map(location => location.id)));
  const referencesObject = (node, ids) => node.type === 'thesisCrossref' && ids.has(node.attrs.targetId) ||
    (node.content || []).some(child => referencesObject(child,ids));
  const entries = thesisBlockEntries(paper.doc).filter(entry => entry.id && entry.chapter && !before.bibliographyBlocks.has(entry.id));
  const references = entries.filter(({node}) => referencesObject(node,affectedIds)).map(({id}) => id);

  const question = '根据本轮选中的待补事项拟定并试写收尾方案。用户打算取消这些事项，按已有材料收窄论文的研究范围和结论。';
  const analysis = await planThesisDialogue(paper,question,[],ask,{ readFile,signal,onInspect,closeout:{ cancelled, references } });
  signal?.throwIfAborted();
  const legalIds = new Set(entries.map(({id}) => id));
  const heldIds = new Set(groups.filter(group => !keys.has(group.key)).flatMap(group => group.locations.map(item => item.id)));
  const linked = Array.isArray(analysis.blockIds) ? analysis.blockIds : [];
  const blockIds = [...new Set([...references,...linked])].filter(id => legalIds.has(id) && !heldIds.has(id));
  const plan = {
    action:'review', destination:'manuscript', blockIds,
    observations:analysis.observations, skillIds:analysis.skillIds, chapterSkills:analysis.chapterSkills,
    review:{ ids:[...affectedIds], omitUnsupported:true, closeout:true }
  };
  const result = await reviseWithThesisDialogue(paper,question,[],ask,{ plan,readFile,signal,onEdit,onRepair });
  signal?.throwIfAborted();
  if (result.retryPlan) throw Error('部分章节没有完成收尾方案，可以重新预览改动。');
  const proposal = applyThesisEdits(paper.doc,paper.doc,result.edits);
  const after = thesisDocumentIndex(proposal.doc,paper.materials);
  const remaining = new Set(thesisAuthorTasks(after.missing).map(group => group.key));
  if (proposal.conflicts.length || !proposal.applied.length || selected.some(group => remaining.has(group.key))) {
    throw Error('选中的待补事项还未处理完整，可以重新预览收尾方案。');
  }
  if (groups.some(group => !keys.has(group.key) && !remaining.has(group.key))) {
    throw Error('收尾方案涉及你选择保留的事项，请重新预览改动。');
  }
  const live = new Map(proposal.doc.content.map(node => [blockId(node),node]));
  const removedObjects = new Set(before.objects.filter(object => !live.has(object.id)).map(object => object.id));
  const oldReferences = new Set(before.missing.filter(item => item.code === 'crossref').map(item => item.id));
  if (proposal.doc.content.some(node => referencesObject(node,removedObjects)) ||
    after.missing.some(item => item.code === 'crossref' && !oldReferences.has(item.id))) {
    throw Error('收尾方案中还有与已撤去图表有关的引用，可以重新预览改动。');
  }
  await verifyThesisFigureChanges(paper,proposal.doc,readFile);
  signal?.throwIfAborted();
  const changed = new Set(proposal.applied);
  const priorNodes = new Map(entries.map(({ id,node }) => [id,node]));
  const proseChanges = result.edits.flatMap(edit => {
    if (!changed.has(edit.target)) return [];
    const prior = priorNodes.get(edit.target);
    const beforeText = prior && edit.op !== 'insertAfter' ? previewText([prior],before.labels) : '';
    const afterText = previewText(edit.blocks,after.labels);
    return beforeText || afterText ? [{ before:beforeText, after:afterText }] : [];
  });
  const sections = new Set(entries.filter(({id}) => changed.has(id)).map(({chapter}) => chapter));
  const changedObjects = before.objects.filter(object => changed.has(object.id))
    .map(object => ({ label:object.caption || object.label, removed:!live.has(object.id) }));
  return {
    doc:proposal.doc, cancelled:cancelled.map(({ key,label,detail,locations }) => ({ key,label,detail, chapter:locations[0]?.chapter || '' })),
    sections:before.chapters.filter(chapter => sections.has(chapter.id)).map(chapter => chapter.title),
    changedObjects, proseChanges, impact:analysis.closeoutImpact || '', requirementImpact:analysis.requirementImpact || '', skills:result.skills
  };
}

