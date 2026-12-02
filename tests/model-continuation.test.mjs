import assert from 'node:assert/strict';
import test from 'node:test';
import { requestChat } from '../public/model-client.js';
import { estimateMessagesTokens } from '../public/context-meter.js';

const options = {
  baseUrl: 'https://example.invalid/v1', apiKey: 'synthetic-secret-key', model: 'synthetic',
  messages: [{ role: 'system', content: 'Use provided references.' }, { role: 'user', content: 'Write the review.' }]
};
const response = (content, finish_reason = 'stop') => Response.json({ choices: [{ message: { content }, finish_reason }] });
const sse = frames => new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });

async function mocked(respond, run) {
  const original = globalThis.fetch, bodies = [];
  globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); return respond(bodies.length, init); };
  try { await run(bodies); } finally { globalThis.fetch = original; }
}

test('structured consumers still fail on truncation without another request', async () => {
  await mocked(() => response('{"partial":', 'length'), async bodies => {
    await assert.rejects(requestChat(options), error => error.name === 'ModelTruncatedError' && error.partialText === '{"partial":');
    assert.equal(bodies.length, 1);
  });
});

test('opt-in prose continuation preserves original context, controls and accumulated callbacks', async () => {
  const seen = [], meta = [], continuations = [];
  await mocked(count => response(count === 1 ? 'A sentence split in the mid' : 'dle.\n\nSecond paragraph.', count === 1 ? 'length' : 'stop'), async bodies => {
    const text = await requestChat({ ...options, maxContinuations: 2, maxOutputTokens: 4096, thinking: 'disabled', onText: value => seen.push(value), onMeta: value => meta.push(value), onContinuation: value => continuations.push(value) });
    assert.equal(text, 'A sentence split in the middle.\n\nSecond paragraph.');
    assert.equal(seen.at(-1), text);
    assert.ok(seen.every((value, index) => !index || value.startsWith(seen[index - 1])));
    assert.deepEqual(bodies[1].messages.slice(0, 2), options.messages);
    assert.equal(bodies[1].messages[2].content, 'A sentence split in the mid');
    assert.equal(bodies[1].messages[2].role, 'assistant');
    assert.match(bodies[1].messages[3].content, /不要重新开始/);
    assert.ok(bodies.every(body => body.max_tokens === 4096 && body.thinking.type === 'disabled'));
    assert.deepEqual(meta.map(item => item.finishReason), ['length', 'stop']);
    assert.deepEqual(continuations, [{ continuation: 1, maxContinuations: 2, partialText: 'A sentence split in the mid' }]);
    assert.equal(options.messages.length, 2);
  });
});

test('streamed repeated suffixes are removed without callback regression', async () => {
  const repeated = 'This is a sufficiently long repeated paragraph at the boundary.';
  const seen = [];
  await mocked(count => count === 1 ? response(`First paragraph.\n${repeated}`, 'max_tokens') : sse([
    { choices: [{ delta: { content: repeated.slice(0, 10) } }] },
    { choices: [{ delta: { content: repeated.slice(10, 34) } }] },
    { choices: [{ delta: { content: repeated.slice(34) + '\nNew content.' }, finish_reason: 'stop' }] }
  ]), async bodies => {
    const text = await requestChat({ ...options, maxContinuations: 2, onText: value => seen.push(value) });
    assert.equal(text, `First paragraph.\n${repeated}\nNew content.`);
    assert.ok(seen.every((value, index) => !index || value.startsWith(seen[index - 1])));
    assert.equal(bodies.length, 2);
  });
});

test('short matching words at a sentence boundary are retained', async () => {
  await mocked(count => response(count === 1 ? 'I said: go ' : 'go now.', count === 1 ? 'length' : 'stop'), async () => {
    assert.equal(await requestChat({ ...options, maxContinuations: 1 }), 'I said: go go now.');
  });
});

test('continuation has a strict request limit and returns all safe partial text on exhaustion', async () => {
  await mocked(count => response(`Part ${count}. `, 'length'), async bodies => {
    await assert.rejects(requestChat({ ...options, maxContinuations: 2 }), error => {
      assert.equal(error.name, 'ModelTruncatedError');
      assert.equal(error.partialText, 'Part 1. Part 2. Part 3. ');
      assert.equal(error.continuations, 2);
      assert.match(error.message, /已保留/);
      return true;
    });
    assert.equal(bodies.length, 3);
    assert.equal(bodies[2].messages.at(-2).content, 'Part 1. Part 2. ');
  });
});

