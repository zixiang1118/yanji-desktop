import { ThesisModelOutputError, blockId, isThesisAuthorTask, moveThesisChapter, thesisDocumentIndex, thesisHasFigure, thesisModelBlocks, thesisModelText, thesisObjectMissing, thesisPendingBlockKey, thesisTableHasData, thesisTaskGroups, thesisTaskKey } from './thesis-document.js';
import { thesisBlockEntries, thesisBudgetedRows } from './thesis-evidence.js';
import { scopedThesisSkillIds } from './thesis-nature-skills.js';

const checkpointVersion = 1;
const editActions = new Set(['revise', 'polish', 'citations', 'review']);
const unique = values => [...new Set(values)];
const listed = value => Array.isArray(value) ? value : [];
const excerpt = (text, size) => text.slice(0, size).replace(/[\uD800-\uDBFF]$/u, '');

export function findThesisChapter(chapters, value) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const key = value.trim().normalize('NFKC');
  const exact = chapters.find(chapter => chapter.id === key);
  if (exact) return exact;
  const matches = chapters.filter(({ title, number }) => [title, number, `${number} ${title}`.trim()].some(label => label.normalize('NFKC') === key));
  return matches.length === 1 ? matches[0] : undefined;
}

function projectChapterMoves(doc, moves) {
  if (moves == null || Array.isArray(moves) && !moves.length) return null;
  if (!Array.isArray(moves) || moves.length > 22) {
    throw new ThesisModelOutputError('章节移动安排无效，当前文稿已保留。','chapterMoves 必须是有效的移动操作列表。');
  }
  const movedIds = new Set();
  for (const move of moves) {
    if (movedIds.has(move?.chapterId)) {
      throw new ThesisModelOutputError('章节移动安排无效，当前文稿已保留。','同一章节在一次任务中只能指定一个移动位置。');
    }
    doc = moveThesisChapter(doc, move);
    movedIds.add(move.chapterId);
  }
  return { doc, movedIds:[...movedIds] };
}

function editContext(entries, targetNumbers, { focused = [], precise } = {}) {
  const priority = new Set(focused);
  const ordered = [...entries.filter(entry => priority.has(entry.id)), ...entries.filter(entry => !priority.has(entry.id))];
  let remaining = 19000;
  const blocks = [];
  for (const { id, chapter, node } of ordered) {
    const source = thesisModelText(node), attrs = node.attrs || {};
    const text = excerpt(source, priority.has(id) ? 9000 : precise ? 4600 : 1800);
    const data = node.type === 'thesisTable' ? node.content?.[0]?.content : undefined;
    const rows = data && thesisBudgetedRows(data.slice(0, 38).map(row => row.content.map(thesisModelText)),38,4800);
    const { diagram, assetId, datasetId, tableId, chartType, x, y, xLabel, yLabel } = attrs;
    const figureSpec = node.type === 'thesisFigure' ? {
      ...(diagram ? { diagram } : {}),
      ...(assetId ? { assetId } : {}),
      ...(datasetId || tableId ? { datasetId, tableId, chartType, x, y, xLabel, yLabel } : {})
    } : undefined;
    const item = { id, chapter, type:node.type, targetNumber:targetNumbers.get(id), text, caption:attrs.caption,
      latex:attrs.latex, kind:attrs.kind, missing:attrs.missing || attrs.label, detail:attrs.detail, rows, figureSpec,
      ...(text.length < source.length || data && rows.length < data.length ? { partial:true } : {}) };
    const size = JSON.stringify(item).length + 1;
    if (size > remaining) continue;
    blocks.push(item);
    remaining -= size;
  }
  return blocks;
}

