// Exercise the packaged application's normal composer with a synthetic study.
// The optional loopback provider can be a real model. Never use the user's account/profile.
const {mkdtemp,mkdir,readFile,writeFile,rm,copyFile}=require('node:fs/promises');
const os=require('node:os'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {randomInt,randomUUID}=require('node:crypto');
const {_electron}=require('playwright-core');
const {startTestAccount}=require('../tests/fixtures/desktop-account.cjs');

async function main(){
  const temp=await mkdtemp(path.join(os.tmpdir(),'yanji-computer-accept-')),root=path.join(temp,'合成光谱实验');
  await mkdir(root);
  const level=randomInt(125,950),values=[level-18,level,level+18];
  await writeFile(path.join(root,'measurements.csv'),'peak\n'+values.join('\n'));
  await writeFile(path.join(root,'fit.py'),[
    'import csv, pathlib',
    'p=pathlib.Path(__file__).resolve().parent',
    'with (p/"measurements.csv").open() as f: vals=[int(row["peak"]) for row in csv.DictReader(f)]',
    'result="peak_mean="+str(sum(vals)//len(vals))',
    '(p/"fit-result.txt").write_text(result,encoding="utf-8")',
    'print(result,flush=True)',
    'import zlib, struct',
    'width,height=180,90',
    'pixels=bytearray([255])*(width*height*3)',
    'for n,v in enumerate(vals):',
    '    for y in range(84-int(60*(v-min(vals)+9)/(max(vals)-min(vals)+9)),84):',
    '        for x in range(18+n*53,46+n*53): pixels[(y*width+x)*3:(y*width+x)*3+3]=bytes([115,77,205])',
    'def chunk(name,data): return struct.pack("!I",len(data))+name+data+struct.pack("!I",zlib.crc32(name+data)&0xffffffff)',
    'rows=b"".join(bytes([0])+pixels[y*width*3:(y+1)*width*3] for y in range(height))',
    '(p/"fit-chart.png").write_bytes(bytes.fromhex("89504e470d0a1a0a")+chunk(b"IHDR",struct.pack("!2I5B",width,height,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(rows))+chunk(b"IEND",b""))'
  ].join('\n'));
  const account=await startTestAccount();
  const modelName=process.env.YANJI_QA_MODEL_NAME||'acceptance-fixture';
  let word,ui,server,modelUrl=process.env.YANJI_QA_MODEL_URL;
  if(!modelUrl){
    server=http.createServer(async(req,res)=>{
      res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','*');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
      if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
      try{
        let raw='';for await(const c of req)raw+=c;
        const data=JSON.parse(raw),calls=data.messages.filter(m=>m.role==='tool');console.log('fixture input',data.model,data.tools?.length||0);
        let message={role:'assistant',content:'{"skillIds":[]}'};
        if(data.tools?.length){
          const actions=[['command_run',{command:'python fit.py',outputPaths:'fit-result.txt'}],['desktop_list_apps',{}]];
          const step=actions[calls.length];
          message=step?{role:'assistant',content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:
            {role:'assistant',content:'已核实 peak_mean='+level+'，文件已保存。'};
        }
        if(data.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta:{content:message.content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');}
        else {res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}));}
      }catch(e){res.writeHead(500);res.end(e.message);}
    });
    await new Promise(ok=>server.listen(0,'127.0.0.1',ok));modelUrl='http://127.0.0.1:'+server.address().port+'/v1';
  }
  if(!['127.0.0.1','localhost'].includes(new URL(modelUrl).hostname))throw Error('QA 的模型适配器必须运行在本机。');
  const pkg=process.argv[2],env={...process.env,YANJI_LOCAL_ACCOUNT_URL:account.url};delete env.ELECTRON_RUN_AS_NODE;
  try{
    if(process.env.YANJI_QA_TEST_WORD==='1'){
      const {startTestWord}=await import('../tests/fixtures/desktop-word-instance.mjs');
      word=await startTestWord(root,{timeoutSeconds:100});
    }
    ui=await _electron.launch({executablePath:pkg||require('electron'),args:[...(pkg?[]:['.']),'--user-data-dir='+path.join(temp,'profile')],env,timeout:60000});
    ui.process().stderr?.on('data',b=>{const t=b.toString();if(/uncaught|error occurred in handler|syntaxerror/i.test(t))console.log('桌面进程',t.slice(0,700));});
    await ui.evaluate(({dialog,shell},folder)=>{
      globalThis.testPrompts=0;
      globalThis.testOpened=[];
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
      dialog.showMessageBox=async()=>{globalThis.testPrompts++;return {response:1};};
      shell.openPath=async file=>{globalThis.testOpened.push(file);return '';};
    },root);
    const page=await ui.firstWindow();page.setDefaultTimeout(30000);
    page.on('pageerror',error=>console.log('页面错误',error.message));
    await page.exposeFunction('qaTrace',record=>console.log('computer-event',JSON.stringify(record)));
    const login=page.locator('[data-team-form=login]');await login.waitFor();
    await login.locator('[name=username]').fill(account.username);await login.locator('[name=password]').fill(account.password);
    await login.locator('[type=submit]').click();await page.locator('#question').waitFor();
    await page.evaluate(async({modelName,modelUrl,userId})=>{
      const store=await import('./model-store.js');
      await store.initializeModelCredentials();
      store.saveModel({id:'qa-computer',name:modelName,model:modelName,baseUrl:modelUrl},'qa-loopback');
      store.selectModel('qa-computer');
      await window.yanjiDesktop.chooseWorkspace({projectId:userId+':workspace'});
      const all={files:true,command:true,browser:true,desktop:true};
      await window.yanjiDesktop.setAccessMode({mode:'full',capabilities:all});
      globalThis.toolReceipts=[];window.yanjiDesktop.onEvent(event=>{
        if(event.type==='tool-start'||event.type==='approval'||event.type==='tool-result'){
          const entry={type:event.type,name:event.name,kind:event.kind,ok:event.ok,exitCode:event.exitCode,error:event.error};
          globalThis.toolReceipts.push(entry);void globalThis.qaTrace(entry);
        }
      });
    },{modelName,modelUrl,userId:account.userId});
    const realBrowser=process.env.YANJI_QA_TEST_WEB==='1';
    let question='请在当前课题中实际运行已有的 fit.py（使用 python fit.py）。它会生成 fit-result.txt 和 fit-chart.png，调用时请把这两个文件都登记为输出。请报告实际的 peak_mean 数值，再用 Windows 软件工具核实本机是否安装 Microsoft Word。';
    if(realBrowser)question+='请在研迹专用浏览器访问 https://example.com/ 并报告页面标题。';
    if(word)question+='最后只操作我已打开的测试 Word 文档 '+word.file+'，用 appId=word 和标题包含 '+word.label+' 定位窗口，把刚生成的 '+path.join(root,'fit-chart.png')+' 插到唯一的 Results 标题下，保存此文档后再回复。';
    await page.locator('#question').fill(question);
    await page.locator('#question-form').evaluate(form=>form.requestSubmit());
    console.log('QA submitted',modelName);
    const deadline=Date.now()+(word?560000:process.env.YANJI_QA_MODEL_NAME?300000:55000);let diagnostic=0;
    while(Date.now()<deadline){
      const rows=await page.evaluate(()=>globalThis.toolReceipts||[]);
      if(Date.now()>diagnostic){diagnostic=Date.now()+20000;const diag=await page.locator('.message-content').allTextContents();console.log('QA status',page.url(),JSON.stringify(diag.map(v=>v.slice(-330))),diag.length?'':(await page.locator('body').innerText()).slice(-620));}
      if(rows.some(r=>r.type==='tool-result'&&r.ok===false)&&!process.env.YANJI_QA_MODEL_NAME)throw Error('样例工具失败：'+JSON.stringify(rows));
      if(rows.some(r=>r.type==='approval'))throw Error('本轮出现额外逐步审批：'+JSON.stringify(rows));
      const errors=await page.locator('.message-content .error-text,.message-content .inline-error,.message-content .error-message').allTextContents();
      if(errors.length)throw Error(errors.join(' '));
      const output=await page.locator('[data-open-artifact]').allTextContents();
      const replies=await page.locator('.reply-text').allTextContents();
      if(output.some(v=>v.includes('fit-result.txt')) && rows.some(r=>r.name==='desktop_list_apps'&&r.ok) &&
         (!realBrowser||rows.some(r=>r.name==='browser_open'&&r.ok)) && (!word||rows.some(r=>r.name==='desktop_save'&&r.ok)) && replies.some(v=>v.includes(String(level))&&(!realBrowser||/Example Domain/i.test(v))))break;
      if(await page.locator('#question-form').count() && rows.length && await page.getByText('重新生成',{exact:true}).count() && !output.length)break;
      await new Promise(ok=>setTimeout(ok,800));
    }
    const rows=await page.evaluate(()=>globalThis.toolReceipts||[]);
    assert(rows.some(r=>r.name==='command_run'&&r.ok),'没有成功执行研究命令：'+JSON.stringify(rows));
    assert(rows.some(r=>r.name==='desktop_list_apps'&&r.ok),'没有实际列出 Windows 应用：'+JSON.stringify(rows));
    if(realBrowser)assert(rows.some(r=>r.name==='browser_open'&&r.ok),'没有实际打开测试网页：'+JSON.stringify(rows));
    assert.equal(await readFile(path.join(root,'fit-result.txt'),'utf8'),'peak_mean='+level);
    if(word){
      assert(rows.some(r=>r.name==='desktop_save'&&r.ok),'Word 未保存');
      const {unzipSync}=await import('../public/vendor/fflate-0.8.2/esm/browser.js');
      const zip=unzipSync(await readFile(word.file)),png=await readFile(path.join(root,'fit-chart.png'));
      const match=Object.entries(zip).some(([entry,bytes])=>entry.startsWith('word/media/')&&png.equals(Buffer.from(bytes)));
      assert(match,'已保存的 Word 包中没有找到本次 Python 生成的 PNG');
      await page.locator('[data-open-artifact]').filter({hasText:path.basename(word.file)}).first().waitFor();
    }
    const card=page.locator('[data-open-artifact]').filter({hasText:'fit-result.txt'}).first();await card.waitFor();await card.click();
    const answer=(await page.locator('.reply-text').allTextContents()).join('\n');
    assert(answer.includes(String(level)),'最终回复缺少实测均值');
    if(realBrowser)assert(/Example Domain/i.test(answer),'最终回复缺少实测网页标题');
    await page.waitForTimeout(350);
    const checked=await ui.evaluate(()=>({opened:globalThis.testOpened,count:globalThis.testPrompts}));
    assert.equal(checked.count,1);assert(checked.opened.includes(path.join(root,'fit-result.txt')));
    if(word&&process.env.YANJI_QA_EVIDENCE_DIR){
      const dir=process.env.YANJI_QA_EVIDENCE_DIR;await mkdir(dir,{recursive:true});
      await copyFile(word.file,path.join(dir,'模型实测报告.docx'));
      await copyFile(path.join(root,'fit-chart.png'),path.join(dir,'实验数据图.png'));
      await copyFile(path.join(root,'fit-result.txt'),path.join(dir,'脚本计算结果.txt'));
    }
    if(process.env.YANJI_QA_SCREENSHOT)await page.screenshot({path:process.env.YANJI_QA_SCREENSHOT});
    console.log(JSON.stringify({model:modelName,packaged:!!pkg,peakMean:level,windows:rows.some(r=>r.name==='desktop_list_apps'&&r.ok),browser:realBrowser,wordFigure:!!word,
      calls:rows.filter(r=>r.type==='tool-result').map(r=>({name:r.name,ok:r.ok})),artifact:'fit-result.txt',persistentGrantPrompts:checked.count,perStepPrompts:rows.filter(r=>r.type==='approval').length}));
  }finally{
    await ui?.close().catch(()=>{});
    await word?.close().catch(()=>{});
    await account.close();if(server){server.closeAllConnections();server.close();}
    await rm(temp,{force:true,recursive:true,maxRetries:3,retryDelay:200}).catch(()=>{});
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
