import { parseAttachment } from './document-attachments.js';

// Jump to the original PDF pages. Extracting the layout as an SOP would lose
// superscripts in cell densities, subscripts, and sometimes table columns.
export function indexCellSheet(text) {
  const pages = [...text.matchAll(/\[第 (\d+) 页\]\n([\s\S]*?)(?=\n*\[第 \d+ 页\]\n|$)/g)]
    .map(match => ({ number: Number(match[1]), text: match[2] }));
  if (!pages.length || !/Product\s+Sheet/i.test(text) || !/\bATCC\b/i.test(text)) return null;
  const catalog = pages[0].text.match(/\b(?:CCL|CRL|HTB|TIB|HB|PCS)-[A-Z0-9]+(?:[.\-][A-Z0-9]+)*\b/i)?.[0] || '';
  const locations = [];
  for (const [label,heading] of [
    ['培养形态', /\bmorphology\s*:/i],
    ['温度与气相', /\bgrowth\s+conditions\b|\btemperature\s*:/i],
    ['培养基', /\bcomplete\s+medium\s*:|\bthe\s+base\s+medium\s+for/i],
    ['传代步骤', /\bsubculturing\s+procedure\s*:|\bsubcultivation\s+ratio\s*:/i]
  ]) {
    const page = pages.find(page => heading.test(page.text));
    if (page) locations.push({ label, page:page.number });
  }
  return { catalog, locations };
}

function openOriginal(file, page) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url + '#page=' + page;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 90000);
}

export function mountCellSheetReader(slot) {
  if (!slot || slot.childElementCount) return;
  slot.innerHTML = `<details class="sheet-reader"><summary>查阅本机的 ATCC 产品说明书</summary>
    <p>选择从 ATCC 下载的 PDF，可按培养基、传代步骤等栏目打开对应原页。文件只在当前浏览器读取。</p>
    <label>选择产品说明书 <input type="file" accept=".pdf,application/pdf"></label>
    <p role="status" aria-live="polite"></p><div class="sheet-locations"></div></details>`;
  const input = slot.querySelector('input');
  const status = slot.querySelector('[role="status"]');
  const links = slot.querySelector('.sheet-locations');
  let sequence = 0;
  input.addEventListener('change', async () => {
    const current = ++sequence;
    const file = input.files[0];
    links.replaceChildren();
    status.textContent = '';
    if (!file) return;
    if (!/\.pdf$/i.test(file.name)) { status.textContent = '请选择 PDF 格式的产品说明书。'; return; }
    status.textContent = '正在识别说明书中的栏目…';
    try {
      const { text } = await parseAttachment(file, { profile:'knowledge' });
      if (current !== sequence || !slot.isConnected) return;
      const index = indexCellSheet(text);
      if (!index) { status.textContent = '未识别到 ATCC 产品说明书，请核对 PDF 是否包含可选取的文字。'; return; }
      if (slot.dataset.catalog && slot.dataset.catalog !== index.catalog.toUpperCase()) {
        status.textContent = '正在查找 ' + slot.dataset.catalog + '，该文件' + (index.catalog ? '的目录号为 ' + index.catalog : '未标明可识别的目录号') + '。请改选对应的产品说明书。';
        return;
      }
      status.textContent = [file.name, index.catalog, index.locations.length ? '打开原页核对参数' : '该版式未识别到栏目'].filter(Boolean).join(' · ');
      for (const { label, page } of [...index.locations, {label:'打开完整说明书',page:1}]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'kb-button';
        button.textContent = label === '打开完整说明书' ? label : label + ' · 第 ' + page + ' 页';
        button.addEventListener('click', () => openOriginal(file, page));
        links.append(button);
      }
    } catch (error) {
      if (current === sequence && slot.isConnected) status.textContent = error.message || '说明书读取失败，请重新选择文件。';
    }
  });
}
