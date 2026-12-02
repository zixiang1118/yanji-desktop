const { spawn } = require('node:child_process');
const { connect } = require('node:net');
const path = require('node:path');

let starting = false;

function option(argv, name) {
  const prefix = `--${name}=`;
  return argv.find(arg => arg.startsWith(prefix))?.slice(prefix.length) || '';
}

function bridgeListening() {
  return new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port: 18423 });
    const finish = listening => {
      socket.destroy();
      resolve(listening);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(150, () => finish(false));
  });
}

async function startConfiguredModelBridge(argv) {
  const script = option(argv, 'yanji-model-bridge');
  const node = option(argv, 'yanji-model-bridge-node');
  if (starting || !path.isAbsolute(script) || path.extname(script).toLowerCase() !== '.mjs' ||
      !path.isAbsolute(node) || path.basename(node).toLowerCase() !== 'node.exe') return;

  starting = true;
  const release = () => { starting = false; };
  try {
    if (await bridgeListening()) {
      release();
      return;
    }
    // Let the app open while the existing local bridge starts independently.
    const bridge = spawn(node, [script], {
      cwd: path.dirname(script), detached: true, stdio: 'ignore', windowsHide: true,
    });
    bridge.once('error', release);
    bridge.once('exit', release);
    bridge.unref();
  } catch (error) {
    release();
    console.warn('Local model bridge startup failed:', error.message);
  }
}

module.exports = { startConfiguredModelBridge };
