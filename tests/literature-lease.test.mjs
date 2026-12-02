import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import ts from 'typescript';

// Execute the actual adapter SQL against SQLite, with a small D1 API bridge.
const sql = new DatabaseSync(':memory:');
sql.exec(await fs.readFile(new URL('../drizzle/0000_literature_rate_limit.sql', import.meta.url), 'utf8'));
const db = {
  prepare(query) {
    return { query, args: [], bind(...args) { this.args = args; return this; },
      async first() { return sql.prepare(query).get(...this.args) || null; },
      async run() { return sql.prepare(query).run(...this.args); } };
  },
  async batch(statements) {
    sql.exec('BEGIN');
    try { const results = statements.map(statement => ({ results: sql.prepare(statement.query).all(...statement.args) })); sql.exec('COMMIT'); return results; }
    catch (error) { sql.exec('ROLLBACK'); throw error; }
  },
};
let now = 1_000_000;
const source = await fs.readFile(new URL('../server/arxiv-lease.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source.replace("import { env } from 'cloudflare:workers';", ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText.replace(/export /g, '');
const create = new Function('env', 'Date', js + '\nreturn {acquireLiteratureLease,acquireArxivLease};');
const { acquireLiteratureLease: acquire } = create({ DB: db }, { now: () => now });
const row = provider => sql.prepare('SELECT * FROM literature_provider_lease WHERE id = ?').get(provider);

const settled = await Promise.allSettled([acquire('pubmed'), acquire('pubmed')]);
assert.equal(settled.filter(value => value.status === 'fulfilled').length, 1);
assert.equal(settled.find(value => value.status === 'rejected').reason.status, 429);
const releasePubmed = settled.find(value => value.status === 'fulfilled').value;
const releaseCrossref = await acquire('crossref');
const releaseArxiv = await acquire('arxiv');
assert.equal(row('pubmed').lease_until, now + 45_000);
assert.notEqual(row('pubmed').token, row('crossref').token);
await assert.rejects(acquire('unknown'), error => error.status === 400);

now += 2300;
await Promise.all([releasePubmed(), releaseCrossref(), releaseArxiv()]);
assert.equal(row('pubmed').next_start_at, now + 400);
assert.equal(row('crossref').next_start_at, now + 1100);
assert.equal(row('arxiv').next_start_at, now + 3100);
await assert.rejects(acquire('pubmed'), error => error.status === 429);
now += 401;
const staleRelease = await acquire('pubmed');
await assert.rejects(acquire('crossref'), error => error.status === 429);
now += 45_001;
const ownerRelease = await acquire('pubmed'), ownerToken = row('pubmed').token;
await staleRelease();
assert.equal(row('pubmed').token, ownerToken, 'expired owners cannot release a newer request');
await ownerRelease();
assert.equal(row('pubmed').token, null);
const controller = new AbortController(); controller.abort();
await assert.rejects(acquire('crossref', { signal: controller.signal }), error => error.name === 'AbortError');
const missing = create({}, { now: () => now });
await assert.rejects(missing.acquireLiteratureLease('pubmed'), error => error.status === 503);
sql.close();
console.log('PASS provider leases: atomic exclusion, independent sources, cooldown, token ownership, expiration, cancellation, missing DB.');
