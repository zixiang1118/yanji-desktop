import test from 'node:test';
import assert from 'node:assert/strict';
import { auditThesisExperiment, thesisAuditEvidenceAvailable, thesisExperimentAuditBasis } from '../public/thesis-experiment-audit.js';

const paper = () => ({
  info:{title:'学术写作系统', requirements:'在相同任务上比较完整系统、无工具和无反思基线，报告任务完成率及人工质量评分。'},
  directions:{answers:[{title:'工作范围',value:'使用本机最小原型运行三组对照。'}]},
  outline:[{title:'评估',role:'results'}],
  materials:[
    {id:'scores',name:'人工记录.csv',kind:'related',type:'csv',dataset:{
      columns:['任务','条件','人工评分'],rowCount:1,rows:[{'任务':'A','条件':'完整','人工评分':'4'}]
    }},
    {id:'article',name:'外部研究.pdf',kind:'reference',text:'另一套系统在50个任务中完成了40个。'},
    {id:'empty',name:'任务完成率100%.csv',kind:'related',type:'csv',dataset:{columns:['完成率'],rowCount:0,rows:[]}},
    {id:'tpl',name:'论文模板.docx',kind:'template',text:'范文样本得分为90。'}
  ]
});

const metric = (name,status,materialIds=[],detail='核查记录') => ({name,status,materialIds,detail});

test('evidence samples and direction are supplied to the writer, with separate actions for existing, collectible and human-only observations',async()=>{
  const modelMetrics=[
    metric('已留存的一条人工评分','supported',['scores'],'A 的完整条件，评分表有一行 4 分'),
    metric('三组任务完成率','compute',[],'实现最小原型并采集任务记录'),
    metric('尚未评审的组别','human',[],'须等待其余真实评审记录'),
    metric('学校用户总体表现','missing',[],'缺少相应样本及参与授权')
  ];
  let calls=0;
  const action={metrics:modelMetrics,action:'run',instruction:'实际运行原型，按三组记录完成状态并导出 CSV。'};
  const result=await auditThesisExperiment(paper(),async(prompt,data,budget,options)=>{
    calls++;
    assert.match(prompt,/\[YANJI_THESIS_EXPERIMENT_AUDIT\]/);
    assert.match(data.requirements,/三组|完整系统/);
    assert.match(data.directions[0].value,/本机最小原型/);
    assert.equal(data.request,'继续论文初稿');
    assert.equal(data.outline[0].role,'results');
    assert.deepEqual(data.materials.find(m=>m.id==='scores').table.rows,[{'任务':'A','条件':'完整','人工评分':'4'}]);
    assert.equal(data.materials.find(m=>m.id==='article').origin,'external');
    assert.ok(!data.materials.some(m=>m.id==='tpl'));
    assert.equal(options.purpose,'experiment-audit');
    assert.ok(budget>0);
    return action;
  },{request:'继续论文初稿'});
  assert.deepEqual(result,action);
  assert.equal(calls,1);
});

test('cache check reopens only evidence files used by supported items and detects missing or damaged originals',async()=>{
  const {createHash}=await import('node:crypto');
  const p=paper();
  const html='<html>任务</html>';
  p.materials.push({id:'demo',name:'演示.html',type:'html',kind:'related',bytes:Buffer.byteLength(html),experiment:{
    runId:'r',artifactId:'file',format:'html',sha256:createHash('sha256').update(html).digest('hex')
  }});
  p.materials.push({id:'memo',name:'测试.txt',kind:'related',text:'任务编号：A, 已完成'});
  const untouched=()=>assert.fail('a text or planned metric needs no blob read');
  assert.equal(await thesisAuditEvidenceAvailable(p,{metrics:[]},{readFile:untouched}),true);
  assert.equal(await thesisAuditEvidenceAvailable(p,{metrics:[metric('文字','supported',['memo']),metric('对照','compute',['scores'])]},{readFile:untouched}),true);
  const plan={metrics:[metric('运行结果','supported',['scores']),metric('评分记录','supported',['scores']),metric('演示','supported',['demo'])]};
  const read=[];
  const csv=new Blob(['任务,条件,人工评分\nA,完整,4']);
  const getter=async id=>{read.push(id);return id==='demo'?new Blob([html]):csv;};
  assert.equal(await thesisAuditEvidenceAvailable(p,plan,{readFile:getter}),true);
  assert.deepEqual(read,['scores','demo']);
  assert.equal(await thesisAuditEvidenceAvailable(p,plan,{readFile:async()=>null}),false);
  assert.equal(await thesisAuditEvidenceAvailable(p,plan,{readFile:async id=>id==='demo'?new Blob([html.replace('任务','变更')]):csv}),false);
  assert.equal(await thesisAuditEvidenceAvailable(p,{metrics:[metric('遗漏','supported',['deleted'])]},{readFile:untouched}),false);
});