function sectionEdit(section, entries, { chapters, objects, blockIds, reviewItems, openIssues, documentEntries, systemOnly, omitUnsupported, materialUpdate, reconcileTasks, doc }) {
  const byId = new Map(entries.map(entry => [entry.id,entry]));
  const targetNumbers = new Map(entries.map(({ id },index) => [id,index + 1]));
  const allowedTargets = entries.map(({ id,node }) => ({ id, type:node.type, targetNumber:targetNumbers.get(id) }));
  const fixedTarget = blockIds && entries.length === 1 ? entries[0].id : undefined;
  const blocks = editContext(entries, targetNumbers, { precise:Boolean(blockIds) });
  const shown = new Set(blocks.map(block => block.id));
  const editTargets = allowedTargets.map(target => shown.has(target.id) ? target : {
    ...target, excerpt:excerpt(thesisModelText(byId.get(target.id).node),100)
  });
  const writableTasks = (reviewItems || []).filter(item => item.chapterId === section.id &&
    (byId.has(item.id) || byId.has(item.anchorId)));
  const input = { chapters, objects, blocks, editTargets, fixedTarget, reviewItems, omitUnsupported,
    writableTaskIds:writableTasks.map(item => item.id) };

  function read(result, context, materials, occupied, newTasks = []) {
    if (!Array.isArray(result.edits) || result.edits.length > 55) {
      throw new ThesisModelOutputError('模型返回的修改内容不完整，当前文稿已保留。','需返回允许大小的 edits 数组；没有修改时返回空数组。');
    }
    const operations = new Map();
    const authorIssues = reconcileTasks ? new Map(openIssues.filter(isThesisAuthorTask).map(item => [item.id,item])) : null;
    const requested = result.edits.map((edit,index) => {
      const { op, target:address } = edit || {};
      if (!['replace','remove','insertAfter'].includes(op)) {
        throw new ThesisModelOutputError('模型返回的修改操作无效，当前文稿已保留。','可用操作为 replace、remove、insertAfter。');
      }
      const target = typeof address === 'string' ? address.trim()
        : Number.isInteger(address) ? allowedTargets[address - 1]?.id : address == null ? fixedTarget : undefined;
      if (!byId.has(target)) {
        const error = new ThesisModelOutputError('模型返回的修改位置无效，当前文稿已保留。','目标块 ID 不在本次允许修改的段落范围内。');
        error.locationRepair = { operation:index + 1, fixedTarget, allowedTargets };
        throw error;
      }
      const assigned = operations.get(target) || new Set();
      if (assigned.has(op) || assigned.has('remove') || op === 'remove' && assigned.size) {
        throw new ThesisModelOutputError('模型返回的修改操作冲突，当前文稿已保留。','同一块可同时使用一次 replace 和一次 insertAfter。remove 须单独使用。');
      }
      assigned.add(op);
      operations.set(target, assigned);
      return { op, target, blocks:edit.blocks };
    });
    const visible = new Set(context.blocks.map(block => block.id));
    const required = unique(requested.filter(edit => edit.op === 'replace' && !visible.has(edit.target)).map(edit => edit.target));
    if (required.length) {
      const error = new ThesisModelOutputError('有些段落需要先读取原文。','根据补充的原文重新生成相应操作，保留其他覆盖范围。');
      error.contextRepair = { blocks:editContext(entries, targetNumbers, { focused:required, precise:true }) };
      throw error;
    }
    const ids = new Set(occupied);
    const knownTasks = new Set(newTasks);
    for (const item of openIssues) {
      const changed = operations.get(item.id);
      if (item.code === 'placeholder' && !changed?.has('replace') && !changed?.has('remove')) knownTasks.add(thesisTaskKey(item));
    }
    const changes = requested.map(edit => {
      let content;
      try {
        content = edit.op === 'remove' ? [] : thesisModelBlocks(edit.blocks, materials, { excludedIds:ids, includeHeadings:true, doc, deferTableBinding:materialUpdate });
      } catch (error) {
        if (!(error instanceof ThesisModelOutputError)) throw error;
        throw new ThesisModelOutputError(error.message,`修改目标 ${edit.target}。${error.detail}`);
      }
      if (edit.op !== 'remove' && !content.length) {
        throw new ThesisModelOutputError('模型返回的修改内容不完整，当前文稿已保留。','replace 和 insertAfter 至少需要一个文稿块。');
      }
      if (edit.op === 'replace' && byId.get(edit.target).node.type === 'heading' && content[0].type !== 'heading') {
        throw new ThesisModelOutputError('章节标题需要保持为标题。','改标题时用 heading。改本章正文时选择具体正文块。');
      }
      const issue = authorIssues?.get(edit.target);
      const original = byId.get(edit.target).node;
      const filtered = content.flatMap((node,index) => {
        if ((systemOnly || reconcileTasks) && node.type === 'thesisPending') return [];
        const incomplete = thesisObjectMissing(node) || node.type === 'thesisTable' && !thesisTableHasData(node);
        if (reconcileTasks && incomplete) {
          if (edit.op !== 'replace' || index !== 0 || issue?.code !== 'object' || original.type !== node.type) return [];
          return [{ ...node, attrs:{ ...node.attrs, missing:original.attrs.missing || issue.detail,
            taskKey:original.attrs.taskKey, priority:original.attrs.priority, remaining:original.attrs.remaining } }];
        }
        const key = thesisPendingBlockKey(node);
        if (key && knownTasks.has(key)) return [];
        if (key) knownTasks.add(key);
        return [node];
      });
      if (edit.op !== 'remove' && !filtered.length) return null;
      if (issue?.code === 'object' && (edit.op === 'remove' || edit.op === 'replace' &&
        (filtered[0].type !== original.type || original.attrs?.placeholder && filtered[0].attrs?.kind === 'diagram'))) {
        throw new ThesisModelOutputError('补交资料后需要保留尚未填好的图表。','请用足够的资料原位完成该图表，或保留原图表并通过 pendingUpdates 说明还缺什么。');
      }
      for (const node of filtered) ids.add(blockId(node));
      return { op:edit.op, target:edit.target, blocks:filtered };
    }).filter(Boolean);
    const pendingUpdates = new Map(listed(result.pendingUpdates).filter(update => typeof update?.id === 'string' && typeof update.remaining === 'string')
      .map(({id,remaining}) => [id,excerpt(remaining.trim(),300)]));
    const requestedResolutions = new Set(listed(result.resolvedPendingIds));
    const substantive = changes.filter(edit => edit.op !== 'remove' && edit.blocks.some(node =>
      node.type !== 'thesisPending' && !thesisObjectMissing(node) &&
      (node.type === 'thesisTable' ? thesisTableHasData(node) : thesisModelText(node).trim() || node.type === 'thesisFigure' && thesisHasFigure(node.attrs))));
    for (const item of writableTasks) {
      if (item.code !== 'placeholder') continue;
      const declared = changes.find(edit => edit.target === item.id && edit.op === 'remove');
      if (pendingUpdates.get(item.id) && isThesisAuthorTask(item)) {
        if (declared) changes.splice(changes.indexOf(declared),1);
        continue;
      }
      if (!declared && (!requestedResolutions.has(item.id) || operations.has(item.id))) continue;
      const support = substantive.find(edit => edit.target === item.anchorId ||
        item.taskKey && authorIssues?.get(edit.target)?.taskKey === item.taskKey) ||
        (!authorIssues?.has(item.id) && item.chapterId === section.id ? substantive[0] : null);
      if (!support) {
        if (authorIssues?.has(item.id) && declared) changes.splice(changes.indexOf(declared),1);
        continue;
      }
      if (declared) { if (!omitUnsupported) declared.dependsOn = support.target; }
      else changes.push({ op:'remove', target:item.id, blocks:[], dependsOn:support.target });
    }
    for (const item of writableTasks) {
      const remaining = pendingUpdates.get(item.id);
      if (!isThesisAuthorTask(item) || !remaining || remaining === item.remaining || remaining === item.detail) continue;
      const change = changes.find(edit => edit.target === item.id && edit.op !== 'insertAfter');
      if (change) {
        if (change.op === 'replace' && thesisObjectMissing(change.blocks[0])) {
          const original = documentEntries.get(item.id)?.node;
          const first = change.blocks[0];
          change.blocks[0] = { ...first, attrs:{ ...original?.attrs, ...first.attrs, missing:original?.attrs?.missing || first.attrs.missing,
            taskKey:original?.attrs?.taskKey || first.attrs.taskKey, remaining } };
          change.taskProgress = remaining;
        }
        continue;
      }
      const node = documentEntries.get(item.id)?.node;
      if (!node || item.code !== 'placeholder' && item.code !== 'object') continue;
      changes.push({ op:'replace',target:item.id,blocks:[{ ...node, attrs:{ ...node.attrs, remaining } }],taskProgress:remaining });
    }
    if (omitUnsupported) {
      if (changes.some(edit => edit.blocks.some(node => node.type === 'thesisPending' || node.attrs?.missing ||
        node.type === 'thesisFigure' && !thesisHasFigure(node.attrs)))) {
        throw new ThesisModelOutputError('部分待办需要进一步整理。','本轮按现有证据收尾，移除空占位并改写对应正文。');
      }
      for (const id of unique(reviewItems.map(item => item.id))) {
        const node = byId.get(id)?.node;
        if (!changes.some(edit => edit.target === id) && (node?.type === 'thesisPending' || node?.type === 'thesisFigure' && !thesisHasFigure(node.attrs))) {
          changes.push({ op:'remove', target:id, blocks:[] });
        }
      }
    }
    return changes;
  }

  return { ...section, input, read, checkpoint:{ id:section.id, blockIds, ...(reviewItems ? { reviewItems } : {}) } };
}

