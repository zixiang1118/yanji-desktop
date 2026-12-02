const DISCOVERY_PATH = '/api/skills/discover';
const MAX_RESULTS = 5;
const REPOSITORY = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9][a-z0-9_.-]{0,99}$/i;
const SKILL_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/i;

export function normalizeSkillDiscoveryQuery(value) {
  if (typeof value !== 'string' || value.length > 80 || !/^[a-z0-9 +#.-]+$/i.test(value)) return '';
  const query = value.trim().replace(/ +/g, ' ').toLowerCase();
  const terms = query.split(' ');
  if (query.length < 2 || terms.length > 6 || terms.some(term => !/[a-z]/.test(term))) return '';
  return query;
}

export function sanitizeSkillDiscoveryResults(payload) {
  if (!Array.isArray(payload?.skills)) throw new Error('技能目录响应格式无效。');
  const candidates = new Map();
  for (const result of payload.skills.slice(0, 24)) {
    const { source, id, installs } = result ?? {};
    if (typeof source !== 'string' || !REPOSITORY.test(source) || typeof id !== 'string' || !id.startsWith(`${source}/`)) continue;
    const slug = id.slice(source.length + 1);
    if (!SKILL_SLUG.test(slug) || candidates.has(id.toLowerCase())) continue;
    candidates.set(id.toLowerCase(), {
      id, name: slug, source,
      installs: Number.isSafeInteger(installs) && installs >= 0 ? installs : 0,
      url: `https://skills.sh/${id}`,
    });
    if (candidates.size === MAX_RESULTS) break;
  }
  return [...candidates.values()];
}

export async function discoverSkills(value, { fetchImpl = globalThis.fetch, signal, timeoutMs = 3500 } = {}) {
  const query = normalizeSkillDiscoveryQuery(value);
  if (!query) return [];
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  requestSignal.throwIfAborted();
  const response = await fetchImpl(`${DISCOVERY_PATH}?${new URLSearchParams({ q: query })}`, {
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    signal: requestSignal,
  });
  if (!response.ok) throw new Error('技能目录暂时无法查询。');
  const payload = await response.json();
  requestSignal.throwIfAborted();
  return sanitizeSkillDiscoveryResults(payload);
}
