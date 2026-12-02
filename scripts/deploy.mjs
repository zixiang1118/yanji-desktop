import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = JSON.parse(await readFile(new URL('../wrangler.json', import.meta.url), 'utf8'));
const database = config.d1_databases?.find(binding => binding.binding === 'DB');
if (!database || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(database.database_id || '')
    || database.database_id === '00000000-0000-0000-0000-000000000000') {
  console.error('尚未配置线上 D1 数据库。请先执行 npm run login、npm run db:create、npm run db:migrate，再执行 npm run deploy。');
  process.exit(1);
}
const result = spawnSync(process.execPath, [
  fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url)),
  'deploy', ...process.argv.slice(2),
], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
