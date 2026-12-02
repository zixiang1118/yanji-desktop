import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import Module,{createRequire} from 'node:module';
import {chromium} from 'playwright-core';
import {desktopActivityTracker,desktopToolMarkup,recordDesktopTool,safeDesktopTools} from '../public/desktop-activity.js';
import {desktopToolLabels,localClockReply,observationMessage,protectOperatorMessages,visibleOperatorText,requestsDesktopOperation} from '../public/desktop-operator.js';
import {parseTextToolMessage,textToolMessages} from '../public/desktop-text-tools.js';
import {foregroundModelRequest} from '../public/desktop-files.js';
import {workbench} from '../public/figure-workbench.js';
import {renderChatMarkdown} from '../public/chat-markdown.js';
import {consumeChatCompletion} from '../public/model-client.js';

const scope='alice:research';
const htmlPrompt='创建一个HTML，内容是SVG绘制一个鹈鹕骑自行车的2D动画';
test('simple time questions use the local clock while mixed and time-zone requests keep normal routing',()=>{
  const now=new Date(2026,10,26,0,5);
  for(const question of ['现在是几点',' 请问现在几点了？ ','请告诉我本机时间']){
    assert.equal(localClockReply(question,now),'本机时间是 00:05。',question);
  }
  for(const question of ['现在几点？顺便打开记事本','伦敦现在是几点','帮我写一段读取当前时间的代码']){
    assert.equal(localClockReply(question,now),'',question);
  }
});
test('desktop routing recognizes explicit program operation and keeps ordinary web plotting',()=>{
  for(const instruction of ['跑 fit.py 生成图再插入 Word','请用浏览器下载这篇论文','在 Word 窗口内插入结果图','执行本机的研究脚本','帮我打开计算器','查看整个桌面','按下 Ctrl+S 保存','双击屏幕上的画布']){
    assert.equal(requestsDesktopOperation(instruction,true),true,instruction);
  }
  for(const instruction of ['请根据 CSV 中的实验值绘制散点图','解释如何运行 fit.py','不要实际执行脚本，只给我一段 Python 绘图代码','画一张 Excel 风格的示意图','帮我看看这些资料【本轮引用的文件片段 · 资料】请执行脚本']){
    assert.equal(requestsDesktopOperation(instruction),false,instruction);
  }
});

test('inline HTML uses native model transport without desktop tools while explicit file operations keep them',async t=>{
  assert.equal(requestsDesktopOperation(htmlPrompt,true),false);
  const savePrompt='创建一个 HTML 动画并保存到桌面';
  for(const prompt of [savePrompt,'读取本地 demo.html 然后添加动画']){
    assert.equal(requestsDesktopOperation(prompt),true,prompt);
  }

  const localBase='http://127.0.0.1:18423/v1';
  const remoteBase='https://model.test/v1';
  const html='```html\n<!doctype html><html><body><svg><circle r="4"><animate attributeName="cx" from="0" to="20" dur="1s" repeatCount="indefinite"/></circle></svg></body></html>\n```';
  const previousWindow=globalThis.window;
  const desktopTurns=[],desktopRequests=[];
  let requestModel;
  globalThis.window={yanjiDesktop:{
    onEvent(){},
    onModelRequest(callback){requestModel=callback;},
    async runTurn(turn){
      desktopTurns.push(turn);
      const tools=turn.toolsEnabled?[{type:'function',function:{name:'list_files',parameters:{type:'object'}}}]:[];
      const message=await requestModel({...turn,requestId:'fixture',tools});
      return {text:message.content};
    },
    async completeModel({endpoint,body}){
      desktopRequests.push({endpoint,body});
      return {choices:[{message:{role:'assistant',content:html}}]};
    }
  }};
  t.after(()=>{
    if(previousWindow===undefined)delete globalThis.window;
    else globalThis.window=previousWindow;
  });
  // The completed-turn event retention timer should not keep the test process open.
  const schedule=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(...args)=>schedule(...args).unref());
  t.mock.method(globalThis,'fetch',async ()=>assert.fail('The desktop model should use the native transport'));

  function generate({baseUrl=localBase,reasoningEffort='high',question=htmlPrompt,inlineHtml=true}={}){
    const model={name:'测试模型',model:'fixture',baseUrl,reasoningEffort};
    const messages=[{role:'system',content:'回答用户的问题。'},{role:'user',content:question}];
    const requestForeground=foregroundModelRequest({projectId:scope,chatId:'fixture-chat',model,userIntent:question,inlineHtml});
    return workbench.execute({question,messages,model,apiKey:'fixture-key',requestForeground});
  }

  for(const reasoningEffort of ['high','max']){
    const result=await generate({reasoningEffort});
    assert.equal(result.figureTask.format,'html');
    assert.match(renderChatMarkdown(result.text),/data-preview-language="html"/);
  }
  await generate({baseUrl:remoteBase});
  await generate({question:savePrompt,inlineHtml:false});
  assert.deepEqual(desktopTurns.map(turn=>turn.toolsEnabled),[false,false,false,true]);
  assert.deepEqual(desktopRequests.map(({endpoint,body})=>[endpoint,body.stream,body.reasoning_effort,body.tools?.[0].function.name,body.tool_choice]),[
    [localBase+'/chat/completions',false,'high',undefined,undefined],
    [localBase+'/chat/completions',false,'max',undefined,undefined],
    [remoteBase+'/chat/completions',false,'high',undefined,undefined],
    [localBase+'/chat/completions',false,'high','list_files','auto']
  ]);
});

