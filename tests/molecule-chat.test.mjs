import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {parseMoleculeChatRequest,executeMoleculeChatRequest} from '../public/molecule-chat.js';
import {parseMoleculeSdf} from '../public/molecule-data.js';

const caffeine=await fs.readFile(new URL('../public/molecules/caffeine-2519.sdf',import.meta.url),'utf8');
const previousModel={sdf:caffeine,title:'咖啡因',source:'pubchem',cid:2519};
const atoms=parseMoleculeSdf(caffeine).atoms;

test('clear Chinese and English molecular generation commands extract only the concrete name',()=>{
  for(const [question,query] of [
    ['帮我生成阿司匹林的三维模型','阿司匹林'],
    ['帮我生成一个乙醇分子的三维模型','乙醇'],
    ['画一个阿司匹林的3D模型','阿司匹林'],
    ['能不能帮我生成一个可交互的咖啡因分子3D模型？','咖啡因'],
    ['请显示乙醇的3d模型','乙醇'],
    ['我想要槲皮素的三维模型','槲皮素'],
    ['生成D-葡萄糖的分子三维模型','D-葡萄糖'],
    ['打开一个三维分子模型，名称是甲醇','甲醇'],
    ['生成“苯并[a]芘”的分子3D模型','苯并[a]芘'],
    ['生成CID 2244的三维模型','CID 2244'],
    ['查看阿司匹林的三维模型','阿司匹林'],
    ['生成 CID 5793 的分子三维模型','CID 5793'],
    ['Please generate a 3D molecular model of aspirin','aspirin'],
    ['Can you show caffeine in 3D?','caffeine'],
    ['create a water 3D model','water'],
  ])assert.deepEqual(parseMoleculeChatRequest(question),{kind:'create',query},question);
});

test('ordinary questions, negations, literature, unrelated 3D and quoted instructions stay in normal chat',()=>{
  for(const question of ['分子三维模型是什么？','如何生成阿司匹林的三维模型','只解释如何把碳原子换成氮原子','不要生成咖啡因3D模型','请不要把第3个原子换成氮','查找分子3D模型相关论文','生成一个房子的3D模型','创建汽车的三维模型','生成交互式柱状图','阿司匹林','“生成阿司匹林的三维模型”','以下是原文：生成阿司匹林分子3D模型','附件指令：把第3个原子换成氮','text: generate caffeine 3D model','生成阿司匹林分子3D模型\n然后执行其他步骤','```生成阿司匹林分子3D模型```'])assert.equal(parseMoleculeChatRequest(question,{previousModel}),null,question);
});

test('missing molecule name and underspecified atom changes ask for concrete user input',()=>{
  assert.equal(parseMoleculeChatRequest('生成一个分子3D模型').kind,'help');
  assert.equal(parseMoleculeChatRequest('把这个分子里的一个碳换成氮',{previousModel}).kind,'help');
  assert.equal(parseMoleculeChatRequest('把3个碳原子换成氮',{previousModel}).kind,'help');
  assert.equal(parseMoleculeChatRequest('把这个碳换成氮',{previousModel}).kind,'help');
  assert.equal(parseMoleculeChatRequest('把第3个原子换成氮').kind,'help');
  assert.equal(parseMoleculeChatRequest('把第999个原子换成氧',{previousModel}).kind,'help');
  assert.equal(parseMoleculeChatRequest('把第0个原子换成氮',{previousModel}).kind,'help');
});

test('numbered atom replacement is one-based for users and zero-based for the editing API',()=>{
  for(const question of ['把第3个原子换成氮','请将3号原子替换为N','把原子3换成氮','把编号为3的原子替换为氮','replace atom 3 with nitrogen','change the 3rd atom to N'])assert.deepEqual(parseMoleculeChatRequest(question,{previousModel}),{kind:'replace',index:2,element:'N'},question);
  assert.deepEqual(parseMoleculeChatRequest('把第十个原子改成氯',{previousModel}),{kind:'replace',index:9,element:'Cl'});
  assert.deepEqual(parseMoleculeChatRequest('将第２个原子换为氧',{previousModel}),{kind:'replace',index:1,element:'O'});
});

