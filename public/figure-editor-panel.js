const icon = content => `<svg viewBox="0 0 32 24" width="32" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${content}</svg>`;
const shapes = [
  ['rectangle', '矩形', '<rect x="4" y="4" width="24" height="16"/>'],
  ['rounded', '圆角', '<rect x="4" y="4" width="24" height="16" rx="5"/>'],
  ['ellipse', '椭圆', '<ellipse cx="16" cy="12" rx="12" ry="8"/>'],
  ['diamond', '菱形', '<path d="M16 2 29 12 16 22 3 12Z"/>'],
];
export const EDITOR_COLORS = [
  ['#ffffff','白色'], ['#334155','深灰'], ['#94a3b8','浅灰'], ['#ef4444','红色'],
  ['#f59e0b','橙色'], ['#facc15','黄色'], ['#22c55e','绿色'], ['#14b8a6','青色'],
  ['#3b82f6','蓝色'], ['#6366f1','靛蓝'], ['#a855f7','紫色'], ['#ec4899','粉色'],
];
export function editorPanelMarkup() {
  return `<aside class="fe-properties">
    <div class="fe-panel-heading"><h3>图形工具</h3><button type="button" data-fe="parent" disabled>选择整组 ↑</button></div>
    <p class="fe-selection-name" data-fe="selection-name">尚未选择</p>
    <p class="fe-properties-empty" data-fe="properties-empty">点击画布上的图形或文字，即可调整外观。</p>
    <form data-fe="properties"><fieldset data-fe="fields" disabled hidden>
      <p class="fe-group-note" data-fe="group-note" hidden>颜色和边框会应用到组内图形，文字保持原样。</p>
      <section class="fe-section" data-fe="shape-section"><h4 class="fe-section-title">形状</h4><div class="fe-shape-grid">${shapes.map(([kind,label,svg])=>`<button type="button" data-fe-shape="${kind}" aria-label="换成${label}" aria-pressed="false">${icon(svg)}<span>${label}</span></button>`).join('')}</div></section>
      <section class="fe-section"><h4 class="fe-section-title">颜色</h4><div class="fe-color-grid">
        <button class="fe-color-button" type="button" data-fe-paint="fill" aria-expanded="false" aria-controls="fe-color-palette"><span class="fe-color-preview"></span><span data-fe="fill-label">图形颜色</span><span aria-hidden="true">⌄</span></button>
        <button class="fe-color-button" type="button" data-fe-paint="stroke" aria-expanded="false" aria-controls="fe-color-palette"><span class="fe-color-preview"></span><span>边框</span><span aria-hidden="true">⌄</span></button>
      </div><div class="fe-palette" data-fe="palette" id="fe-color-palette" hidden><div class="fe-palette-title" data-fe="palette-title">选择颜色</div><div class="fe-swatches">${EDITOR_COLORS.map(([color,label])=>`<button type="button" class="fe-swatch" data-fe-color="${color}" style="background:${color}" aria-label="${label}" title="${label}" aria-pressed="false"></button>`).join('')}</div><div class="fe-palette-footer"><button type="button" class="fe-no-paint" data-fe-color="none"><span class="fe-no-color" aria-hidden="true"></span>无颜色</button><label class="fe-custom-color"><input type="color" name="customColor" value="#3b82f6" aria-label="自选颜色"><span>更多颜色</span></label></div></div></section>
      <section class="fe-section" data-fe="border-section"><h4 class="fe-section-title">线条</h4><div class="fe-segmented" aria-label="线条粗细">${[[1,'细'],[2,'适中'],[4,'粗']].map(([width,label])=>`<button type="button" data-fe-width="${width}" aria-label="${label}线条" aria-pressed="false">${icon(`<path d="M4 12H28" stroke-width="${width}"/>`)}<span>${label}</span></button>`).join('')}</div><div class="fe-segmented" aria-label="线条样式">${[['none','实线',''],['8 5','虚线','8 5'],['2 4','点线','2 4']].map(([value,label,dash])=>`<button type="button" data-fe-dash="${value}" aria-label="${label}" aria-pressed="false">${icon(`<path d="M2 12H30" stroke-dasharray="${dash}"/>`)}<span>${label}</span></button>`).join('')}</div></section>
      <section class="fe-section" data-fe="text-field" hidden><h4 class="fe-section-title">文字</h4><textarea name="text" rows="4" spellcheck="false" aria-label="文字内容" placeholder="输入文字，按 Enter 换行"></textarea><div class="fe-text-toolbar"><button type="button" data-fe-font-step="-1" aria-label="缩小字号">A−</button><input type="number" name="fontSize" min="1" max="1000" step="1" aria-label="字号"><button type="button" data-fe-font-step="1" aria-label="增大字号">A+</button><button type="button" data-fe-format="bold" aria-label="加粗" aria-pressed="false"><strong>B</strong></button><button type="button" data-fe-format="italic" aria-label="斜体" aria-pressed="false"><i>I</i></button></div></section>
      <section class="fe-section"><label class="fe-slider-row"><span>透明度</span><input type="range" name="transparency" min="0" max="100" step="1" value="0"><output data-fe="transparency-value">0%</output></label></section>
      <section class="fe-section"><h4 class="fe-section-title">位置</h4><div class="fe-nudge" aria-label="微调位置">${[['left','←','向左'],['up','↑','向上'],['down','↓','向下'],['right','→','向右']].map(([direction,symbol,label])=>`<button type="button" data-fe-nudge="${direction}" aria-label="${label}移动">${symbol}</button>`).join('')}</div><details class="fe-position-details"><summary>精确位置</summary><div class="fe-field-grid"><label>左右<input type="number" step="1" name="offsetX" aria-label="左右位置"></label><label>上下<input type="number" step="1" name="offsetY" aria-label="上下位置"></label></div></details></section>
    </fieldset></form><div class="fe-help"><p>点选即预览，撤销可恢复上一步。完成后点击右上角“保存修改”。</p></div>
  </aside>`;
}
