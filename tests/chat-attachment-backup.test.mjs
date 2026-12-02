import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {backupFileIndex, safeImportedAttachments, storeRestoredAttachments, workspaceBackupBlob} from '../public/chat-attachment-backup.js';
import {storeChatAttachments, readChatAttachment} from '../public/chat-attachments.js';

test('workspace backup restores full original bytes and text under fresh private references', async () => {
  const bytes = Uint8Array.from({length:786433}, (_, i) => i % 251);
  const body = '研究材料。'.repeat(45000) + 'END';
  const [ref] = await storeChatAttachments([{id:'x',name:'实验记录.docx',type:'docx',size:bytes.length,
    warnings:[],text:body,file:new Blob([bytes])}]);
  const chat = {messages:[{role:'user',attachments:[ref]}]};
  const backup = JSON.parse(await (await workspaceBackupBlob({version:1,chats:[chat]})).text());
  assert.equal(backup.format,'yanji-workspace-attachments-v1');
  const attachments = safeImportedAttachments(backup.chats[0].messages[0].attachments, backupFileIndex(backup));
  assert.equal(attachments[0].text,body);
  const restored = [{messages:[{role:'user',attachments}]}];
  await storeRestoredAttachments(restored);
  const saved = restored[0].messages[0].attachments[0];
  assert.notEqual(saved.storageId,ref.storageId);
  assert.equal(saved.text,undefined);
  const loaded = await readChatAttachment(saved);
  assert.deepEqual(new Uint8Array(await loaded.file.arrayBuffer()),bytes);
  assert.equal(loaded.text,body);
  assert.throws(()=>safeImportedAttachments([ref],new Map()), /缺少附件正文/);
});

test('old inline text backups retain every attachment and expose their original truncation warning',async()=>{
  const legacy = Array.from({length:7}, (_,i)=>({name:'附件'+i,text:'a'.repeat(61000),warnings:['旧版已截断']}));
  const items = safeImportedAttachments(legacy, new Map());
  const chats = [{messages:[{role:'user',attachments:items}]}];
  await storeRestoredAttachments(chats);
  assert.equal(chats[0].messages[0].attachments.length,7);
  const document=await readChatAttachment(chats[0].messages[0].attachments[6]);
  assert.equal(document.text, legacy[6].text);
  assert.deepEqual(document.warnings,['旧版已截断']);
  assert.equal(document.file,undefined);
});

test('Markdown extraction provenance survives backup restoration while unknown fields are stripped',async()=>{
  const conversion={engine:'markitdown',format:'markdown',ocr:false,pageMapping:false,slideCount:4,engineVersion:'0.1.5'};
  const text='# 四张幻灯片\n\n| 项目 | 结果 |\n| --- | --- |\n| A | 10 |';
  const file=new Blob(['pptx-original']);
  const [ref]=await storeChatAttachments([{name:'演示.pptx',type:'pptx',size:file.size,text,file,warnings:[],conversion}]);
  const dirty={...ref,conversion:{...conversion,apiKey:'secret',url:'https://private.invalid'}};
  const backup=JSON.parse(await(await workspaceBackupBlob({version:1,chats:[{messages:[{role:'user',attachments:[dirty]}]}]})).text());
  assert.deepEqual(backup.chats[0].messages[0].attachments[0].conversion,conversion);
  backup.chats[0].messages[0].attachments[0].conversion.arbitraryHtml='<script>bad()</script>';
  const attachments=safeImportedAttachments(backup.chats[0].messages[0].attachments,backupFileIndex(backup));
  assert.deepEqual(attachments[0].conversion,conversion);
  const restored=[{messages:[{role:'user',attachments}]}];
  await storeRestoredAttachments(restored);
  const loaded=await readChatAttachment(restored[0].messages[0].attachments[0]);
  assert.deepEqual(loaded.conversion,conversion);
  assert.equal(loaded.text,text);
  assert.equal(await loaded.file.text(),'pptx-original');
  assert.equal(loaded.type,'pptx');
  const [invalid]=safeImportedAttachments([{name:'legacy.txt',text:'plain',conversion:{...conversion,format:'text'}}],new Map());
  assert.equal(invalid.conversion,undefined);
});
