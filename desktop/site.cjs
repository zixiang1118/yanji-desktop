const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const ORIGIN = 'https://yanji-research.yanji-research-20261025.workers.dev';
const startURL = ORIGIN + '/index.html';

function isMainPage(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === ORIGIN && ['/', '/index.html'].includes(parsed.pathname);
  } catch { return false; }
}

function withSiteOrigin(request) {
  if (['GET','HEAD'].includes(request.method)) return request;
  if (request.headers.get('sec-fetch-site') === 'cross-site') return null;
  const explicit = request.headers.get('origin');
  if (explicit === ORIGIN) return request;
  // Electron's custom HTTPS handler receives Chromium's referrer separately.
  // A same-origin fetch from our packaged entry may omit the Origin header.
  if (explicit !== null || !isMainPage(request.referrer)) return null;
  const headers = new Headers(request.headers);
  headers.set('origin', ORIGIN);
  return new Request(request, {headers});
}

// App and server share an origin, so the existing same-origin, HttpOnly
// account session and its CSRF checks work in Electron's private partition.
// The web client and its local API implementations ship with the desktop app.
function installSite(ses, root, localApi, accounts) {
  const mime = {'.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css',
    '.html':'text/html', '.json':'application/json', '.svg':'image/svg+xml', '.wasm':'application/wasm'};
  ses.protocol.handle('https', async request => {
    const url = new URL(request.url);
    if (url.origin !== ORIGIN) return ses.fetch(request, {bypassCustomProtocolHandlers:true});
    if (url.pathname.startsWith('/api/')) {
      try {
        request = withSiteOrigin(request);
        if (!request) return Response.json({error:'请从研迹页面发起请求。'}, {status:403});
        const local = await localApi.handle(request);
        if (local) return local;
        return await accounts.handle(request);
      } catch {
        return Response.json({error:'暂时无法连接研迹服务，请检查网络后重试。'}, {status:503,
          headers:{'Cache-Control':'no-store'}});
      }
    }
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
    try {
      const name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      if (name.includes('\\') || name.includes(':') || name.includes('\0')) return new Response(null,{status:400});
      const file = path.resolve(root, '.' + name);
      if (!file.startsWith(root + path.sep) || !(await fs.stat(file)).isFile()) return new Response(null,{status:404});
      const response = await ses.fetch(pathToFileURL(file).href);
      const headers = new Headers(response.headers);
      const ext = path.extname(file).toLowerCase();
      if (mime[ext]) headers.set('Content-Type',mime[ext]);
      headers.set('X-Content-Type-Options','nosniff');
      headers.set('Referrer-Policy','strict-origin-when-cross-origin');
      if (name === '/index.html') {
        headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:* http://[::1]:* blob: data:; worker-src 'self' blob:; frame-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'");
      }
      return new Response(request.method === 'HEAD' ? null : response.body,{status:response.status,headers});
    } catch { return new Response(null,{status:404}); }
  });
  ses.setPermissionRequestHandler((_wc,_permission,cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
}
module.exports = {installSite, isMainPage, startURL, ORIGIN, withSiteOrigin};
