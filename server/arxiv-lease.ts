import { env } from 'cloudflare:workers';

function failure(message: string, status: number, code: string, retryAfter = 3) {
  return Object.assign(new Error(message), { status, code, retryAfter });
}

const PROVIDER_INTERVALS = { arxiv: 3_100, pubmed: 400, crossref: 1_100 } as const;
type LiteratureProvider = keyof typeof PROVIDER_INTERVALS;

// Each provider has its own shared lease. PubMed holds its lease across both
// ESearch and EFetch; the adapter also spaces those two requests by 400 ms.
export async function acquireLiteratureLease(provider: LiteratureProvider, { signal }: { signal?: AbortSignal } = {}) {
  signal?.throwIfAborted();
  if (!Object.hasOwn(PROVIDER_INTERVALS, provider)) throw failure('不支持此文献数据库。', 400, 'invalid_provider');
  if (!env.DB) throw failure('文献检索服务暂未就绪，请稍后重试。', 503, 'service_unavailable');
  const now = Date.now(), token = crypto.randomUUID(), interval = PROVIDER_INTERVALS[provider];
  let lease;
  try {
    const result = await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO literature_provider_lease (id) VALUES (?)').bind(provider),
      env.DB.prepare('UPDATE literature_provider_lease SET token = ?, lease_until = ?, next_start_at = ? WHERE id = ? AND lease_until <= ? AND next_start_at <= ? RETURNING id')
        .bind(token, now + 45_000, now + interval, provider, now, now),
    ]);
    lease = result[1]?.results?.[0];
    if (!lease) {
      const row = await env.DB.prepare('SELECT lease_until, next_start_at FROM literature_provider_lease WHERE id = ?').bind(provider).first<{ lease_until: number; next_start_at: number }>();
      const retryAfter = Math.max(1, Math.ceil((Math.max(row?.lease_until || 0, row?.next_start_at || 0) - Date.now()) / 1000));
      throw failure('文献数据库正在处理其他请求，请稍后重试。', 429, 'rate_limited', Math.min(45, retryAfter));
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error) throw error;
    throw failure('文献检索限流服务暂不可用，请稍后重试。', 503, 'service_unavailable');
  }
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    try {
      await env.DB!.prepare('UPDATE literature_provider_lease SET token = NULL, lease_until = 0, next_start_at = MAX(next_start_at, ?) WHERE id = ? AND token = ?').bind(Date.now() + interval, provider, token).run();
    } catch { /* A failed release expires after 45 seconds; never release another request's lease. */ }
  };
  if (signal?.aborted) { await release(); signal.throwIfAborted(); }
  return release;
}

// Keep the original single-provider entry point for integrations and tests.
export async function acquireArxivLease(options: { signal?: AbortSignal } = {}) {
  return acquireLiteratureLease('arxiv', options);
}
