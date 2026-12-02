import { normalizeSkillDiscoveryQuery, sanitizeSkillDiscoveryResults } from '../public/skill-discovery.js';
import { readText } from './literature-providers.mjs';

const SERVER_TIMEOUT_MS = 2800;
const MAX_RESPONSE_BYTES = 25_000;
const responseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export function createSkillDiscoveryHandler({ fetchImpl = globalThis.fetch } = {}) {
  return async request => {
    const fail = (error, status) => Response.json({ error }, { status, headers: responseHeaders });
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const fetchSite = request.headers.get('sec-fetch-site');
    if ((origin && origin !== url.origin) || (fetchSite && fetchSite !== 'same-origin')) {
      return fail('请从研迹页面发起查询。', 403);
    }
    if (request.method !== 'GET') {
      return Response.json({ error: '请使用 GET 查询技能目录。' }, { status: 405, headers: { ...responseHeaders, Allow: 'GET' } });
    }
    const query = normalizeSkillDiscoveryQuery(url.searchParams.get('q'));
    if (!query) return fail('请输入有效的技能关键词。', 400);

    const upstream = new URL('https://skills.sh/api/search');
    upstream.search = new URLSearchParams({ q: query, limit: '12' });
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(SERVER_TIMEOUT_MS)]);
    try {
      signal.throwIfAborted();
      const response = await fetchImpl(upstream.href, {
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        return fail('技能目录暂时无法查询。', 502);
      }
      const data = JSON.parse(await readText(response.body, MAX_RESPONSE_BYTES, signal));
      return Response.json({ skills: sanitizeSkillDiscoveryResults(data) }, { headers: responseHeaders });
    } catch {
      return fail('技能目录暂时无法查询。', 502);
    }
  };
}
