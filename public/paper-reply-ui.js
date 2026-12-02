import {PAPER_CHAT_MODES, paperChatMetadata} from './paper-chat.js';
import {resolvePaperDeliverable} from './paper-deliverable.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Add presentation roles only to already escaped Markdown paragraphs. The
// manuscript text kept for copying and exporting is never rewritten here.
const manuscriptMarkup = html => html
  .replace(/<p>(?=(?:<strong>)?\s*(?:关键词|关键字|keywords?)\s*(?:<\/strong>)?\s*[:：])/giu, '<p class="paper-keywords">')
  .replace(/<p>(?=(?:<strong>)?\s*(?:[图表]\s*\d|(?:table|fig(?:ure)?\.?)\s+\d))/giu, '<p class="paper-caption">');

export function isPaperReply(message) {
  return message?.role === 'assistant' && !!paperChatMetadata(message).paperSection;
}

export function paperReplyLabel(message) {
  return PAPER_CHAT_MODES.find(mode => mode.id === paperChatMetadata(message).paperSection)?.label || '论文';
}

export function readyPaperBody(message) {
  const result = resolvePaperDeliverable(message);
  return isPaperReply(message) && message.status !== 'generating' && result.complete && !result.needsConfirmation && result.body?.trim() ? result.body : '';
}

/** The same resolved body is shown here and used by both document exporters. */
export function paperReplyMarkup(message, index, {renderMarkdown, icon = () => ''} = {}) {
  const result = resolvePaperDeliverable(message), label = paperReplyLabel(message), busy = message.status === 'generating';
  const render = text => renderMarkdown(text, message.knowledgeHits, index, {previews:false});
  const button = (action, text, glyph) => `<button type="button" data-action="${action}" data-index="${index}">${icon(glyph)}${esc(text)}</button>`;
  const ready = !!readyPaperBody(message), hasBody = !!result.body?.trim();
  const edit = button('edit-paper-draft', ready ? '编辑正文' : hasBody ? '确认正文' : '整理正文', 'edit');
  let markup = '';
  if (hasBody) {
    const status = busy ? '正在撰写' : result.needsConfirmation || !result.complete ? '待确认' : result.source === 'confirmed' ? '已整理' : '可复制与导出';
    markup += `<section class="paper-draft-card" data-paper-section="${esc(paperChatMetadata(message).paperSection)}" aria-label="${esc(label)}正文"><header class="paper-draft-heading"><span class="paper-draft-kicker">论文正文</span><span class="paper-draft-state">${status}</span></header><article class="paper-manuscript"><h2 class="paper-manuscript-title">${esc(label)}</h2><div class="paper-draft-body">${manuscriptMarkup(render(result.body))}</div></article>`;
    if (!busy) markup += `<div class="paper-draft-actions">${ready ? button('copy-paper-draft', `复制${label}`, 'copy') + button('download-word-reply', '下载 Word', 'download') + button('download-pdf-reply', '下载 PDF', 'download') : ''}${edit}</div>${!ready ? '<p class="paper-draft-hint">确认正文范围后即可导出，说明与建议不计入正文。</p>' : ''}`;
    markup += '</section>';
  }
  if (result.notes?.trim()) {
    markup += hasBody ? `<details class="paper-reply-notes"><summary>说明与建议</summary><div class="paper-notes-body">${render(result.notes)}</div></details>` : `<section class="paper-reply-notes paper-notes-only"><h3>说明与建议</h3><div class="paper-notes-body">${render(result.notes)}</div></section>`;
  }
  if (!hasBody && !busy && result.needsConfirmation) markup += `<div class="paper-unconfirmed"><p>请先整理需要的${esc(label)}正文，再复制或导出。</p>${edit}</div>`;
  if (!markup && busy) return '<span class="thinking-indicator">正在准备正文<span>···</span></span>';
  return markup;
}
