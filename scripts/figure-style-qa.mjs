import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const origin=process.argv[2]||'http://127.0.0.1:8787';
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage(),requests=[],stages=[];
const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><defs><marker id="arrow" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto"><path d="M0 0L9 4.5L0 9Z" fill="#467DB4"/></marker></defs><rect width="800" height="400" fill="#ffffff"/><g id="module-input"><rect x="80" y="130" width="220" height="130" rx="14" fill="#eaf1fb"/><text x="190" y="200" text-anchor="middle" font-family="Arial" font-size="26" fill="#123456">Research input</text></g><path id="connector" d="M310 195 C380 140 420 140 490 195" fill="none" stroke="#467DB4" stroke-width="3" marker-end="url(#arrow)"/><g id="module-output"><rect x="500" y="130" width="220" height="130" rx="14" fill="#eaf1fb"/><text x="610" y="200" text-anchor="middle" font-family="Arial" font-size="26" fill="#123456">核心方法</text></g></svg>`;
let corrupt=false;
await page.route('https://figure-qa.invalid/**',async route=>{
  const body=route.request().postDataJSON();requests.push(body);
  const system=String(body.messages[0].content),last=body.messages.at(-1).content;
  let content;
  if(system.includes('你是科研图形版式分析师'))content=JSON.stringify({references:[{layout:'左右两栏，左40%、右40%、中间20%留给曲线连线',palette:['#2D80A0'],typography:'无衬线26px',shapes:'圆角矩形',connectors:'曲线细箭头',spacing:'大留白'}],synthesis:'按图1布局、图2配色保留曲线'});
  else if(system.startsWith('前几张是'))content=JSON.stringify({matches:false,issues:['主箭头色应为#2D80A0']});
  else if(typeof last==='string'&&last.startsWith('先规划本图'))content=JSON.stringify({ready:true,entities:[{id:'module-input',label:'Research input'},{id:'module-output',label:'核心方法'}],relations:[{from:'module-input',to:'module-output'}],layout:'保留参考布局'});
  else if(typeof last==='string'&&last.startsWith('只修正下列视觉差异'))content='```svg\n'+svg.replaceAll('#467DB4','#2D80A0').replace('核心方法',corrupt?'伪造结果':'核心方法')+'\n```';
  else content='```svg\n'+svg+'\n```';
  await route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]})});
});
try{
  await page.goto(origin);await page.locator('#question').waitFor();
  const execute=async()=>page.evaluate(async(svg)=>{
    const {saveModel}=await import('/model-store.js');const {saveFigureMedia}=await import('/drawing-services.js');const {svgToDataUrl}=await import('/figure-workflow.js');const {workbench}=await import('/figure-workbench.js');
    const model=saveModel({id:'figure-qa',name:'QA fixture',baseUrl:'https://figure-qa.invalid/v1',model:'fixture-vision'},'synthetic-test-key');
    const png=await svgToDataUrl(svg),blob=await(await fetch(png)).blob();
    const reference=await saveFigureMedia(blob,{name:'User reference.png',role:'reference'}),stages=[];
    const result=await workbench.execute({question:'参照这张图绘制研究输入到核心方法的架构图，输出可编辑PPT',messages:[{role:'system',content:'只根据用户研究内容绘图。'},{role:'user',content:'研究输入通过曲线箭头指向核心方法。'}],model,apiKey:'synthetic-test-key',referenceImages:[{...reference,role:'layout'}],onStage:s=>stages.push(s)});
    const {createFigurePptx}=await import('/figure-pptx.js');const {extractFigureSvg}=await import('/figure-output.js');const exported=await createFigurePptx(extractFigureSvg(result.text));
    return {result,stages,counts:exported.scene.counts,bytes:Array.from(new Uint8Array(await exported.blob.arrayBuffer()))};
  },svg);
  const one=await execute();console.log(JSON.stringify({style:one.result.referenceStyle,report:one.result.figureReport,stages:one.stages,calls:requests.map(r=>({system:String(r.messages[0].content).slice(0,40),last:typeof r.messages.at(-1).content}))}));
  assert.equal(one.result.referenceStyle.status,'analyzed');assert.equal(one.result.referenceStyle.refinement,'applied');assert.match(one.result.text,/#2D80A0/);assert.equal(one.counts.texts,2);assert.equal(one.counts.arrows,1);
  const generation=requests.find(b=>String(b.messages[0].content).includes('下面是从参考图片提炼'));
  assert.ok(generation);assert.ok(generation.messages.some(m=>Array.isArray(m.content)&&m.content.some(p=>p.type==='image_url')));assert.ok(JSON.stringify(generation).includes('左右两栏'));
  corrupt=true;const two=await execute();assert.notEqual(two.result.referenceStyle.refinement,'applied');assert.match(two.result.text,/核心方法/);assert.doesNotMatch(two.result.text,/伪造结果/);
  await fs.writeFile('../../outputs/figure-upgrade-20261031/style-pipeline.pptx',Buffer.from(one.bytes));
  await fs.writeFile('../../outputs/figure-upgrade-20261031/style-qa.json',JSON.stringify({mockedModel:true,checks:['style analysis and original image reach generation','visual comparison triggers one bounded repair','repair that changes scientific labels is discarded','Chinese text and curve arrow export as native objects'],stages:one.stages,counts:one.counts,requestCount:requests.length},null,2));
  console.log(JSON.stringify({passed:true,stages:one.stages,counts:one.counts,requestCount:requests.length}));
}finally{await browser.close();}
