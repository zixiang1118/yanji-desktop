import {safeAttachmentConversion} from './chat-attachments.js';

// Show long extracted documents in small sections so opening a file stays responsive.
const SECTION_CHARS = 12000;
const count = number => Number(number || 0).toLocaleString('zh-CN');

function fileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return count(Math.ceil(bytes / 1024)) + ' KB';
  return (bytes / (1024 * 1024)).toLocaleString('zh-CN', {maximumFractionDigits:1}) + ' MB';
}

export async function previewChatAttachment(item, {modal, esc, read}) {
  const summary = [String(item.type || '').toUpperCase(), fileSize(item.size), item.pages ? count(item.pages) + ' 页' : ''].filter(Boolean);
  modal(esc(item.name || '附件'), esc(summary.join(' · ')), 'document',
    '<div class="attachment-preview" data-attachment-preview><p role="status">正在打开附件…</p></div>', '', true);
  const panel = document.querySelector('[data-attachment-preview]');
  let doc;
  try {
    doc = await read(item);
  } catch (error) {
    if (panel.isConnected) panel.textContent = item.error || error.message || '无法读取该附件。';
    return;
  }
  if (!panel.isConnected) return;
  const text = doc.text || '';
  const conversion = safeAttachmentConversion(doc.conversion);
  const type = String(doc.type || item.type || String(item.name || '').split('.').pop()).toLowerCase();
  const provenance = conversion ? '提取来源：MarkItDown · 未执行 OCR' +
    (type === 'pdf' ? (conversion.pageMapping ? ' · 已保留页码映射' : ' · 未提供原文件页码映射') : '') +
    (['ppt','pptx'].includes(type) && conversion.slideCount ? ' · 保留幻灯片序号 · ' + count(conversion.slideCount) + ' 张幻灯片' : '') : '提取来源：浏览器原文提取';
  const sections = Math.ceil(text.length / SECTION_CHARS);
  const notices = [...new Set([item.error, ...(doc.warnings || [])].filter(Boolean))];
  panel.innerHTML = `<div class="attachment-detail-tools"><span>${text ? '提取文字 · ' + count(text.length) + ' 字符' : '未提取到文字'}</span>
    ${text ? `<button type="button" class="secondary-button" data-download-extracted>${conversion ? '下载 Markdown' : '下载文本'}</button>` : ''}
    ${doc.file instanceof Blob ? '<button type="button" class="secondary-button" data-download-attachment>下载原文件</button>' : ''}</div>
    <p class="attachment-extraction-source">${esc(provenance)}</p>
    ${notices.length ? `<ul class="attachment-detail-notes">${notices.map(message => `<li>${esc(message)}</li>`).join('')}</ul>` : ''}
    ${text ? '<pre class="attachment-detail-text" tabindex="0" aria-label="提取的附件文字"></pre>' : ''}
    ${sections > 1 ? `<div class="attachment-detail-paging"><button type="button" data-text-prev>上一段</button><label>第 <input type="number" min="1" max="${sections}" value="1" aria-label="跳转文本段"> / ${count(sections)} 段</label><button type="button" data-text-next>下一段</button></div>` : ''}`;
  panel.querySelector('[data-download-attachment]')?.addEventListener('click', () => {
    const link = document.createElement('a');
    const url = URL.createObjectURL(doc.file);
    link.href = url;
    link.download = item.name || '附件';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  panel.querySelector('[data-download-extracted]')?.addEventListener('click', () => {
    const markdown = Boolean(conversion);
    const blob = new Blob([text], {type:(markdown ? 'text/markdown' : 'text/plain') + ';charset=utf-8'});
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    const stem = String(item.name || '附件').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\.[^.]+$/, '') || '附件';
    link.href = url;
    link.download = stem + (markdown ? '.md' : '.txt');
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  if (!text) return;
  const content = panel.querySelector('pre');
  const input = panel.querySelector('input');
  const prev = panel.querySelector('[data-text-prev]');
  const next = panel.querySelector('[data-text-next]');
  let section = 1;
  function showSection(number) {
    section = Math.max(1, Math.min(sections, Math.floor(number) || 1));
    content.textContent = text.slice((section - 1) * SECTION_CHARS, section * SECTION_CHARS);
    content.scrollTop = 0;
    if (input) {
      input.value = section;
      prev.disabled = section === 1;
      next.disabled = section === sections;
    }
  }
  prev?.addEventListener('click', () => showSection(section - 1));
  next?.addEventListener('click', () => showSection(section + 1));
  input?.addEventListener('change', () => showSection(input.valueAsNumber));
  input?.addEventListener('keydown', event => { if (event.key === 'Enter') showSection(input.valueAsNumber); });
  showSection(1);
}
