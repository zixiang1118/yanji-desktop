import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';

// Isolated local worker only; no real accounts or documents are used.
const origin = new URL(process.argv[2] || 'http://127.0.0.1:8798').origin;
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
const browser = await chromium.launch({channel:'msedge', headless:true});
const context = await browser.newContext({viewport:{width:1440,height:1000}});
const page = await context.newPage(), errors=[];
const screenshotDir='D:/科研agent/outputs/category-panel-qa';
await mkdir(screenshotDir,{recursive:true});
page.on('pageerror', error=>errors.push(error.message));
try {
  async function post(path,data){const response=await context.request.post(origin+path,{headers:{Origin:origin},data});assert.ok(response.ok(),path+' '+response.status());return response.json();}
  await post('/api/account/register',{username:'categories_'+Date.now().toString(36),displayName:'测试',academicRole:'mentor',password:randomUUID()});
  const team=await post('/api/account/teams',{name:'分类验收'});
  const base=await post('/api/teams/'+team.id+'/bases',{name:'研究资料'});
  await post('/api/teams/'+team.id+'/documents',{name:'示例文献一.txt',type:'txt',text:'这是一篇用于界面验收的示例文献。',baseId:base.id,importing:true});
  await post('/api/teams/'+team.id+'/documents',{name:'示例文献二.txt',type:'txt',text:'这是另一篇用于界面验收的示例文献。',baseId:base.id,importing:true});
  await page.goto(origin+'/#knowledge');
  const toggle=page.locator('[data-action=kb-toggle-categories]'),panel=page.locator('#kb-categories');
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');assert.equal(await panel.isVisible(),false);
  await page.screenshot({path:screenshotDir+'/desktop-closed.png',fullPage:true});
  const closedWidth=await page.locator('.kb-workspace').evaluate(el=>el.getBoundingClientRect().width);
  await toggle.focus();await page.keyboard.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'),'true');assert.equal(await panel.isVisible(),true);
  await page.screenshot({path:screenshotDir+'/desktop-open.png',fullPage:true});
  assert.ok((await page.locator('.kb-workspace').evaluate(el=>el.getBoundingClientRect().width))<closedWidth);
  await panel.getByRole('button',{name:/研究资料/}).click();
  await page.locator('.kb-base-name').filter({hasText:'研究资料'}).waitFor();
  assert.equal(await panel.isVisible(),true);
  await page.locator('#kb-search').fill('保留输入');
  await toggle.click();assert.equal(await panel.isVisible(),false);assert.equal(await page.locator('#kb-search').inputValue(),'保留输入');
  await page.reload();await toggle.waitFor();assert.equal(await panel.isVisible(),false);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:screenshotDir+'/mobile-closed.png',fullPage:true});
  await toggle.click();assert.equal(await panel.isVisible(),true);
  await page.screenshot({path:screenshotDir+'/mobile-open.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await toggle.click();assert.equal(await panel.isVisible(),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  assert.deepEqual(errors,[]);
  console.log('PASS 分类默认收起、键盘展开、选择分类、保留输入、刷新收起及 390px 布局');
} finally {await browser.close();}