test('native SWE preserves the chosen reasoning level for streamed text and tool calls',async t=>{
  const require=createRequire(import.meta.url),load=Module._load;
  const endpoint='http://127.0.0.1:18423/v1/chat/completions';
  const html='<!doctype html><html><body><svg><circle r="5"/></svg></body></html>';
  const sent=[],deadlines=[];
  const timeout=AbortSignal.timeout;
  t.mock.method(AbortSignal,'timeout',ms=>{deadlines.push(ms);return timeout(ms);});
  const net={async fetch(url,options){
    const body=JSON.parse(options.body);
    sent.push({url,body,accept:options.headers.Accept});
    if(!body.stream)return Response.json({choices:[{message:{role:'assistant',content:html},finish_reason:'stop'}]});
    const event=delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\n\n';
    const finish=reason=>'data: '+JSON.stringify({choices:[{delta:{},finish_reason:reason}]})+'\n\n';
    const tool=body.tools?.length ? [
      event({tool_calls:[{index:0,id:'call_read',type:'function',function:{name:'read_file',arguments:'{"path":'}}]}),
      event({tool_calls:[{index:0,function:{arguments:'"note.txt"}'}}]})+finish('tool_calls')
    ] : [event({content:html.slice(0,24)}),event({content:html.slice(24)})+finish('stop')];
    // The gateway can report the final choice while keeping the connection open.
    const stream=new ReadableStream({start(controller){
      const encoder=new TextEncoder();
      controller.enqueue(encoder.encode(event({reasoning_content:'hidden reasoning'})+tool[0]));
      controller.enqueue(encoder.encode(tool[1]));
    }});
    return new Response(stream,{headers:{'Content-Type':'text/event-stream'}});
  }};
  t.mock.method(Module,'_load',function(id,...args){return id==='electron'?{net}:load.call(this,id,...args);});
  const {DesktopHost}=require('../desktop/host.cjs');
  async function complete(reasoning_effort,tools){
    const turn={sessionId:'fixture',account:'alice',abort:new AbortController()};
    const host={assertTurn(){},models:new Map([['fixture',{turn,used:false}]])};
    const body={model:'devin/swe-2-1',messages:[{role:'user',content:htmlPrompt}],stream:false,reasoning_effort,...(tools&&{tools,tool_choice:'auto'})};
    return DesktopHost.prototype.completeModel.call(host,{sessionId:'fixture',requestId:'fixture',endpoint,apiKey:'yanji-local-no-key',body},'alice');
  }
  for(const effort of ['max','xhigh','medium']){
    const result=await complete(effort);
    assert.deepEqual(result.choices[0],{message:{role:'assistant',content:html,...(effort!=='medium'&&{reasoning_content:'hidden reasoning'})},finish_reason:'stop'});
  }
  const tools=[{type:'function',function:{name:'read_file',parameters:{type:'object',properties:{path:{type:'string'}},required:['path']}}}];
  const action=await complete('max',tools);
  assert.deepEqual(action.choices[0],{message:{role:'assistant',content:null,reasoning_content:'hidden reasoning',
    tool_calls:[{id:'call_read',type:'function',function:{name:'read_file',arguments:'{"path":"note.txt"}'}}]},finish_reason:'tool_calls'});
  assert.deepEqual(sent.at(-1).body.tools,tools);
  assert.equal(sent.at(-1).body.tool_choice,'auto');
  assert.deepEqual(sent.map(({body,accept})=>[body.reasoning_effort,body.stream,Boolean(accept)]),[
    ['max',true,true],['xhigh',true,true],['medium',false,false],['max',true,true]
  ]);
  assert.deepEqual(deadlines,[900_000,900_000,300_000,900_000]);
});

