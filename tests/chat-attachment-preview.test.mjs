import test from 'node:test';
import assert from 'node:assert/strict';
import {previewChatAttachment} from '../public/chat-attachment-preview.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

// Exercise the preview's actual click handlers without a browser or a model.
function previewSurface(t) {
  const nodes=new Map(),downloads=[],blobs=[];
  const element=()=>({textContent:'',scrollTop:0,value:'1',handlers:{},addEventListener(type,fn){this.handlers[type]=fn;}});
  const panel={isConnected:true,html:'',set innerHTML(value){this.html=value;},get innerHTML(){return this.html;},querySelector(selector){
    if(selector==='[data-download-attachment]'&&!this.html.includes('data-download-attachment'))return null;
    if(selector==='[data-download-extracted]'&&!this.html.includes('data-download-extracted'))return null;
    if(['input','[data-text-prev]','[data-text-next]'].includes(selector)&&!this.html.includes('data-text-prev'))return null;
    if(!nodes.has(selector))nodes.set(selector,element());
    return nodes.get(selector);
  }};
  const previous=globalThis.document;
  globalThis.document={querySelector:()=>panel,createElement(){return {click(){downloads.push({href:this.href,name:this.download});}};}};
  t.after(()=>{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;});
  t.mock.method(URL,'createObjectURL',blob=>{blobs.push(blob);return 'blob:fixture-'+blobs.length;});
  t.mock.method(globalThis,'setTimeout',()=>0);
  return {panel,nodes,downloads,blobs};
}

test('MarkItDown preview keeps markup inert, paginates exact text and downloads real Markdown',async t=>{
  const ui=previewSurface(t);
  const text='# 标题\n<script>window.bad=true</script>\n'+'中'.repeat(12000)+'结尾';
  const file=new Blob(['original pptx bytes']);
  const conversion={engine:'markitdown',format:'markdown',ocr:false,pageMapping:false,slideCount:2};
  await previewChatAttachment({name:'研究.pptx',type:'pptx',size:file.size},{modal(){},esc,read:async()=>({text,file,warnings:[],conversion})});
  assert.match(ui.panel.innerHTML,/MarkItDown · 未执行 OCR/);
  assert.doesNotMatch(ui.panel.innerHTML,/页码映射/);
  assert.match(ui.panel.innerHTML,/保留幻灯片序号 · 2 张幻灯片/);
  assert.match(ui.panel.innerHTML,/下载 Markdown/);
  assert.doesNotMatch(ui.panel.innerHTML,/<script>|window.bad/);
  assert.equal(ui.nodes.get('pre').textContent,text.slice(0,12000));
  ui.nodes.get('[data-text-next]').handlers.click();
  assert.equal(ui.nodes.get('pre').textContent,text.slice(12000));
  ui.nodes.get('[data-download-extracted]').handlers.click();
  assert.equal(ui.downloads[0].name,'研究.md');
  assert.equal(ui.blobs[0].type,'text/markdown;charset=utf-8');
  assert.equal(await ui.blobs[0].text(),text);
  ui.nodes.get('[data-download-attachment]').handlers.click();
  assert.equal(ui.downloads[1].name,'研究.pptx');
  assert.equal(await ui.blobs[1].text(),'original pptx bytes');
});

test('legacy and invalid provenance download plain text without a Markdown label',async t=>{
  const ui=previewSurface(t);
  const text='PDF 原文 <img src=x onerror=bad()>\n末行';
  await previewChatAttachment({name:'../旧文.pdf',type:'pdf'},{modal(){},esc,read:async()=>({text,warnings:['扫描页需要 OCR'],conversion:{engine:'other',format:'markdown',ocr:false,pageMapping:true}})});
  assert.match(ui.panel.innerHTML,/提取来源：浏览器原文提取/);
  assert.match(ui.panel.innerHTML,/下载文本/);
  assert.doesNotMatch(ui.panel.innerHTML,/下载 Markdown|MarkItDown|<img/);
  assert.equal(ui.nodes.get('pre').textContent,text);
  ui.nodes.get('[data-download-extracted]').handlers.click();
  assert.equal(ui.downloads[0].name,'..-旧文.txt');
  assert.equal(ui.blobs[0].type,'text/plain;charset=utf-8');
  assert.equal(await ui.blobs[0].text(),text);
});

test('scan-only conversion shows its warning and retains original download without an empty Markdown file',async t=>{
  const ui=previewSurface(t);
  await previewChatAttachment({name:'扫描.pdf',type:'pdf'},{modal(){},esc,read:async()=>({text:'',file:new Blob(['scan']),warnings:['没有可提取文字，需要 OCR。'],conversion:{engine:'markitdown',format:'markdown',ocr:false,pageMapping:false}})});
  assert.match(ui.panel.innerHTML,/未提取到文字/);
  assert.match(ui.panel.innerHTML,/需要 OCR/);
  assert.match(ui.panel.innerHTML,/未提供原文件页码映射/);
  assert.ok(ui.nodes.has('[data-download-attachment]'));
  assert.equal(ui.nodes.has('[data-download-extracted]'),false);
});

test('only PDF previews describe page mapping, while DOCX and XLSX keep format-neutral provenance',async t=>{
  const ui=previewSurface(t);
  const conversion={engine:'markitdown',format:'markdown',ocr:false,pageMapping:false};
  for(const type of ['docx','xlsx']) {
    await previewChatAttachment({name:'资料.'+type,type},{modal(){},esc,read:async()=>({text:'正文',warnings:[],conversion})});
    assert.match(ui.panel.innerHTML,/提取来源：MarkItDown · 未执行 OCR/);
    assert.doesNotMatch(ui.panel.innerHTML,/页码映射|幻灯片序号/);
  }
  await previewChatAttachment({name:'文献.pdf',type:'pdf'},{modal(){},esc,read:async()=>({text:'[第 1 页]\n正文',warnings:[],conversion:{...conversion,pageMapping:true}})});
  assert.match(ui.panel.innerHTML,/已保留页码映射/);
  assert.doesNotMatch(ui.panel.innerHTML,/未提供原文件页码映射|幻灯片序号/);
});
