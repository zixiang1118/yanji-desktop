const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
const removedTags = new Set(['script','iframe','frame','frameset','fencedframe','portal','object','embed','link','meta','base','template']);
const urlAttributes = new Set(['href','src','srcset','imagesrcset','poster','action','formaction','ping','background','manifest','data','cite','longdesc','profile','attributionsrc']);
const imageData = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i;
const svgAnimationTargets = new Set([
  'transform','opacity','fill','fill-opacity','stroke','stroke-opacity','stroke-width','stroke-dasharray','stroke-dashoffset',
  'x','y','x1','x2','y1','y2','width','height','cx','cy','r','rx','ry','d','points','viewbox',
  'stop-color','stop-opacity','offset','flood-color','flood-opacity','stddeviation','visibility','display'
]);

function previewDocument(source) {
  // A template is inert while parsed. Only its cleaned, serialized contents
  // enter an opaque-origin iframe, where scripts and resource requests are blocked.
  const template = document.createElement('template');
  template.innerHTML = source;
  for (const element of template.content.querySelectorAll('*')) {
    const tag = element.localName.toLowerCase();
    if (removedTags.has(tag) ||
        (['animate','animatetransform','animatecolor','set'].includes(tag) &&
         !svgAnimationTargets.has(element.getAttribute('attributeName')?.trim().toLowerCase()))) {
      element.remove();
      continue;
    }
    for (const attribute of [...element.attributes]) {
      const name = attribute.localName.toLowerCase();
      const value = attribute.value.trim();
      const embeddedImage = ['src','href','poster'].includes(name) && imageData.test(value);
      const fragment = name === 'href' && /^#[^\s]*$/.test(value);
      if (name.startsWith('on') || ['srcdoc','download','target'].includes(name) ||
          (urlAttributes.has(name) && !embeddedImage && !fragment)) {
        element.removeAttributeNode(attribute);
      }
    }
  }
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + PREVIEW_CSP + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>html{color-scheme:light}body{margin:0}:where(img,svg,canvas){max-width:100%;}</style>' +
    '</head><body>' + template.innerHTML + '</body></html>';
}

function showPreview(card) {
  const output = card.querySelector('.chat-code-preview-output');
  if (output.firstChild || card.dataset.previewPaused === 'true') return;
  const frame = document.createElement('iframe');
  frame.title = card.getAttribute('aria-label');
  frame.setAttribute('sandbox', '');
  frame.referrerPolicy = 'no-referrer';
  frame.srcdoc = previewDocument(card.querySelector('pre code').textContent);
  output.append(frame);
}

function downloadSource(card) {
  const language = card.dataset.previewLanguage;
  const source = card.querySelector('pre code').textContent;
  const type = language === 'svg' ? 'image/svg+xml' : 'text/html';
  const url = URL.createObjectURL(new Blob([source], {type:type + ';charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = '研迹生成.' + language;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function installChatHtmlPreview() {
  const selector = '.chat-code-preview[data-preview-language]';
  const viewport = new IntersectionObserver(entries => {
    for (const {target:card, isIntersecting} of entries) {
      if (isIntersecting && card.isConnected) showPreview(card);
      else card.querySelector('.chat-code-preview-output').replaceChildren();
    }
  }, {rootMargin:'160px 0px'});
  const visit = (root, callback) => {
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    if (root.matches(selector)) callback(root);
    root.querySelectorAll(selector).forEach(callback);
  };
  const observe = card => viewport.observe(card);
  visit(document.body, observe);
  new MutationObserver(records => {
    for (const {addedNodes, removedNodes} of records) {
      for (const root of removedNodes) visit(root, card => viewport.unobserve(card));
      for (const root of addedNodes) visit(root, observe);
    }
  }).observe(document.body, {childList:true, subtree:true});

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-chat-preview]');
    const card = button?.closest(selector);
    if (!card) return;
    if (button.dataset.chatPreview === 'download') {
      downloadSource(card);
      return;
    }
    const paused = card.dataset.previewPaused !== 'true';
    card.dataset.previewPaused = String(paused);
    button.textContent = paused ? '播放预览' : '暂停预览';
    button.setAttribute('aria-pressed', String(!paused));
    if (paused) card.querySelector('.chat-code-preview-output').replaceChildren();
    else showPreview(card);
  });
}