export function prepareThesisEdit(paper, plan, { materialUpdate, resume = false, excerptBlockIds } = {}) {
  if (plan.destination !== 'manuscript' || !editActions.has(plan.action)) return null;
  const reviewing = plan.action === 'review';
  const saved = plan.checkpoint?.version === checkpointVersion ? listed(plan.checkpoint.sections) : undefined;
  const reordered = !reviewing && !saved && !resume ? projectChapterMoves(paper.doc,plan.chapterMoves) : null;
  const doc = reordered?.doc || paper.doc;
  const { chapters, objects, missing, bibliographyBlocks } = thesisDocumentIndex(doc,paper.materials);
  const indexed = thesisBlockEntries(doc);
  // Text entered before the first heading still has stable block addresses.
  const selected = new Set(excerptBlockIds || []);
  const front = indexed.filter(entry => !entry.chapter && selected.has(entry.id));
  if (front.length) {
    const id = front[0].id;
    chapters.unshift({ id, title:'文稿开头', role:'other', level:1, number:'' });
    for (const entry of front) entry.chapter = id;
  }
  const entries = indexed.filter(entry => entry.id && entry.chapter && !bibliographyBlocks.has(entry.id));
  const byId = new Map(entries.map(entry => [entry.id,entry]));
  const labels = listed(plan.targets);
  const wanted = labels.map(value => findThesisChapter(chapters,value)?.id);
  const targetChapters = new Set(wanted.filter(Boolean));
  const blockIds = listed(plan.blockIds);
  const blockTargets = new Set(blockIds);
  const issueIds = new Set(listed(plan.review?.ids));
  const eligibleIssues = reviewing ? missing.filter(item => !plan.review?.systemOnly || !isThesisAuthorTask(item)) : [];
  const matchedIssues = eligibleIssues.filter(item => issueIds.has(item.id));
  const requests = new Set(matchedIssues.map(thesisTaskKey));
  const reviewItems = eligibleIssues.filter(item => {
    if (issueIds.size) return plan.review?.systemOnly ? issueIds.has(item.id) : requests.has(thesisTaskKey(item));
    if (targetChapters.size) return targetChapters.has(item.chapterId);
    return !materialUpdate || blockTargets.has(item.id) || blockTargets.has(item.anchorId);
  });

  const reconcileTasks = Boolean(materialUpdate || reviewing && !plan.review?.omitUnsupported);
  const evidenceReview = reviewing && !plan.review?.systemOnly && !plan.review?.omitUnsupported &&
    (materialUpdate || paper.materials.some(item => item.kind === 'related'));
  const evidenceChapters = new Set(evidenceReview ? reviewItems.filter(isThesisAuthorTask).map(item => item.chapterId) : []);

  const scopeIssues = { unknownChapters:labels.filter((_,index) => !wanted[index]), unknownBlocks:[],
    unknownPending:[], outsideChapters:[], invalidSections:[] };
  const scopeChapters = new Set(targetChapters);
  let coordinates = saved;
  if (!coordinates) {
    const reviewIds = reviewItems.flatMap(item => [item.id,item.anchorId])
      .filter(id => byId.has(id) && byId.get(id).node.type !== 'heading');
    const matchedIds = new Set(matchedIssues.map(item => item.id));
    scopeIssues.unknownPending = [...issueIds].filter(id => reviewing && !resume && !matchedIds.has(id));
    const byChapter = new Map();
    for (const id of unique([...reviewIds,...blockIds])) {
      const entry = byId.get(id);
      if (!entry) { scopeIssues.unknownBlocks.push(id); continue; }
      scopeChapters.add(entry.chapter);
      if (!reviewing && targetChapters.size && !targetChapters.has(entry.chapter)) scopeIssues.outsideChapters.push(id);
      if (!byChapter.has(entry.chapter)) byChapter.set(entry.chapter,[]);
      byChapter.get(entry.chapter).push(id);
    }
    coordinates = chapters.filter(section => scopeChapters.has(section.id) &&
      (!resume || !targetChapters.size || targetChapters.has(section.id))).map(section => {
      const local = byChapter.get(section.id) || [];
      const precise = local.some(id => blockTargets.has(id));
      // A material review can update dependent tables and figures in the selected chapter.
      const fullSection = evidenceChapters.has(section.id) || targetChapters.has(section.id) && (evidenceReview || !precise);
      const ids = fullSection ? null : local;
      const relevant = reviewing ? (precise || targetChapters.has(section.id) ? reviewItems
        : reviewItems.filter(item => local.includes(item.id) || local.includes(item.anchorId))) : undefined;
      return { id:section.id, blockIds:ids, reviewItems:relevant };
    });
  }
  const chaptersById = new Map(chapters.map(chapter => [chapter.id,chapter]));
  const jobs = [];
  for (const job of coordinates) {
    const section = chaptersById.get(job.id);
    const scopedEntries = job.blockIds ? job.blockIds.map(id => byId.get(id)) : entries.filter(entry => entry.chapter === job.id);
    if (!section || !scopedEntries.length || scopedEntries.some(entry => entry?.chapter !== job.id)) {
      scopeIssues.invalidSections.push(job.id);
      continue;
    }
    const relevantIssues = reviewing ? job.reviewItems : plan.action === 'revise'
      ? thesisTaskGroups(missing.filter(item => isThesisAuthorTask(item) && item.chapterId === job.id &&
          (!job.blockIds || job.blockIds.includes(item.anchorId) || job.blockIds.includes(item.id))))
        .map(({ item, locations }) => ({ ...item, relatedCount:locations.length }))
      : undefined;
    jobs.push(sectionEdit(section, scopedEntries, { chapters, objects, blockIds:job.blockIds, reviewItems:relevantIssues, openIssues:missing, documentEntries:byId,
      systemOnly:reviewing && plan.review?.systemOnly === true,
      omitUnsupported:reviewing && plan.review?.omitUnsupported === true && !materialUpdate, materialUpdate, reconcileTasks, doc }));
  }
  const noScope = !jobs.length && !reordered && (!reviewing || Boolean(materialUpdate || labels.length || blockIds.length || issueIds.size));
  const invalid = noScope || Object.values(scopeIssues).some(ids => ids.length);
  if (reordered && invalid) {
    throw new ThesisModelOutputError('未能定位需要同时修改的正文，章节移动尚未保存。','章节移动后还要修改的文字必须对应到有效的章节或文稿块。');
  }
  const oldNumbers = reordered ? new Map(thesisDocumentIndex(paper.doc,paper.materials).chapters.map(chapter => [chapter.id,chapter.number])) : null;
  const renumberedChapters = oldNumbers ? chapters.filter(chapter => oldNumbers.get(chapter.id) !== chapter.number)
    .map(({ id,title,number }) => ({ id,title,before:oldNumbers.get(id),after:number })) : [];
  const movedTitles = reordered?.movedIds.map(id => chaptersById.get(id).title) || [];
  return {
    jobs:invalid ? [] : jobs, invalid, reordered, renumberedChapters, movedTitles, reviewing, reviewItems, reconcileTasks,
    scopeChapters:[...scopeChapters].filter(id => chaptersById.has(id)),
    scopeIssues:{ ...scopeIssues, noScope },
    retry(unfinished, observations) {
      if (!unfinished.length) return undefined;
      const sections = unfinished.map(job => job.checkpoint);
      return { action:plan.action, destination:'manuscript', targets:sections.map(job => job.id),
        observations, skillIds:scopedThesisSkillIds(plan, null, jobs.length > 1), chapterSkills:plan.chapterSkills,
        review:plan.review, checkpoint:{ version:checkpointVersion,sections } };
    }
  };
}