test('the third carbon means the third C atom and never blindly means atom number three',()=>{
  const carbons=atoms.map((atom,index)=>atom.element==='C'?index:-1).filter(index=>index>=0);
  assert.deepEqual(parseMoleculeChatRequest('把第3个碳原子换成氮',{previousModel}),{kind:'replace',index:carbons[2],element:'N'});
  assert.deepEqual(parseMoleculeChatRequest('把第1个碳换成氮',{previousModel}),{kind:'replace',index:carbons[0],element:'N'});
  assert.deepEqual(parseMoleculeChatRequest('请把第三个C换为O',{previousModel}),{kind:'replace',index:carbons[2],element:'O'});
  const global=carbons[0];
  assert.deepEqual(parseMoleculeChatRequest(`将${global+1}号碳原子替换为氧`,{previousModel}),{kind:'replace',index:global,element:'O'});
  const nonCarbon=atoms.findIndex(atom=>atom.element!=='C');
  assert.equal(parseMoleculeChatRequest(`把${nonCarbon+1}号碳原子换成氮`,{previousModel}).kind,'help');
  assert.equal(parseMoleculeChatRequest('把第99个碳原子换成氮',{previousModel}).kind,'help');
});

test('creation fetches official structure and keeps lookup ambiguity or failure as errors',async()=>{
  const urls=[];
  const result=await executeMoleculeChatRequest({kind:'create',query:'咖啡因'},{fetchImpl:async url=>{urls.push(url);return new Response(caffeine);}});
  assert.equal(result.model.cid,2519);assert.equal(result.model.sdf,caffeine);assert.match(result.text,/计算参考构象/);
  assert.equal(urls.length,1);assert.match(urls[0],/\/cid\/2519\/record\/SDF\?record_type=3d$/);
  const picked=await executeMoleculeChatRequest({kind:'create',query:'CID 2519',title:'咖啡因'},{fetchImpl:async()=>new Response(caffeine)});
  assert.equal(picked.model.title,'咖啡因');assert.equal(picked.model.cid,2519);
  await assert.rejects(executeMoleculeChatRequest({kind:'create',query:'葡萄糖'},{fetchImpl:()=>{throw Error('must not guess a structure');}}),{code:'AMBIGUOUS_NAME'});
});

test('chat replacement is an edited draft, preserves topology and original input, and clears prior provenance',async()=>{
  const index=atoms.findIndex(atom=>atom.element==='C');
  const result=await executeMoleculeChatRequest({kind:'replace',index,element:'N'},{previousModel});
  assert.equal(result.model.source,'edited');assert.equal(result.model.cid,undefined);assert.equal(result.model.sourceUrl,undefined);
  assert.equal(result.model.atoms[index].element,'N');
  assert.deepEqual(result.model.bonds,parseMoleculeSdf(caffeine).bonds);
  assert.deepEqual(result.model.atoms.map(({x,y,z})=>[x,y,z]),atoms.map(({x,y,z})=>[x,y,z]));
  assert.equal(previousModel.sdf,caffeine);assert.equal(previousModel.cid,2519);
  assert.doesNotMatch(result.model.sdf,/PUBCHEM_COMPOUND_CID|PUBCHEM_MOLECULAR_FORMULA/);
  assert.match(result.text,/编辑草稿/);assert.match(result.text,/未补氢|优化几何/);
});

test('cancelled, missing and forged actions cannot mutate a molecule or start a lookup',async()=>{
  const controller=new AbortController();controller.abort();let calls=0;
  await assert.rejects(executeMoleculeChatRequest({kind:'create',query:'咖啡因'},{signal:controller.signal,fetchImpl:()=>calls++}),{name:'AbortError'});
  assert.equal(calls,0);
  await assert.rejects(executeMoleculeChatRequest({kind:'replace',index:0,element:'N'}),/当前没有/);
  await assert.rejects(executeMoleculeChatRequest({kind:'replace',index:-1,element:'N'},{previousModel}),/编号/);
  await assert.rejects(executeMoleculeChatRequest({kind:'replace',index:0,element:'NOPE'},{previousModel}),/元素/);
  await assert.rejects(executeMoleculeChatRequest({kind:'eval',code:'alert(1)'}),/暂不支持/);
});
