// Runs the installed (or development) application with an isolated profile,
// a synthetic project, and a loopback OpenAI-compatible fixture.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {_electron}=require('playwright-core');
const {startTestAccount}=require('../tests/fixtures/desktop-account.cjs');

async function main() {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-smoke-'));
  const root=path.join(temp,'实验课题');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root,'实验.csv'),'重复,数值\n1,12\n2,14\n3,16\n');
  await fs.writeFile(path.join(root,'草稿.md'),'# 结果\n待填写\n');
  const dataBefore=await fs.readFile(path.join(root,'实验.csv'));
  const stats={requests:0,native:0,reads:0,writes:0};
  let entryCheck='';
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Access-Control-Allow-Headers','*');
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
    try {
      let raw='';for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw);
      stats.requests++;
      let message={role:'assistant',content:'本机验收问答完成。'};
      if(!body.tools?.length && body.messages?.some(m=>typeof m.content==='string'&&m.content.includes('{"skillIds":[]}'))){
        message.content='{"skillIds":[]}';
      }
      if(body.tools?.length){
        stats.native++;
        assert(body.tools.some(t=>t.function.name==='read_file'));
        const replies=body.messages.filter(m=>m.role==='tool');
        function call(name,args) {
          return {role:'assistant',content:null,tool_calls:[{id:'call-'+stats.requests,type:'function',function:{name,arguments:JSON.stringify(args)}}]};
        }
        if(entryCheck && replies.length){
          assert(replies.at(-1).content.includes('3,16'));
          message={role:'assistant',content:entryCheck+'已核实三行实验记录。'};
        }else if(!replies.length)message=call('read_file',{path:'实验.csv'});
        else if(replies.length===1) {
          assert(replies[0].content.includes('3,16'),'provider received the approved synthetic rows');
          stats.reads++;
          message=call('propose_replace',{path:'草稿.md',oldText:'待填写',newText:'均值为 14。'});
        } else {
          const applied=replies.at(-1).content.includes('"applied":true');
          if(applied)stats.writes++;
          message={role:'assistant',content:applied?'已按确认写入实验结果。':'本轮未写入文件。'};
        }
      }
      if(body.stream){
        res.setHeader('Content-Type','text/event-stream');
        res.end('data: '+JSON.stringify({choices:[{index:0,delta:{content:message.content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
      }else{
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify({choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}));
      }
    }catch(error){res.writeHead(422);res.end(error.message);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const modelURL='http://127.0.0.1:'+server.address().port+'/v1';
  const packaged=process.argv[2];
  const account=await startTestAccount();
  const env={...process.env,YANJI_LOCAL_ACCOUNT_URL:account.url};delete env.ELECTRON_RUN_AS_NODE;
  let desktop;
  try{
    desktop=await _electron.launch({executablePath:packaged || require('electron'),
      args:[...(packaged?[]:['.']),'--user-data-dir='+path.join(temp,'profile')],env,timeout:60000});
    await desktop.evaluate(({dialog},folder)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
      dialog.showMessageBox=async()=>({response:1});
    },root);
    const page=await desktop.firstWindow();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const login = page.locator('form[data-team-form="login"]');
    await login.waitFor({timeout:25000});
    await login.locator('[name="username"]').fill(account.username);
    await login.locator('[name="password"]').fill(account.password);
    await login.locator('[type="submit"]').click();
    await page.locator('#question').waitFor({timeout:18000}).catch(async error=>{
      throw Error('登录后未进入工作台。页面内容：'+(await page.locator('body').innerText()).slice(-550)+'；'+errors.join(' | '),{cause:error});
    });
    await page.evaluate(async url=>{
      const modelStore=await import('./model-store.js');
      await modelStore.initializeModelCredentials();
      modelStore.saveModel({id:'desktop-smoke',model:'synthetic',name:'本机验收模型',baseUrl:url},'fixture-only');
      modelStore.selectModel('desktop-smoke');
    },modelURL);
    // Enter the actual daily chat, including first-use native folder selection.
    await page.locator('#question').fill('读取实验.csv，把草稿.md 中的待填写替换为三次测量的均值。');
    await page.locator('#question-form').evaluate(f=>f.requestSubmit());
    const confirm=async label=>{
      const button=page.getByRole('dialog').getByRole('button',{name:label,exact:true});
      try{await button.click({timeout:45000});}
      catch(error){throw Error('未出现「'+label+'」；页面：'+(await page.locator('body').innerText()).slice(-1200)+'；渲染错误：'+errors.join(' | ')+'；模型请求：'+JSON.stringify(stats),{cause:error});}
    };
    await confirm('选择文件夹');
    await confirm('允许本次发送');
    if(process.env.YANJI_SMOKE_SCREENSHOT){
      await page.getByRole('dialog').getByRole('button',{name:'确认执行',exact:true}).waitFor();
      await page.screenshot({path:process.env.YANJI_SMOKE_SCREENSHOT,scale:'css'});
    }
    await confirm('拒绝');
    await page.getByText('本轮未写入文件。',{exact:true}).first().waitFor();
    assert.match(await fs.readFile(path.join(root,'草稿.md'),'utf8'),/待填写/);
    await page.locator('#question').fill('再读实验表，按本次确认更新草稿。');
    await page.locator('#question-form').evaluate(f=>f.requestSubmit());
    await confirm('允许本次发送');
    await confirm('确认执行');
    await page.getByText('已按确认写入实验结果。',{exact:true}).first().waitFor();
    assert.equal(await fs.readFile(path.join(root,'草稿.md'),'utf8'),'# 结果\n均值为 14。\n');
    const report=await page.evaluate(async userId=>{
      const api=window.yanjiDesktop,projectId=userId+':workspace';
      const history=await api.listHistory({projectId});
      const record=history.find(h=>h.status==='applied');
      if(!record)throw Error('操作历史中没有本次写入。');
      await api.undo({projectId,id:record.id});
      const protectedValue=await api.sealCredential({value:'synthetic-key'});
      const credentialOK=protectedValue.startsWith('yanji-dpapi:')&&await api.openCredential({value:protectedValue})==='synthetic-key';
      const workspace=await api.getWorkspace({projectId});
      return {credentialOK,workspace:workspace.name};
    },account.userId);
    assert(report.credentialOK);
    assert.equal(await fs.readFile(path.join(root,'草稿.md'),'utf8'),'# 结果\n待填写\n');
    assert.deepEqual(await fs.readFile(path.join(root,'实验.csv')),dataBefore);
    assert.equal(stats.writes,1);
    assert.equal(stats.reads,2);
    await page.getByRole('button',{name:'保存到课题文件夹'}).last().click();
    await page.getByRole('dialog').getByLabel('文件路径').fill('运行记录.md');
    await page.getByRole('dialog').getByRole('button',{name:'保存',exact:true}).click();
    await page.getByRole('dialog').waitFor({state:'detached',timeout:12000});
    assert.match(await fs.readFile(path.join(root,'运行记录.md'),'utf8'),/已按确认写入实验结果/);
    for(const [route,label] of [['writing','论文对话'],['writing/academic','学术论文章节']]){
      entryCheck=label;
      await page.evaluate(route=>location.hash=route,route);
      const academic=route==='writing/academic';
      if (academic) {
        await page.locator('#academic-new-paper-entry').click();
        await page.locator('#academic-start-title').fill('桌面章节测试');
        const journals=page.locator('#academic-optional-journal');
        if(!await journals.evaluate(e=>e.open))await journals.locator('summary').click();
        await journals.locator('[data-journal-id="scientific-reports"] .writing-journal-card').click();
        await page.locator('#academic-start-submit').click();
      } else await page.waitForFunction(()=>location.hash==='#writing' && !!document.querySelector('#question-form'));
      const input=page.locator(academic?'#academic-instruction':'#question');
      await input.fill('读实验.csv，核对测量记录。');
      await page.locator(academic?'#academic-chat-form':'#question-form').evaluate(f=>f.requestSubmit());
      await confirm('允许本次发送');
      await page.getByText(label+'已核实三行实验记录。',{exact:false}).last().waitFor({timeout:20000});
    }
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({pass:true,packaged:!!packaged,...stats,...report}));
  } finally {
    if(desktop)await desktop.close();
    await account.close();
    server.closeAllConnections();server.close();
    // The temporary profile is owned exclusively by this invocation.
    await fs.rm(temp,{recursive:true,force:true,maxRetries:4,retryDelay:150}).catch(()=>{});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
