const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

// The model picker and form share this compact visual language while keeping
// actual credential handling in model-store and the existing submit flow.
export function modelSettingsMarkup({models, selected, credentialLabel, modelLabel, icon}) {
  const presets = [
    ['deepseek','D','DeepSeek','官方 API'],
    ['qwen','Q','千问','阿里云百炼 · 北京'],
    ['zhipu','智','智谱 AI','GLM 系列'],
    ['openai','O','OpenAI','GPT 系列'],
    ['sweLocal','S','Tailscale 模型','本机连接 · 获取模型列表']
  ];
  return `<div class="model-settings-screen">
    <div class="model-screen-heading"><div><span class="model-eyebrow">YOUR MODELS</span><h3>已连接模型 <span>${models.length}</span></h3><p>已连接的模型可用于对话、论文协作和知识库阅读。</p></div><button type="button" class="model-add-top" data-action="add-model">${icon('plus')}添加模型</button></div>
    <div class="model-list">${models.length ? models.map(model => {
      const active=model.id===selected?.id, keyState=credentialLabel(model.id);
      return `<article class="configured-model${active?' is-active':''}"><div class="model-avatar" aria-hidden="true">${escape((model.name||'M').trim().slice(0,1).toUpperCase())}</div><div class="configured-model-main"><strong>${escape(model.name)}${active?'<span class="model-active-tag">当前对话</span>':''}</strong><span>${escape(modelLabel(model))}</span><small title="${escape(model.baseUrl)}">${escape(model.baseUrl)}</small><span class="model-key-state${keyState==='需要填写 API Key'?' needs-key':''}"><i aria-hidden="true"></i>${escape(keyState)}</span></div><div class="configured-model-actions">${!active?`<button class="model-use-button" data-action="activate-model" data-id="${escape(model.id)}">设为对话模型</button>`:''}<button class="icon-button" data-action="edit-model" data-id="${escape(model.id)}" aria-label="编辑模型：${escape(model.name)}">${icon('edit')}</button><button class="icon-button" data-action="remove-model" data-id="${escape(model.id)}" aria-label="移除模型：${escape(model.name)}">${icon('trash')}</button></div></article>`;
    }).join('') : '<div class="model-empty"><strong>还没有连接模型</strong><span>从下方选择厂商，填入 API Key 即可开始。</span></div>'}</div>
    <div class="model-preset-heading"><div><h3>添加服务商</h3><p>选择模板，自动填入常用地址和模型 ID。</p></div></div>
    <div class="model-preset-grid">${presets.map(([id,mark,name,detail])=>`<button type="button" class="model-preset-card model-preset-${id}" data-action="${id==='deepseek'?'add-deepseek':'add-model-preset'}"${id==='deepseek'?'':` data-provider="${id}"`}><span class="model-preset-mark" aria-hidden="true">${mark}</span><span><strong>${name}</strong><small>${detail}</small></span><span class="model-preset-arrow" aria-hidden="true">↗</span></button>`).join('')}</div>
    <button type="button" class="model-custom-link" data-action="add-model">${icon('plus')}连接自定义兼容接口</button>
    <p class="model-privacy-note">密钥仅供本人使用，不会包含在研究数据备份中。</p>
  </div>`;
}

