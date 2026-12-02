const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

// Display model usage and credential state without exposing any credential values.
export function modelOverviewMarkup({chat, reading, readingSelection, models=[], drawing, vision, chatKey, readingKey, drawingKey, visionKey, thesisRoles=[], credentialsStatus='ready'}) {
  const modelName = model => model ? `${model.name} · ${model.model}` : '尚未选择模型';
  const keyState = (model, key) => model ? (key ? '密钥已配置' : '需要配置密钥') : '尚未配置模型';
  const useImageService = drawing.enabled && drawingKey;
  const imageName = useImageService ? drawing.model : modelName(chat);
  const imageState = useImageService ? '密钥已配置' : drawing.enabled ? '缺少专用密钥 · 跟随对话' : '跟随对话模型';
  const visionName = drawing.visionModelId ? modelName(vision) : modelName(chat);
  const visionState = drawing.visionModelId && !vision ? '所选模型已移除' : keyState(drawing.visionModelId ? vision : chat, drawing.visionModelId ? visionKey : chatKey);
  const readingState = credentialsStatus==='loading' ? '正在加载账号' : credentialsStatus==='error' ? '账号加载失败' : readingSelection && !reading ? '所选模型已移除，请重新选择' : keyState(reading, readingKey);
  const missing=readingSelection && !models.some(model=>model.id===readingSelection);
  return `<section class="settings-model-overview" aria-label="模型使用总览">
    <div class="settings-section-title"><div><h3>模型使用总览</h3><p>按任务选择合适的模型，配置会保存在当前账号的浏览器中。</p></div><span class="settings-section-kicker">当前配置</span></div>
    <div class="settings-model-grid">
      <article class="settings-model-card"><div class="settings-card-head"><span class="settings-card-icon" aria-hidden="true">对</span><div><h4>对话模型</h4><p>回答问题与研究讨论</p></div><span class="settings-state ${chatKey?'ready':'attention'}">${esc(keyState(chat,chatKey))}</span></div><strong class="settings-card-model">${esc(modelName(chat))}</strong><div class="settings-card-actions"><button class="settings-card-link" type="button" data-action="model-settings">管理对话模型 <span aria-hidden="true">→</span></button></div></article>
      <article class="settings-model-card settings-reading-card"><div class="settings-card-head"><span class="settings-card-icon reading" aria-hidden="true">阅</span><div><h4>知识库阅读模型</h4><p>自动阅读文献与生成文献卡</p></div><span class="settings-state ${credentialsStatus==='ready'&&readingKey?'ready':'attention'}">${esc(readingState)}</span></div><label class="settings-reading-label" for="settings-reading-model">阅读使用的模型</label><select id="settings-reading-model" aria-describedby="settings-reading-help"${credentialsStatus!=='ready'?' disabled':''}><option value=""${readingSelection?'':' selected'}>跟随对话模型</option>${missing?`<option value="${esc(readingSelection)}" selected>所选模型已移除，请重新选择</option>`:''}${models.map(model=>`<option value="${esc(model.id)}"${readingSelection===model.id?' selected':''}>${esc(modelName(model))}</option>`).join('')}</select><p id="settings-reading-help" class="settings-reading-help">${credentialsStatus==='loading'?'正在加载账号与模型配置，请稍候。':credentialsStatus==='error'?'账号与模型配置加载失败，请刷新页面重试。':`${readingSelection?'单独指定':'跟随对话'} · 当前使用：${esc(modelName(reading))}。可独立于对话模型选择。`}</p><div class="settings-card-actions"><button class="settings-card-link" type="button" data-action="add-zhipu-reader"${credentialsStatus!=='ready'?' disabled':''}>配置智谱阅读模型 <span aria-hidden="true">→</span></button></div></article>
      <article class="settings-model-card"><div class="settings-card-head"><span class="settings-card-icon image" aria-hidden="true">图</span><div><h4>图片生成模型</h4><p>${useImageService?'生成和编辑科研图片':'在对话中生成可编辑图片'}</p></div><span class="settings-state ${useImageService||chatKey?'ready':'attention'}">${esc(imageState)}</span></div><strong class="settings-card-model">${esc(imageName)}</strong><div class="settings-card-actions"><button class="settings-card-link" type="button" data-action="fw-service">配置绘图服务 <span aria-hidden="true">→</span></button></div></article>
      <article class="settings-model-card"><div class="settings-card-head"><span class="settings-card-icon vision" aria-hidden="true">视</span><div><h4>图片理解与重建</h4><p>理解参考图与重建图形</p></div><span class="settings-state ${visionState==='密钥已配置'?'ready':'attention'}">${esc(visionState)}</span></div><strong class="settings-card-model">${esc(visionName)}</strong><div class="settings-card-actions"><span>${drawing.visionModelId?'单独指定':'跟随对话模型'}</span><button class="settings-card-link" type="button" data-action="fw-service">更改 <span aria-hidden="true">→</span></button></div></article>
    </div><p class="settings-model-note">阅读模型可从已配置的对话模型中独立选择。对话模型也可绘制数据图，绘图菜单可手动上传 CSV。</p>
    ${thesisRoles.length ? `<section class="settings-thesis-models" aria-labelledby="settings-thesis-model-title">
      <div class="settings-section-title"><div><h3 id="settings-thesis-model-title">毕业论文协作模型</h3><p>为初稿的写作、审阅和示意图选择模型。数据图和表格由工作台根据资料生成。</p></div></div>
      <div class="settings-thesis-model-grid">
        ${thesisRoles.map(({ role, label, description, fallback, selection, model, hasKey }) => {
          const id = `settings-thesis-model-${role}`;
          const removed = selection && !model;
          const status = credentialsStatus === 'loading' ? '正在加载模型配置' : credentialsStatus === 'error' ? '模型配置加载失败' :
            removed ? '所选模型已移除，请重新选择' : model ? `${modelName(model)} · ${keyState(model, hasKey)}` :
              role === 'writer' ? '尚未配置对话模型' : '写作模型不可用';
          return `<div class="settings-model-card settings-reading-card">
            <label class="settings-reading-label" for="${id}">${esc(label)}</label>
            <p class="settings-reading-help" id="${id}-description">${esc(description)}</p>
            <select id="${id}" data-thesis-model-role="${role}" aria-describedby="${id}-description ${id}-status"${credentialsStatus !== 'ready' ? ' disabled' : ''}>
              <option value=""${selection ? '' : ' selected'}>${esc(fallback)}</option>
              ${removed ? `<option value="${esc(selection)}" selected disabled>所选模型已移除</option>` : ''}
              ${models.map(entry => `<option value="${esc(entry.id)}"${selection === entry.id ? ' selected' : ''}>${esc(modelName(entry))}</option>`).join('')}
            </select>
            <p class="settings-reading-help" id="${id}-status">${esc(status)}</p>
          </div>`;
        }).join('')}
      </div>
    </section>` : ''}</section>`;
}
