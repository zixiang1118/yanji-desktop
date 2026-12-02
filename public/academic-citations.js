import {renderChatMarkdown} from './chat-markdown.js';
import {writingCitationAt, writingCitationClaim} from './writing-citations.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const statusLabel = status => status === 'located' ? '已定位原文' : status === 'record' ? '仅有题录' : '待核实';

function citationButton(citation, claim, sourceTitle) {
  const sourceId = escapeHtml(citation.sourceId);
  const label = sourceTitle ? `查看引用：${escapeHtml(sourceTitle)}` : '查看引用依据';
  return `<button type="button" class="academic-inline-citation" data-academic-action="citation" data-source-id="${sourceId}" data-citation-quote="${escapeHtml(citation.quote)}" data-citation-claim="${escapeHtml(claim)}" aria-label="${label}" title="${label}">查看引用</button>`;
}

export function academicCitationBody(text, {renderInlineMarker, sources = []} = {}) {
  return renderChatMarkdown(text, undefined, undefined, {previews:false, renderInlineMarker: (line,index) => {
    const custom = renderInlineMarker?.(line,index);
    if (custom) return custom;
    const citation = writingCitationAt(line,index);
    if (!citation) return null;
    const sourceTitle = sources.find(source => source.id === citation.sourceId)?.title;
    return {html:citationButton(citation,writingCitationClaim(line,citation),sourceTitle), end:citation.end};
  }});
}

export function academicCitationCheckMarkup(check) {
  const {citation} = check;
  if (!citation) return '';
  return `<div class="academic-citation-check">
    <span class="academic-citation-status">${statusLabel(citation.status)}</span>
    ${citationButton(citation,citation.claim,citation.sourceTitle)}
    <p>${escapeHtml(citation.claim)}</p>
  </div>`;
}

export function academicCitationDetailMarkup(source, evidence, {sourceId, claim}) {
  const location = evidence.page ? `PDF 第 ${evidence.page} 页` : evidence.paragraph ? `提取正文第 ${evidence.paragraph} 段` : '';
  const title = source?.title || sourceId;
  const abstractOnly = /^LIT-/.test(source?.id || '') && source.locator?.includes('数据库摘要');
  const canOpenRecord = source?.kind === 'literature' && source.id.startsWith('kb-');
  const reviewClaim = claim && claim !== `[来源:${sourceId}]`;
  return `<div class="academic-citation-detail">
    <div class="academic-citation-details-title"><h3>${escapeHtml(title)}</h3><span class="academic-citation-status${evidence.status === 'located' ? ' is-located' : ''}">${abstractOnly && evidence.status === 'located' ? '已定位摘要' : statusLabel(evidence.status)}</span></div>
    ${source?.locator ? `<p>${escapeHtml(source.locator)}</p>` : ''}
    ${reviewClaim ? `<section><h4>正文论断</h4><p>${escapeHtml(claim)}</p></section>` : ''}
    ${evidence.excerpt ? `<section><h4>${abstractOnly ? '摘要摘录' : source?.kind === 'experiment' ? '实验记录摘录' : '原文摘录'}${!abstractOnly && location ? ` · ${location}` : ''}</h4><blockquote>${escapeHtml(evidence.excerpt)}</blockquote><p>已定位这段原句，请结合上下文判断它是否支持正文论断。</p></section>` : `<p>${escapeHtml(evidence.reason)}</p>`}
    ${canOpenRecord ? '<button type="button" class="academic-button" data-academic-action="citation-original">打开资料库原文</button>' : ''}
    ${/^https?:\/\//i.test(source?.url || '') ? `<a class="academic-citation-link" href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">打开来源链接</a>` : ''}
  </div>`;
}