test('an old manuscript or unclassified related article cannot establish a local metric; an actual project log can',async()=>{
  const p=paper();
  p.materials=[
    {id:'old',kind:'related',name:'版本旧稿.docx',text:'任务编号：1\n我们拟取得 95% 的完成率。'},
    {id:'paper',kind:'related',name:'paper.pdf',text:'Abstract\nThe system succeeded in 95% of tasks.\nReferences'},
    {id:'unknown',kind:'related',name:'附件.txt',text:'本文指出任务完成率达到95%，与过往研究一致。'},
    {id:'log',kind:'related',name:'附件.txt',text:'2026-12-01 10:01 task A success\n2026-12-01 10:02 task B failure'}
  ];
  const result=await auditThesisExperiment(p,async(_prompt,data)=>{
    assert.equal(data.materials.find(x=>x.id==='old').origin,'manuscript');
    assert.equal(data.materials.find(x=>x.id==='paper').origin,'manuscript');
    assert.equal(data.materials.find(x=>x.id==='unknown').recordText,false);
    assert.equal(data.materials.find(x=>x.id==='log').recordText,true);
    return {metrics:p.materials.map(m=>metric('对应记录 '+m.id,'supported',[m.id])),action:'none'};
  });
  assert.deepEqual(result.metrics.map(m=>m.status),['missing','missing','missing','supported']);
});

test('same-run verification repairs dropped prior metrics, while changed requirements can retire them',async()=>{
  const p=paper(), previous={metrics:[metric('完整系统完成率','compute'),metric('人工评分','human')]};
  let attempts=0;
  const audit=await auditThesisExperiment(p,async(prompt,data)=>{
    attempts++;
    assert.deepEqual(data.requiredMetricNames,['完整系统完成率','人工评分']);
    const rows=[metric('完整系统完成率','missing')];
    if (attempts===2) {
      assert.match(prompt,/EXPERIMENT_AUDIT_REPAIR/);
      assert.match(data.validationError,/人工评分/);
      rows.push(metric('人工评分','human'));
    }
    return {metrics:rows,action:'none'};
  },{previous,verifyPrevious:true});
  assert.equal(attempts,2);
  assert.deepEqual(audit.metrics.map(m=>m.name),previous.metrics.map(m=>m.name));
  const changed=await auditThesisExperiment(p,async(_prompt,data)=>{
    assert.equal(data.requiredMetricNames,undefined);
    return {metrics:[],action:'none'};
  },{previous,request:'改为纯理论论文'});
  assert.equal(changed.metrics.length,0);
});


test('ordinary literature reviews produce an empty audit and do not create an experiment',async()=>{
  const p={info:{title:'现代诗歌意象综述',requirements:'比较三位诗人的修辞手法'},materials:[]};
  const result=await auditThesisExperiment(p,async()=>({metrics:[],action:'none',instruction:''}));
  assert.deepEqual(result,{metrics:[],action:'none',instruction:''});
});

test('external results, filename-only references and an empty table cannot support a project measurement',async()=>{
  const p=paper();
  p.materials.push({id:'name',kind:'related',name:'实验结论.docx'});
  for (const id of ['article','empty','name']) {
    const result=await auditThesisExperiment(p,async()=>({metrics:[metric('本项目指标','supported',[id])],action:'none'}));
    assert.equal(result.metrics[0].status,'missing');
    assert.deepEqual(result.metrics[0].materialIds,[]);
  }
});