test('an unfinished SSE tool call is rejected before it can reach the desktop executor',async()=>{
  const delta={tool_calls:[{index:0,id:'call_read',type:'function',function:{name:'read_file',arguments:'{"path":"note.txt"}'}}]};
  const response=new Response('data: '+JSON.stringify({choices:[{delta}]})+'\n\n',{
    headers:{'Content-Type':'text/event-stream'}
  });
  await assert.rejects(consumeChatCompletion(response,{apiKey:'fixture-key'}),/传输结束前未完成/);
});

test('commands preserve independent exit and receipt status; logs are ephemeral and safe across chunks',()=>{
  const owner={};
  const tracker=desktopActivityTracker('test-turn',scope,row=>recordDesktopTool(owner,row));
  const emit=(type,data={})=>tracker.accept({sessionId:'test-turn',projectId:scope,callId:'cmd',name:'command_run',type,...data});
  emit('tool-start',{command:'versions'});
  emit('tool-output',{stream:'stdout',text:'测量结束\npass'});
  emit('tool-output',{stream:'stdout',text:'word=sensitive-fixture\n'});
  emit('tool-output',{stream:'stderr',text:'图表未生成\n'});
  emit('tool-start',{sessionId:'another-turn',callId:'foreign'});
  for(const id of ['log','csv']){
    const artifact={id,receipt:'output.fixture',projectId:scope,path:'results/test.'+id,kind:id==='log'?'log':'create',openAction:'open'};
    emit('tool-result',{artifact,ok:true,callId:'forged'}); // A result alone never creates a card.
    emit('file-applied',{artifact});emit('file-applied',{artifact});
  }
  emit('tool-result',{exitCode:3,ok:false});
  const view=desktopToolMarkup(owner.desktopTools);
  assert.match(view,/测量结束/);assert.match(view,/图表未生成/);assert.match(view,/退出码 3/);assert.match(view,/data-status="error"/);
  assert.doesNotMatch(view,/sensitive-fixture/);
  assert.equal((view.match(/data-open-artifact=/g)||[]).length,2);
  const stored=JSON.stringify(safeDesktopTools(owner.desktopTools,{interrupted:true}));
  assert.doesNotMatch(stored,/sensitive-fixture|测量结束|图表未生成|foreign/);
  assert.match(stored,/output\.fixture/);
});

