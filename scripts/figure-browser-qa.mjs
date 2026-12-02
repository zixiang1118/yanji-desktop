import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { XMLValidator, XMLParser } from 'fast-xml-parser';
import { unzipSync } from '../public/vendor/fflate-0.8.2/esm/browser.js';

const root=path.resolve('public'),output=path.resolve(process.env.FIGURE_QA_OUTPUT||'../../outputs/figure-upgrade-20261031');
await fs.mkdir(output,{recursive:true});
const server=http.createServer(async(req,res)=>{try{const url=new URL(req.url,'http://local');const target=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));if(!target.startsWith(root+path.sep)){res.writeHead(403).end();return;}const bytes=await fs.readFile(target);res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png','.json':'application/json','.wasm':'application/wasm'}[path.extname(target)]||'application/octet-stream'));res.end(bytes);}catch{res.writeHead(404).end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
page.on('pageerror',e=>errors.push(e.message));
const checks=[];
try{
  await page.goto(origin);await page.locator('#question').waitFor();
  const results=await page.evaluate(async()=>{
    const {FIGURE_GALLERY}=await import('/figure-gallery-data.js');const {svgToEditableScene,createFigurePptx}=await import('/figure-pptx.js');
    const results=[];for(const item of FIGURE_GALLERY.filter(i=>i.source.kind==='original')){const svg=await(await fetch(item.src)).text();try{const scene=await svgToEditableScene(svg);results.push({id:item.id,counts:scene.counts});}catch(error){results.push({id:item.id,error:error.message});}}
    const svg=await(await fetch('./figure-gallery/architecture-1.svg')).text(),{blob,scene}=await createFigurePptx(svg);
    return {results,sample:{bytes:Array.from(new Uint8Array(await blob.arrayBuffer())),scene}};
  });
  assert.equal(results.results.length,36);assert.deepEqual(results.results.filter(r=>r.error),[]);
  await fs.writeFile(path.join(output,'editable-architecture.pptx'),Buffer.from(results.sample.bytes));
  await fs.writeFile(path.join(output,'editable-architecture.scene.json'),JSON.stringify(results.sample.scene,null,2));
  const files=unzipSync(Uint8Array.from(results.sample.bytes));
  for(const [name,bytes]of Object.entries(files))if(/\.(xml|rels)$/.test(name))assert.equal(XMLValidator.validate(new TextDecoder().decode(bytes)),true,name);
  const slide=new TextDecoder().decode(files['ppt/slides/slide1.xml']);
  assert.equal((slide.match(/<p:sp>/g)||[]).length,results.sample.scene.nodes.length);
  assert.ok(slide.includes('<p:grpSp>'));assert.ok(slide.includes('<a:t>'));assert.ok(slide.includes('<a:tailEnd'));assert.ok(!slide.includes('<p:pic>'));
  checks.push('36 gallery scenes convert; PPTX XML valid; text/shapes/arrows and groups retained without bitmap');
  const edgeCases=await page.evaluate(async()=>{
    const {svgToEditableScene,createFigurePptx}=await import('/figure-pptx.js');
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="20 10 640 400"><defs><marker id="a" markerWidth="9" markerHeight="9" refX="8" refY="4" orient="auto"><path d="M0 0L9 4L0 8Z" fill="#345678"/></marker></defs><g id="module" transform="translate(40 25) scale(1.2)" opacity="0.7"><rect x="30" y="30" width="100" height="70" fill="#abcdef"/><text id="multiline" x="40" y="60" fill="#123456" font-size="20" font-family="Arial">\n  <tspan x="40">Line one</tspan>\n  <tspan x="40" dy="25">第二行</tspan>\n</text></g><path id="curve" d="M200 200 Q300 80 400 200" fill="none" stroke="#345678" stroke-width="3" marker-start="url(#a)" marker-end="url(#a)"/><text x="500" y="230" transform="rotate(-90 500 230)" font-size="18">Rotated</text></svg>`;
    const scene=await svgToEditableScene(svg),wide=await createFigurePptx(svg,{layout:'wide'});
    let blocked='';try{await createFigurePptx('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><defs><clipPath id="c"><rect width="20" height="20"/></clipPath></defs><rect width="100" height="100" clip-path="url(#c)"/></svg>');}catch(e){blocked=e.message;}
    return {scene,wide:wide.scene.canvas,bytes:Array.from(new Uint8Array(await wide.blob.arrayBuffer())),blocked};
  });
  assert.deepEqual(edgeCases.scene.nodes.filter(n=>n.type==='text').map(n=>n.text.trim()),['Line one','第二行','Rotated']);
  const multiline=edgeCases.scene.nodes.filter(n=>n.id.startsWith('multiline'));
  assert.ok(Math.abs(multiline[0].x-multiline[1].x)<0.1,'multiline labels keep their common x');
  assert.ok(Math.abs(multiline[1].y-multiline[0].y-30)<0.1,'multiline baseline offset survives export');
  assert.equal(edgeCases.scene.nodes.find(n=>n.id==='curve').arrowStart,'triangle');
  assert.ok(Math.abs(edgeCases.wide.width/edgeCases.wide.height-16/9)<1e-9);assert.match(edgeCases.blocked,/裁剪|蒙版/);
  await fs.writeFile(path.join(output,'transforms-wide.pptx'),Buffer.from(edgeCases.bytes));
  checks.push('Transforms, multiline Chinese labels, curved bidirectional arrows, 16:9 and unsupported-effect errors verified');
  const papers=await page.evaluate(async()=>{
    const {FIGURE_GALLERY}=await import('/figure-gallery-data.js');const {loadGalleryReference,loadGallerySvg}=await import('/figure-gallery.js');
    const result=[];for(const item of FIGURE_GALLERY.filter(i=>i.source.kind==='paper')){const {blob}=await loadGalleryReference(item.id);const img=await createImageBitmap(blob);result.push({id:item.id,width:img.width,height:img.height,type:blob.type,source:item.source});img.close();}
    let blocked=false;try{await loadGallerySvg(result[0].id);}catch{blocked=true;}
    return {result,blocked};
  });
  assert.equal(papers.result.length,10);assert.ok(papers.blocked);assert.ok(papers.result.every(i=>i.width>400&&i.height>150&&i.type==='image/jpeg'&&i.source.authors.length));
  checks.push('All 10 paper assets decode locally with provenance; paper bitmaps cannot be opened as SVG templates');
  await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-gallery"]').click();
  await page.locator('.fg-card').first().waitFor();assert.equal(await page.locator('.fg-card').count(),46);
  await page.locator('[data-fg-source="paper"]').click();assert.equal(await page.locator('.fg-card').count(),10);assert.equal(await page.locator('[data-fg="template"]').count(),0);
  await page.locator('[data-fg="preview"]').first().click();await page.locator('.fg-large').waitFor();assert.match(await page.locator('.fg-large').innerText(),/作者：/);assert.equal(await page.locator('.fg-large a').count(),3);
  await page.getByRole('button',{name:'返回图库',exact:true}).click();await page.locator('.fg-card').first().waitFor();assert.equal(await page.locator('.fg-card').count(),10);
  await page.locator('[data-fg-source="original"]').click();assert.equal(await page.locator('.fg-card').count(),36);await page.locator('[data-fg-source="all"]').click();
  await page.locator('#fg-query').fill('双分支');assert.ok(await page.locator('.fg-card').count()>0);
  await page.locator('#fg-query').fill('');await page.locator('[data-fg="favorite"]').first().click();await page.locator('#fg-favorites').check();assert.equal(await page.locator('.fg-card').count(),1);await page.locator('#fg-favorites').uncheck();
  await page.locator('[data-fg="select"]').first().click();await page.waitForFunction(()=>document.querySelector('#fg-summary')?.textContent.includes('已选 1/10'));
  await page.waitForTimeout(350);await page.screenshot({path:path.join(output,'reference-gallery.png')});
  await page.getByRole('button',{name:'完成选择',exact:true}).click();
  assert.equal(await page.locator('.figure-reference-chip').count(),1);
  const fixtureImage=await page.locator('.figure-reference-thumb').screenshot();
  await page.locator('#fw-reference-files').setInputFiles({name:'用户参考图.png',mimeType:'image/png',buffer:fixtureImage});
  await page.waitForFunction(()=>document.querySelectorAll('.figure-reference-chip').length===2);
  await page.locator('[data-reference-index="1"]').selectOption('palette');
  const stored=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('yanji-reference-draft-v1')));assert.equal(stored[1].role,'palette');assert.equal(stored[0].galleryId,papers.result[0].id);assert.equal(stored[0].type,'image/jpeg');
  checks.push('Source filters, paper attribution, search, favorites and JPEG reference selection mixed with user upload work');
  await page.reload();await page.locator('[data-reference-index="1"]').waitFor();assert.equal(await page.locator('[data-reference-index="1"]').inputValue(),'palette');
  await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-gallery"]').click();await page.locator('[data-fg="template"]').first().click();
  await page.locator('[data-fe="export-pptx"]').waitFor();
  const download=page.waitForEvent('download');await page.locator('[data-fe="export-pptx"]').click();await (await download).saveAs(path.join(output,'editor-export.pptx'));
  await page.locator('[data-fe="save"]').click();await page.locator('[data-action="fw-export-pptx"]').waitFor();
  const download2=page.waitForEvent('download');await page.locator('[data-action="fw-export-pptx"]').last().click();await(await download2).saveAs(path.join(output,'chat-export.pptx'));
  checks.push('Editor and conversation export actual PPTX downloads; gallery template persists in chat');
  await page.setViewportSize({width:390,height:844});await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-gallery"]').click();await page.locator('.fg-card').first().waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.waitForTimeout(350);await page.screenshot({path:path.join(output,'reference-gallery-mobile.png')});
  assert.deepEqual(errors,[]);checks.push('Mobile gallery has no horizontal overflow; no page runtime errors');
  console.log(JSON.stringify({checks,gallery:results.results},null,2));await fs.writeFile(path.join(output,'browser-qa.json'),JSON.stringify({checks,gallery:results.results},null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}

