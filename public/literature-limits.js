const standard = Object.freeze({ perProvider:5, total:5, responseBytes:160000 });
const thesis = Object.freeze({ perProvider:15, total:30, responseBytes:1024 * 1024 });

export function literatureLimits(scope) {
  return scope === 'thesis' ? thesis : standard;
}