export function closeVerifiedThesisTasks(doc, materials, edits) {
  const writes = new Map(edits.filter(edit => edit.op === 'replace' || edit.op === 'insertAfter').map(edit => [edit.target,edit]));
  if (!writes.size) return edits;
  const { missing } = thesisDocumentIndex(doc,materials);
  const affected = new Set(edits.filter(edit => edit.op !== 'insertAfter').map(edit => edit.target));
  const notes = new Map(missing.filter(isThesisAuthorTask).map(item => [item.id,item]));
  const nodes = new Map(doc.content.map(node => [blockId(node),node]));
  const grouped = thesisTaskGroups([...notes.values()]);
  const related = [];
  for (const edit of edits) {
    const item = notes.get(edit.target);
    if (!item) continue;
    const first = edit.blocks[0];
    const completedObject = edit.op === 'replace' && item.code === 'object' && first?.type === nodes.get(item.id)?.type &&
      !first.attrs?.missing && !thesisObjectMissing(first) && (first.type !== 'thesisTable' || thesisTableHasData(first));
    const dependency = edit.dependsOn && writes.has(edit.dependsOn) ? edit.dependsOn : completedObject ? item.id : '';
    if (!dependency && !edit.taskProgress) continue;
    const group = grouped.find(entry => entry.key === thesisTaskKey(item));
    for (const other of group?.locations || []) {
      if (affected.has(other.id) || !item.taskKey && other.chapterId !== item.chapterId) continue;
      if (edit.taskProgress && nodes.has(other.id)) {
        const node = nodes.get(other.id);
        related.push({ op:'replace',target:other.id,blocks:[{ ...node, attrs:{ ...node.attrs, remaining:edit.taskProgress } }],
          taskProgress:edit.taskProgress, dependsOn:item.id });
      } else if (dependency && other.code === 'placeholder' && !other.remaining) {
        related.push({ op:'remove',target:other.id,blocks:[],dependsOn:dependency });
      } else continue;
      affected.add(other.id);
    }
  }
  return [...edits,...related];
}

