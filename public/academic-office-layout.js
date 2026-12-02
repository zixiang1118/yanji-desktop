const OFFICE_FORMATS = {
  docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf:'application/pdf',
};

export const isLegacyOfficeTemplate = filename => /\.doc$/i.test(filename || '');

export function hasLocalOfficeLayout() {
  return Boolean(globalThis.window?.yanjiDesktop?.runTurn) || ['127.0.0.1','localhost','[::1]'].includes(globalThis.location?.hostname);
}

async function convertOfficeLayout(body, format, {signal} = {}) {
  const mime = OFFICE_FORMATS[format];
  if (!hasLocalOfficeLayout()) throw Error('旧版 Word 模板请另存为 DOCX 后上传，或在本地研迹打开。');
  const requestSignal = AbortSignal.timeout(130_000);
  const failure = format === 'docx'
    ? '旧版 Word 模板的版式读取失败。请确认本机文档转换服务可用，或用 Word 另存为 DOCX 后重新上传。'
    : '本机未能完成模板 PDF 导出。请检查文档转换服务后重试。';
  let response;
  try {
    const request = () => fetch('/api/documents/office-layout?format=' + format,{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream',Accept:mime},
      body,signal:signal ? AbortSignal.any([signal,requestSignal]) : requestSignal,
    });
    response = await request();
    if (response.status === 503 && response.headers.get('Retry-After') === '0' &&
        (await response.clone().text()).includes('Your worker restarted mid-request')) response = await request();
  } catch (error) {
    signal?.throwIfAborted();
    throw Error(failure,{cause:error});
  }
  signal?.throwIfAborted();
  if (!response.ok || response.headers.get('Content-Type')?.split(';')[0] !== mime) throw Error(failure);
  return response.blob();
}

export async function readLegacyOfficeTemplate(file, options = {}) {
  options.onProgress?.('正在读取旧版 Word 的页面与样式…');
  const docx = await convertOfficeLayout(file,'docx',options);
  return new File([docx],file.name.replace(/\.doc$/i,'.docx'),{type:OFFICE_FORMATS.docx});
}

export async function downloadOfficeLayoutPdf(docx, filename) {
  const pdf = await convertOfficeLayout(docx,'pdf');
  const url = URL.createObjectURL(pdf), link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),60_000);
  }
}
