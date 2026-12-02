import assert from 'node:assert/strict';
import test from 'node:test';
import { createThesis, thesisTableData } from '../public/thesis-document.js';
import { generateThesisVisual } from '../public/thesis-visual-generation.js';

const paper = createThesis({title:'预约系统设计',researchScope:'off'},[]);
const table = { kind:'table', section:'方法', excerpt:'学生提交预约，管理员审核。' };

test('generates an editable table from only the selected evidence and keeps a supplied caption', async () => {
  const snapshot = structuredClone(paper);
  const original = [['角色','操作','记录数'], ['学生','提交','待补']];
  const rows = [['角色','操作','记录数'], ['学生','提交',12], ['管理员','审核',8]];
  const result = await generateThesisVisual(paper, {...table, rows:original, caption:'预约记录', detail:'学生提交了 12 条。', request:'管理员审核了 8 条。'}, async (prompt, data) => {
    assert.match(prompt,/YANJI_THESIS_GENERATE_TABLE/);
    assert.equal(data.excerpt,table.excerpt);
    assert.deepEqual(data.rows,original);
    return {caption:'另一个题注',rows};
  });
  assert.equal(result.type,'thesisTable');
  assert.equal(result.attrs.caption,'预约记录');
  assert.equal(result.content[0].type,'table');
  assert.deepEqual(thesisTableData(result).rows,[
    {'角色':'学生','操作':'提交','记录数':'12'},{'角色':'管理员','操作':'审核','记录数':'8'}
  ]);
  assert.deepEqual(paper,snapshot);
});

test('a fabricated value requests one repair while the original table stays intact', async () => {
  const rows = [['类别','记录数'],['学生','待补']];
  const source = {id:'source',kind:'related',type:'csv',name:'实际记录.csv',dataset:{columns:['类别','记录数'],rows:[{'类别':'学生','记录数':16}],rowCount:1}};
  const repairs = [];
  const result = await generateThesisVisual({...paper,materials:[source]}, {...table,rows}, async (_,data) => {
    return {caption:'记录数',rows:[['类别','记录数'],['学生',data.previousOutput ? 16 : 19]]};
  }, {onRepair:reason=>repairs.push(reason)});
  assert.equal(repairs.length,1);
  assert.match(repairs[0],/19/);
  assert.equal(thesisTableData(result).rows[0]['记录数'],'16');
  assert.equal(rows[1][1],'待补');
});

test('protects existing values and rejects tables with empty or malformed cells', async () => {
  const input = {...table,caption:'预约记录',rows:[['阶段','状态'],['审核','待补']]};
  for(const rows of [
    [['阶段','状态'],['提交','完成']],
    [['阶段','状态'],['审核']],
    [['阶段','状态'],['审核',{}]],
    [['阶段','状态'],['审核','待补']],
    [['阶段','状态']],
  ]) {
    await assert.rejects(generateThesisVisual(paper,input,async()=>({rows})),/需要核对/);
  }
});

test('the drawing path requests the shared SVG protocol and refuses invalid external XML declarations', async () => {
  let attempts = 0;
  await assert.rejects(generateThesisVisual(paper,{kind:'figure',excerpt:'申请提交后由管理员审核。'},async (prompt,input)=>{
    attempts++;
    assert.match(prompt,/YANJI_THESIS_DRAW_SVG/);
    assert.match(input.excerpt,/管理员/);
    return {caption:'审核流程',svg:'<!DOCTYPE svg><svg/>'};
  }),/有效的 SVG/);
  assert.equal(attempts,2);
});

test('missing measurements, a missing original image, or cancellation never yield a completed object', async () => {
  for (const kind of ['figure','table']) {
    let calls=0;
    await assert.rejects(generateThesisVisual(paper,{kind,caption:'实测结果'},async()=>{
      calls++;
      return {missing:'需要现场测量记录'};
    }),/需要现场测量记录/);
    assert.equal(calls,1);
    const controller=new AbortController();
    await assert.rejects(generateThesisVisual(paper,{kind,caption:'实测结果'},async()=>{
      controller.abort();
      return {caption:'不应写入',rows:[['列'],['甲']]};
    },{signal:controller.signal}),{name:'AbortError'});
  }
});


