import { THESIS_MATERIALS, THESIS_WORKSPACE_TITLE, escapeThesis as esc, thesisAuthorTasks, thesisDocumentIndex, thesisWordCount } from './thesis-document.js';
import { thesisFormat, thesisReferenceEntries } from './thesis-format.js';
import { failedThesisRequest, pendingThesisDirections } from './thesis-generation.js';
import { THESIS_FONT_FAMILIES, THESIS_FONT_SIZES, THESIS_LINE_HEIGHTS } from './thesis-editor-format.js';
import { desktopAccessButtonMarkup } from './desktop-access.js';
import { downloadableThesisExperiment } from './thesis-experiment-files.js';
import { formatElapsedTime } from './reply-time.js';

export const THESIS_ZOOM = Object.freeze({ min: 70, max: 150, step: 10, normal: 100 });

const ribbonIcons = {
  left:'M4 6h16M4 10h10M4 14h16M4 18h10',
  center:'M4 6h16M7 10h10M4 14h16M7 18h10',
  right:'M4 6h16M10 10h10M4 14h16M10 18h10',
  justify:'M4 6h16M4 10h16M4 14h16M4 18h16',
  bullets:'M5 6h.1M5 12h.1M5 18h.1M9 6h11M9 12h11M9 18h11',
  numbered:'M5 4h1v5M4 9h4M4 13h3v3H4v4h4M11 6h9M11 14h9M11 18h9',
  clear:'m5 16 7-9 5 4-6 8H8zM10 10l5 4M11 19h9',
  table:'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14M15 5v14',
  math:'M19 5H6l6 7-6 7h13v-3',
  redo:'M21 6v6h-6M21 12a8 8 0 1 0-2 7',
};
const ribbonIcon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ribbonIcons[name]}"/></svg>`;

function ribbonSelect(attribute, label, options, format = '') {
  return `<select ${attribute} ${format ? `data-thesis-format="${format}"` : ''} aria-label="${label}" title="${label}">
    ${options.map(([value,text]) => `<option value="${esc(value)}">${esc(text)}</option>`).join('')}${format ? '<option value="mixed" hidden disabled>混合</option>' : ''}
  </select>`;
}

