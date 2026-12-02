import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {isKnowledgeAccessQuery} from '../public/knowledge-overview.js';
import {resolveResearchSourcePolicy} from '../public/research-sources.js';
import {parseMoleculeChatRequest} from '../public/molecule-chat.js';
import {isAtccRequest} from '../public/atcc-workbench.js';
import {savedMolecule} from '../public/molecule-viewer.js';
import {workbench as realWorkbench} from '../public/figure-workbench.js';
import {documentExportRequest,documentExportInstruction} from '../public/document-export-intent.js';
import {paperChatMetadata} from '../public/paper-chat.js';
const source=await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
const sdf=await fs.readFile(new URL('../public/molecules/caffeine-2519.sdf',import.meta.url),'utf8');
const sample={sdf,title:'咖啡因',source:'pubchem',cid:2519};
const from=source.indexOf('async function sendMoleculeConversation('),to=source.indexOf('\nfunction safeKnowledgeHits',from);
const effectiveMessageTextLine=source.split(/\r?\n/).find(line=>line.startsWith('function effectiveMessageText('));
assert.ok(effectiveMessageTextLine);

function harness({question='生成咖啡因的三维模型',history=[],attachments=[],run}={}){
  const create=new Function('parseMoleculeChatRequest','savedMolecule','resolveResearchSourcePolicy','isKnowledgeAccessQuery','isAtccRequest','documentExportRequest','documentExportInstruction','paperChatMetadata','options',`
    let requestState=null,enhancementState=null,attachmentBatchVersion=0,questionDraft=options.question,currentProject='project-a',route='home',pendingAttachments=options.attachments;
    const desktopAvailable=()=>false,desktopScope=()=>'',foregroundModelRequest=()=>undefined;
    // Molecule routing is exercised from the daily chat workspace.
    const activePaperMetadata=()=>({}),isChatRoute=()=>['home','assistant','writing'].includes(route);
    const data={currentChat:'chat-a',chats:[{id:'chat-a',messages:options.history,project:'project-a'}]},calls=[];
    const document={querySelector(){return {value:options.question}},querySelectorAll(){return []}};
    const resetPromptEnhancement=()=>{},attachmentsBusy=()=>false,toast=()=>{},uid=()=> 'new',today=()=> '2026-10-25',render=()=>{},scrollConversation=()=>{},save=()=>true;
    const initializeModelCredentials=async()=>{};
    const getSkillSelectionMode=()=>'off',getSelectedFigureSkillIds=()=>[],getFigureSkill=()=>null;
    const resolveSkillSelection=async()=>({skillIds:[],selection:'off'});
    const usesProvidedMaterialsOnly=()=>false,getSelectedFigureSkills=()=>[],getFigureOutputPreference=()=> 'text',getSelectedModel=()=>null,getModelKey=()=>'',shouldSearchLiterature=()=>false,selectLiteratureProviders=()=>[],modelForm=()=>calls.push('model-form');
    const knowledge={sourceMode:()=> 'local'};
    const workbench={isBusy:()=>false,getRequest:()=>({referenceImages:[],revision:null}),clearPending(){},preflight:()=>false,getTask:()=>({format:'text',isFigure:false}),hasVisionFor:()=>false,safeMoleculeChoices:options.safeChoices};
    const executeMoleculeChatRequest=async(request,settings)=>{calls.push({request,settings});return options.run?options.run(request,settings):{model:options.sample,text:'已生成真实结构。'}};
    ${effectiveMessageTextLine}
    ${source.slice(from,to)}
    return {data,calls,send:sendQuestion,choose:chooseConversationMolecule,stop:()=>requestState?.controller.abort(),busy:()=>!!requestState,draft:()=>questionDraft};
  `);
  return create(parseMoleculeChatRequest,savedMolecule,resolveResearchSourcePolicy,isKnowledgeAccessQuery,isAtccRequest,documentExportRequest,documentExportInstruction,paperChatMetadata,{question,history,attachments,run,sample,safeChoices:realWorkbench.safeMoleculeChoices});
}

test('a natural language molecule command runs before model-key and document-retrieval flows',async()=>{
  const app=harness();await app.send();
  assert.equal(app.calls.length,1);assert.equal(app.calls[0].request.kind,'create');
  const messages=app.data.chats[0].messages;
  assert.equal(messages[0].text,'生成咖啡因的三维模型');assert.equal(messages[1].moleculeModel.sdf,sdf);
  assert.equal(messages[1].source,'分子 3D 工具');assert.equal(messages[1].status,'complete');assert.equal(app.busy(),false);
});

test('atom replacement receives the last real molecule in this conversation',async()=>{
  const app=harness({question:'把第3号原子换成氮',history:[{role:'assistant',text:'咖啡因',moleculeModel:sample}]});
  await app.send();assert.equal(app.calls[0].request.kind,'replace');assert.equal(app.calls[0].request.index,2);assert.equal(app.calls[0].settings.previousModel.cid,2519);
});

test('candidate selection only uses the stored verified CID and not arbitrary URL data',async()=>{
  const app=harness({history:[{role:'assistant',text:'请选择',moleculeChoices:[{cid:5793,title:'D-葡萄糖',url:'https://evil.invalid'}]}]});
  await app.choose(0,0);assert.equal(app.calls[0].request.query,'CID 5793');assert.equal(app.calls[0].request.title,'D-葡萄糖');
  assert.equal(JSON.stringify(app.calls).includes('evil.invalid'),false);
  assert.equal(app.draft(),'生成咖啡因的三维模型','choosing a candidate preserves an unrelated unsent draft');
});

test('attached material is not silently sent to the molecule-name lookup route',async()=>{
  const app=harness({attachments:[{status:'ready',text:'private source'}]});await app.send();assert.deepEqual(app.calls,['model-form']);
});

test('stopping a molecule operation leaves no completed or fabricated model',async()=>{
  const app=harness({run:(_,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('stopped','AbortError'))))});
  const pending=app.send();assert.equal(app.busy(),true);app.stop();await pending;
  const reply=app.data.chats[0].messages.at(-1);assert.equal(reply.status,'stopped');assert.equal(reply.moleculeModel,undefined);assert.equal(app.busy(),false);
});