const selectionBlockTypes = new Set(['paragraph', 'heading']);
const inlineAtoms = new Set(['hardBreak', 'thesisCitation', 'thesisCrossref', 'thesisInlineMath']);
const inlineWidth = node => node.type === 'text' ? node.text.length : 1;

function inlineSelectionContent(node) {
  if (!selectionBlockTypes.has(node?.type)) return null;
  const nodes = node.content || [];
  if (!nodes.every(node => node.type === 'text' ? typeof node.text === 'string' : inlineAtoms.has(node.type))) return null;
  return { nodes, size:nodes.reduce((size, node) => size + inlineWidth(node), 0) };
}

// ProseMirror counts text in UTF-16 code units and each inline atom as a single position.
function sliceInlineSelection(nodes, from, to) {
  let offset = 0;
  const slice = [];
  for (const node of nodes) {
    const size = inlineWidth(node);
    const first = Math.max(0, from - offset), last = Math.min(size, to - offset);
    if (first < last) {
      slice.push(first === 0 && last === size ? node : { ...node, text:node.text.slice(first, last) });
    }
    offset += size;
    if (offset >= to) break;
  }
  return slice;
}

// Compare the content across different text node splits and marks. The actual
// unselected nodes are always taken from the author's paragraph.
function inlineSelectionKey(nodes) {
  const key = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      if (typeof key.at(-1) === 'string') key[key.length - 1] += node.text;
      else key.push(node.text);
      continue;
    }
    const attrs = node.attrs || {};
    key.push([node.type, attrs.refId, attrs.page || null, attrs.targetId, attrs.latex]);
  }
  return JSON.stringify(key);
}