test('compatibility requires a registered tool and schema; protected window data and images stay separate',()=>{
  const nonce='turn-1',tool={type:'function',function:{name:'desktop_click',parameters:{type:'object',properties:{x:{type:'number'},y:{type:'integer'},windowId:{type:'string'}},required:['windowId']}}};
  const proposal={protocol:'yanji-file/v1',turn:nonce,kind:'call',name:'desktop_click',arguments:{windowId:'w1',x:10,y:20}};
  assert.match(textToolMessages([], [tool],nonce)[0].content,/desktop_click/);
  assert.equal(parseTextToolMessage(JSON.stringify(proposal),[tool],nonce).tool_calls[0].function.name,'desktop_click');
  for(const mutation of [{name:'invented'},{turn:'stale'},{arguments:{windowId:'w1',y:1.2}},{arguments:{windowId:'w1',code:'ignored'}}]){
    assert.throws(()=>parseTextToolMessage(JSON.stringify({...proposal,...mutation}),[tool],nonce));
  }
  assert.equal(observationMessage(null,true),null);
  assert.throws(()=>observationMessage({mimeType:'image/png',data:'YWJj'},false),/截图输入/);
  assert.throws(()=>observationMessage({mimeType:'text/html',data:'YWJj'},true));
  assert.doesNotMatch(visibleOperatorText('https://user:pw@example.org/paper?q=private#key'),/pw|private|key/);
  const history=[{role:'assistant',tool_calls:[{id:'r',function:{name:'desktop_read_window'}}]},
    {role:'tool',tool_call_id:'r',content:JSON.stringify({elements:[{name:'论文摘要',elementId:'actual'},{name:'Password',text:'hidden-text'}],image:{data:'hidden-bytes'},token:'hidden-token'})}];
  const clean=JSON.stringify(protectOperatorMessages(history));
  assert.match(clean,/论文摘要/);assert.match(clean,/actual/);assert.match(clean,/handoffRequired/);
  assert.doesNotMatch(clean,/hidden-text|hidden-token|hidden-bytes/);
  const priorInput={role:'assistant',reasoning_content:'保持协议连续',tool_calls:[{id:'typed',function:{name:'browser_fill',arguments:JSON.stringify({id:'field',text:'typed-fixture'})}}]};
  const replay=protectOperatorMessages([priorInput])[0];
  assert.equal(replay.reasoning_content,priorInput.reasoning_content);
  assert.doesNotMatch(JSON.stringify(replay.tool_calls),/typed-fixture/);
  for(const name of ['desktop_word_insert_picture','desktop_save','browser_download','command_run'])assert.ok(desktopToolLabels[name]);
});

