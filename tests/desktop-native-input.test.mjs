import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const nativeDir=fileURLToPath(new URL('../desktop/native/',import.meta.url));
const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const windows={skip:process.platform!=='win32'};
function powershell(args,input) {
  const run=spawnSync(exe,['-NoLogo','-NoProfile','-NonInteractive','-Sta',...args],{
    cwd:nativeDir,input,encoding:'utf8',windowsHide:true,maxBuffer:5*1024*1024,timeout:20000,
  });
  if(run.error)throw run.error;
  return run;
}
const invoke=request=>powershell(['-File','desktop-input.ps1'],JSON.stringify(request));

test('desktop input uses physical coordinates on either side of the primary monitor and balanced input packets',windows,()=>{
  // Build the same Win32 structures that the worker sends without moving the user's mouse or typing.
  const run=powershell(['-Command',`
    $ErrorActionPreference='Stop'
    Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path (Get-Location) 'desktop-input.cs'))) -ReferencedAssemblies System.Drawing,System.Windows.Forms
    $bounds=[Drawing.Rectangle]::new(-1920,-200,3840,1280)
    $move=[YanjiDesktopInput]::Move($bounds,-1920,-200)
    $drag=[YanjiDesktopInput]::Drag($bounds,-1920,-200,1919,1079,'left')
    $click=[YanjiDesktopInput]::Click($move,'right',2)
    $wheel=[YanjiDesktopInput]::Scroll($move,-2)
    $shortcut=[YanjiDesktopInput]::Shortcut('Ctrl+Shift+End')
    $unicode=[YanjiDesktopInput]::TextEvents(([char]0x7814).ToString()+[char]::ConvertFromUtf32(0x1f642))
    $invalid=0
    try {[void][YanjiDesktopInput]::Shortcut('Ctrl+unknown')} catch {$invalid++}
    try {[void][YanjiDesktopInput]::Move($bounds,1920,0)} catch {$invalid++}
    try {[void][YanjiDesktopInput]::Scroll($move,0)} catch {$invalid++}
    @{
      first=@($move.Data.Mouse.X,$move.Data.Mouse.Y);last=@($drag[-2].Data.Mouse.X,$drag[-2].Data.Mouse.Y)
      drag=@($drag[1].Data.Mouse.Flags,$drag[-1].Data.Mouse.Flags)
      click=@($click | ForEach-Object {$_.Data.Mouse.Flags})
      wheel=$wheel[-1].Data.Mouse.Data
      shortcut=@($shortcut | ForEach-Object {"$($_.Data.Key.Code)/$($_.Data.Key.Flags)"})
      unicode=@($unicode | ForEach-Object {"$($_.Data.Key.Scan)/$($_.Data.Key.Flags)"})
      invalid=$invalid
    } | ConvertTo-Json -Compress
  `]);
  assert.equal(run.status,0,run.stderr);
  const value=JSON.parse(run.stdout);
  assert.deepEqual(value.first,[8,25]);
  assert.deepEqual(value.last,[65527,65510]);
  assert.deepEqual(value.drag,[2,4]);
  assert.deepEqual(value.click,[0xE001,8,16,8,16]);
  assert.equal(value.wheel,(2**32)-240);
  assert.deepEqual(value.shortcut,['17/0','16/0','35/1','35/3','16/2','17/2']);
  assert.deepEqual(value.unicode,['30740/4','30740/6','55357/4','55357/6','56898/4','56898/6']);
  assert.equal(value.invalid,3);
});

test('the Windows desktop worker reports real monitor bounds, sends a bounded PNG, and rejects invalid input',windows,t=>{
  const result=invoke({action:'screen'});
  const screen=JSON.parse(result.stdout);
  if(result.status!==0 && /session is disconnected|normal Windows input desktop is unavailable|active session/i.test(screen.error)) {
    t.skip('An unlocked interactive desktop is required for capture.');
    return;
  }
  assert.equal(result.status,0,screen.error);
  assert(screen.monitors.some(monitor=>monitor.primary));
  assert(screen.monitors.every(m=>m.left>=screen.left && m.top>=screen.top &&
    m.left+m.width<=screen.left+screen.width && m.top+m.height<=screen.top+screen.height));
  const png=Buffer.from(screen.image.data,'base64');
  assert.equal(screen.image.mimeType,'image/png');
  assert.equal(png.readUInt32BE(0),0x89504e47);
  assert.equal(png.readUInt32BE(16),screen.imageWidth);
  assert.equal(png.readUInt32BE(20),screen.imageHeight);
  assert(Math.max(screen.imageWidth,screen.imageHeight)<=2304 && png.length<=3*1024*1024);
  // Out-of-bounds input is rejected before Windows receives any mouse event.
  const invalid=invoke({action:'click',x:-2147483648,y:-2147483648,count:0});
  assert.notEqual(invalid.status,0);
  assert.match(JSON.parse(invalid.stdout).error,/No monitor/);
});