export function thesisExcerptLocations(doc, ranges) {
  const originals = new Map(doc.content.map(node => [blockId(node), node]));
  const asText = nodes => nodes.map(thesisModelText).join('');
  return (ranges || []).flatMap(({ id, from, to, original }) => {
    const node = originals.get(id), content = inlineSelectionContent(node);
    if (!content || JSON.stringify(node) !== original) return [];
    return [{ id, from, to, before:asText(sliceInlineSelection(content.nodes, Math.max(0, from - 100), from)),
      selected:asText(sliceInlineSelection(content.nodes, from, to)),
      after:asText(sliceInlineSelection(content.nodes, to, Math.min(content.size, to + 100))) }];
  });
}

export function protectThesisExcerptEdits(base, edits, ranges) {
  if (!edits.length) return edits;
  const invalid = detail => new ThesisModelOutputError('无法把这次修改准确限制在所选文字内，原文已保留。请重新选中要改的文字，或在对话中先查看改写建议。', detail);
  if (!ranges?.length) throw invalid('这次选段没有可核对的段内位置。');
  const byId = new Map(ranges.map(range => [range.id,range]));
  const originals = new Map(base.content.map(node => [blockId(node),node]));
  return edits.map(edit => {
    const range = byId.get(edit.target);
    const original = originals.get(edit.target);
    if (!range || !original || range.original !== JSON.stringify(original)) {
      throw invalid('有一处改动不在所选原文内，或选中的原文已变动。');
    }
    const current = inlineSelectionContent(original);
    const { from, to } = range;
    if (!current || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= to || to > current.size) {
      throw invalid('所选文字的位置已变动或无法核对。');
    }
    const paragraphEnd = original.type === 'paragraph' && to === current.size;
    const wholeParagraph = paragraphEnd && from === 0;
    if (edit.op === 'remove' && wholeParagraph) return edit;
    const newParagraphs = edit.blocks?.length && edit.blocks.every(node => node.type === 'paragraph' && inlineSelectionContent(node));
    if (newParagraphs && (edit.op === 'insertAfter' && paragraphEnd ||
        edit.op === 'replace' && wholeParagraph && edit.blocks.length > 1)) return edit;
    const candidate = edit.blocks?.[0];
    const next = inlineSelectionContent(candidate);
    if (edit.op !== 'replace' || edit.blocks?.length !== 1 || candidate?.type !== original.type || !next) {
      throw invalid('模型返回了无法限定在原选段内的增删或结构修改。');
    }
    const suffix = current.size - to;
    const end = next.size - suffix;
    const before = sliceInlineSelection(current.nodes, 0, from);
    const after = sliceInlineSelection(current.nodes, to, current.size);
    if (end < from || inlineSelectionKey(before) !== inlineSelectionKey(sliceInlineSelection(next.nodes, 0, from)) ||
        inlineSelectionKey(after) !== inlineSelectionKey(sliceInlineSelection(next.nodes, end, next.size))) {
      throw invalid('模型改动了选段以外的文字、引文或公式。');
    }
    const replacement = sliceInlineSelection(next.nodes, from, end);
    const selected = sliceInlineSelection(current.nodes, from, to);
    if (inlineSelectionKey(selected) === inlineSelectionKey(replacement)) return null;
    return { ...edit, blocks:[{ ...original, content:[...before, ...replacement, ...after] }] };
  }).filter(Boolean);
}

