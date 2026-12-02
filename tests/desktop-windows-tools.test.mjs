import test from './fixtures/desktop-window-test.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createWindowsTools}=require('../desktop/windows-tools.cjs');
const fixtureSource=`
using System; using System.Windows; using System.Windows.Controls; using System.Windows.Automation; using System.IO;
public class LabWindow:Window {
    [STAThread] public static void Main(string[] argv) {
        var app=new Application();var win=new Window{Title="Yanji UIA synthetic lab",Width=420,Height=240,WindowStartupLocation=WindowStartupLocation.CenterScreen};
        var panel=new StackPanel{Margin=new Thickness(20)};var editor=new TextBox();
        AutomationProperties.SetName(editor,"Sample note");
        var save=new Button{Content="Save note"};var protect=new Button{Content="Protected field"};
        var browse=new Button{Content="Browse test files"};
        browse.Click+=(s,e)=>win.Dispatcher.BeginInvoke(new Action(()=>{
            var picker=new Microsoft.Win32.OpenFileDialog{Title="Yanji synthetic file chooser",InitialDirectory=Path.GetDirectoryName(argv[0]),Filter="Test files|*.yanji-test"};
            picker.ShowDialog(win);
        }));
        save.Click+=(s,e)=>File.WriteAllText(argv[0],editor.Text);
        protect.Click+=(s,e)=>{panel.Children.Remove(editor);panel.Children.Add(new PasswordBox());};
        panel.Children.Add(editor);panel.Children.Add(save);panel.Children.Add(browse);panel.Children.Add(protect);win.Content=panel;
        win.ContentRendered+=(s,e)=>{win.Activate();editor.Focus();File.WriteAllText(argv[0]+".ready","1");};
        app.Run(win);
    }
}`;

test('full access discovers an unlisted Windows app, reads/clicks/types, captures PNG and refuses protected controls',{
  skip:process.platform!=='win32',timeout:100000,
},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-window-'));
  const src=path.join(dir,'lab.cs'),exe=path.join(dir,'lab.exe'),result=path.join(dir,'result.txt');
  await fs.writeFile(src,fixtureSource);
  const compiler=path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  const wpf=path.join(path.dirname(compiler),'WPF');
  await promisify(execFile)(compiler,['/nologo','/target:winexe',...['WindowsBase','PresentationCore','PresentationFramework','UIAutomationTypes']
    .map(n=>'/reference:'+path.join(wpf,n+'.dll')),'/reference:System.Xaml.dll','/out:'+exe,src],{windowsHide:true});
  const child=spawn(exe,[result],{stdio:'ignore',windowsHide:false});
  const exited=once(child,'exit');
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});});
  const until=Date.now()+10000;
  while(!await fs.stat(result+'.ready').then(()=>true,()=>false)){
    if(Date.now()>until)throw Error('Synthetic window failed to start');
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  const tool=createWindowsTools();
  t.after(()=>tool.dispose());
  const fullRun=(name,args)=>tool.run(name,args,{fullAccess:true});
  const title='Yanji UIA synthetic lab',appId='process:'+child.pid;
  const restricted=await tool.run('desktop_list_windows',{title,fullAccess:true});
  assert.deepEqual(restricted.windows,[]);
  const matches=(await fullRun('desktop_list_windows',{appId,title})).windows;
  assert.equal(matches.length,1);
  const {windowId}=matches[0];
  assert.equal(matches[0].appName,'lab');
  await assert.rejects(fullRun('desktop_read_window',{windowId}),/附着/);
  await assert.rejects(tool.run('desktop_attach_window',{windowId}),/unavailable/i);
  await fullRun('desktop_attach_window',{windowId});
  const read=()=>fullRun('desktop_read_window',{windowId});
  const control=async name=>{
    const {elements}=await read();
    const target=elements.find(el=>el.name===name);
    assert(target,'Missing fixture control '+name+' in '+JSON.stringify(elements));return target.elementId;
  };
  const note=await control('Sample note');
  await fullRun('desktop_type',{windowId,elementId:note,text:'样本 S-116 已完成'});
  await assert.rejects(fullRun('desktop_type',{windowId,elementId:note,text:'stale'}),/重新读取/);
  await fullRun('desktop_click',{windowId,elementId:await control('Save note')});
  assert.equal(await fs.readFile(result,'utf8'),'样本 S-116 已完成');
  const picture=await fullRun('desktop_screenshot',{windowId});
  assert.equal(picture.image.mimeType,'image/png');assert(picture.width>100);
  assert.equal(Buffer.from(picture.image.data,'base64').subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  await fullRun('desktop_click',{windowId,elementId:await control('Protected field')});
  await assert.rejects(fullRun('desktop_screenshot',{windowId}),/protected/i);
  assert(!(await read()).elements.some(el=>el.name==='Sample note'));
  await fullRun('desktop_click',{windowId,elementId:await control('Browse test files')});
  const dialogTitle='Yanji synthetic file chooser';
  const untilDialog=Date.now()+15000;
  let fixtureWindows,dialogs;
  do{
    fixtureWindows=(await fullRun('desktop_list_windows',{appId})).windows;
    dialogs=fixtureWindows.filter(win=>win.title===dialogTitle);
  }while(!dialogs.length && Date.now()<untilDialog);
  assert.equal(dialogs.length,1,'Expected a standard Open dialog among '+JSON.stringify(fixtureWindows));
  const dialogId=dialogs[0].windowId;
  assert.deepEqual((await tool.run('desktop_list_windows',{title:dialogTitle})).windows,[]);
  await fullRun('desktop_attach_window',{windowId:dialogId});
  const untilControls=Date.now()+12000;
  let editor;
  do{
    const dialog=await fullRun('desktop_read_window',{windowId:dialogId});
    editor=dialog.elements.find(el=>el.role==='Edit'&&el.enabled);
  }while(!editor && Date.now()<untilControls);
  assert(editor,'The standard Open dialog must expose an editable control');
  assert.equal((await fullRun('desktop_type',{windowId:dialogId,elementId:editor.elementId,text:'yanji-dialog-test'})).entered,true);
  await tool.dispose();
  assert.doesNotThrow(()=>process.kill(child.pid,0));
});
