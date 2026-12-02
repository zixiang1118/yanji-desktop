// D1 coordinates providers across Workers. A brief, cancellable wait for a
// busy shared lease avoids turning ordinary concurrent searches into errors.
// Upstream rate limits and infrastructure errors are never retried here.
export async function waitForLiteratureLease(acquire, {signal, sleep, now = Date.now, maxWaitMs = 8000}) {
  const deadline = now() + maxWaitMs;
  while (true) {
    signal?.throwIfAborted();
    try { return await acquire({signal}); }
    catch (error) {
      signal?.throwIfAborted();
      if (error?.code !== 'rate_limited' || now() >= deadline) throw error;
      await sleep(Math.min(1000, deadline - now()), signal);
    }
  }
}

export function retryAfterSeconds(value, now = Date.now()) {
  if (typeof value !== 'string' || !value.trim()) return 5;
  const raw=value.trim();
  if (/^\d+$/.test(raw)) return Number(raw);
  const date=Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0,Math.ceil((date-now)/1000)) : 5;
}