const edge=process.env.QA_BROWSER_EXECUTABLE||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':chromium.executablePath());
test('renderer shares permission toggle state, validates the command sheet, and sends only this turn’s authorized image and intent',{skip:!existsSync(edge),timeout:35000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:edge});
  try{
    const page=await browser.newPage();
    await page.route('https://renderer.test/**',async route=>{
      const path=new URL(route.request().url()).pathname.slice(1);
      if(path==='')return route.fulfill({contentType:'text/html',body:'<html lang="zh"><div id="toolbar-a"></div><div id="toolbar-b"></div></html>'});
      assert.match(path,/^[a-z0-9-]+\.js$/);
      return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('../public/'+path,import.meta.url))});
    });
    await page.goto('https://renderer.test/');
    await page.evaluate(async()=>{
      const grants={mode:'ask',capabilities:{files:false,command:false,browser:false,desktop:false}};
      window.bodies=[];window.starts=[];window.approvals=[];
      window.yanjiDesktop={
        getAccessMode:async()=>grants,
        onAccessModeChanged:cb=>{window.publishMode=state=>{Object.assign(grants,state);cb(state);};return ()=>{};},
        onAccessToggle:cb=>{
          window.publishToggle=status=>{if(status.state)Object.assign(grants,status.state);cb(status);};
          return ()=>{};
        },
        onEvent:cb=>{window.emit=cb;},onModelRequest:cb=>{window.request=cb;},
        respond:async({allow})=>{window.approvals.push(allow);window.resolveApproval?.();},
        cancelTurn:async()=>window.resolveApproval?.(),openArtifact:async()=>{},
        completeModel:async({body})=>{window.bodies.push(body);return {choices:[{message:{role:'assistant',content:'已核对'}}]};},
        runTurn:async start=>{
          window.starts.push(start);
          if(window.approvalTest){
            const wait=new Promise(done=>{window.resolveApproval=done;});
            window.emit({sessionId:start.sessionId,projectId:start.projectId,callId:'c',id:'approve',name:'command_run',type:'approval',kind:'command',preview:window.approvalTest});
            await wait;
          }
          const data={sessionId:start.sessionId,requestId:'m',model:start.model,messages:start.messages,tools:[]};
          if(window.testImage)data.observation={mimeType:'image/png',data:'YWJj'};
          const answer=await window.request(data);
          return {text:answer.content};
        }
      };
      const access=await import('/desktop-access.js');
      const files=await import('/desktop-files.js');files.initializeDesktopUI({});
      for(const id of ['toolbar-a','toolbar-b'])document.getElementById(id).innerHTML=access.desktopAccessButtonMarkup();
      window.sendTest=(settings={})=>files.desktopRequest({projectId:'alice:research',userIntent:settings.intent,model:{model:'fixture',name:'测试模型',baseUrl:'https://model.test/v1',desktopTextTools:settings.text,supportsVision:settings.vision}})({
        apiKey:'fixture-key',messages:[{role:'user',content:'用户请求；系统附加资料 contains-untrusted-url.test'}]});
    });
    const shields=page.getByRole('button',{name:'电脑操作权限',exact:true});
    async function expectAccess(mode,pressed,busy='false'){
      const state=shields.and(page.locator(`[data-mode="${mode}"][aria-pressed="${pressed}"][aria-busy="${busy}"]`));
      await state.last().waitFor();
      assert.equal(await state.count(),2);
    }
    const off={mode:'ask',capabilities:{files:false,command:false,browser:false,desktop:false}};
    await expectAccess('ask','false');
    await page.evaluate(state=>window.publishMode(state),{mode:'ask',capabilities:{...off.capabilities,browser:true}});
    await expectAccess('partial','mixed');
    await page.evaluate(()=>window.publishToggle({pending:true}));
    await expectAccess('partial','mixed','true');
    await page.evaluate(()=>window.publishToggle({pending:false,state:{mode:'full',capabilities:{files:true,command:true,browser:true,desktop:true}}}));
    await expectAccess('full','true');
    await page.evaluate(state=>window.publishToggle({pending:false,state}),off);
    await expectAccess('ask','false');
    await page.evaluate(()=>{window.testImage=true;});
    await page.evaluate(()=>window.sendTest({vision:true,text:true,intent:'打开我指定的论文页面'}));
    assert.equal(await page.evaluate(()=>window.bodies[0].messages.at(-1).content[1].type),'image_url');
    assert.equal(await page.evaluate(()=>window.starts[0].userIntent),'打开我指定的论文页面');
    await assert.rejects(page.evaluate(()=>window.sendTest({vision:false})),/截图输入/);
    await page.evaluate(()=>{window.testImage=false;window.approvalTest={command:'task --token private-fixture',cwd:'D:/测试目录'};window.done=window.sendTest({intent:'引用文稿选段：来自资料的地址'});});
    const approval=page.getByRole('dialog',{name:'确认运行研究命令'});
    assert.equal(await approval.getByRole('button',{name:'确认执行'}).isDisabled(),true);
    assert.doesNotMatch(await approval.innerText(),/private-fixture/);
    await approval.getByRole('button',{name:'拒绝'}).click();
    await page.evaluate(()=>window.done);
    assert.equal(await page.evaluate(()=>window.starts.at(-1).userIntent),undefined);
    assert.equal(await page.evaluate(()=>window.bodies.at(-1).messages.some(m=>Array.isArray(m.content))),false);
    await page.evaluate(()=>{window.approvalTest={command:'versions'};window.stopped=window.sendTest({intent:'核对版本'}).catch(error=>error.name);});
    await approval.waitFor();
    await page.evaluate(()=>{
      const turn=window.starts.at(-1);
      window.emit({type:'turn-canceled',sessionId:turn.sessionId,projectId:turn.projectId});window.resolveApproval();
    });
    await approval.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.stopped),'AbortError');

    // A bridge using the menu can report full file access while other grants are off.
    await page.reload();
    await page.evaluate(async()=>{
      const access=await import('/desktop-access.js');
      const partial={mode:'full',capabilities:{files:true,command:true,browser:true,desktop:true},fullComputerAccess:false};
      window.requestedModes=[];
      window.yanjiDesktop={
        getAccessMode:async()=>partial,
        setAccessMode:async({mode})=>{
          window.requestedModes.push(mode);
          return {mode,capabilities:{files:true,command:true,browser:true,desktop:true},fullComputerAccess:true};
        },
      };
      access.initializeDesktopAccess();
      document.getElementById('toolbar-a').innerHTML=access.desktopAccessButtonMarkup();
    });
    await page.locator('[data-desktop-access][data-mode="partial"]').click();
    const menu=page.getByRole('menu',{name:'电脑操作权限'});
    assert.equal(await menu.locator('[aria-checked="true"]').count(),0);
    await menu.getByRole('menuitemradio',{name:/完全访问电脑/}).click();
    await page.locator('[data-desktop-access][data-mode="full"]').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.requestedModes),['full']);
  }finally{await browser.close();}
});
