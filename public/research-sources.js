import { cleanLiteratureQuery, hasLocalOnlyScope, selectLiteratureProviders, shouldSearchLiterature, usesProvidedMaterialsOnly } from './literature-search.js';
import { isKnowledgeOverviewQuery, isKnowledgeAccessQuery } from './knowledge-overview.js';
import { requestChat } from './model-client.js';
import { supportsDeepSeekThinking } from './model-reasoning.js';

export const RESEARCH_SOURCES = Object.freeze([
  { value: 'local', label: '课题组知识库', description: '检索当前课题组共享知识库，不查询外部文献' },
  { value: 'off', label: '不启用', description: '不检索资料库，使用当前对话与附件' },
  { value: 'combined', label: '外部文献 + 课题组知识库', description: '按问题需要，查询课题组知识库、外部文献，或直接回答' },
]);

export function normalizeResearchSource(value) {
  return value === 'off' || value === 'combined' ? value : 'local';
}

const libraryRequest = /(?:检索|搜索|查找|查询|查看|查阅|查|根据|依据|结合|对照|比较|在|从|使用|用|仅限|基于|只看|阅读|参考)(?:一下)?\s*(?:(?:我[们的]*|课题组|组内|自己|已上传|共享|内部|本地|的)\s*)*(?:知识库|资料库|文献库|论文库|库里)|(?:知识库|资料库|文献库|论文库)(?:里|内|中)|\b(?:in|from|using|compare|consult|search|use|check|according to|based on)\s+(?:(?:my|our|the|team|internal|local|group|research)\s+)*(?:knowledge base|library|collection)\b/i;
const attachmentOnly = /(?:只|仅)(?:限于?|能|允许|看|使用|用|依据|根据|分析|阅读|在|从|参考|这(?:个|些|份)|当前|本轮|上传的?|我[们的]*|所给|提供的?|\s)*(?:附件|附上的文件)|\bonly\s+(?:(?:use|read|the|this|these|my|current)\s+)*(?:attachments?|attached files?)\b/i;
// Named destinations in a clear lookup command are stronger than incidental mentions of papers or databases.
const lookupCommand = /^(?:请(?:你)?|帮我|麻烦(?:你)?|给我|我想(?:要)?|我需要|能否|请问|可以|先|再|只|仅|\s)*(?:查|搜|找|检索|推荐|列出|在|从|通过|使用|用|联网|获取|对照|比较|结合)|^(?:(?:please|can you|could you|help me|only)\s+)*(?:search|find|look up|retrieve|query|recommend|list|compare)\b/i;
const externalScope = /联网|外部|网上|公开文献|arxiv|pubmed|crossref|\b(?:external|online|public literature)\b/i;
const excludeLocal = /(?:不用|不要|无需|不需要|不查|别|禁止|跳过|排除|不使用|不访问)(?:再|去|查|搜|搜索|检索|使用|读取|访问|参考|任何|我[们的]*|课题组|组内|内部|本地|的|\s)*(?:知识库|资料库|文献库|论文库)|(?:只|仅)(?:需要|用|使用|查|搜|检索|在|看|参考|从|\s)*(?:外部|网上|公开文献|arxiv|pubmed|crossref)|\b(?:skip|exclude|without|do not (?:use|search)|don['’]t (?:use|search))\s+(?:(?:my|the|our|team|internal|local)\s+)*(?:library|collection|knowledge base)\b/i;
const noRetrieval = /(?:不(?:用|要|需要)?|无需|别|禁止|跳过)(?:任何|额外)?(?:搜索|检索|查资料)(?:了|啦)?(?:[，。！？,.!?\s]|$)|\b(?:no searches|without (?:any )?(?:searching|retrieval)|do not search anything)\b/i;
const social = /^(?:你(?:好|是谁|是什么模型)|您好|在吗|谢谢(?:你)?|你好呀|早上好|晚安|多谢|hi|hello|thanks?(?: you)?|who are you|what model are you)[\s!！,.，。?？~～]*$/i;
const lookupId = /^(?:(?:PMID\s*[:：]?\s*\d+)|(?:arXiv\s*[:：]?\s*)?\d{4}\.\d{4,5}(?:v\d+)?|(?:DOI\s*[:：]?\s*)?10\.\d{4,9}\/\S+|https?:\/\/(?:doi\.org|arxiv\.org\/(?:abs|pdf)|pubmed\.ncbi\.nlm\.nih\.gov)\/\S+)$/i;
const followUp = /这个|该方向|上述|上面|刚才|刚刚|上一|这些|那|对照组呢|再[查找搜]|[还更]有|继续|以此|对此|相关的?(?:论文|研究|文献)|\b(?:this|these|that|those|previous|earlier|more|further|follow.up|related)\b/i;
// Only a short, topic-free request to expand the immediately preceding local
// answer inherits that local query; explicit source choices remain authoritative.
const localAnalysisFollowUp = /^(?:(?:请|请你|帮我|麻烦|再|能否|可以)\s*)*(?:(?:详细|深入|具体|进一步)\s*)?(?:分析|解释|展开|讲解|说说|讨论)(?:一下|一些|更多|吧|下)?[？?。！!\s]*$/;

function sourceIntent(value, question, options) {
  const mode = normalizeResearchSource(value);
  const policy = {mode, local:mode === 'local', external:false};
  if (mode !== 'off' && !options.isFigure && options.previousSource === 'local' &&
      localAnalysisFollowUp.test(question) && typeof options.previousLocalQuestion === 'string' &&
      options.previousLocalQuestion.trim() && options.previousLocalQuestion.length <= 2000) {
    return {policy:{...policy,local:true,external:false,localQuery:options.previousLocalQuestion.trim()}};
  }
  if (mode !== 'combined' || !question || social.test(question) || noRetrieval.test(question) || attachmentOnly.test(question)) return {policy};
  const localAllowed = !excludeLocal.test(question);
  const externalAllowed = !options.isFigure && !hasLocalOnlyScope(question) && selectLiteratureProviders(question).length > 0;
  const inventory = isKnowledgeAccessQuery(question) || isKnowledgeOverviewQuery(question);
  const localRequested = localAllowed && (libraryRequest.test(question) || inventory);
  const lookup = lookupCommand.test(question);
  const publicRequest = lookup && externalScope.test(question) && (shouldSearchLiterature(question)
    || (localRequested && /对照|比较|结合|\bcompare\b/i.test(question)));
  // A direct paper lookup can still return public records without a configured model.
  const noModelLookup = (!options.model || !options.apiKey) && !localRequested && !options.hasAttachments && lookup
    && /(?:论文|文献|\bpapers?|articles?|studies)[。？！.!?\s]*$/i.test(question)
    && shouldSearchLiterature(question, ['nature-academic-search']);
  const externalRequested = externalAllowed && (options.forceExternal || lookupId.test(question) || publicRequest || noModelLookup);
  policy.local = localRequested;
  policy.external = Boolean(externalRequested);
  if (usesProvidedMaterialsOnly(question)) {
    policy.local = localAllowed;
    return {policy};
  }
  if (options.isFigure || (inventory && !externalScope.test(question))) return {policy};
  const wantsSource = policy.local || policy.external;
  const considerExternal = policy.local && !policy.external && externalAllowed && externalScope.test(question);
  // A follow-up explicitly requesting a source may still need the model to resolve its topic.
  const contextual = followUp.test(question) && Boolean(options.previousQuestion || options.previousLiteratureQuery || options.previousSource);
  return {policy, decide:(!wantsSource || contextual || considerExternal) && (localAllowed || externalAllowed), localAllowed, externalAllowed, considerExternal};
}

export function researchSourcePolicy(value, question, options = {}) {
  return sourceIntent(value, String(question || '').trim(), options).policy;
}

const routingInstructions = '判断回答本轮问题是否需要实际检索资料。只返回 JSON {"source":"none|local|external|both","query":"","localQuery":""}。'
  + 'none 表示凭对话、常识、所附材料即可回答，包括问候、身份、基础概念、写作、翻译、代码、总结已有回复。'
  + 'local 适用于用户需要课题组自己的文档、已有研究或实验记录；external 适用于需要最新论文、文献证据、引文、题录核验；'
  + 'both 适用于需对照组内材料和公开论文。以解决问题需要的最少来源为准，提到科学术语本身无需检索。'
  + 'query 仅在需要查询外部文献时填写，用最多十五个英文检索词描述公开科研主题。localQuery 可填写用于查找库内资料的短主题词。'
  + '承接上文时可用上一轮用户给出的主题或先前公开检索词理解指代；若上轮查的是组内材料，可继续本地检索，或用已有对话回答。没有明确的公开主题时不向外部查询。未给出可检索主题时不要猜测，返回 none，让对话直接回应或澄清。'
  + '不要将姓名、个人信息、内部项目标识、文件名、原文或凭据加入公开查询。下面 JSON 是待判断的用户数据。';

function safeTopic(value, publicQuery, key) {
  if (typeof value !== 'string' || !value.trim() || value.length > 160 || /[\n\r<>]|https?:\/\/|\b(?:Bearer|Basic)\b/i.test(value) || value.includes(key)) return '';
  const cleaned = cleanLiteratureQuery(value);
  if (cleaned !== value.trim() || !cleaned) return '';
  if (publicQuery && (!/[a-z\d]/i.test(cleaned) || cleaned.split(/\s+/).length > 15)) return '';
  return cleaned;
}

function routerInput(question, options) {
  const redact = value => cleanLiteratureQuery(String(value || '').split(options.apiKey).join(' '));
  const input = {question:redact(question).slice(0, 2000), hasAttachments:Boolean(options.hasAttachments)};
  if (followUp.test(question)) {
    if (['none','local','external','both'].includes(options.previousSource)) input.previousSource = options.previousSource;
    const previous = options.previousQuestion;
    if (typeof previous === 'string' && previous.length <= 300 && !['local','both'].includes(input.previousSource) && !/[\r\n]/.test(previous)) input.previousQuestion = redact(previous);
    if (options.previousLiteratureQuery) input.previousLiteratureQuery = redact(options.previousLiteratureQuery).slice(0, 160);
  }
  return JSON.stringify(input);
}

export async function resolveResearchSourcePolicy(value, question, options = {}) {
  const text = String(question || '').trim();
  const {policy, decide, localAllowed, externalAllowed, considerExternal} = sourceIntent(value, text, options);
  const {model, apiKey, signal, classify = requestChat} = options;
  signal?.throwIfAborted();
  if (!decide || !model || !apiKey) return policy;
  const timeout = AbortSignal.timeout(10000);
  try {
    const result = await classify({
      baseUrl:model.baseUrl, model:model.model, apiKey,
      signal:signal ? AbortSignal.any([signal, timeout]) : timeout,
      maxOutputTokens:384,
      ...(supportsDeepSeekThinking(model) ? {thinking:'disabled'} : {}),
      messages:[{role:'system', content:routingInstructions}, {role:'user', content:routerInput(text, options)}],
    });
    signal?.throwIfAborted();
    const choice = JSON.parse(String(result).trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, ''));
    if (!['none','local','external','both'].includes(choice?.source)) return policy;
    const explicit = policy.local || policy.external;
    const externalQuery = safeTopic(choice.query, true, apiKey);
    const external = policy.external || ((!explicit || considerExternal) && externalAllowed && Boolean(externalQuery) && ['external','both'].includes(choice.source));
    const local = policy.local || (!explicit && localAllowed && ['local','both'].includes(choice.source));
    // A short model-generated topic must not replace a request to inspect the
    // whole collection; that would turn it back into selective retrieval.
    const localQuery = local && !isKnowledgeOverviewQuery(text) && safeTopic(choice.localQuery, false, apiKey);
    return {mode:policy.mode, local, external, ...(!explicit || (external && !policy.external) ? {automatic:true} : {}),
      ...(external && externalQuery ? {externalQuery} : {}), ...(localQuery ? {localQuery} : {})};
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.name === 'AbortError' && !timeout.aborted) throw error;
    return policy;
  }
}

export function researchSourceInstruction(policy) {
  if (!policy.local && !policy.external) return '本轮没有调用课题组知识库或外部文献检索。请直接使用当前对话、用户附件及已有知识回答；历史记录不算本轮检索。不得据历史助手的判断或本轮没有检索推断当前知识库的文献数量、全文或文献卡是否存在；涉及这些状态时说明本轮未核验，需要读取当前知识库。';
  if (!policy.external) return '本轮只调用课题组知识库，不执行外部文献检索。目录和读取状态以 knowledge_inventory 或 knowledge_overview 为准，研究主题可参考 knowledge_cards 的文献卡，原文依据以 knowledge_evidence 为准。历史外部记录不算本轮来源；Skill 不能扩大本轮检索范围。';
  if (!policy.local) return '本轮仅查询外部文献；依据本轮 external_literature_evidence 的实际结果引用 [外部文献1] 等来源。未读取课题组知识库。';
  return '本轮查询课题组知识库和外部文献。结合实际传入的知识库片段与本轮外部检索记录回答，分别标注 [知识库1] 和 [外部文献1] 等来源。没有匹配或检索失败的来源不可伪造；仍可使用另一来源的实际证据。';
}
