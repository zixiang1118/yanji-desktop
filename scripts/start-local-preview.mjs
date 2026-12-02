import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, resolve, join} from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const localConfig = join(root, 'wrangler.local.json');
const converter = resolve(root, '../../tools/yanji-document-converter');
const python = join(converter, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const service = join(converter, 'service.py');
const children = new Set();
let stopping = false;

async function converterReady() {
  try {
    const response = await fetch('http://127.0.0.1:8795/health', {signal:AbortSignal.timeout(1500)});
    const status = await response.json();
    return response.ok && (status.status === 'ok' || status.ok === true) && status.engine === 'markitdown';
  } catch { return false; }
}

function launch(command, args, cwd) {
  const child = spawn(command, args, {cwd, stdio:'inherit', windowsHide:true});
  children.add(child);
  child.once('error', error => { console.error('启动失败：' + error.message); stop(1); });
  child.once('exit', code => { children.delete(child); if (!stopping) stop(code || 0); });
  return child;
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {stdio:'ignore', windowsHide:true});
    else child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(code), 500);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

if (!(await converterReady())) {
  if (!existsSync(python) || !existsSync(service)) {
    console.error('未找到 MarkItDown 转换服务。请先按 README 安装 tools/yanji-document-converter。');
    process.exit(1);
  }
  launch(python, [service], converter);
  let ready = false;
  for (let attempt = 0; attempt < 60 && !stopping; attempt++) {
    if (await converterReady()) { ready = true; break; }
    await new Promise(resolveWait => setTimeout(resolveWait, 500));
  }
  if (!ready) { console.error('文档转换服务尚未启动，请检查 8795 端口及转换服务日志。'); stop(1); }
}
if (!stopping) {
  console.log('MarkItDown 已就绪。研迹预览：http://127.0.0.1:8794');
  const args = ['node_modules/wrangler/bin/wrangler.js', 'dev', '--local', '--ip', '127.0.0.1', '--port', '8794', '--persist-to', '.wrangler/state'];
  if (existsSync(localConfig)) args.push('--config', localConfig);
  launch(process.execPath, args, root);
}