test('reasoning-only exhaustion stops immediately without exposing or continuing reasoning', async () => {
  await mocked(() => sse([
    { choices: [{ delta: { reasoning_content: 'PRIVATE INTERNAL REASONING' } }] },
    { choices: [{ delta: {}, finish_reason: 'length' }] }
  ]), async bodies => {
    const seen = [];
    await assert.rejects(requestChat({ ...options, maxContinuations: 3, onText: text => seen.push(text) }), error => {
      assert.equal(error.name, 'ModelTruncatedError');
      assert.equal(error.partialText, '');
      assert.ok(!JSON.stringify(error).includes('PRIVATE'));
      return true;
    });
    assert.equal(bodies.length, 1);
    assert.deepEqual(seen, []);
  });
});

test('a repeated answer stops rather than looping or declaring completion', async () => {
  const content = 'This is a long paragraph which the model repeats instead of continuing.';
  for (const finish of ['stop', 'length']) {
    await mocked(count => response(content, count === 1 ? 'length' : finish), async bodies => {
      await assert.rejects(requestChat({ ...options, maxContinuations: 3 }), error => {
        assert.ok(['ModelContinuationStalledError', 'ModelTruncatedError'].includes(error.name));
        assert.equal(error.partialText, content);
        return true;
      });
      assert.equal(bodies.length, 2);
    });
  }
});

test('network errors during continuation retain previous and streamed text without retries', async () => {
  await mocked(count => {
    if (count === 1) return response('Saved first segment. ', 'length');
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"More saved text."}}]}\n\n')); },
      pull(controller) { controller.error(new Error('synthetic network interruption')); }
    }), { headers: { 'content-type': 'text/event-stream' } });
  }, async bodies => {
    await assert.rejects(requestChat({ ...options, maxContinuations: 3 }), error => {
      assert.match(error.message, /传输中断/);
      assert.equal(error.partialText, 'Saved first segment. More saved text.');
      return true;
    });
    assert.equal(bodies.length, 2);
  });
});

test('cancellation before or between requests does not start another request and keeps progress', async () => {
  await mocked(() => response('Saved segment.', 'length'), async bodies => {
    const preCancelled = new AbortController(); preCancelled.abort();
    await assert.rejects(requestChat({ ...options, maxContinuations: 3, signal: preCancelled.signal }), { name: 'AbortError' });
    assert.equal(bodies.length, 0);
    const controller = new AbortController();
    await assert.rejects(requestChat({ ...options, maxContinuations: 3, signal: controller.signal, onContinuation: () => controller.abort() }), error => {
      assert.equal(error.name, 'AbortError');
      assert.equal(error.partialText, 'Saved segment.');
      return true;
    });
    assert.equal(bodies.length, 1);
  });
});

test('content filtering is never retried and echoed credentials stay redacted in continuation context', async () => {
  await mocked(count => response(count === 1 ? `Text ${options.apiKey}. ` : 'Filtered partial', count === 1 ? 'length' : 'content_filter'), async bodies => {
    await assert.rejects(requestChat({ ...options, maxContinuations: 3 }), error => {
      assert.equal(error.name, 'ModelContentFilterError');
      assert.equal(error.partialText, 'Text [密钥已隐藏]. Filtered partial');
      assert.ok(!JSON.stringify(error).includes(options.apiKey));
      return true;
    });
    assert.equal(bodies.length, 2);
    assert.ok(!JSON.stringify(bodies[1]).includes(options.apiKey));
  });
});

test('continuation validation happens before any network request', async () => {
  await mocked(() => response('unused'), async bodies => {
    for (const maxContinuations of [-1, 9, 1.5, '2']) await assert.rejects(requestChat({ ...options, maxContinuations }), /自动续写次数/);
    await assert.rejects(requestChat({ ...options, maxContinuations: 1, onContinuation: true }), /续写回调/);
    await assert.rejects(requestChat({ ...options, maxContinuations: 1, onText: true }), /文本更新/);
    assert.equal(bodies.length, 0);
  });
});

test('automatic mode continues beyond eight cutoffs until the provider finishes and reports each real request',async()=>{
  const events=[],seen=[];
  await mocked(count=>{
    assert.equal(events.at(-1),'ready '+(count-1));
    return response('独立分段 '+count+'；',count<12?'length':'stop');
  },async bodies=>{
    const text=await requestChat({...options,maxContinuations:'auto',onText:value=>seen.push(value),onRequest:async payload=>{
      await Promise.resolve();events.push('ready '+payload.continuation);
      assert.equal(payload.automaticContinuation,true);
      assert.equal('apiKey' in payload,false);
    }});
    assert.equal(bodies.length,12);
    assert.equal(events.length,12);
    assert.equal(text,Array.from({length:12},(_,i)=>'独立分段 '+(i+1)+'；').join(''));
    assert.ok(seen.every((value,i)=>!i||value.startsWith(seen[i-1])));
    assert.ok(bodies.every(body=>!('maxContinuations'in body)&&!('contextWindowTokens'in body)&&!('onRequest'in body)));
  });
});

