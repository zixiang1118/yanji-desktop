import test from './fixtures/desktop-window-test.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {startTestWord} from './fixtures/desktop-word-instance.mjs';

import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createWindowsTools}=require('../desktop/windows-tools.cjs');

test('real Word inserts a PNG under one heading, saves it and verifies the picture in the DOCX on disk',{
  skip:process.platform!=='win32',timeout:130000,
},async t=>{
  const tool=createWindowsTools();
  if(!(await tool.run('desktop_list_apps')).apps.some(a=>a.appId==='word')){
    await tool.dispose();t.skip('Word is not installed');return;
  }
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-word-figure-'));
  let fixture;
  t.after(async()=>{
    await tool.dispose();await fixture?.close();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:250});
  });
  fixture=await startTestWord(dir,{timeoutSeconds:60});
  const {file,image}=fixture;
  const [target]=(await tool.run('desktop_list_windows',{appId:'word',title:fixture.label})).windows;
  assert(target,'Dedicated Word document is missing.');
  const windowId=target.windowId;
  await tool.run('desktop_attach_window',{windowId});
  await assert.rejects(tool.run('desktop_word_insert_picture',{windowId,documentPath:file,imagePath:image,heading:'Ambiguous'}),/Heading/);
  const result=await tool.run('desktop_word_insert_picture',{windowId,documentPath:file,imagePath:image,heading:'Results'});
  assert.equal(result.inserted,true);assert.equal(result.pictureCountAfter,1);
  const saved=await tool.run('desktop_save',{windowId,path:file});
  assert.equal(saved.saved,true);assert.equal(saved.verifiedPictures,1);assert(saved.bytes>1000);
  await assert.rejects(tool.run('desktop_word_replace_text',{windowId,documentPath:file,oldText:'Ambiguous',newText:'New'}),/More than one/);
  const edit=await tool.run('desktop_word_replace_text',{windowId,documentPath:file,oldText:'Results',newText:'Study findings'});
  assert.equal(edit.replaced,true);
  assert.equal((await tool.run('desktop_save',{windowId,path:file})).saved,true);
  const {strFromU8,unzipSync}=await import('../public/vendor/fflate-0.8.2/esm/browser.js');
  const xml=strFromU8(unzipSync(await fs.readFile(file))['word/document.xml']);
  assert.match(xml,/Study findings/);
});