test('brings explicit source attachments to the front without using the template as data', async () => {
  const materials = [
    {id:'template',kind:'template',text:'样例数据 99'},
    ...Array.from({length:24},(_,i)=>({id:'file-'+i,kind:'related',type:'txt',name:'材料',text:'初始记录'})),
    {id:'selected',kind:'related',type:'txt',name:'近期记录',text:'学生提交 13 条。'}
  ];
  const input = {...table, sourceIds:['selected']};
  const result = await generateThesisVisual({...paper,materials}, input, async (_, data) => {
    assert.equal(data.materials[0].id,'selected');
    assert.ok(!data.materials.some(item=>item.id==='template'));
    return {caption:'提交记录',rows:[['角色','次数'],['学生',13]]};
  });
  assert.equal(result.type,'thesisTable');
});

test('requests for original screenshots and for data plots use their respective evidence requirements', async () => {
  const imageSpec = {kind:'figure',caption:'系统截图',request:'补上系统运行截图'};
  const noModel = () => assert.fail('No model output can substitute for this evidence.');
  await assert.rejects(generateThesisVisual(paper,imageSpec,noModel),/需要对应的原图或截图/);
  await assert.rejects(generateThesisVisual(paper,{kind:'figure',figureKind:'chart',caption:'实验结果曲线'},noModel),/需要真实数值/);
  const image = {id:'image',kind:'related',type:'image',name:'系统截图.png'};
  const node = await generateThesisVisual({...paper,materials:[image]},{...imageSpec,sourceIds:['image']},noModel);
  assert.equal(node.attrs.kind,'image');
  assert.equal(node.attrs.assetId,'image');
  await assert.rejects(generateThesisVisual(paper,{...imageSpec,figureKind:'image',request:'根据选段改画流程图'},async () => ({missing:'请补充流程步骤'})),/请补充流程步骤/);
});


test('a generic legacy image placeholder with the default source hint still reaches schematic generation', async () => {
  const spec = {kind:'figure',figureKind:'image',caption:'预约处理',detail:'请提供该图所需的原图或绘图数据。',
    request:'原位生成图表',excerpt:'学生提交预约后由管理员审核。'};
  await assert.rejects(generateThesisVisual(paper,spec,async (prompt,data)=>{
    assert.match(prompt,/YANJI_THESIS_DRAW_SVG/);
    assert.equal(data.detail,'');
    return {missing:'测试已到达示意图生成'};
  }),/测试已到达示意图生成/);
});

test('a result graph is generated from a bound data source, regardless of invented SVG or model-supplied values', async () => {
  const source = {id:'csv',type:'csv',kind:'related',name:'实测记录',dataset:{columns:['组别','得分'],rows:[
    {'组别':'实验组','得分':'73'},{'组别':'对照组','得分':'67'}
  ], rowCount:2}};
  const spec={kind:'figure',sourceIds:['csv'],request:'生成实测结果柱状图',excerpt:'两组得分存在差异。'};
  const model=async(prompt,data)=>{
    assert.match(prompt,/YANJI_THESIS_BIND_CHART/);
    assert.equal(data.sources[0].id,'csv');
    return {sourceId:'csv',chartType:'bar',x:'组别',y:'得分',svg:'<svg>999</svg>',rows:[['实验组',999]],caption:'提升999%'};
  };
  const result=await generateThesisVisual({...paper,materials:[source]},spec,model);
  assert.equal(result.attrs.kind,'chart');
  assert.equal(result.attrs.datasetId,'csv');
  assert.equal(result.attrs.y,'得分');
  assert.equal(result.attrs.svg,undefined);
  assert.doesNotMatch(result.attrs.caption,/999/);
  await assert.rejects(generateThesisVisual({...paper,materials:[source]},spec,async()=>({sourceId:'csv',x:'组别',y:'编造列',chartType:'bar'})),/未能绑定/);
  await assert.rejects(generateThesisVisual(paper,{...spec,excerpt:'实验组 73 分。'},()=>assert.fail()),/需要真实数值/);
});

test('a quantitative plot can bind a native manuscript table by its stable ID', async () => {
  const table = await generateThesisVisual(paper,{kind:'table',excerpt:'甲组 22，乙组 18'},async()=>({caption:'观测值',rows:[['组别','观测值'],['甲',22],['乙',18]]}));
  const p = {...paper, doc:{type:'doc',content:[table]}};
  const result = await generateThesisVisual(p,{kind:'figure',request:'用柱状图比较观测值'},async()=>({
    sourceId:table.attrs.thesisId, x:'组别',y:'观测值',chartType:'bar'
  }));
  assert.equal(result.attrs.tableId,table.attrs.thesisId);
  assert.equal(result.attrs.kind,'chart');
});