test('automatic requests preserve the original task and evidence while sending only a rolling generated tail',async()=>{
  const original=[...options.messages,{role:'user',content:'SOURCE_FULL_EVIDENCE '+ '资料'.repeat(300)}],parts=[];
  await mocked(count=>{
    const part='\n## Section '+count+'\n'+('第'+count+'段已有正文。').repeat(250)+'\nTAIL_'+count;
    parts.push(part);return response(part,count<6?'length':'stop');
  },async bodies=>{
    const text=await requestChat({...options,messages:original,maxContinuations:'auto',continuationTailChars:1024});
    assert.equal(text,parts.join(''));
    for(let index=1;index<bodies.length;index++){
      assert.deepEqual(bodies[index].messages.slice(0,original.length),original);
      assert.equal(bodies[index].messages.at(-2).content,parts.slice(0,index).join('').slice(-1024));
      assert.match(bodies[index].messages.at(-1).content,/completedCharacters/);
    }
    assert.match(bodies.at(-1).messages.at(-1).content,/Section 1/);
  });
});

test('a known model window bounds each continuation without truncating the original source or saved output',async()=>{
  const parts=[];
  await mocked(count=>{const part='\n第'+count+'段：'+'甲'.repeat(3000);parts.push(part);return response(part,count<4?'length':'stop');},async bodies=>{
    const result=await requestChat({...options,maxContinuations:'auto',contextWindowTokens:4096,maxOutputTokens:128});
    assert.equal(result,parts.join(''));
    assert.ok(result.length>12000);
    for(const body of bodies){
      assert.deepEqual(body.messages.slice(0,options.messages.length),options.messages);
      assert.ok(estimateMessagesTokens(body.messages)+128<=4096);
    }
    assert.ok(bodies.at(-1).messages.at(-2).content.length<4000);
  });
});

test('an oversized original request is reported honestly before network access and does not silently discard evidence',async()=>{
  const payloads=[];
  await mocked(()=>response('must not be used'),async bodies=>{
    const messages=[{role:'user',content:'原始证据'.repeat(1000)}];
    await assert.rejects(requestChat({...options,messages,maxContinuations:'auto',contextWindowTokens:1024,onRequest:payload=>payloads.push(payload)}),error=>{
      assert.equal(error.name,'ModelContextWindowError');assert.match(error.message,/预估/);return true;
    });
    assert.equal(bodies.length,0);assert.deepEqual(payloads[0].messages,messages);
  });
});

test('automatic mode detects a cycle to an earlier paragraph instead of creating an endless request loop',async()=>{
  const a='这是第一段独立正文，包含足够多的具体内容以验证跨段循环检测。';
  const b='这是第二段独立正文，包含不同的材料与信息并且不能丢失。';
  await mocked(count=>response(count===2?b:a,'length'),async bodies=>{
    const seen=[];
    await assert.rejects(requestChat({...options,maxContinuations:'auto',onText:text=>seen.push(text)}),error=>{
      assert.equal(error.name,'ModelTruncatedError');assert.equal(error.partialText,a+b);return true;
    });
    assert.equal(bodies.length,3);
    assert.ok(seen.every((value,index)=>!index||value.startsWith(seen[index-1])));
  });
});

test('automatic mode stops on authentication failures and cancellation while preserving completed text',async()=>{
  await mocked(count=>count===1?response('第一段已保存。','length'):Response.json({error:{message:'bad credential'}},{status:401}),async bodies=>{
    await assert.rejects(requestChat({...options,maxContinuations:'auto'}),error=>error.partialText==='第一段已保存。'&&/401/.test(error.message));
    assert.equal(bodies.length,2);
  });
  await mocked(()=>response('取消前的正文。','length'),async bodies=>{
    const controller=new AbortController();
    await assert.rejects(requestChat({...options,maxContinuations:'auto',signal:controller.signal,onContinuation:()=>controller.abort()}),error=>error.name==='AbortError'&&error.partialText==='取消前的正文。');
    assert.equal(bodies.length,1);
  });
});

test('single-request calls use the same asynchronous request observer and validate it before network access',async()=>{
  let ready=false;
  await mocked(()=>{assert.equal(ready,true);return response('完整正文');},async bodies=>{
    await assert.rejects(requestChat({...options,onRequest:true}),/onRequest/);
    assert.equal(bodies.length,0);
    assert.equal(await requestChat({...options,onRequest:async payload=>{assert.equal(payload.continuation,0);assert.equal(payload.automaticContinuation,false);await Promise.resolve();ready=true;}}),'完整正文');
    assert.equal(bodies.length,1);
  });
});