test('legacy TSV data can be inspected from the actual attachment; unreadable sources do not establish evidence',async()=>{
  const p=paper();
  p.materials=[{id:'old',kind:'related',type:'tsv',name:'测试记录.tsv'}];
  const reply=async(_prompt,data)=>{
    assert.equal(data.materials[0].table.rows[0]['数值'],'007');
    return {metrics:[metric('单次记录','supported',['old'])],action:'none'};
  };
  const result=await auditThesisExperiment(p,reply,{readFile:async id=>{assert.equal(id,'old');return new Blob(['指标\t数值\n状态\t007\n']);}});
  assert.equal(result.metrics[0].status,'supported');
  const unreadable=await auditThesisExperiment(p,async(_prompt,data)=>{
    assert.match(data.materials[0].readIssue,/表格/);
    return {metrics:[metric('单次记录','supported',['old'])],action:'none'};
  },{readFile:async()=>{throw Error('缺少文件');}});
  assert.equal(unreadable.metrics[0].status,'missing');
});

test('malformed replies, unknown IDs and failed services cannot become a successful no-experiment decision',async()=>{
  const p=paper();
  await assert.rejects(auditThesisExperiment(p,async()=>({})),/未返回/);
  await assert.rejects(auditThesisExperiment(p,async()=>({metrics:[metric('总数','supported',['imaginary'])],action:'none'})),/材料编号/);
  await assert.rejects(auditThesisExperiment(p,async()=>({metrics:[metric('总数','compute')],action:'run',instruction:''})),/执行说明/);
  await assert.rejects(auditThesisExperiment(p,async()=>({metrics:[metric('评分','human')],action:'run',instruction:'让模型评分'})),/不一致/);
  await assert.rejects(auditThesisExperiment(p,async()=>{throw Error('HTTP 503');}),/503/);
});

test('checkpoint basis ignores progress and attachment order, changes when the goal, evidence or measured values change',()=>{
  const p=paper(),key=thesisExperimentAuditBasis(p);
  p.drafted=['first'];
  p.materials.reverse();
  p.messages=[{role:'assistant',text:'已写完一段'}];
  assert.equal(thesisExperimentAuditBasis(p),key);
  assert.notEqual(thesisExperimentAuditBasis(p,'新增对照组'),key);
  p.materials.find(x=>x.id==='scores').dataset.rows[0]['人工评分']='3';
  assert.notEqual(thesisExperimentAuditBasis(p),key);
  const before=thesisExperimentAuditBasis(p);
  p.directions.answers[0].value='改用已有人工记录';
  assert.notEqual(thesisExperimentAuditBasis(p),before);
});

test('prior audit and verified run output are distinguished from fresh evidence and cancellation propagates',async()=>{
  const p=paper();
  p.materials[0].experiment={runId:'local-4',artifactId:'csv-4',sha256:'hash'};
  p.draftExperiment={status:'ready',materialIds:['scores']};
  const previous={metrics:[metric('任务完成率','compute')]};
  await auditThesisExperiment(p,async(_prompt,data)=>{
    assert.equal(data.materials[0].origin,'experiment-output');
    assert.equal(data.materials[0].runId,'local-4');
    assert.deepEqual(data.previousRun,{status:'ready',reason:'',materialIds:['scores']});
    assert.equal(data.previousMetrics[0].status,'compute');
    return {metrics:[],action:'none'};
  },{previous});
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(auditThesisExperiment(p,()=>assert.fail('cancelled'),{signal:controller.signal}),{name:'AbortError'});
});

test('stored CSV previews are discarded when their upload is missing; replacement bytes yield the current rows',async()=>{
  const p=paper();
  const ask=status=>async(_prompt,data)=>{
    const card=data.materials.find(m=>m.id==='scores');
    if (status==='missing') {
      assert.equal(card.table,undefined);
      assert.match(card.readIssue,/缺失/);
    } else assert.equal(card.table.rows[0]['人工评分'],'5');
    return {metrics:[metric('已有分值','supported',['scores'])],action:'none'};
  };
  const missing=await auditThesisExperiment(p,ask('missing'),{readFile:async()=>null});
  assert.equal(missing.metrics[0].status,'missing');
  const changed=await auditThesisExperiment(p,ask('present'),{readFile:async()=>new Blob(['任务,条件,人工评分\nA,完整,5'])});
  assert.equal(changed.metrics[0].status,'supported');
});

