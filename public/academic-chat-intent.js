const SECTION_NAMES = {
  abstract:['摘要','abstract'],
  introduction:['引言','前言','绪论','introduction'],
  methods:['实验设计','实验方法','研究方法','材料与方法','方法','methods','methodology','experimental design'],
  results:['实验结果','研究结果','结果','results'],
  discussion:['讨论','discussion'],
  conclusion:['结论','结语','conclusion','conclusions'],
  current:['本章','本节','这章','这节','这一章','这一节','当前章节','当前这一章','当前这一节',
    '当前这章','当前这节','this chapter','this section','current chapter','current section','here'],
};

const currentSection = Symbol('current section');
const sectionByName = new Map(Object.entries(SECTION_NAMES)
  .flatMap(([id,names]) => names.map(name => [name,id === 'current' ? currentSection : id])));
const standardSections = new Set(Object.keys(SECTION_NAMES).filter(id => id !== 'current'));
const chapterQualifier = '(?:\\s*(?:章节|部分|章|节|里的?|中的?|内|开头|末尾|section\\b|chapter\\b))*';
const chapterEnd = '(?=$|[\\s.,:?!，。：？！、]|(?:里的?|中的?|的|内|章|节|开头|末尾|为|成|增加|补充|更新|草稿|正文|吗|么|吧|可以吗|可不可以))';
const edit = '(?:修改|更改|改写|重写|重做|修订|润色|调整|扩写|扩充|丰富|充实|完善|细化|缩写|精简|压缩|更新|补写|删除|删去|替换|改(?!写))';
const add = '(?:加上|加入|添加|补上|补进|补充|插入|放入|纳入|并入|合并|整合|融入|追加|写入|写进|新增|加(?!上|入)|补(?!上|进|充)|放(?!入)|写(?!入|进))';
const location = '(?:到|至|进|入|在|向)';
const editRequest = '(?:' + edit + '|' + add + ')(?!\\s*(?:建议|意见|方案|方向|要求|问题|思路|示例|技巧|方法|说明|怎么|如何|什么|哪些|作|得))';
const englishEdit = '(?:revise|edit|rewrite|polish|update|expand|enrich|elaborate on|shorten|condense|replace|modify|delete)';
const englishAdd = '(?:add|append|insert|include|incorporate|put|move|write)';
const chineseRequest = /^(?:(?:请(?:你)?|麻烦(?:你)?|劳驾|帮我|帮忙|替我|给我|直接|现在|先|再|继续|进一步|我想请你|我需要你|我想让你|(?:你)?(?:能不能|能否|可以|可否|能|可不可以)(?=\s*(?:帮我|帮忙|直接|把|将|在))))\s*/;
const englishRequest = /^(?:please\b|further\b|(?:(?:can|could|would|will) you|i (?:want|need|would like) you to)\b)\s*/i;
const continuation = /^(?:(?:然后|接着|同时|并且|另外|再|并|还请)\s*|(?:and then|then|also|and)\b\s*)/i;
const discussion = /^(?:请问|请告诉我|怎么|怎样|如何|为什么|为何|什么是|能解释|想知道|如果|假如|假设|比如|例如|举例|有没有|是否|应该|要不要|你觉得|看看|给.*建议|分析|只(?:给|看|想看)|先讨论|how\b|what\b|why\b|should\b|if\b|would it\b|is it\b|do you think\b)/i;
const advice = /(?:合适(?:吗|么|不)|合不合适|合不合理|是否(?:合适|合理|必要|恰当)|好不好|好吗|怎么样|会怎样|有必要吗|比较好|是不是更好|哪个好|可行吗|行不行|是否可行|(?:注意|是|影响|需要)什么|什么意思|有什么\S{0,15}|有哪些\S{0,15}|(?:a good idea|be appropriate|make sense)\b)\s*[?!。]*$/i;
const previewOnly = /(?:只(?:是|想|需|要)?(?:给我|让我)?(?:先)?看(?:一下)?(?:修改|润色)?(?:建议|方案|草稿|预览)|(?:suggestions|preview)\s+only\b)/i;
const noWriteVerb = /(?:^|[。.!?;\n,，：:(]\s*)(?:但(?:是)?|不过)?\s*(?:(?:请|先)\s*)?(?:不要|无需|不必|不用|暂时不|先不|别|禁止)\s*(?:(?:真的|实际|直接|先|帮我|再|继续|进一步)\s*)*(?:动|改动|更改|修改|改写|改|写入|写进|保存|更新|应用|采纳|润色|扩写|扩充|丰富|充实|完善|细化)/;
const noEnglishWrite = /(?:^|[.!?;\n,:(]\s*)(?:(?:but|please)\s+)*(?:do not|don't|never)\s+(?:edit|revise|modify|change|rewrite|update|apply|write|expand|enrich|elaborate on)\b/i;

function matchersByName(byName) {
  const names = [...byName.keys()].sort((a,b) => b.length - a.length)
    .map(name => name.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&')).join('|');
  const chapterName = '(?<![a-z])(?:' + names + ')(?![a-z])';
  const chapters = '(' + chapterName + '(?:\\s*(?:以及|或者|还是|和|与|及|或|、|/|\\b(?:and|or)\\b|&)\\s*(?:the\\s+)?' + chapterName + ')*)';
  const target = '(?:(?:我|我们|这篇)的?\\s*)?(?:论文(?:的)?|文稿(?:的)?|初稿(?:的)?)?\\s*' + chapters;
  const englishTarget = '(?:(?:the|my|our|your)\\s+)?' + chapters;
  const englishEnd = '(?!\\w)';
  const targetPatterns = [
    '^(?:把|将)\\s*.{1,500}?' + add + location + '?\\s*' + target + chapterEnd,
    '^' + add + '\\s*.{0,500}?' + location + '\\s*' + target + chapterEnd,
    '^(?:在|向|给|往)\\s*' + target + chapterQualifier + '[,:]?\\s*(?:直接|请|帮我)?\\s*' + editRequest,
    '^(?:把|将)\\s*' + target + chapterQualifier + '(?:的)?(?:第[一二三四五六七八九十\\d]+段|最后一段|表述|措辞|语句|段落|内容|标题|研究动机)?\\s*' + editRequest,
    '^(?:' + edit + '|补充)(?:一下|一点儿?|下)?\\s*' + target + chapterEnd,
    '^' + add + '\\s*' + target + '(?:里的?|中的?|的|内|开头|末尾)',
    '^' + target + chapterQualifier + '[,:]?\\s*(?:请|直接|帮我)?\\s*' + editRequest,
    '^' + englishAdd + '\\s+.{1,500}?\\s+(?:to|into|in|at the (?:end|start) of)\\s+' + englishTarget + englishEnd,
    '^(?:in|within)\\s+' + englishTarget + englishEnd + chapterQualifier + '[, :]+' + '(?:' + englishEdit + '|' + englishAdd + '|mention)\\b',
    '^' + englishEdit + '\\s+' + englishTarget + englishEnd + '(?!\\s+(?:class(?:es)?|idea|art|type)\\b)',
  ].map(pattern => new RegExp(pattern,'i'));
  return {byName,targetPatterns,bareChapters:new RegExp('^(?:the\\s+)?' + chapters + chapterQualifier + '\\s*$','i'),
    nameInList:new RegExp(chapterName,'gi'),exactName:new RegExp('^' + chapterName + '$','i'),
    noChineseWrite:new RegExp(noWriteVerb.source + '(?:\\s*(?:正文|稿件|文稿|论文|实验|' + chapterName + ')|(?=\\s*(?:[。.!?;,\\n)]|$)))','i')};
}

const standardMatchers = matchersByName(sectionByName);

function plannedMatchers(sections) {
  const byName = new Map(), byRole = new Map();
  const add = (map,name,id) => map.set(name,map.has(name) ? null : id);
  for (const {id,label,role} of sections) {
    add(byName,label.normalize('NFKC').trim().toLowerCase(),id);
    if (standardSections.has(role)) add(byRole,role,id);
  }
  for (const [role,id] of byRole) {
    for (const name of SECTION_NAMES[role]) if (!byName.has(name)) byName.set(name,id);
  }
  for (const name of SECTION_NAMES.current) byName.set(name,currentSection);
  return matchersByName(byName);
}
const unspecifiedEdit = /^(?:(?:把|将)\s*.{1,500}?(?:写入|写进|补进|加进去|加到|加入|补上|添加|更新|替换|修改|改写|润色|丰富|完善)(?!建议|意见|方案|方向|要求|问题|思路|示例|技巧|方法|说明)|(?:修改|更改|改写|重写|润色|修订|更新|丰富|充实|完善|细化|扩写|扩充|删去|替换|写入|写进)(?!.*(?:怎么|如何|什么样|有哪些))|(?:revise|rewrite|polish|modify|expand|enrich|elaborate on)\b)/i;
const positioned = /^(?:在|向|给|往|in\b|within\b)/i;
const startsWithMaterial = /^(?:这段|以下|下列|下面|上面|刚才|附件|背景|材料|数据|结论|研究)/;

function literalFreeText(prompt,exactName) {
  const quoted = (_whole, ...parts) => {
    const value = parts.slice(0,-2).find(part => typeof part === 'string')?.trim() || '';
    return exactName.test(value) ? value : ' … ';
  };
  return prompt.normalize('NFKC').replace(/^\s*>[^\n]*$/gm, ' ')
    .replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)/g, ' … ')
    .replace(/《([^》]*)》|「([^」]*)」|『([^』]*)』|“([^”]*)”|‘([^’]*)’|"([^"\n]*)"|`([^`\n]*)`/g, quoted)
    .trim();
}

function stripRequest(clause) {
  let previous;
  do {
    previous = clause;
    clause = clause.replace(chineseRequest,'').replace(englishRequest,'').trimStart();
  } while (clause !== previous);
  return clause;
}

export function academicChatContextSection(prompt,currentSectionId,sections) {
  const planned = Boolean(sections?.length);
  const {byName,nameInList,exactName} = planned ? plannedMatchers(sections) : standardMatchers;
  const text = literalFreeText(String(prompt || ''),exactName);
  const ids = new Set();
  for (const match of text.matchAll(nameInList)) {
    const name = match[0].toLowerCase();
    if (/^(?:方法|结果|讨论|结论|methods|results|discussion|conclusion)$/.test(name) &&
        !/^(?:章节|部分|章|节|里|中的?|的|\s+(?:section|chapter)\b)/i.test(text.slice(match.index + name.length))) continue;
    const id = byName.get(name);
    ids.add(id === currentSection ? currentSectionId : id);
  }
  const [id] = ids;
  return ids.size === 1 && (planned ? sections.some(section => section.id === id) : standardSections.has(id)) ? id : currentSectionId;
}

export function academicChatIntent(prompt, currentSectionId, sections) {
  if (typeof prompt !== 'string' || !prompt.trim()) return {kind:'chat'};
  const planned = sections?.length;
  const {byName,targetPatterns,bareChapters,nameInList,exactName,noChineseWrite} =
    planned ? plannedMatchers(sections) : standardMatchers;
  const request = literalFreeText(prompt,exactName);
  const head = stripRequest(request);
  if (discussion.test(head) || advice.test(head) || previewOnly.test(request) || noChineseWrite.test(request) || noChineseWrite.test(head)
    || noEnglishWrite.test(request) || noEnglishWrite.test(head)) return {kind:'chat'};
  const clauses = request.split(/[。!?;,\n]+/).map(clause => clause.trim()).filter(Boolean);
  const targets = new Set();
  let explicit = false;
  let unspecified = false;
  let needsRequest = false;
  for (const [index, clause] of clauses.entries()) {
    const phrase = clause.replace(continuation,'');
    const clean = stripRequest(phrase);
    if (needsRequest && clean === phrase) continue;
    const command = positioned.test(clean) && clauses[index+1] ? clean + ', ' + clauses[index+1] : clean;
    const pattern = targetPatterns.find(candidate => candidate.test(command));
    const targetMatch = pattern?.exec(command)
      || (explicit && clean.match(bareChapters));
    if (targetMatch) {
      explicit = true;
      for (const [name] of targetMatch[1].matchAll(nameInList)) {
        const id = byName.get(name.toLowerCase());
        targets.add(id === currentSection ? currentSectionId : id);
      }
    } else if (unspecifiedEdit.test(clean)) {
      explicit = true;
      unspecified ||= !targets.size || /^(?:全文|整篇|其它章节)|(?:全文|整篇|其它章节|other sections|entire (?:paper|manuscript))$/i.test(clean);
    } else if (index === 0 && !startsWithMaterial.test(clean)) {
      needsRequest = true;
    }
    if (explicit) needsRequest = false;
  }
  if (!explicit) return {kind:'chat'};
  const [sectionId] = targets;
  const known = planned ? sections.some(({id}) => sectionId === id) : standardSections.has(sectionId);
  if (unspecified || targets.size !== 1 || !known) {
    return {kind:'clarify'};
  }
  return {kind:'edit',sectionId};
}
