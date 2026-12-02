import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {crc32} from 'node:zlib';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createWindowsTools}=require('../../desktop/windows-tools.cjs');
const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');

// A stored ZIP with exactly three XML entries forms a valid minimal DOCX. This
// creates no Office documents in any user's pre-existing Word process.
function docx() {
  const parts={
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+
      ['Results','Sample content.','Ambiguous','Ambiguous'].map(s=>'<w:p><w:r><w:t>'+s+'</w:t></w:r></w:p>').join('')+'<w:sectPr/></w:body></w:document>',
  };
  const files=[],dirs=[];let offset=0,directoryBytes=0;
  for(const [key,text] of Object.entries(parts)){
    const name=Buffer.from(key),data=Buffer.from(text),crc=crc32(data);
    const f=Buffer.alloc(30);f.writeUInt32LE(0x04034b50);f.writeUInt16LE(20,4);f.writeUInt16LE(0x21,12);
    f.writeUInt32LE(crc,14);f.writeUInt32LE(data.length,18);f.writeUInt32LE(data.length,22);f.writeUInt16LE(name.length,26);
    files.push(f,name,data);
    const d=Buffer.alloc(46);d.writeUInt32LE(0x02014b50);d.writeUInt16LE(20,4);d.writeUInt16LE(20,6);d.writeUInt16LE(0x21,14);
    d.writeUInt32LE(crc,16);d.writeUInt32LE(data.length,20);d.writeUInt32LE(data.length,24);d.writeUInt16LE(name.length,28);d.writeUInt32LE(offset,42);
    dirs.push(d,name);directoryBytes+=46+name.length;offset+=30+name.length+data.length;
  }
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(3,8);end.writeUInt16LE(3,10);
  end.writeUInt32LE(directoryBytes,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...files,...dirs,end]);
}
export async function startTestWord(directory,{timeoutSeconds=90}={}) {
  const label='spectra-study-'+randomUUID().slice(0,8),file=path.join(directory,label+'.docx'),image=path.join(directory,'figure.png');
  await fs.mkdir(directory,{recursive:true});
  await fs.writeFile(file,docx(),{flag:'wx'});
  await fs.writeFile(image,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/fs8AAAAASUVORK5CYII=','base64'),{flag:'wx'});
  const registered=await promisify(execFile)(shell,['-NoProfile','-NonInteractive','-Command',
    "(Get-Item 'HKLM:/SOFTWARE/Microsoft/Windows/CurrentVersion/App Paths/WINWORD.EXE').GetValue('')"],{windowsHide:true});
  const exe=registered.stdout.trim().replace(/^"|"$/g,'');
  const child=spawn(exe,['/n','/q','/a',file],{windowsHide:false,stdio:'ignore'});
  const ended=once(child,'exit');
  let closed=false;
  const close=async()=>{
    if(closed)return;closed=true;
    // This dedicated /n process opened only the uniquely named disposable file.
    if(child.exitCode===null&&child.signalCode===null){child.kill();await ended;}
  };
  const tool=createWindowsTools();
  try {
    const deadline=Date.now()+Math.min(300,Math.max(10,timeoutSeconds))*1000;
    while(Date.now()<deadline) {
      const {windows}=await tool.run('desktop_list_windows',{appId:'word',title:label});
      if(windows.length===1)return {file,image,label,heading:'Results',pid:child.pid,close};
      if(child.exitCode!==null)throw Error('Dedicated WINWORD instance exited without opening the document.');
      await new Promise(resolve=>setTimeout(resolve,350));
    }
    throw Error('Dedicated Word document is not visible before the deadline.');
  } catch(e){await close();throw e;}
  finally {await tool.dispose();}
}
