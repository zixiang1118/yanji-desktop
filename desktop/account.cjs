// Only responses from the account service establish the desktop identity.
const SESSION_PATH = '/api/account/session';
const LOCAL_WORKSPACE_PATH = '/api/account/local-workspace';
const LOCAL_USER = Object.freeze({id:'desktop-local', username:'local', displayName:'本机工作台', academicRole:null});
const TOKEN = 'yanji_session';
const MAX_CACHE_MS = 60_000;
const STARTUP_TIMEOUT_MS = 3_500;
const noStore = {'Cache-Control':'no-store'};

// The local web preview can use its own accounts and D1 database. Keep its
// profile separate so credentials and cookies stay with the chosen service.
function localAccountOrigin(configured) {
  if (!configured) return null;
  const url = new URL(configured);
  if (url.protocol !== 'http:' || !['127.0.0.1','[::1]'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw Error('本地账号服务须填写 http://127.0.0.1:端口 或 IPv6 回环地址。');
  }
  return url.origin;
}

function createAccountGateway(ses, origin, onIdentityChange, localOrigin = null) {
  const canUseLocalWorkspace = !localOrigin;
  let localWorkspace = false;
  let identity = null, issuedFor = '', verifiedAt = 0, generation = 0;
  let verification;
  const currentToken = async () => (await ses.cookies.get({url: origin, name: TOKEN}))[0]?.value || '';

  function clear() {
    generation++;
    verification = null;
    if (identity || localWorkspace) onIdentityChange();
    identity = null;
    issuedFor = '';
    verifiedAt = 0;
  }

  function localSession() {
    return Response.json({user:LOCAL_USER, teams:[], filesReady:false, localWorkspace:true}, {headers:noStore});
  }

  function useLocalWorkspace() {
    if (!localWorkspace) {
      clear();
      localWorkspace = true;
    }
    return localSession();
  }

  // Chromium handles response cookies for normal network requests. A custom
  // protocol can also receive a Set-Cookie header from its upstream transport.
  async function applySessionCookie(response) {
    const headers = response.headers;
    const cookies = headers.getSetCookie?.() || [headers.get('set-cookie')];
    for (const cookie of cookies) {
      const match = cookie?.match(/^yanji_session=([a-f0-9]{64}|)(?:;|$)/i);
      const age = cookie?.match(/;\s*max-age=(-?\d+)/i);
      if (!match || !age) continue;
      if (!match[1] || Number(age[1]) <= 0) {
        await ses.cookies.remove(origin, TOKEN);
      } else {
        await ses.cookies.set({url: origin, name: TOKEN, value: match[1], path: '/',
          httpOnly: true, secure: true, sameSite: 'strict',
          expirationDate: Date.now() / 1000 + Number(age[1])});
      }
      await ses.cookies.flushStore();
    }
  }

  async function upstream(request, timeout = 20_000) {
    if (localOrigin) {
      const url = new URL(request.url);
      const headers = new Headers(request.headers);
      for (const name of ['cookie','host','content-length','referer','origin']) headers.delete(name);
      // Enforce the public site's CSRF rule before translating the origin.
      if (!['GET','HEAD'].includes(request.method)) {
        if (request.headers.get('origin') !== origin) return Response.json({error:'请求来源不正确。'}, {status:403});
        headers.set('origin', localOrigin);
      }
      const token = await currentToken();
      if (token) headers.set('cookie', TOKEN+'='+token);
      return fetch(localOrigin+url.pathname+url.search, {method:request.method, headers,
        ...(request.body ? {body:request.body,duplex:'half'} : {}), redirect:'error',
        signal:AbortSignal.any([request.signal,AbortSignal.timeout(60_000)])});
    }
    return ses.fetch(request, {bypassCustomProtocolHandlers: true, credentials: 'include',
      redirect: 'error', signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeout)])});
  }

  async function checkSession(request, allowLocalFallback = false) {
    const observed = generation;
    const token = await currentToken();
    if (observed !== generation) throw Error('账号状态已变化，请重试。');
    if (!token) {
      if (allowLocalFallback) return useLocalWorkspace();
      clear();
      return Response.json({user:null, teams:[]}, {headers:noStore});
    }
    let response, value;
    try {
      response = await upstream(request, allowLocalFallback ? STARTUP_TIMEOUT_MS : undefined);
      if (response.ok) {
        value = await response.clone().json();
        if (!Array.isArray(value?.teams) || (value.user !== null && typeof value.user?.id !== 'string')) {
          throw Error('无法确认研迹账号状态。');
        }
      }
    } catch (error) {
      if (observed === generation) {
        if (allowLocalFallback && !request.signal.aborted) return useLocalWorkspace();
        clear();
      }
      throw error;
    }
    if (await currentToken() !== token || observed !== generation) {
      throw Error('账号状态已变化，请重试。');
    }
    if (allowLocalFallback && !value?.user) return useLocalWorkspace();
    if (!response.ok) {
      clear();
      return response;
    }
    if (identity && identity !== value.user?.id) onIdentityChange();
    identity = value.user?.id || null;
    issuedFor = token;
    verifiedAt = Date.now();
    return canUseLocalWorkspace ? Response.json({...value, localWorkspace:false}, {headers:noStore}) : response;
  }

  async function requireUser() {
    if (localWorkspace) return LOCAL_USER.id;
    const token = await currentToken();
    if (localWorkspace) return LOCAL_USER.id;
    if (!token) { clear(); throw Error('请登录研迹后使用本机工具。'); }
    if (!identity || issuedFor !== token || Date.now() - verifiedAt >= MAX_CACHE_MS) {
      if (!verification) {
        const pending = checkSession(new Request(origin + SESSION_PATH)).then(res => {
          if (!res.ok) throw Error('无法验证研迹账号，请重试。');
        });
        verification = pending;
        try { await pending; } finally { if (verification === pending) verification = null; }
      } else await verification;
    }
    if (!identity || issuedFor !== token) throw Error('请登录研迹后使用本机工具。');
    return identity;
  }

  async function handle(request) {
    const {pathname} = new URL(request.url);
    const post = request.method === 'POST';
    if (pathname === SESSION_PATH && request.method === 'GET') {
      if (localWorkspace) return localSession();
      return checkSession(request, canUseLocalWorkspace && !request.headers.has('X-Yanji-User'));
    }
    if (canUseLocalWorkspace && pathname === LOCAL_WORKSPACE_PATH && post) return useLocalWorkspace();
    const signingIn = post && ['/api/account/login','/api/account/register'].includes(pathname);
    if (localWorkspace && !signingIn) {
      return Response.json({error:'请先登录云端账号。'}, {status:403, headers:noStore});
    }
    const response = await upstream(request, canUseLocalWorkspace && signingIn ? 8_000 : undefined);
    if (post && response.ok && (signingIn || ['/api/account/logout','/api/account/password'].includes(pathname))) {
      await applySessionCookie(response);
      // Some Chromium builds consume Set-Cookie before exposing the response.
      if (pathname === '/api/account/logout') await ses.cookies.remove(origin, TOKEN);
      await ses.cookies.flushStore();
      clear();
      if (signingIn) localWorkspace = false;
    }
    if (response.status === 401 && !signingIn) clear();
    return response;
  }

  ses.cookies.on('changed', (_event, cookie, _cause, removed) => {
    if (!localWorkspace && removed && cookie.name === TOKEN && cookie.domain?.replace(/^\./, '') === new URL(origin).hostname) clear();
  });
  return {handle, requireUser};
}
module.exports = {createAccountGateway, localAccountOrigin};
