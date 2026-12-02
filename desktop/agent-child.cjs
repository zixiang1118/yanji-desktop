// Isolated from the privileged Electron main process. All file I/O and all
// provider traffic go through the main process, including approval decisions.
const { randomUUID } = require('node:crypto');
const port = process.parentPort;
const pending = new Map();
const controller = new AbortController();
function callHost(kind, data) {
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    pending.set(id, {resolve, reject});
    port.postMessage({kind, id, data});
  });
}
port.on('message', async ({data: message}) => {
  if (message.kind === 'reply') {
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    if (message.error) call.reject(Object.assign(new Error(message.error),{code:message.code}));
    else call.resolve(message.value);
    return;
  }
  if (message.kind === 'cancel') { controller.abort(); return; }
  if (message.kind !== 'start') return;
  try {
    const { runAgentTurn } = await import('./agent.mjs');
    const value = await runAgentTurn({
      ...message.data, signal:controller.signal,
      requestModel: ({messages, tools}) => callHost('model', {messages, tools}),
      executeTool: (name, args, meta = {}) => callHost('tool', {name, args, callId:meta.callId}),
      onEvent: event => port.postMessage({kind:'event', data:event})
    });
    port.postMessage({kind:'done', value});
  } catch (error) {
    port.postMessage({kind:'error', error:String(error?.message || error).slice(0,1500)});
  }
});
