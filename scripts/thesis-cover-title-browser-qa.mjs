import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const root = fileURLToPath(new URL('../public/',import.meta.url));
const origin = 'http://127.0.0.1:8794';
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const page = await browser.newPage();
  await page.route('**/*',async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Word template QA</title>'});
    const file = path.resolve(root,'.'+url.pathname);
    if (!file.startsWith(root)) return route.abort();
    await route.fulfill({path:file});
  });
  await page.goto(origin);
  const {plain,formatted} = await page.evaluate(async () => {
    const {applyThesisWordTemplate} = await import('/thesis-template.js');
    const {buildReviewDocx} = await import('/review-docx.js');
    const {strFromU8,strToU8,unzipSync,zipSync} = await import('/vendor/fflate-0.8.2/esm/browser.js');
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const info = {title:'数据检索',student:'测试学生'};
    const base = buildReviewDocx({title:'文稿正文',text:'正文不受封面修改影响。'});
    const parts = unzipSync(base);
    const run = (text,color) => `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="宋体"/><w:i/><w:color w:val="${color}"/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const paragraph = runs => '<w:p>'+runs+'</w:p>';
    const cell = runs => '<w:tc>'+paragraph(runs)+'</w:tc>';
    const cover = [
      paragraph(run('本科毕业论文封面','444444')),
      paragraph(run('题目：{{title}}','345678')),
      paragraph(run('题目:','593663')),
      paragraph(run('论文题目： ','111111')+run('{{title}}','24684A')),
      paragraph(run('《','111111')+run('{{title}}','884422')+run('》存档','226699')),
      '<w:tbl><w:tr>'+cell(run('题目','222222'))+cell(run('____','137777'))+'</w:tr></w:tbl>',
      paragraph(run('姓名：{{student}}','773388')),
      paragraph(run('摘要','333333')),
    ].join('');
    const source = strFromU8(parts['word/document.xml']);
    parts['word/document.xml'] = strToU8(source.replace(/<w:body>[\s\S]*?(?=<w:sectPr>)/,'<w:body>'+cover));
    const template = new File([zipSync(parts)],'cover.docx');
    const format = {runs:[{text:'数据',fontFamily:'黑体',fontSize:18,bold:true},{text:'检索'}]};
    async function exportRuns(titleFormat) {
      const bytes = await applyThesisWordTemplate(base,template,info,titleFormat);
      const xml = strFromU8(unzipSync(bytes)['word/document.xml']);
      const doc = new DOMParser().parseFromString(xml,'application/xml');
      const all = (element,name) => Array.from(element.getElementsByTagNameNS(W,name));
      const attr = (element,name,key='val') => all(element,name)[0]?.getAttributeNS(W,key);
      return all(doc,'p').map(p => all(p,'r').map(r => ({
        text:all(r,'t').map(t=>t.textContent).join(''),font:attr(r,'rFonts','eastAsia'),size:attr(r,'sz'),
        color:attr(r,'color'),italic:!!all(r,'i').length,bold:!!all(r,'b').length,
      })).filter(r=>r.text));
    }
    return {plain:await exportRuns(),formatted:await exportRuns(format)};
  });
  const byText = (doc,text) => doc.find(runs=>runs.map(run=>run.text).join('')===text);
  for (const text of ['本科毕业论文封面','题目','姓名： 测试学生','正文不受封面修改影响。']) {
    assert.ok(byText(formatted,text),text);
    assert.deepEqual(byText(formatted,text),byText(plain,text));
  }
  for (const [text,label,baseColor,titleColor] of [
    ['题目： 数据检索','题目： ','345678','345678'],
    ['数据检索','','','137777'],
    ['题目: 数据检索','题目: ','593663','593663'],
    ['论文题目： 数据检索','论文题目： ','111111','24684A'],
  ]) {
    const runs = byText(formatted,text);
    assert.ok(runs,text);
    if (label) assert.deepEqual(runs.find(run=>run.text===label),{text:label,font:'宋体',size:'24',color:baseColor,italic:true,bold:false});
    assert.deepEqual(runs.find(run=>run.text==='数据'),{text:'数据',font:'黑体',size:'36',color:titleColor,italic:true,bold:true},text);
    assert.deepEqual(runs.find(run=>run.text==='检索'),{text:'检索',font:'宋体',size:'24',color:titleColor,italic:true,bold:false},text);
  }
  const titled = byText(formatted,'《数据检索》存档');
  assert.deepEqual(titled.map(({text,color})=>[text,color]),[['《','111111'],['数据','884422'],['检索','884422'],['》存档','226699']]);
  console.log('PASS Word 封面同一文字片段、分开排版的前缀与题目、表格相邻单元格的题目局部字体；姓名与正文保留原样。');
} finally {
  await browser.close();
}