test('a hash-bound HTML proves artifact existence only; behavior uses separate recorded actions and outcomes',async()=>{
  const {createHash}=await import('node:crypto');
  const files = {demo:'<!doctype html><html><body>界面</body></html>', log:'动作,预期,实际\n点击查询,列表已打开,列表已打开\n提交表单,保存成功,服务错误'};
  const materials=Object.entries(files).map(([id,content])=>{
    const format=id==='demo'?'html':'csv';
    return {id,name:id+'.'+format,kind:'related',type:format,bytes:Buffer.byteLength(content),
      experiment:{runId:'run-3',artifactId:id,format,sha256:createHash('sha256').update(content).digest('hex')}};
  });
  const p={...paper(),materials};
  const items=[
    {...metric('提供 HTML 界面','supported',['demo']),claimType:'artifact',artifactFormat:'html'},
    {...metric('交付准确率曲线 PNG','supported',['demo']),claimType:'artifact',artifactFormat:'image'},
    metric('准确率','supported',['demo']),
    {...metric('查询交互可用','supported',['demo']),claimType:'behavior'},
    {...metric('查找结果','supported',['log']),claimType:'behavior',observation:{materialId:'log',operation:'点击查询',outcome:'列表已打开'}},
    {...metric('错误归因','supported',['log']),claimType:'behavior',observation:{materialId:'log',operation:'点击查询',outcome:'服务错误'}}
  ];
  const result=await auditThesisExperiment(p,async(_prompt,data)=>{
    const demo=data.materials.find(card=>card.id==='demo');
    assert.equal(demo.verifiedFile,true);
    assert.equal(demo.type,'html');
    assert.equal(demo.format,'html');
    assert.equal(demo.sha256,materials[0].experiment.sha256);
    assert.equal(demo.bytes,materials[0].bytes);
    assert.match(demo.verifiedFact,/交互/);
    assert.ok(!JSON.stringify(demo).includes('<html>'));
    return {metrics:items,action:'none'};
  },{readFile:async id=>new Blob([files[id]])});
  assert.deepEqual(result.metrics.map(m=>m.status),['supported','missing','missing','missing','supported','missing']);
  for (const present of ['corrupt','missingHash','absent']) {
    const current=structuredClone(p);
    if (present==='missingHash') delete current.materials[0].experiment.sha256;
    const verify=await auditThesisExperiment(current,async(_prompt,data)=>{
      const demo=data.materials.find(card=>card.id==='demo');
      assert.equal(demo.verifiedFile,false);
      assert.ok(demo.readIssue);
      return {metrics:[items[0]],action:'none'};
    },{readFile:async id=>present==='absent'?null:new Blob([present==='corrupt'?files[id].replace('界面','演示'):files[id]])});
    assert.equal(verify.metrics[0].status,'missing');
  }
});

test('a semantic schema mistake gets one bounded repair using the original returned IDs',async()=>{
  let calls=0;
  const outcome=await auditThesisExperiment(paper(),async(prompt,data)=>{
    calls++;
    if (calls===1) return {metrics:[metric('现有评分','supported',['人工记录.csv'])],action:'none'};
    assert.match(prompt,/YANJI_THESIS_EXPERIMENT_AUDIT_REPAIR/);
    assert.match(data.validationError,/人工记录\.csv/);
    assert.match(data.previousResponse,/人工记录\.csv/);
    assert.equal(data.materials.find(m=>m.name==='人工记录.csv').id,'scores');
    return {metrics:[metric('现有评分','supported',['scores'])],action:'none'};
  });
  assert.equal(calls,2);
  assert.deepEqual(outcome.metrics[0].materialIds,['scores']);
  calls=0;
  await assert.rejects(auditThesisExperiment(paper(),async()=>{calls++;return {unsupported:true};}),/完整/);
  assert.equal(calls,2);
  calls=0;
  await assert.rejects(auditThesisExperiment(paper(),async()=>{calls++;throw Error('HTTP 503');}),/503/);
  assert.equal(calls,1);
});