export function modelFormMarkup({selected, presetOptions, model, hasKey, isDeepSeek, useForChat, purpose, deepseekFlash, deepseekPro, formField, selectField}) {
  const links = {deepseek:['https://platform.deepseek.com/api_keys','前往 DeepSeek 获取 Key'],qwen:['https://bailian.console.aliyun.com/','前往阿里云百炼获取 Key'],zhipu:['https://open.bigmodel.cn/','前往智谱开放平台获取 Key'],openai:['https://platform.openai.com/','前往 OpenAI 获取 Key']};
  const link=links[selected];
  return `<form id="model-form" class="model-connection-form">
    ${purpose==='reading'&&selected==='zhipu'?'<div class="model-settings-note">智谱当前定价页标示 <strong>glm-4.7-flash</strong> 输入与输出免费；更改模型 ID 可能产生费用。实际价格、可用权限与速率以智谱平台为准。请填写智谱标准 API Key，编程套餐 Key 不能通用。 <a href="https://docs.bigmodel.cn/cn/guide/start/pricing" target="_blank" rel="noopener noreferrer">查看官方定价 ↗</a></div>':''}
    ${selected==='sweLocal'?'<div class="model-settings-note">此电脑需要连接获授权的 Tailscale 网络，并运行研迹本机模型转接服务；其他设备需要各自配置。此入口不提供云端模型服务。可获取服务实际提供的模型，不同模型的协议和权限以服务端为准。如果服务无需密钥，可在 API Key 栏填写 <strong>yanji-local-no-key</strong>。</div>':''}
    <div class="model-form-intro"><span class="model-form-step">1</span><div><strong>选择服务商</strong><p>选择模板后，可根据实际服务修改地址与模型。</p></div></div>
    ${selectField('provider','服务商',presetOptions,selected)}
    <div class="model-form-divider"></div><div class="model-form-intro"><span class="model-form-step">2</span><div><strong>填写模型信息</strong><p>模型 ID 和 API 地址需与所选服务商一致。</p></div></div>
    <div class="field-row">${formField('displayName','显示名称 <span class="required">*</span>',model.name||'','例如：我的研究模型','input','required maxlength="80"')}${formField('model','模型 ID <span class="required">*</span>',model.model||'','填写服务商提供的模型 ID','input','required maxlength="200" list="model-suggestions"')}<datalist id="model-suggestions"><option value="${deepseekFlash.id}"><option value="${deepseekPro.id}"><option value="qwen-plus"><option value="glm-4.7"><option value="gpt-4.1"></datalist></div>
    ${isDeepSeek?`<div class="deepseek-model-options" aria-label="DeepSeek 模型"><span>官方模型</span><button type="button" data-action="deepseek-model" data-model="${deepseekFlash.id}">${deepseekFlash.version}</button><button type="button" data-action="deepseek-model" data-model="${deepseekPro.id}">${deepseekPro.version}</button></div>`:''}
    ${selected==='sweLocal'?'<div class="deepseek-model-options"><span>快捷选择</span><button type="button" data-action="deepseek-model" data-model="devin/swe-2-flash">SWE-2 Flash</button><button type="button" data-action="deepseek-model" data-model="devin/swe-2">SWE-2</button><button type="button" data-action="load-local-models">获取可用模型</button></div><div class="form-field"><label for="field-gateway-model">服务端模型列表</label><select id="field-gateway-model" disabled><option value="">点击上方获取可用模型</option></select><small id="gateway-model-status" role="status">仅展示服务返回的模型；模型列表不代表当前密钥一定有权限。</small></div>':''}
    ${formField('baseUrl','API 地址（Base URL）<span class="required">*</span>',model.baseUrl||'','https://api.openai.com/v1','input','required type="url" maxlength="2000"')}
    ${formField('contextWindow','上下文窗口（tokens，可选）',model.contextWindow||'','以服务商说明为准；留空识别已知官方模型','input','type="number" min="1024" max="16777216" step="1"')}
    <p class="model-settings-note">代理或自定义型号无法确认上限时，环形提示会显示“上限未知”。可在此填写服务商公布的上下文窗口；它包含输入与输出，不等于单次回复长度。</p>
    <div class="model-form-divider"></div><div class="model-form-intro"><span class="model-form-step">3</span><div><strong>连接 API Key</strong><p>${hasKey?'已保存密钥，留空可继续使用。':'填写此服务商提供的密钥。'}</p></div></div>
    ${formField('apiKey',hasKey?'API Key':'API Key <span class="required">*</span>','',hasKey?'已保存。留空沿用，或输入新密钥':'输入此服务对应的 API Key','input',(hasKey?'':'required ')+'type="password" autocomplete="new-password" spellcheck="false" maxlength="5000"')}
    <div class="model-form-help"><p>${selected==='qwen'?'百炼北京模板需要北京地域的 Key。':'更换模型或 API 地址时，请重新输入对应的 Key。'}</p>${link?`<a href="${link[0]}" target="_blank" rel="noopener noreferrer">${link[1]} ↗</a>`:''}</div>
    ${globalThis.window?.yanjiDesktop?'<label class="model-use-choice"><input type="checkbox" name="desktopTextTools" '+(model.desktopTextTools?'checked':'')+'><span><strong>桌面工具使用文本兼容模式</strong><small>适用于支持普通对话但不支持原生工具调用的服务。账号代理自动使用兼容模式。</small></span></label><label class="model-use-choice"><input type="checkbox" name="supportsVision" '+(model.supportsVision?'checked':'')+'><span><strong>此模型支持截图输入</strong><small>请为支持图片输入的模型开启。调用截图工具时，模型会收到所选窗口的图像，完全访问模式还可查看整个桌面。</small></span></label>':''}
    <label class="model-use-choice"><input type="checkbox" name="useForChat" ${useForChat?'checked':''}><span><strong>保存后设为当前对话模型</strong><small>已连接的模型可在设置中用于论文协作和知识库阅读。首次连接会自动启用新模型。</small></span></label>
    <div class="form-error" id="model-error" role="alert"></div><div class="modal-footer"><button class="secondary-button" type="button" data-action="${purpose==='reading'?'settings':'model-settings'}">返回</button><button class="primary-button" type="submit">${purpose==='reading'?'保存并用于阅读':purpose==='thesis'?'保存并用于论文写作':'保存模型'}</button></div>
  </form>`;
}
