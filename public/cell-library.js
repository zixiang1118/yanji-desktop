import { CELL_LINES, searchCellLines } from './cell-lines.js';
import { mountCellSheetReader } from './cell-sheet-reader.js';
import { listCellCases, personalCellFields, saveCellCaseRecord, updateCellCaseNotes } from './cell-case-store.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch]);
const bound = new WeakSet();
let query = '';
let selectedId = (CELL_LINES.find(cell => cell.image) || CELL_LINES[0])?.id ?? '';
let savedCases = [];

function selectCase(record) {
  savedCases = [...savedCases.filter(previous => previous.id !== record.id), record];
  query = '';
  selectedId = record.id;
}

// Called by both the workbench's copy action and the manual entry form.
export async function saveCellCase(input) {
  const result = await saveCellCaseRecord(input);
  selectCase(result.record);
  return result;
}

function atccSearchUrl() {
  const term = query.trim();
  return 'https://www.atcc.org/search' + (term ? '#q=' + encodeURIComponent(term) : '');
}

function link(href, label, className = '') {
  return `<a href="${escapeHtml(href)}" class="${className}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

function getView() {
  const records = new Map(CELL_LINES.map(cell => [cell.id, cell]));
  for (const saved of savedCases) {
    const curated = records.get(saved.id);
    if (curated) {
      records.set(saved.id, { ...curated, saved, aliases: [...curated.aliases, saved.name, ...saved.aliases] });
    } else {
      records.set(saved.id, { ...saved, saved });
    }
  }
  const matches = searchCellLines(query, [...records.values()]);
  const selected = matches.find(cell => cell.id === selectedId);
  return { matches, selected };
}

function savedDetail(saved, displayName) {
  const rows = [
    ['录入名称', saved.name !== displayName ? saved.name : ''],
    ['别名', saved.aliases.join('、')], ['物种', saved.species], ['组织', saved.tissue],
  ].filter(([, value]) => value);
  const culture = [
    ['培养基与条件', saved.medium], ['培养形态', saved.morphology], ['传代记录', saved.passage], ['备注', saved.notes],
  ].filter(([, value]) => value);
  const fields = items => items.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');
  const sourceLabel = saved.origin === 'atcc' ? 'ATCC 原始条目 ↗' : '录入来源 ↗';
  return `<section class="cell-saved-details"><div class="cell-saved-heading"><h4>我的案例</h4>
    <button type="button" class="kb-button" data-cell-edit="${escapeHtml(saved.id)}">编辑记录</button></div>
    <p class="cell-saved-by">${saved.origin === 'atcc' ? '从工作台 ATCC 检索复制' : '手动录入'} · 保存在此浏览器</p>
    <dl class="cell-conditions">${fields(rows)}</dl>
    <div class="cell-case-links">${saved.sourceUrl ? link(saved.sourceUrl, sourceLabel, 'cell-inline-link') : ''}
    ${saved.referenceUrl ? `<span>${link(saved.referenceUrl, 'Cellosaurus 条目 ↗', 'cell-inline-link')} · ${link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0', 'cell-inline-link')}</span>` : ''}</div>
    ${culture.length ? `<h5>个人培养记录</h5><dl class="cell-conditions">${fields(culture)}</dl>` : ''}</section>`;
}

function entryLabel(cell) {
  const catalog = cell.catalog ?? cell.id;
  return [catalog ? 'ATCC ' + catalog : '', cell.saved ? '我的案例' : ''].filter(Boolean).join(' · ');
}

function morphology(cell) {
  const img = cell.image;
  const source = link(cell.sourceUrl, '在 ATCC 查看形态与图像 ↗', 'cell-inline-link');
  const photo = img ? `<figure class="cell-figure" data-cell-figure>
    <a class="cell-photo" target="_blank" rel="noopener noreferrer" href="${escapeHtml(img.src)}" title="查看原尺寸显微图" aria-label="查看${escapeHtml(cell.name)}原尺寸显微图">
      <img src="${escapeHtml(img.src)}" data-cell-photo alt="${escapeHtml(img.caption)}" decoding="async" referrerpolicy="no-referrer">
    </a>
    <figcaption><span>${escapeHtml(img.caption)}</span><small>${escapeHtml(img.credit)} · ${link(img.licenseUrl, img.license, 'cell-inline-link')} · ${link(img.sourceUrl, '原图来源 ↗', 'cell-inline-link')}</small></figcaption>
  </figure><p data-cell-photo-error hidden>显微图未能载入。${source}</p>` : `<p>${source}</p>`;
  return `<section class="cell-morphology" aria-label="培养形态"><h4>培养形态</h4><p>${escapeHtml(cell.morphology)}</p>${photo}</section>`;
}

function conditions(cell) {
  const rows = [
    ['基础培养基', cell.medium], ['补充成分', cell.supplement],
    ['温度', cell.temperature], ['气相条件', cell.atmosphere], ['换液', cell.renewal]
  ];
  return `<section aria-label="培养条件"><h4>培养条件</h4><dl class="cell-conditions">
    ${rows.map(([name,value]) => `<div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value || '请查阅该目录号的 ATCC 说明')}</dd></div>`).join('')}
  </dl></section>`;
}

function cellDetail(cell) {
  const identity = [cell.species, cell.tissue, cell.growth].filter(Boolean).map(escapeHtml).join(' · ');
  if (!cell.passageSteps) {
    return `<article class="cell-detail" data-cell-detail="${escapeHtml(cell.id)}">
      <header class="cell-profile"><div>${cell.catalog ? `<span class="cell-accession">ATCC ${escapeHtml(cell.catalog)}</span>` : ''}
      <h3>${escapeHtml(cell.name)}</h3></div></header>${savedDetail(cell.saved, cell.name)}</article>`;
  }
  return `<article class="cell-detail" data-cell-detail="${escapeHtml(cell.id)}">
    <header class="cell-profile"><div><span class="cell-accession">ATCC ${escapeHtml(cell.id)}</span><h3>${escapeHtml(cell.name)}</h3>
      <p>${identity}</p></div>${link(cell.sourceUrl, 'ATCC 原始条目 ↗', 'kb-button')}</header>
    ${cell.saved ? savedDetail(cell.saved, cell.name) : ''}
    <div class="cell-detail-pair">${conditions(cell)}${morphology(cell)}</div>
    <section class="cell-passage"><h4>传代步骤</h4>
      ${cell.splitRatio ? `<p><strong>传代比例或接种密度</strong>　${escapeHtml(cell.splitRatio)}</p>` : ''}
      <ol>${cell.passageSteps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
    </section>
    <footer class="cell-footnote">培养资料据 ATCC ${escapeHtml(cell.id)} 整理 · 核对日期 ${escapeHtml(cell.verifiedOn)}</footer>
  </article>`;
}

function emptyDetail(count) {
  if (count) return '<div class="cell-empty"><h3>请选择具体细胞株</h3><p>匹配到多个条目，请核对名称和 ATCC 目录号后查看培养说明。</p></div>';
  const normalized = query.normalize('NFKC').toUpperCase().trim().replace(/^ATCC\s+/, '').replace(/[‐‑–−]/g, '-');
  const catalog = /^(?:(?:CCL|CRL|HTB|TIB|HB)-[1-9]\d{0,4}(?:\.\d{1,3})?|PCS-\d{3}-\d{3})$/.test(normalized) ? normalized : '';
  const productLinks = catalog
    ? link('https://www.atcc.org/products/' + catalog.toLowerCase(), '查看 ' + catalog + ' 产品页 ↗', 'kb-button') +
      link('https://www.atcc.org/api/pdf/product-sheet?id=' + catalog, 'ATCC 产品说明书 PDF ↗', 'kb-button')
    : '';
  return `<div class="cell-empty"><h3>尚未收录这个细胞株</h3><p>可换用标准株名或 ATCC 目录号检索，也可直接查询 ATCC。</p><div class="cell-empty-links">${productLinks}${link(atccSearchUrl(), '在 ATCC 搜索 ↗', 'kb-button')}</div><div data-cell-sheet-slot data-catalog="${catalog}"></div></div>`;
}

function resultPicker(matches, selected) {
  return `<aside class="cell-directory" aria-label="细胞株列表">
    <div class="cell-list-heading"><h3>${query.trim() ? '匹配的细胞株' : '已收录细胞株'}</h3></div>
    ${matches.length ? `<div class="cell-options">${matches.map(cell =>
      `<button type="button" class="cell-pick" data-cell-id="${escapeHtml(cell.id)}" aria-pressed="${cell.id === selected?.id}">
      <strong>${escapeHtml(cell.name)}</strong><small>${escapeHtml(entryLabel(cell))}</small></button>`).join('')}</div>
      <select class="cell-select" data-cell-select aria-label="选择细胞株">${!selected ? '<option value="">选择具体细胞株</option>' : ''}
      ${matches.map(cell => `<option value="${escapeHtml(cell.id)}"${cell.id === selected?.id ? ' selected' : ''}>${escapeHtml(cell.name)} · ${escapeHtml(entryLabel(cell))}</option>`).join('')}</select>` : ''}
  </aside>`;
}

function entryDialog() {
  return `<dialog class="cell-entry-dialog" data-cell-dialog aria-labelledby="cell-entry-title">
    <form data-cell-form><h3 id="cell-entry-title">手动录入细胞</h3>
    <p class="cell-entry-hint">仅株名必填。案例保存在此浏览器的当前账号或访客空间。</p>
    <div class="cell-form-grid" data-cell-identity>
      <label>细胞株名称 <span aria-hidden="true">*</span><input name="name" required maxlength="300" placeholder="如 HEK293T" autofocus></label>
      <label>ATCC 目录号<input name="catalog" maxlength="100" placeholder="如 CRL-3216"></label>
      <label>物种<input name="species" maxlength="1000"></label><label>组织来源<input name="tissue" maxlength="1000"></label>
      <label class="cell-field-wide">别名<input name="aliases" maxlength="1500" placeholder="多个别名用逗号分隔"></label>
    </div>
    <details class="cell-optional"><summary>培养记录与来源</summary><div class="cell-form-grid">
      <label class="cell-field-wide">培养基与条件<textarea name="medium" rows="2" maxlength="4000"></textarea></label>
      <label class="cell-field-wide">培养形态<textarea name="morphology" rows="2" maxlength="4000"></textarea></label>
      <label class="cell-field-wide">传代记录<textarea name="passage" rows="2" maxlength="6000"></textarea></label>
      <label class="cell-field-wide" data-cell-source>来源链接<input name="sourceUrl" type="url" maxlength="2000" placeholder="https://"></label>
    </div></details>
    <label class="cell-field-wide">备注<textarea name="notes" rows="2" maxlength="8000"></textarea></label>
    <p class="cell-entry-error" data-cell-form-error role="alert"></p>
    <div class="cell-entry-actions"><button type="button" class="kb-button" data-cell-cancel>取消</button>
    <button type="submit" class="kb-button primary">保存到细胞库</button></div>
    </form></dialog>`;
}

export function renderCellLibrary() {
  const { matches, selected } = getView();
  return `<section class="cell-library" data-cell-library aria-label="细胞库">
    <div class="cell-search-row"><label class="kb-search cell-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 4.5 4.5"/></svg>
      <input type="search" id="cell-search" data-cell-search value="${escapeHtml(query)}" maxlength="200" autocomplete="off" placeholder="搜索株名、别名或 ATCC 目录号，如 HeLa、CCL-2" aria-label="搜索细胞株">
    </label><span class="cell-search-count" data-cell-count aria-live="polite">${matches.length} 个条目</span>
    <button type="button" class="kb-button primary cell-add" data-cell-add>手动录入</button></div>
    <p class="cell-library-status" data-cell-status role="status"></p>
    <div class="cell-layout" data-cell-results>${resultPicker(matches, selected)}${selected ? cellDetail(selected) : emptyDetail(matches.length)}</div>
    ${entryDialog()}
  </section>`;
}

export function bindCellLibrary(container = document) {
  if (!container) return;
  const root = container.matches?.('[data-cell-library]') ? container : container.querySelector('[data-cell-library]');
  if (!root || bound.has(root)) return;
  bound.add(root);
  const input = root.querySelector('[data-cell-search]');
  const results = root.querySelector('[data-cell-results]');
  const count = root.querySelector('[data-cell-count]');
  const status = root.querySelector('[data-cell-status]');
  const dialog = root.querySelector('[data-cell-dialog]');
  const form = dialog.querySelector('form');
  const formError = form.querySelector('[data-cell-form-error]');
  let editing = null;

  function bindReader() {
    const slot = results.querySelector('[data-cell-sheet-slot]');
    if (slot) mountCellSheetReader(slot);
  }
  bindReader();

  listCellCases().then(records => {
    if (!root.isConnected || (!records.length && !savedCases.length)) return;
    savedCases = records;
    const { matches } = getView();
    if (query.trim() && matches.length === 1) selectedId = matches[0].id;
    update();
  }).catch(error => {
    if (root.isConnected) status.textContent = '我的案例暂未载入。' + error.message;
  });

  function openForm(record = null) {
    editing = record;
    form.reset();
    form.querySelector('#cell-entry-title').textContent = record ? '编辑「' + record.name + '」的记录' : '手动录入细胞';
    form.querySelector('.cell-entry-hint').textContent = record
      ? '个人培养记录保存在此浏览器。'
      : '仅株名必填。案例保存在此浏览器的当前账号或访客空间。';
    form.querySelector('[data-cell-identity]').hidden = !!record;
    form.querySelector('[data-cell-source]').hidden = !!record;
    form.elements.name.required = !record;
    form.querySelector('details').open = !!record;
    form.querySelector('summary').textContent = record ? '培养记录' : '培养记录与来源';
    form.querySelector('[type="submit"]').textContent = record ? '保存修改' : '保存到细胞库';
    if (record) for (const field of personalCellFields) form.elements[field].value = record[field];
    formError.textContent = '';
    dialog.showModal();
    (record ? form.elements.medium : form.elements.name).focus();
  }
  root.querySelector('[data-cell-add]').addEventListener('click', () => openForm());
  const cancel = form.querySelector('[data-cell-cancel]');
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (cancel.disabled) event.preventDefault(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    cancel.disabled = true;
    formError.textContent = '';
    try {
      const values = Object.fromEntries(new FormData(form));
      let record;
      if (editing) {
        record = await updateCellCaseNotes(editing, values);
        selectCase(record);
      } else {
        const aliases = values.aliases.split(/[,，、;；\n]/).map(value => value.trim()).filter(Boolean);
        const result = await saveCellCase({ ...values, aliases, origin: 'manual' });
        if (!result.created) {
          input.value = query;
          update();
          formError.textContent = '库中已有该案例。关闭表单后，可通过“编辑记录”补充培养信息。';
          return;
        }
        record = result.record;
      }
      input.value = query;
      update();
      dialog.close();
      if (editing) results.querySelector('[data-cell-edit]')?.focus({ preventScroll: true });
      status.textContent = '已保存「' + record.name + '」。';
    } catch (error) {
      formError.textContent = error.message;
    } finally {
      submit.disabled = false;
      cancel.disabled = false;
    }
  });

  function update() {
    const { matches, selected } = getView();
    count.textContent = matches.length + ' 个条目';
    results.innerHTML = resultPicker(matches, selected) + (selected ? cellDetail(selected) : emptyDetail(matches.length));
    bindReader();
  }

  function search() {
    if (input.value === query) return;
    query = input.value;
    const { matches } = getView();
    if (!query.trim()) selectedId = matches.find(cell => cell.id === selectedId)?.id || matches[0]?.id || '';
    else selectedId = matches.length === 1 ? matches[0].id : '';
    update();
  }

  input.addEventListener('input', event => { if (!event.isComposing) search(); });
  input.addEventListener('compositionend', search);
  root.addEventListener('click', event => {
    const edit = event.target.closest('button[data-cell-edit]');
    if (edit) {
      const record = savedCases.find(item => item.id === edit.dataset.cellEdit);
      if (record) openForm(record);
      return;
    }
    const button = event.target.closest('button[data-cell-id]');
    if (!button || !root.contains(button)) return;
    selectedId = button.dataset.cellId;
    update();
    const selected = results.querySelector('[data-cell-id][aria-pressed="true"]');
    selected?.focus({ preventScroll:true });
  });
  root.addEventListener('change', event => {
    if (!event.target.matches('[data-cell-select]')) return;
    selectedId = event.target.value;
    update();
    results.querySelector('[data-cell-select]')?.focus({ preventScroll:true });
  });
  function imageFailed(img) {
    const figure = img.closest('[data-cell-figure]');
    if (figure) {
      figure.hidden = true;
      figure.nextElementSibling.hidden = false;
    }
  }
  root.addEventListener('error', event => {
    if (event.target.matches?.('[data-cell-photo]')) imageFailed(event.target);
  }, true);
  for (const img of root.querySelectorAll('[data-cell-photo]')) {
    if (img.complete && !img.naturalWidth) imageFailed(img);
  }
}
