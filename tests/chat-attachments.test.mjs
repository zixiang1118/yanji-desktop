import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {storeChatAttachments,readChatAttachment,deleteChatAttachments,safeAttachmentConversion} from '../public/chat-attachments.js';
import {buildChatAttachmentContext} from '../public/chat-attachment-context.js';

const flash = {baseUrl:'https://api.deepseek.com',model:'deepseek-flash'};
const custom = {baseUrl:'https://fixture.invalid/v1',model:'fixture'};
const user = (text, attachments=[]) => ({role:'user',text,attachments});
const document = (name,text,extra={}) => ({id:crypto.randomUUID(),name,type:'txt',size:text.length,text,warnings:[],...extra});
const unexpected = async () => { throw Error('unexpected extra model call'); };

test('conversion provenance survives transcript persistence without retaining arbitrary service metadata',async()=>{
  const conversion={engine:'markitdown',format:'markdown',ocr:false,pageMapping:false,engineVersion:'0.1.5',sourceRevision:'abc123',slideCount:3,
    apiKey:'private-service-key',endpoint:'https://private.invalid',markdown:'do not duplicate the body'};
  const expected={engine:'markitdown',format:'markdown',ocr:false,pageMapping:false,engineVersion:'0.1.5',sourceRevision:'abc123',slideCount:3};
  const [ref]=await storeChatAttachments([document('组会.pptx','# 研究进展\n\n## 幻灯片 1',{type:'pptx',conversion})]);
  assert.deepEqual(ref.conversion,expected);
  conversion.slideCount=9;
  const loaded=await readChatAttachment(JSON.parse(JSON.stringify(ref)));
  assert.deepEqual(loaded.conversion,expected);
  assert.equal(loaded.type,'pptx');
  assert.match(loaded.text,/幻灯片 1/);
  assert.doesNotMatch(JSON.stringify(ref),/private-service-key|private.invalid|do not duplicate/);
  const tampered=await readChatAttachment({...ref,conversion:{...expected,ocr:true}});
  assert.equal(tampered.conversion,undefined);
  await deleteChatAttachments([ref.storageId]);
});

test('unrecognized conversion formats cannot label plain text as MarkItDown markdown',()=>{
  const valid={engine:'markitdown',format:'markdown',ocr:false,pageMapping:false};
  for(const value of [null,[],{},'markitdown',{...valid,engine:'other'},{...valid,format:'html'},{...valid,ocr:true},{...valid,pageMapping:'false'}]) {
    assert.equal(safeAttachmentConversion(value),undefined);
  }
  assert.deepEqual(safeAttachmentConversion({...valid,engineVersion:'<img onerror=x>',sourceRevision:'x'.repeat(81),slideCount:-1}),valid);
  assert.deepEqual(safeAttachmentConversion({...valid,slideCount:1.5}),valid);
});

test('complete source and extracted text survive a JSON transcript round-trip without embedding either in the transcript',async()=>{
  const bytes = Uint8Array.from([37,80,68,70,0,255]);
  const raw = document('长文.pdf','x'.repeat(68000)+'末页标记',{type:'pdf',file:new Blob([bytes]),coverage:{totalPages:130}});
  const [item] = await storeChatAttachments([raw]);
  assert.equal(item.characters,68004);
  assert.ok(JSON.stringify(item).length<500);
  const loaded = await readChatAttachment(JSON.parse(JSON.stringify(item)));
  assert.equal(loaded.text,raw.text);
  assert.deepEqual(new Uint8Array(await loaded.file.arrayBuffer()),bytes);
  assert.equal(loaded.coverage.totalPages,130);
  const [copy] = await storeChatAttachments([loaded]);
  assert.notEqual(copy.storageId,item.storageId);
  await deleteChatAttachments([item.storageId]);
  await assert.rejects(readChatAttachment(item),/重新添加/);
  assert.equal((await readChatAttachment(copy)).text,raw.text);
  assert.equal((await readChatAttachment(raw)).text,raw.text);
});

test('a 140-page extract fits in one official DeepSeek request; exact later pages remain accessible',async()=>{
  const text = Array.from({length:140},(_,i) => '[第 '+(i+1)+' 页]\n' + String(i+1).padStart(3,'0')+' page text '+ 'a'.repeat(880)).join('\n');
  const [stored] = await storeChatAttachments([document('ReAct.pdf',text,{pages:140,type:'pdf'})]);
  const history = [user('读一下附件',[stored])];
  const full = await buildChatAttachmentContext(history,'帮我总结全文',{model:flash,summarize:unexpected});
  assert.ok(full.includes(text));
  for(const question of ['请解释最后一页','第 140 页写了什么？','Read page 140 of ReAct.pdf']){
    const follow = await buildChatAttachmentContext([...history,user(question)],question,{model:custom,summarize:unexpected});
    assert.match(follow,/140 page text/);assert.doesNotMatch(follow,/001 page text/);
  }
});