export function thesisViews(icon) {
  const glyph = name => name ? icon(name) : '';
  const button = (action, label, symbol, { kind = '', attrs = '' } = {}) => `<button type="button" class="thesis-button ${kind}" data-thesis-action="${action}" ${attrs}>${glyph(symbol)}<span>${esc(label)}</span></button>`;

  const newestFirst = (a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '');
  function paperStatus(paper, run) {
    if (run?.draftGeneration) return '<span class="thesis-loader" aria-hidden="true"></span>初稿生成中';
    if (pendingThesisDirections(paper)) return '待确认方向';
    if (paper.stage === 'drafting') return '初稿待继续';
    return paper.stage === 'generated' ? '编辑中' : '草稿';
  }

  function header(paper, page, saveFailed, sidebarOpen) {
    const title = esc(paper.info.title);
    return `<header class="thesis-header">
      <div class="thesis-title-group">
        <button type="button" class="thesis-tool thesis-home-back" data-thesis-action="home" title="返回毕设首页" aria-label="返回毕设首页">${glyph('chevron')}</button>
        <h1 title="${title}">${title}</h1>
      </div>
      <nav class="thesis-tabs" aria-label="毕业设计页面">
        ${button('dialogue', '论文协作', 'chat', { attrs: `aria-current="${page === 'dialogue' ? 'page' : 'false'}"` })}
        ${button('manuscript', '论文文稿', 'document', { attrs: `aria-current="${page === 'manuscript' ? 'page' : 'false'}"` })}
      </nav>
      <div class="thesis-header-actions">
        <button type="button" class="thesis-tool" data-thesis-action="toggle-paper-sidebar" data-thesis-sidebar-toggle
          title="论文侧栏" aria-label="论文侧栏" aria-controls="thesis-paper-sidebar" aria-expanded="${sidebarOpen}">${glyph('panel-right')}</button>
        ${tool('papers', '我的毕设', 'folder')}
      </div>
      <div class="thesis-save-error" data-thesis-save-error role="status" ${saveFailed ? '' : 'hidden'}>保存失败，当前页面仍可编辑</div>
    </header>`;
  }

  function startAction(action, label, detail, iconName, disabled) {
    return `<button type="button" class="thesis-start-action ${action === 'new' ? 'is-primary' : ''}" data-thesis-action="${action}" aria-label="${label}" aria-describedby="thesis-start-${action}" ${disabled ? 'disabled' : ''}>
      <span class="thesis-start-icon">${glyph(iconName)}</span>
      <span class="thesis-start-copy"><strong>${label}</strong><small id="thesis-start-${action}">${detail}</small></span>
      ${glyph('chevron')}
    </button>`;
  }

  function home({ loading, failed, missing, papers, runs }) {
    const recent = [...papers].sort(newestFirst).slice(0, 4);
    const disabled = loading || Boolean(failed);
    let library;
    if (failed) library = `<div class="thesis-home-notice" role="status"><p>无法读取本地文稿。${esc(failed)}</p>${button('retry-load', '重试', 'refresh')}</div>`;
    else if (loading) library = '<p class="thesis-home-notice" role="status">正在读取本地文稿…</p>';
    else if (!recent.length) library = '<p class="thesis-home-notice">新建或导入的论文会显示在这里。</p>';
    else library = `<ul class="thesis-recent-papers">${recent.map(paper => `<li>
      <button type="button" class="thesis-recent-paper" data-thesis-action="open-paper" data-id="${esc(paper.id)}" data-status="${esc(paper.stage)}">
        <span class="thesis-recent-icon">${glyph('document')}</span>
        <span class="thesis-recent-name"><strong>${esc(paper.info.title)}</strong>${paper.info.student ? `<small>${esc(paper.info.student)}</small>` : ''}</span>
        ${paper.updatedAt ? `<time class="thesis-recent-date" datetime="${esc(paper.updatedAt)}" title="最近编辑日期">${esc(paper.updatedAt.slice(0, 10))}</time>` : '<span class="thesis-recent-date"></span>'}
        <span class="thesis-recent-status">${paperStatus(paper,runs.get(paper.id))}</span>
        ${glyph('chevron')}
      </button>
      <button type="button" class="thesis-tool thesis-recent-delete" data-thesis-action="delete-paper" data-id="${esc(paper.id)}"
        aria-label="删除${esc(paper.info.title)}" title="${runs.has(paper.id) ? '请先停止这篇毕设的写作任务' : '删除文稿'}" ${runs.has(paper.id) ? 'disabled' : ''}>${glyph('trash')}</button>
    </li>`).join('')}</ul>`;

    return `<div class="thesis-home">
      <div class="thesis-home-inner">
        ${missing && !disabled ? '<p class="thesis-home-missing" role="status">未找到这篇毕设。你可以打开下面已保存的文稿。</p>' : ''}
        <section class="thesis-home-intro" aria-labelledby="thesis-home-title">
          <h1 id="thesis-home-title">${THESIS_WORKSPACE_TITLE}</h1>
          <p>按章节写作和编辑，导出 Word 或 PDF。</p>
          <div class="thesis-start-actions">
            ${startAction('new', '新建毕设', '填写论文信息，生成初稿', 'plus', disabled)}
            ${startAction('import', '从已有稿开始', '导入 Word 或粘贴正文', 'document', disabled)}
          </div>
        </section>
        <section class="thesis-home-library" aria-labelledby="thesis-recent-title">
          <div class="thesis-home-library-head">
            <h2 id="thesis-recent-title">最近文稿</h2>
            ${button('papers', '我的毕设', 'folder', { kind:'thesis-text-button', attrs:disabled ? 'disabled' : '' })}
          </div>
          ${library}
        </section>
      </div>
    </div>`;
  }

  const activityLabels = { running:'执行中', waiting:'等待确认', completed:'已完成', partial:'部分完成', failed:'未完成', stopped:'已停止', skipped:'已跳过' };
  const activityMarks = { waiting:'…', completed:'✓', failed:'!', stopped:'–', skipped:'–' };

  function activityDuration(start, end, total = false) {
    const elapsed = Math.max(0, end - start);
    if (total) return formatElapsedTime(elapsed);
    const seconds = Math.floor(elapsed / 1000);
    return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  }

  function activityClock(start, end, total = false) {
    const live = end ? '' : ` data-thesis-clock="${Number(start)}"${total ? ' role="timer" aria-label="本轮用时" aria-live="off"' : ''}`;
    return `<span class="thesis-activity-clock"${total ? ' data-thesis-total-clock' : ''}${live}>${activityDuration(start, end || Date.now(), total)}</span>`;
  }

  function activityStepDetail(step, running) {
    let detail = running ? step.progressNote || step.detail : step.detail;
    if (step.endedAt) {
      // Old traces stored the last progress note even when a later request or a fallback completed the step.
      if (/^(正在下载并阅读开放全文|正在检查已有来源)/.test(step.label) &&
          /^(正在整理可用内容并恢复本步骤。|模型服务暂时不可用，正在恢复本步骤。|正在校正模型返回的数据。)/.test(detail)) detail = '';
      detail = (detail || '')
        .replace(/^正在整理可用内容并恢复本步骤。$/, '本步曾尝试自动恢复。')
        .replace(/^模型服务暂时不可用，正在恢复本步骤。$/, '模型服务曾暂时不可用，本步已尝试恢复。')
        .replace(/^正在校正模型返回的数据。/, '已请求模型校正返回的数据。');
    }
    const retry = step.modelRetry;
    if (!retry) return detail;
    const reason = retry.reason.replace('模型输出达到长度上限。', '首次回复因达到输出上限而被截断。');
    const outcomes = {
      running:step.endedAt ? '本步曾尝试自动重试。' : '正在自动重试。',
      stopped:'生成在自动重试期间停止。', stoppedByUser:'你在自动重试期间停止了生成。', failed:'自动重试未取得完整回复。',
      received:step.state === 'completed' ? '自动重试成功。' : '自动重试已收到完整回复。'
    };
    return [reason + outcomes[retry.state], detail].filter(Boolean).join('\n');
  }

  function activity(trace, { open = false, live = false } = {}) {
    if (!trace?.steps?.length) return '';
    const active = trace.steps.findLast(step => !step.endedAt);
    const rows = trace.steps.map(step => {
      const running = step.state === 'running' && step === active;
      const awaitingResearch = step.state === 'running' && step !== active && !step.endedAt;
      const mark = running ? '<span class="thesis-loader"></span>' : esc(activityMarks[step.state] || '–');
      const current = live && running ? ' data-thesis-run-status role="status"' : '';
      const detail = activityStepDetail(step, running);
      return `<li class="thesis-activity-step is-${esc(step.state)}"><span class="thesis-activity-mark" aria-hidden="true">${mark}</span><div class="thesis-activity-step-body"><div class="thesis-activity-step-label"${current}>${esc(step.label)}</div>${detail ? `<div class="thesis-activity-note">${esc(detail)}</div>` : ''}</div><span class="thesis-activity-meta"><span>${awaitingResearch ? '等待补充检索' : esc(activityLabels[step.state])}</span>${activityClock(step.startedAt, step.endedAt)}</span></li>`;
    }).join('');
    return `<details class="thesis-activity"${open ? ' open' : ''}><summary><span class="thesis-activity-heading">${glyph('list')}执行过程</span><span class="thesis-activity-meta"><span>${esc(activityLabels[trace.state])}</span><span>${trace.steps.length} 步</span>${activityClock(trace.startedAt, trace.endedAt, true)}</span></summary><ol>${rows}</ol></details>`;
  }

  function tickActivity(root) {
    const now = Date.now();
    for (const clock of root.querySelectorAll('[data-thesis-clock]')) {
      clock.textContent = activityDuration(Number(clock.dataset.thesisClock), now, clock.hasAttribute('data-thesis-total-clock'));
    }
  }

  function directionForm({ planning, checkpoint }) {
    const fields = planning.questions.map(question => {
      const name = `answer-${esc(question.id)}`;
      const options = question.options.map((option, index) => `<label class="thesis-direction-choice"><input type="radio" name="${name}" value="${index}" ${index === question.recommended ? 'checked' : ''}><span><strong>${esc(option.label)}</strong>${index === question.recommended ? '<span class="thesis-direction-recommend">推荐</span>' : ''}${option.description ? `<small>${esc(option.description)}</small>` : ''}</span></label>`).join('');
      return `<fieldset data-thesis-direction-question><legend>${esc(question.title)}</legend>${question.prompt ? `<p>${esc(question.prompt)}</p>` : ''}<div class="thesis-direction-options">${options}<label class="thesis-direction-choice"><input type="radio" name="${name}" value="custom"><span><strong>自定义</strong></span></label><input type="text" name="custom-${esc(question.id)}" class="thesis-direction-custom" data-thesis-direction-custom aria-label="填写${esc(question.title)}" placeholder="写下你的选择" maxlength="280" required hidden disabled></div></fieldset>`;
    }).join('');
    return `<form class="thesis-direction-card" data-thesis-form="directions"><h2>确认写作方向</h2>${fields}<p class="thesis-form-error" data-thesis-form-status role="status"></p><div class="thesis-direction-actions">${checkpoint ? '<button type="submit" name="intent" value="cancel" class="thesis-button thesis-text-button" formnovalidate>取消本轮</button>' : ''}<button type="submit" name="intent" value="skip" class="thesis-button" formnovalidate>${planning.answers.length ? '按已确认的方向生成' : '按现有资料生成'}</button><button type="submit" name="intent" value="confirm" class="thesis-button thesis-primary">确认并继续</button></div></form>`;
  }

  const speaker = name => name ? `<span class="thesis-speaker">${glyph('sparkle')}<span>${esc(name)}</span></span>` : '';

  function chatMessages(paper, busy) {
    const retry = paper.stage === 'generated' && !busy ? failedThesisRequest(paper) : null;
    return paper.messages.map((message, index) => {
      const user = message.role === 'user';
      const context = message.sourceNames?.length ? `<div class="thesis-attachment-tags">${message.sourceNames.map(name => `<span>${glyph('attach')}${esc(name)}</span>`).join('')}</div>` : '';
      const linked = message.updatedIds?.[0];
      const canRetry = retry && index === paper.messages.length - 1;
      const canResume = canRetry && retry.regenerating && paper.pendingRegeneration?.question === retry.question && paper.pendingRegeneration.drafted.length > 0;
      const continuing = canRetry && retry.continuing && paper.pendingContinuation?.question === retry.question && paper.pendingContinuation.completed > 0;
      const retryLabel = canRetry && retry.revision ? '继续未完成的修改' : canResume ? '继续重新生成' : continuing ? '接着写' : '重试本次任务';
      const extras = !user && (linked || canRetry) ? `<div class="thesis-message-extra">${linked ? button('show-edit', '查看文稿', 'document', { attrs: `data-id="${esc(linked)}"` }) : ''}${canRetry ? button('retry-chat', retryLabel, 'refresh') : ''}</div>` : '';
      return `<article class="thesis-message ${user ? 'is-user' : ''} ${message.error ? 'is-error' : ''}">
        <div class="thesis-message-stack">
          ${user ? '' : speaker(message.trace?.modelLabel)}
          ${message.trace ? activity(message.trace) : ''}
          <div class="thesis-message-body">${message.selectedExcerpt?.text ? `<blockquote class="thesis-float-quote">${esc(message.selectedExcerpt.text)}</blockquote>` : ''}<div class="thesis-message-text">${esc(message.text)}</div>${context}${extras}</div>
        </div>
      </article>`;
    }).join('');
  }

  function modelButton(modelLabel, modelAvailable) {
    const label = modelAvailable ? modelLabel : '配置写作模型';
    const description = modelAvailable ? `配置写作模型 · ${modelLabel}` : label;
    return `<button type="button" class="thesis-button thesis-model-label" data-thesis-action="configure" title="${esc(description)}" aria-label="${esc(description)}"><span>${esc(label)}</span>${glyph('settings')}</button>`;
  }

  function readyCard(paper, controls) {
    const drafting = paper.stage === 'drafting';
    const saved = drafting && paper.outline.filter(section => paper.drafted?.includes(section.id)).length;
    return `<div class="thesis-ready-card"><div class="thesis-ready-icon" aria-hidden="true">${glyph('document')}</div><div class="thesis-ready-content"><h2>${drafting ? '初稿待继续' : '论文信息已保存'}</h2><p>${drafting ? `已保存 ${saved}/${paper.outline.length} 个章节。` : '已有的研究资料和写作要求会用于安排章节。'}</p><div class="thesis-card-actions">${button('generate', drafting ? '继续生成初稿' : '生成初稿', 'sparkle', { kind: 'thesis-primary' })}${controls}</div></div></div>`;
  }

  function searchSummary(paper) {
    const latest = paper.research?.latest;
    if (!latest?.sources.length) return '';
    const cards = paper.materials.filter(item => latest.ids.includes(item.id));
    const statuses = latest.sources.map(source => `<li>${esc(source.provider)} · ${source.status === 'success' ? `${Number(source.count) || 0} 条候选` : source.status === 'no-results' ? '无匹配' : '未完成'}</li>`).join('');
    return `<details class="thesis-research-summary"><summary>最近一次资料检索${cards.length ? ` · ${cards.length} 条可用来源` : ''}</summary><div>${Object.values(latest.queries || {}).filter(Boolean).map(query => `<p>${esc(query)}</p>`).join('')}<ul>${statuses}</ul>${cards.map(item => `<button type="button" data-thesis-action="source" data-id="${esc(item.id)}">${esc(item.name)}</button>`).join('')}</div></details>`;
  }

  function chatComposer({ draft, busy, ready, modelPicker, reasoning, manuscript = false, requestMode = 'question' }) {
    const files = (draft?.uploads || []).map(({ material }) => {
      const name = esc(material.name);
      return `<span>${glyph('attach')}<span class="thesis-file-name" title="${name}">${name}</span><button type="button" data-thesis-action="drop-chat-file" data-id="${esc(material.id)}" aria-label="移除${name}">${glyph('close')}</button></span>`;
    }).join('');
    const revision = requestMode === 'revision';
    let placeholder = manuscript ? '输入论文协作消息…' : '补充材料，或说明想修改什么…';
    if (revision) placeholder = manuscript && !draft?.selectedExcerpt ? '选中要改的原文，或直接写下修改要求…' : '写下具体希望怎么修改…';
    const attachDisabled = !ready || busy || draft?.parsing;
    const canSend = ready && !draft?.parsing && (draft?.text?.trim() || (!revision && draft?.uploads?.length));
    return `<form class="composer live-composer" id="thesis-chat-form" data-thesis-form="chat">
      ${revision ? `<div class="thesis-request-mode" data-thesis-request-mode="revision" id="thesis-request-mode"><span>${glyph('edit')}修改要求</span><button type="button" class="thesis-button thesis-text-button" data-thesis-action="cancel-request" data-thesis-cancel-request aria-label="取消修改模式">取消</button></div>` : ''}
      ${draft?.selectedExcerpt ? `<div class="thesis-float-quote" data-thesis-float-quote><span title="${esc(draft.selectedExcerpt.text)}">${esc(draft.selectedExcerpt.text)}</span><button type="button" data-thesis-action="clear-excerpt" aria-label="移除引用选段" title="移除引用选段">${glyph('close')}</button></div>` : ''}
      ${files ? `<div class="thesis-attachment-tags thesis-composer-files">${files}</div>` : ''}
      <textarea id="thesis-question" name="question" rows="1" maxlength="5000" aria-label="论文协作消息" ${revision ? 'aria-describedby="thesis-request-mode"' : ''} placeholder="${placeholder}" ${ready ? '' : 'disabled'}>${esc(draft?.text || '')}</textarea>
      <div class="composer-bottom">
        <button type="button" class="attachment-plus-button" data-thesis-action="attach-chat" aria-label="添加附件" title="添加附件" ${attachDisabled ? 'disabled' : ''}>${glyph('plus')}</button>
        ${manuscript ? '' : desktopAccessButtonMarkup()}
        <div class="model-control">${modelPicker}</div>
        <span id="reasoning-control">${reasoning}</span>
        ${busy ? `<button type="button" class="stop-button" data-thesis-action="stop" aria-label="停止生成" title="停止生成"><span aria-hidden="true"></span></button>`
          : `<button type="submit" class="send-button" aria-label="发送" title="${manuscript ? 'Enter 发送，Shift + Enter 换行' : '发送（Ctrl 或 ⌘ + Enter）'}" aria-keyshortcuts="${manuscript ? 'Enter ' : ''}Control+Enter Meta+Enter" ${canSend ? '' : 'disabled'}>${glyph('send')}</button>`}
      </div>
      <input type="file" multiple data-thesis-files="chat" accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg,.webp" ${attachDisabled ? 'disabled' : ''} hidden>
    </form>`;
  }

  const formatTokens = number => number.toLocaleString('zh-CN');

  function usageDetails({ current, total, context, running, balance, modelLabel }) {
    const requestTotal = value => !value || !value.reported && !value.estimated ? '—'
      : (value.estimated ? '约 ' : '') + formatTokens(value.total);
    const counts = current?.requests ? [
      current.reported ? `${current.reported} 次实报` : '',
      current.estimated ? `${current.estimated} 次估算` : '',
      current.unknown ? `${current.unknown} 次未返回用量` : ''
    ].filter(Boolean).join('，') : '';
    const tokenBreakdown = current && (current.reported || current.estimated)
      ? `<p class="thesis-usage-note">输入 ${current.approximateBreakdown ? '约 ' : ''}${formatTokens(current.input)}，输出 ${current.approximateBreakdown ? '约 ' : ''}${formatTokens(current.output)}</p>` : '';
    const balanceNotes = {
      'no-model':'请选择写作模型。',
      'no-key':'请配置当前模型的 API Key。',
      unsupported:'当前服务地址未接入余额查询。',
      loading:'正在查询…', idle:'点击刷新查询余额。',
      error:balance.balances ? '刷新失败，显示上次查询结果。' : '本次余额查询失败，请重试。'
    };
    const balanceValues = balance.balances?.map(item => `<div class="thesis-balance-value"><strong>${esc(item.amount)}</strong><span>${esc(item.currency)}</span></div>`).join('') || '';
    const balanceTime = balance.checkedAt ? `<p class="thesis-usage-note">更新于 ${esc(new Date(balance.checkedAt).toLocaleString('zh-CN', { hour12:false }))}</p>` : '';
    const supported = ['idle','loading','ready','error'].includes(balance.status);
    const percentage = context?.limit ? context.input / context.limit * 100 : null;
    const meter = percentage === null ? '' : `<progress max="100" value="${Math.min(100, percentage)}" aria-label="上下文占用 ${percentage.toFixed(1)}%"></progress>`;
    return `<section class="thesis-usage-section" aria-label="Token 用量">
        <h3>Token 用量</h3>
        <dl><div><dt>${running ? '本轮' : '最近一轮'}</dt><dd data-thesis-token-current>${requestTotal(current)}</dd></div>
        <div><dt>本篇累计</dt><dd data-thesis-token-total>${requestTotal(total)}</dd></div></dl>
        ${tokenBreakdown}${counts ? `<p class="thesis-usage-note">${counts}</p>` : '<p class="thesis-usage-note">完成模型请求后显示。</p>'}
        ${total?.unknown ? '<p class="thesis-usage-note">累计包含有明细的请求。</p>' : ''}
      </section>
      <section class="thesis-usage-section" aria-label="账户余额">
        <div class="thesis-usage-heading"><h3>账户余额</h3>${supported ? button('refresh-balance','刷新','refresh',{ attrs: balance.status === 'loading' ? 'disabled' : '' }) : ''}</div>
        ${supported ? '<p class="thesis-usage-note">DeepSeek 官方账户</p>' : modelLabel ? `<p class="thesis-usage-note">${esc(modelLabel)}</p>` : ''}
        ${balanceValues}${balanceTime}
        ${balanceNotes[balance.status] ? `<p class="thesis-usage-note" role="status">${balanceNotes[balance.status]}</p>` : ''}
        ${balance.available === false ? '<p class="thesis-usage-note">服务商提示当前余额不足。</p>' : ''}
      </section>
      <section class="thesis-usage-section" aria-label="上下文占用">
        <div class="thesis-usage-heading"><h3>上下文占用</h3>${percentage === null ? '' : `<span class="thesis-usage-note">${percentage.toFixed(1)}%</span>`}</div>
        ${context ? `<dl><div><dt>最近请求</dt><dd data-thesis-context-input>${context.estimated ? '约 ' : ''}${formatTokens(context.input)}</dd></div>
          <div><dt>上下文上限</dt><dd>${context.limit ? formatTokens(context.limit) : '未配置'}</dd></div></dl>
          ${meter}${context.reserve ? `<p class="thesis-usage-note">另预留 ${formatTokens(context.reserve)} Token 用于输出。</p>` : ''}
          <p class="thesis-usage-note">${esc(context.model)} · ${context.estimated ? '按输入估算' : '按实报输入'}</p>` : '<p class="thesis-usage-note">发送请求后显示实际传入的上下文。</p>'}
      </section>`;
  }

  function sidebar(paper, page, open, usage) {
    const { title, student, studentNo, advisor, department, team, requirements } = paper.info;
    const facts = [
      ['作者', student], ['学号', studentNo], ['指导教师', advisor], ['学院与专业', department],
      ['团队', team], ['论文模板', thesisFormat(paper).name]
    ].filter(([,value]) => value);
    return `<aside class="thesis-paper-sidebar" id="thesis-paper-sidebar" aria-label="论文侧栏" ${open ? '' : 'hidden'}>
      <div class="thesis-paper-sidebar-head">
        <h2>论文信息</h2>
        <div class="thesis-paper-sidebar-actions">
          ${button('info', '编辑', 'edit', { kind:'thesis-text-button', attrs:'aria-label="编辑论文信息"' })}
          ${tool('toggle-paper-sidebar', '收起论文侧栏', 'close')}
        </div>
      </div>
      <div class="thesis-paper-info">
        <p class="thesis-paper-info-title">${esc(title)}</p>
        <dl>${facts.map(([label,value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
        ${button('research-facts', '研究事实表', 'list')}
        ${requirements ? `<details class="thesis-paper-requirements"><summary>写作要求</summary><p>${esc(requirements)}</p></details>` : ''}
      </div>
      ${page === 'dialogue' ? `<div data-thesis-usage-details>${open ? usageDetails(usage) : ''}</div>` : ''}
    </aside>`;
  }

  function dialogue(paper, run, draft, { modelLabel, modelAvailable, modelPicker, reasoning }) {
    const busy = Boolean(run);
    const choosing = !busy && pendingThesisDirections(paper);
    const generated = paper.stage === 'generated';
    const ready = !generated && !busy && !choosing ? readyCard(paper,
      modelButton(modelLabel, modelAvailable) + (reasoning ? `<span class="thesis-reasoning-control" id="reasoning-control">${reasoning}</span>` : '')) : '';
    const trace = run?.trace || choosing?.trace;
    const status = trace ? `<div>${speaker(trace.modelLabel)}<div class="thesis-activity-slot" data-thesis-activity-slot>${activity(trace, { open:true, live:busy })}</div></div>` : '';
    const composer = !choosing && (generated || busy) ? chatComposer({ draft, busy, ready:generated, modelPicker, reasoning, requestMode:draft?.requestMode }) : '';
    const attachments=(paper.materials || []).filter(downloadableThesisExperiment);
    const downloads=attachments.map(material=>button(material.type==='html'?'download-experiment-demo':'download-experiment-file',material.name,'download',{attrs:`data-id="${esc(material.id)}"`})).join('');
    return `<div class="thesis-dialogue">
      <div class="thesis-chat-scroll" data-thesis-scroll><div class="thesis-thread">${chatMessages(paper, busy || Boolean(choosing))}${searchSummary(paper)}${downloads ? `<details class="thesis-research-summary" open><summary>${attachments.every(item=>item.type==='html') ? '下载界面演示' : '下载实验附件'}</summary><div>${downloads}</div></details>` : ''}${ready}${status}${choosing ? directionForm(choosing) : ''}</div></div>
      ${composer ? `<div class="thesis-composer-wrap">${composer}</div>` : ''}
    </div>`;
  }

  function outline(index) {
    const chapters = index.chapters.filter(chapter => !index.bibliographyBlocks.has(chapter.id));
    if (index.cited.size) chapters.push({ id:'thesis-references', title:index.referenceTitle, number:'', level:1 });
    return chapters.length ? chapters.map(chapter => `<button type="button" class="thesis-chapter" data-thesis-action="jump" data-id="${esc(chapter.id)}" style="--level:${chapter.level - 1}"><span class="thesis-chapter-number">${esc(chapter.number)}</span><span>${esc(chapter.title)}</span></button>`).join('') : '<p class="thesis-muted">添加章节标题后显示目录。</p>';
  }

  function bibliography(index, citationStyle) {
    const entries = thesisReferenceEntries(index, citationStyle);
    return entries.length ? `<section class="thesis-bibliography" data-thesis-anchor="thesis-references"><h2>${esc(index.referenceTitle)}</h2><ul class="thesis-reference-list">${entries.map(entry => `<li><button type="button" data-thesis-action="source" data-id="${esc(entry.id)}">${esc([entry.label, entry.text].filter(Boolean).join(' '))}</button></li>`).join('')}</ul></section>` : '';
  }

  function tool(action, label, symbol, text = '') {
    return `<button type="button" class="thesis-tool" data-thesis-action="${action}" title="${esc(label)}" aria-label="${esc(label)}">${glyph(symbol)}${text}</button>`;
  }

  function floatingLog(paper, run) {
    const busy = Boolean(run);
    const choosing = !busy && pendingThesisDirections(paper);
    const trace = run?.trace || choosing?.trace;
    const resume = !busy && !choosing && paper.stage !== 'generated'
      && ['partial','failed','stopped'].includes(paper.messages.at(-1)?.trace?.state);
    return `${!paper.messages.length && !trace && !choosing ? '<p class="thesis-chat-empty">可以直接提问。要修改原文，请先点「提出修改要求」，再选择文字。</p>' : ''}
      ${chatMessages(paper, busy || Boolean(choosing))}
      ${resume ? button('generate', paper.stage === 'drafting' ? '继续生成初稿' : '重新生成初稿', 'refresh') : ''}
      ${trace ? `<div class="thesis-activity-slot" data-thesis-activity-slot>${activity(trace, { open:true, live:busy })}</div>` : ''}
      ${choosing ? directionForm(choosing) : ''}`;
  }

  function floatingChat(paper, run, draft, { open, fullscreen, stage, modelPicker, reasoning, requestMode }) {
    const busy = Boolean(run);
    if (!open) return fullscreen ? `<button type="button" class="thesis-float-launcher" data-thesis-float-launcher data-thesis-action="toggle-float" aria-label="打开论文协作" aria-expanded="false" title="论文协作 · 可拖动"><span class="thesis-float-icon chat-avatar${busy ? ' is-generating' : ''}">${glyph('sparkle')}</span></button>` : '';
    const compact = fullscreen && stage === 'composer';
    const choosing = !busy && pendingThesisDirections(paper);
    const ready = paper.stage === 'generated' || !busy;
    const title = compact ? '<button type="button" data-thesis-action="show-chat-history" aria-controls="thesis-float-log" aria-expanded="false" aria-label="查看聊天记录" title="查看聊天记录">论文协作</button>' : '论文协作';
    return `<section class="thesis-float-panel" data-thesis-float-panel id="thesis-float-panel" aria-labelledby="thesis-float-title">
      <header class="thesis-float-header"><h2 id="thesis-float-title">${title}</h2><div class="thesis-float-header-actions">
        ${desktopAccessButtonMarkup()}
        ${requestMode !== 'revision' ? button('start-request', '提出修改要求', 'edit', { kind:'thesis-start-request', attrs:`data-thesis-start-request ${busy || choosing ? 'disabled' : ''}` }) : ''}
        ${fullscreen ? '<button type="button" class="thesis-tool thesis-minimize" data-thesis-action="close-float" aria-label="收起为四角星" title="收起为四角星"><span aria-hidden="true">−</span></button>'
          : `<button type="button" class="thesis-tool" data-thesis-action="close-float" aria-label="收起论文协作" title="收起论文协作">${glyph('close')}</button>`}
      </div></header>
      <div class="thesis-float-log" data-thesis-float-log id="thesis-float-log" role="log" aria-label="论文协作对话" tabindex="0" ${compact ? 'hidden' : ''}>${compact ? '' : floatingLog(paper, run)}</div>
      ${compact && choosing ? button('show-chat-history','确认写作方向','chevron',{ attrs:'data-thesis-show-directions' }) : ''}
      ${!choosing ? `<div class="thesis-float-compose">${chatComposer({ draft, busy, ready, modelPicker, reasoning, manuscript:true, requestMode })}</div>` : ''}
    </section>`;
  }

  function editorRibbon(zoom, tab, insertTools) {
    const tabs = [['home','开始'], ['insert','插入']];
    const fontFamily = [['','默认字体'], ...THESIS_FONT_FAMILIES.map(font => [font,font])];
    const fontSizes = [['','默认字号'], ...THESIS_FONT_SIZES.map(size => [size,`${size} 磅`])];
    const lineHeights = [['','默认行距'], ...THESIS_LINE_HEIGHTS.map(height => [height,`${height} 倍行距`])];
    const headings = [[0,'正文'],[1,'一级标题'],[2,'二级标题'],[3,'三级标题']];
    const alignments = [['left','左对齐'],['center','居中对齐'],['right','右对齐'],['justify','两端对齐']];
    return `<div class="thesis-editor-toolbar thesis-ribbon" aria-label="文稿工具栏">
      <div class="thesis-ribbon-bar">
        <div class="thesis-ribbon-tabs" role="group" aria-label="文稿功能区">
          ${tabs.map(([id,label]) => `<button type="button" class="thesis-ribbon-tab" data-thesis-action="ribbon-tab" data-thesis-ribbon-tab data-id="${id}" aria-controls="thesis-ribbon-${id}" aria-pressed="${id === tab}">${label}</button>`).join('')}
        </div>
        <div class="thesis-tool-group thesis-zoom-tools" role="group" aria-label="文稿缩放">
          <button type="button" class="thesis-tool" data-thesis-action="zoom-out" aria-label="缩小正文" title="缩小正文" ${zoom <= THESIS_ZOOM.min ? 'disabled' : ''}>−</button>
          <button type="button" class="thesis-tool thesis-zoom-percent" data-thesis-action="zoom-reset" title="恢复 100%" aria-label="恢复 100%"><span data-thesis-zoom-value aria-live="polite">${zoom}%</span></button>
          <button type="button" class="thesis-tool" data-thesis-action="zoom-in" aria-label="放大正文" title="放大正文" ${zoom >= THESIS_ZOOM.max ? 'disabled' : ''}>+</button>
        </div>
      </div>
      <div class="thesis-ribbon-panel" id="thesis-ribbon-home" data-thesis-ribbon-panel="home" role="group" aria-label="开始工具" ${tab !== 'home' ? 'hidden' : ''}>
        <div class="thesis-ribbon-group thesis-ribbon-edit" role="group" aria-label="编辑">
          ${tool('undo','撤销','restore')}${tool('redo','重做','',ribbonIcon('redo'))}
        </div>
        <div class="thesis-ribbon-group thesis-ribbon-styles" role="group" aria-label="样式">
          ${ribbonSelect('data-thesis-heading','段落样式',headings)}
          <span class="thesis-ribbon-caption">样式</span>
        </div>
        <div class="thesis-ribbon-group thesis-ribbon-font" role="group" aria-label="字体">
          <div class="thesis-ribbon-row">${ribbonSelect('data-thesis-font-family','字体',fontFamily,'fontFamily')}${ribbonSelect('data-thesis-font-size','字号',fontSizes,'fontSize')}</div>
          <div class="thesis-ribbon-row">${tool('bold','加粗','','<b>B</b>')}${tool('italic','斜体','','<i>I</i>')}${tool('underline','下划线','','<u>U</u>')}
            <label class="thesis-ribbon-color" title="文字颜色"><span aria-hidden="true">A</span><input type="color" value="#000000" data-thesis-text-color data-thesis-format="color" aria-label="文字颜色"></label>
            ${tool('reset-text-color','恢复自动文字颜色','','自动')}
            ${tool('clear-format','清除字符格式','',ribbonIcon('clear'))}
          </div>
        </div>
        <div class="thesis-ribbon-group thesis-ribbon-paragraph" role="group" aria-label="段落">
          <div class="thesis-ribbon-row">${alignments.map(([key,label]) => tool(`align-${key}`,label,'',ribbonIcon(key))).join('')}${tool('bullet-list','项目列表','',ribbonIcon('bullets'))}${tool('ordered-list','编号列表','',ribbonIcon('numbered'))}</div>
          <div class="thesis-ribbon-row">${ribbonSelect('data-thesis-line-height','行距',lineHeights,'lineHeight')}${ribbonSelect('data-thesis-first-line-indent','首行缩进',[['','默认缩进'],[0,'不缩进'],[2,'缩进 2 字']],'firstLineIndent')}</div>
        </div>
      </div>
      <div class="thesis-ribbon-panel thesis-ribbon-insert" id="thesis-ribbon-insert" data-thesis-ribbon-panel="insert" role="group" aria-label="插入工具" ${tab !== 'insert' ? 'hidden' : ''}>
        ${insertTools ?? `<div class="thesis-ribbon-group" role="group" aria-label="插图">
          ${button('insert-local-image','图片','image',{kind:'thesis-ribbon-picture',attrs:'aria-label="插入本地图片" title="从此设备插入图片"'})}
          <input type="file" data-thesis-local-image accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="选择本地图片" hidden>
          ${button('insert-figure','图表工具','layers',{attrs:'aria-label="插入图片或数据图" title="图片、数据图和其他图表"'})}
        </div>
        <div class="thesis-ribbon-group" role="group" aria-label="表格与公式">
          ${tool('insert-table','插入表格','',`${ribbonIcon('table')}<span>表格</span>`)}${tool('insert-math','插入公式','',`${ribbonIcon('math')}<span>公式</span>`)}
        </div>
        <div class="thesis-ribbon-group" role="group" aria-label="引用">
          ${button('insert-source','文献引用','quote',{attrs:'aria-label="插入文献引用"'})}${button('insert-crossref','交叉引用','link',{attrs:'aria-label="插入交叉引用"'})}
        </div>`}
      </div>
      <div class="thesis-tool-group thesis-table-tools" role="group" aria-label="编辑表格" data-thesis-table-tools hidden>
        ${tool('add-row','在下方添加一行','','+ 行')}${tool('add-column','在右侧添加一列','','+ 列')}${tool('delete-row','删除当前行','','− 行')}${tool('delete-column','删除当前列','','− 列')}
      </div>
    </div>`;
  }

  function manuscript(paper, outlineCollapsed, zoom, floating, { fullscreen = false, open = false, stage, ribbonTab = 'home' } = {}) {
    const index = thesisDocumentIndex(paper.doc, paper.materials);
    const requests = thesisAuthorTasks(index.missing).length;
    const outlineToggle = button('toggle-outline', outlineCollapsed ? '展开目录' : '收起目录', 'menu', {
      kind: 'thesis-outline-toggle', attrs: `aria-expanded="${!outlineCollapsed}" aria-controls="thesis-chapter-outline"`
    });
    const fullscreenLabel = fullscreen ? '退出文稿全屏' : '文稿全屏';
    return `<div class="thesis-manuscript" data-thesis-chat-layout="${fullscreen ? 'floating' : 'sidebar'}">
      <div class="thesis-manuscript-bar">
      <div class="thesis-manuscript-actions thesis-manuscript-nav" role="group" aria-label="文稿导航与管理">
        ${outlineToggle}${button('outline', '目录', 'menu', { kind: 'thesis-outline-drawer-button' })}
        ${button('chapters', '章节管理', 'layers')}${button('objects', '图表与待补', 'list', { attrs: `data-thesis-missing="${requests}"` })}
        ${button('versions', '版本记录', 'clock')}
      </div>
      <div class="thesis-manuscript-actions"><span class="thesis-word-count" title="统计摘要、正文标题、段落、表格和题注。中文按字，英文按词。">总字数 <strong data-thesis-word-count>${thesisWordCount(paper.doc).toLocaleString('zh-CN')}</strong></span>${button('export', '预览与导出', 'download', { kind: 'thesis-primary' })}
      ${button('toggle-float', '打开论文协作', 'chat', { attrs:`data-thesis-sidebar-chat-toggle aria-expanded="${open}"${open ? ' aria-controls="thesis-float-panel"' : ''}` })}
      <button type="button" class="thesis-tool thesis-fullscreen-toggle" data-thesis-action="manuscript-fullscreen" data-thesis-manuscript-fullscreen title="${fullscreenLabel}" aria-label="${fullscreenLabel}" aria-pressed="${fullscreen}"><span data-thesis-fullscreen-icon="enter">${glyph('expand')}</span><span data-thesis-fullscreen-icon="exit">${glyph('shrink')}</span></button>
      </div></div>
      <div class="thesis-document-layout" ${outlineCollapsed ? 'data-thesis-outline-collapsed' : ''}><aside id="thesis-chapter-outline" class="thesis-outline" aria-label="章节目录"><h2>章节目录</h2><div data-thesis-outline>${outline(index)}</div></aside>
      <div class="thesis-document-work">${editorRibbon(zoom, ribbonTab)}<div class="thesis-paper-scroll" data-thesis-scroll tabindex="0" role="region" aria-label="论文正文滚动区" style="--thesis-paper-zoom:${zoom / THESIS_ZOOM.normal}"><section class="thesis-paper"><h2 class="thesis-paper-title">${esc(paper.info.title)}</h2>${paper.info.student ? `<p class="thesis-paper-byline">${esc(paper.info.student)}${paper.info.department ? ` · ${esc(paper.info.department)}` : ''}</p>` : ''}<div data-thesis-editor aria-busy="true"></div><div data-thesis-bibliography>${bibliography(index, thesisFormat(paper).style.citationStyle)}</div></section></div></div></div><div class="thesis-float" data-thesis-float ${fullscreen ? `data-chat-stage="${stage}"` : ''}>${floating}</div>
      ${button('selection-request', '使用此选段', 'edit', { kind:'thesis-selection-request', attrs:'data-thesis-selection-request hidden' })}
    </div>`;
  }

  const field = (name, label, value, opts = '') => `<label class="thesis-field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${opts}></label>`;
  function uploads(kind, selected, processing = false) {
    const accept = kind === 'reference' ? '.pdf,.docx,.txt,.md' : kind === 'template' ? '.docx,.pdf' : '.pdf,.docx,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg,.webp';
    const hint = { reference: '用于相关工作与正文引用', template: '可上传 Word 或 PDF，留空采用上海大学正文格式', related: '任务书、实验记录、图片或数据' }[kind];
    return `<section class="thesis-upload-card"><div class="thesis-upload-head"><strong>${THESIS_MATERIALS[kind]}</strong><label class="thesis-button thesis-file-button">${glyph('attach')}<span>上传</span><input type="file" data-thesis-files="${kind}" accept="${accept}" ${kind === 'template' ? '' : 'multiple'} aria-label="上传${THESIS_MATERIALS[kind]}" ${processing ? 'disabled' : ''}></label></div><p>${hint}</p><div data-thesis-upload-list="${kind}">${selected.map(item => `<div class="thesis-upload-row">${glyph('document')}<span title="${esc(item.name)}">${esc(item.name)}</span>${downloadableThesisExperiment(item) ? `<button type="button" data-thesis-action="${item.type==='html'?'download-experiment-demo':'download-experiment-file'}" data-id="${esc(item.id)}" aria-label="下载${esc(item.name)}">${glyph('download')}</button>` : ''}<button type="button" data-thesis-action="drop-form-file" data-id="${esc(item.id)}" aria-label="移除${esc(item.name)}">×</button></div>`).join('')}</div></section>`;
  }

  function infoForm({ fields = {}, materials = [], projects = [], editing = false, processing = false }) {
    return `<form data-thesis-form="info"><div class="thesis-form-layout"><div class="thesis-info-fields">
      ${field('title', '论文题目', fields.title, 'required maxlength="200" placeholder="请输入论文题目"')}
      <div class="thesis-info-grid">${field('student', '学生姓名', fields.student, 'required maxlength="100"')}${field('studentNo', '学号', fields.studentNo, 'maxlength="60"')}${field('advisor', '指导教师', fields.advisor, 'maxlength="100"')}${field('team', '团队（选填）', fields.team, 'maxlength="140"')}</div>
      <div class="thesis-info-grid thesis-info-pair">${field('department', '学院与专业', fields.department, 'maxlength="160"')}<label class="thesis-field"><span>关联课题（选填）</span><select name="projectId"><option value="">不关联课题</option>${projects.map(project => `<option value="${esc(project.id)}" ${project.id === fields.projectId ? 'selected' : ''}>${esc(project.name)}</option>`).join('')}</select></label></div>
      <label class="thesis-field"><span>写作要求（选填）</span><textarea name="requirements" rows="6" maxlength="4500" placeholder="例如你想重点写的内容、已完成进度、目录要求或写作语气。">${esc(fields.requirements)}</textarea></label>
      <label class="thesis-research-option"><input type="hidden" name="researchScope" value="off"><input type="checkbox" name="researchScope" value="on" ${fields.researchScope !== 'off' ? 'checked' : ''}>生成时检索论文和网页资料</label></div>
      <aside class="thesis-form-attachments"><h3>附件 <span>选填</span></h3>${Object.keys(THESIS_MATERIALS).map(kind => uploads(kind, materials.filter(item => item.kind === kind && !item.searchKind && !item.libraryId), processing)).join('')}</aside></div>
      <p class="thesis-form-error" data-thesis-form-status role="status"></p>
      <div class="thesis-dialog-footer"><button type="submit" name="intent" value="save" class="thesis-button" ${processing ? 'disabled' : ''}>${editing ? '保存信息' : '保存草稿'}</button>${editing ? '' : `<button type="submit" name="intent" value="generate" class="thesis-button thesis-primary" ${processing ? 'disabled' : ''}>${glyph('sparkle')}生成初稿</button>`}</div>
    </form>`;
  }

  function importForm() {
    return `<form class="thesis-import-form">
      <div class="thesis-import-layout">
        <fieldset class="thesis-import-fields" data-thesis-import-fields>
          <legend class="thesis-sr-only">原稿和论文信息</legend>
          <div class="thesis-import-modes" role="group" aria-label="原稿来源">
            <label><input class="thesis-sr-only" type="radio" name="source" value="word" checked><span>Word 文档</span></label>
            <label><input class="thesis-sr-only" type="radio" name="source" value="text"><span>粘贴正文</span></label>
          </div>
          <div class="thesis-import-source" data-thesis-import-source="word">
            <label class="thesis-field"><span>选择原稿</span><input name="word" type="file" accept=".docx" aria-describedby="thesis-import-word-help"></label>
            <p id="thesis-import-word-help" class="thesis-muted">支持 15 MB 以内的 .docx。按 Word 标题样式分章，可带入正文和普通表格。图片和公式可对照原稿补入。</p>
          </div>
          <div class="thesis-import-source" data-thesis-import-source="text" hidden>
            <label class="thesis-field"><span>已有正文</span><textarea name="manuscript" rows="8" aria-describedby="thesis-import-text-help" disabled></textarea></label>
            <p id="thesis-import-text-help" class="thesis-muted">每段单独一行。已有章号会被识别，也可用 #、##、### 标记标题。</p>
          </div>
          <div class="thesis-info-grid thesis-info-pair">
            ${field('title', '论文题目', '', 'maxlength="200" placeholder="输入题目"')}
            ${field('student', '学生姓名（选填）', '', 'maxlength="100"')}
          </div>
        </fieldset>
        <section class="thesis-import-preview" aria-labelledby="thesis-import-preview-label">
          <h3 id="thesis-import-preview-label">章节预览</h3>
          <div data-thesis-import-preview>${importPreview()}</div>
        </section>
      </div>
      <p class="thesis-form-error" data-thesis-form-status role="status"></p>
      <div class="thesis-dialog-footer">
        ${button('close', '取消', '', { kind:'thesis-text-button' })}
        <button type="submit" name="intent" value="preview" class="thesis-button thesis-primary">预览章节</button>
        <button type="submit" name="intent" value="import" class="thesis-button thesis-primary" hidden>${glyph('document')}导入并打开</button>
      </div>
    </form>`;
  }

  function importPreview(draft) {
    if (!draft) return '<p class="thesis-muted">预览后可确认章节顺序和正文开头。</p>';
    return `<p class="thesis-muted">识别到 ${draft.chapters.length} 个章节，可在文稿里继续调整。</p>
      ${draft.notices.length ? `<ul class="thesis-import-notices">${draft.notices.map(notice => `<li>${esc(notice)}</li>`).join('')}</ul>` : ''}
      <ol class="thesis-import-chapters">${draft.chapters.map(chapter => `<li style="--level:${chapter.level - 1}"><strong>${esc(chapter.title)}</strong>${chapter.excerpt ? `<p>${esc(chapter.excerpt)}</p>` : ''}</li>`).join('')}</ol>`;
  }

  function paperList(records, activeId, query, runs) {
    const filtered = records.filter(item => item.info.title.toLowerCase().includes(query.toLowerCase())).sort(newestFirst);
    return filtered.length ? filtered.map(item => `<div class="thesis-paper-list-row"><button type="button" class="thesis-paper-list-item ${item.id === activeId ? 'is-current' : ''}" data-thesis-action="open-paper" data-id="${esc(item.id)}"><span><strong>${esc(item.info.title)}</strong><small>${esc(item.info.student)}${item.updatedAt ? ` · ${esc(item.updatedAt.slice(0, 10))}` : ''}</small></span><span class="thesis-paper-list-status">${paperStatus(item,runs.get(item.id))}${glyph('chevron')}</span></button>${button('delete-paper', '删除', 'trash', { kind:'thesis-danger thesis-paper-delete', attrs:`data-id="${esc(item.id)}" aria-label="删除${esc(item.info.title)}" ${runs.has(item.id) ? 'disabled' : ''}` })}</div>`).join('') : `<p class="thesis-list-empty">${query ? '没有匹配的毕设。' : '这里会显示你保存的毕设论文。'}</p>`;
  }

  return { button, header, home, activity, tickActivity, dialogue, sidebar, usageDetails, manuscript, editorRibbon, floatingChat, floatingLog, outline, bibliography, infoForm, importForm, importPreview, paperList };
}