export function applyThesisEdits(current, base, edits) {
  const initial = new Map(thesisBlockEntries(base).map(entry => [entry.id,entry]));
  const live = new Map(thesisBlockEntries(current).map(entry => [entry.id,entry]));
  const conflicts = [], byId = new Map();
  const matches = id => {
    const before = initial.get(id), after = live.get(id);
    return before && after && before.chapter === after.chapter && JSON.stringify(before.node) === JSON.stringify(after.node);
  };
  for (const edit of edits) {
    // Keep the task open when the paragraph proving its resolution was edited concurrently.
    if (!matches(edit.target) || edit.dependsOn && !matches(edit.dependsOn)) {
      conflicts.push(edit);
      continue;
    }
    const operations = byId.get(edit.target) || {};
    operations[edit.op] = edit.blocks;
    byId.set(edit.target,operations);
  }
  const content = current.content.flatMap(node => {
    const operations = byId.get(blockId(node));
    if (!operations) return [node];
    if (operations.remove) return [];
    const additions = operations.insertAfter || [];
    if (!operations.replace) return [node,...additions];
    const [replacement,...rest] = operations.replace;
    return [{ ...replacement,attrs:{ ...replacement.attrs,thesisId:blockId(node) } },...rest,...additions];
  });
  return { doc:{ type:'doc',content },conflicts,applied:[...byId.keys()] };
}