test('a topical query can retrieve a passage beyond the old cutoff without any paid preparatory call',async()=>{
  const text=('Background details are discussed here. '.repeat(3000))+'\n[第 122 页]\nThe CALIBRATION_ZETA identifier is assigned to B47.';
  const file=document('report.pdf',text,{pages:122,type:'pdf'});
  const context=await buildChatAttachmentContext([user('CALIBRATION_ZETA 值是多少？',[file])],'CALIBRATION_ZETA 值是多少？',{model:custom,summarize:unexpected});
  assert.match(context,/B47/);assert.match(context,/第 122 页/);assert.ok(context.length<15000);
});

test('a named long Word document exposes its final paragraph on send, retry and reference-only follow-up',async()=>{
  const original = document('实验记录.docx','首份批次 '+'实验记录的中段内容。'.repeat(40000)+'\n\n完成复核，末段校验码 ZK-77。');
  const [stored] = await storeChatAttachments([original]);
  assert.ok(original.text.length>320_000);
  const question='读取实验记录.docx，最后一段的校验码是什么？';
  const turn=user(question,[stored]), past=[turn,{role:'assistant',text:'',status:'error'}];
  for (const [messages,q] of [[[turn],question],[past,question],[[...past,user('最后一段说了什么？')],'最后一段说了什么？']]) {
    const context=await buildChatAttachmentContext(messages,q,{model:flash,summarize:unexpected});
    assert.match(context,/ZK-77/);
    assert.doesNotMatch(context,/首份批次/);
    assert.ok(context.length<11_000);
  }
});

test('oversize full-document requests read every section, including the tail, using bounded calls; cancellation stops the next call',async()=>{
  const text = 'BEGIN_MARK'+ '鱼'.repeat(45000) + 'MID_MARK' + '米'.repeat(50000) + 'END_MARK';
  const items = [user('总结整篇',[document('笔记.docx',text)])];
  const calls=[];
  const notes = await buildChatAttachmentContext(items,'总结整篇',{model:custom,apiKey:'fixture',summarize:async input=>{
    assert.equal(input.thinking,undefined);
    calls.push(input.messages.at(-1).content);return '第'+ calls.length +'份笔记';
  }});
  assert.ok(calls.length>2);
  assert.ok(calls.every(call=>call.length<25000));
  const content = calls.join('');
  for(const marker of ['BEGIN_MARK','MID_MARK','END_MARK'])assert.ok(content.includes(marker));
  assert.equal(content.match(/鱼/g).length,45000);
  assert.equal(content.match(/米/g).length,50000);
  assert.match(notes,/分段笔记/);
  const stop=new AbortController();let count=0;
  await assert.rejects(buildChatAttachmentContext(items,'总结整篇',{model:custom,apiKey:'fixture',signal:stop.signal,
    summarize:async()=>{count++;stop.abort();return 'partial';}}),{name:'AbortError'});
  assert.equal(count,1);
});

test('new, named, comparative and unrelated turns select their own attachments',async()=>{
  const big=document('early.docx','private old content '.repeat(5000)+'old-tail');
  const small=document('newest.txt','new brief');
  const history=[user('分析',[big]),{role:'assistant',text:'first result'},user('请分析',[small])];
  const run=(messages,question)=>buildChatAttachmentContext(messages,question,{model:flash,summarize:unexpected});
  assert.doesNotMatch(await run(history,'请分析'),/old-tail/);
  assert.match(await run([...history,user('请阅读 early.docx')],'请阅读 early.docx'),/old-tail/);
  assert.doesNotMatch(await run([...history,user('请阅读 early.docx')],'请阅读 early.docx'),/new brief/);
  const continued=[...history,user('请阅读 early.docx'),{role:'assistant',text:'已阅读。'},user('这份文件的结尾呢？')];
  assert.match(await run(continued,'这份文件的结尾呢？'),/old-tail/);
  assert.match(await run(history,'对比这两份材料'),/old-tail/);
  assert.equal(await run([...history,user('你是什么模型？')],'你是什么模型？'),'');
});

test('scan-only uploads retain the original and describe the lack of OCR; an old truncated import stays labeled',async()=>{
  const [scan]=await storeChatAttachments([document('旧扫描.pdf','',{file:new Blob(['%PDF']),type:'pdf',pages:2})]);
  assert.equal((await readChatAttachment(scan)).file.size,4);
  assert.match(await buildChatAttachmentContext([user('请读',[scan])],'请读',{model:flash}),/未执行 OCR/);
  await assert.rejects(buildChatAttachmentContext([user('根据附件写20页综述',[scan])],'根据附件写20页综述',{model:flash,requireText:true,summarize:unexpected}),/没有可提取的正文/);
  const old = document('old.pdf','retained',{warnings:['提取文字超过 60000 字符，已截断']});
  assert.match(await buildChatAttachmentContext([user('请读',[old])],'请读',{model:flash}),/历史附件仅保存了部分文字/);
});

test('review writing can reserve a smaller evidence window while reading every selected file',async()=>{
  const items=[document('第一篇.pdf','FIRST_SOURCE\n'+'鱼'.repeat(26000)+'\nFIRST_END'),document('第二篇.pdf','SECOND_SOURCE\n'+'米'.repeat(26000)+'\nSECOND_END')];
  const calls=[];
  const result=await buildChatAttachmentContext([user('依据每篇文献写20-30页综述',items)],'依据每篇文献写20-30页综述',{
    model:flash,apiKey:'synthetic',contextBudget:24000,summarize:async input=>{
      calls.push(input);return '文献与页码证据笔记 '+calls.length;
    }
  });
  assert.ok(calls.length>=3);
  assert.ok(calls.every(input=>input.messages.at(-1).content.length<25000&&input.maxContinuations===2));
  const sources=calls.map(input=>input.messages.at(-1).content).join('');
  assert.equal((sources.match(/鱼/g)||[]).length,26000);
  assert.equal((sources.match(/米/g)||[]).length,26000);
  for(const marker of ['FIRST_SOURCE','FIRST_END','SECOND_SOURCE','SECOND_END'])assert.ok(sources.includes(marker));
  assert.match(result,/分段笔记/);
  assert.ok(result.length<24000);
});

test('a full-review follow-up reads all earlier upload batches and still respects an explicitly named file',async()=>{
  const first=document('first.pdf','FIRST_BEGIN\n'+'甲'.repeat(5200)+'\nFIRST_END');
  const second=document('second.pdf','SECOND_BEGIN\n'+'乙'.repeat(5300)+'\nSECOND_END');
  const question='根据以上文献帮我写20–30页综述';
  const history=[user('第一篇',[first]),{role:'assistant',text:'已收到'},user('第二篇',[second]),{role:'assistant',text:'已收到'},user(question)];
  const calls=[];
  const run=question=>buildChatAttachmentContext([...history.slice(0,-1),user(question)],question,{
    model:custom,apiKey:'fixture',contextBudget:4000,fullReading:true,requireText:true,
    summarize:async input=>{calls.push(input.messages.at(-1).content);return '文件证据笔记';}
  });
  await run(question);
  const full=calls.join('');
  for(const marker of ['FIRST_BEGIN','FIRST_END','SECOND_BEGIN','SECOND_END'])assert.ok(full.includes(marker));
  assert.equal((full.match(/甲/g)||[]).length,5200);
  assert.equal((full.match(/乙/g)||[]).length,5300);
  assert.ok(calls.every(text=>text.length<4300));
  calls.length=0;
  await run('根据以上文献中的 first.pdf 帮我写20页综述');
  assert.match(calls.join(''),/FIRST_END/);
  assert.doesNotMatch(calls.join(''),/SECOND_BEGIN|SECOND_END|乙/);
});

test('unknown-provider reading retries an empty reasoning cutoff once with a bounded larger budget',async()=>{
  const question='根据参考文献写20页综述',history=[user(question,[document('long.pdf','甲'.repeat(6200))])];
  const calls=[];
  const result=await buildChatAttachmentContext(history,question,{model:custom,apiKey:'fixture',contextBudget:4000,fullReading:true,
    summarize:async input=>{
      calls.push(input);
      if(calls.length===1)throw Object.assign(Error('reasoning only'),{name:'ModelTruncatedError',partialText:''});
      return '已阅读本段证据。';
    }
  });
  assert.deepEqual(calls.map(input=>input.maxOutputTokens),[1600,8192,1600]);
  assert.equal(calls[0].messages.at(-1).content,calls[1].messages.at(-1).content);
  assert.ok(calls.every(input=>input.maxContinuations===2&&input.thinking===undefined));
  assert.match(result,/分段笔记/);
  for(const variant of ['empty','partial-error','streamed','network','cancelled','official']){
    const controller=new AbortController(),budgets=[];
    await assert.rejects(buildChatAttachmentContext(history,question,{model:variant==='official'?flash:custom,apiKey:'fixture',contextBudget:4000,fullReading:true,signal:controller.signal,
      summarize:async input=>{
        budgets.push(input.maxOutputTokens);
        if(variant==='streamed')input.onText('已生成正文');
        if(variant==='cancelled')controller.abort();
        throw Object.assign(Error('synthetic failure'),{name:variant==='network'?'Error':'ModelTruncatedError',partialText:variant==='partial-error'?'已生成正文':''});
      }
    }));
    assert.deepEqual(budgets,variant==='empty'?[1600,8192]:[1600],variant);
  }
});
