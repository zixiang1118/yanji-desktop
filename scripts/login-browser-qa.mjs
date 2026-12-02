// Isolated account fixtures: no real user, password or model request is sent.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const origin=process.argv[2]||'http://127.0.0.1:8796';
const output=path.resolve(process.argv[3]||'../../outputs/login-redesign-20261117/qa');
const welcomeTimes={lettering:1550,retraceStart:2130,retraceMiddle:2450,retraceEnd:2860,dashStart:3270,dash:3360,logo:4380,expansion:4900,blackout:5400,closed:5520};
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const checks=[],errors=[],requests=[];
try {
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  let signedIn=false, fail=true;
  await context.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    let body={};
    if(url.pathname==='/api/account/session')body={user:signedIn?{id:'login-qa',username:'yanji_qa',displayName:'研迹测试',academicRole:'student'}:null,teams:[],filesReady:false};
    else if(['/api/account/login','/api/account/register'].includes(url.pathname)){
      requests.push({path:url.pathname,...route.request().postDataJSON()});
      if(fail)return route.fulfill({status:401,json:{error:'账号或密码不正确。'}});
      signedIn=true;body={ok:true};
    }
    await route.fulfill({json:body});
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400&&!r.url().includes('/api/'))errors.push(`${r.status()} ${r.url()}`);});
  const login=page.locator('[data-team-form="login"]');
  await page.goto(origin);
  await login.waitFor();
  checks.push('First visit opens the login form with registration available');
  const open=async()=>{
    const profile=page.locator('.profile-account[data-session-status="ready"]');
    await profile.waitFor({state:'attached'});
    if(!await profile.isVisible())await page.locator('.mobile-nav-launch').click();
    await profile.click();
    await login.waitFor();
  };
  const intro=page.locator('.welcome-intro');
  const lettering=intro.locator('.welcome-intro-lettering');
  const inkBounds=(columns=[0,1])=>lettering.evaluate((element,[from,to])=>{
    const {width,height}=element;
    const pixels=element.getContext('2d').getImageData(0,0,width,height).data;
    const firstColumn=Math.floor(from*width),lastColumn=Math.ceil(to*width);
    let left=width,right=-1,top=height,bottom=-1,ink=0;
    for(let y=0;y<height;y++)for(let x=firstColumn;x<lastColumn;x++){
      if(pixels[(y*width+x)*4+3]<64)continue;
      left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
      ink++;
    }
    if(right<0)return null;
    const inkWidth=right-left+1,inkHeight=bottom-top+1,centerX=(left+right)/2,centerY=(top+bottom)/2;
    const centerAlpha=pixels[(Math.round(centerY)*width+Math.round(centerX))*4+3];
    return {left,right,top,bottom,width:inkWidth,height:inkHeight,centerX,centerAlpha,pixels:ink,coverage:ink/(inkWidth*inkHeight),canvasWidth:width,canvasHeight:height};
  },columns);
  const originalInkMask=()=>lettering.evaluate(element=>{
    const {width,height}=element;
    const pixels=element.getContext('2d').getImageData(0,0,width,height).data;
    let mask='';
    for(let i=3;i<pixels.length;i+=4)mask+=pixels[i]>=32?'1':'0';
    return {width,height,mask};
  });
  const compareWithOriginalInk=original=>lettering.evaluate((element,{width,height,mask})=>{
    if(element.width!==width||element.height!==height)throw Error('Welcome canvas changed dimensions during retracing');
    const pixels=element.getContext('2d').getImageData(0,0,width,height).data;
    let visible=0,outside=0;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=y*width+x;
      if(pixels[i*4+3]<90)continue;
      visible++;
      if(mask[i]==='1')continue;
      // Leave one pixel for subpixel antialiasing as a pen stroke ends.
      let nearOriginal=false;
      for(let row=Math.max(0,y-1);row<=Math.min(y+1,height-1);row++){
        for(let column=Math.max(0,x-1);column<=Math.min(x+1,width-1);column++){
          if(mask[row*width+column]==='1')nearOriginal=true;
        }
      }
      if(!nearOriginal)outside++;
    }
    return {visible,outside};
  },original);
  const inkColors=()=>lettering.evaluate(element=>{
    const {width,height}=element;
    const pixels=element.getContext('2d').getImageData(0,0,width,height).data;
    const hues=Array(12).fill(0);
    let opaque=0,chromatic=0;
    for(let i=0;i<pixels.length;i+=4){
      if(pixels[i+3]<192)continue;
      opaque++;
      const [red,green,blue]=[pixels[i],pixels[i+1],pixels[i+2]];
      const maximum=Math.max(red,green,blue),delta=maximum-Math.min(red,green,blue);
      if(delta<24)continue;
      chromatic++;
      const sector=maximum===red?(green-blue)/delta:maximum===green?2+(blue-red)/delta:4+(red-green)/delta;
      hues[Math.floor(((sector+6)%6)*2)]++;
    }
    const hueBands=hues.flatMap((count,band)=>count>=Math.max(2,chromatic*.025)?[band]:[]);
    return {opaque,chromatic,hueBands};
  });
  const assertSameInkShape=(actual,expected)=>{
    assert.ok(actual&&expected);
    for(const side of ['left','right','top','bottom'])assert.ok(Math.abs(actual[side]-expected[side])<=2);
    assert.ok(Math.abs(actual.coverage-expected.coverage)<.035);
  };
  const assertLogoOutline=bounds=>{
    assert.ok(bounds&&bounds.left>0&&bounds.top>0&&bounds.right<bounds.canvasWidth-1&&bounds.bottom<bounds.canvasHeight-1);
    assert.ok(bounds.centerX>bounds.canvasWidth*.8);
    assert.ok(bounds.width>bounds.height*.7&&bounds.width<bounds.height*1.3);
    assert.equal(bounds.centerAlpha,0);
    assert.ok(bounds.coverage<.45);
  };
  const account=page.locator('.profile-name').filter({hasText:'研迹测试'});
  await page.waitForTimeout(500);
  assert.match(await page.locator('.team-auth-branded').innerText(),/欢迎使用研迹 Science/);
  const boxes=await page.evaluate(()=>{const b=s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};return {dialog:b('.team-auth-branded'),art:b('.auth-art'),form:b('.team-auth-form')};});
  assert.equal(boxes.dialog.width,896);assert.equal(boxes.art.width,447);
  await page.screenshot({path:path.join(output,'desktop-login.png')});checks.push('Desktop reference proportions and Yanji copy');
  await page.locator('#team-username').fill('invalid account');
  assert.equal(await page.locator('#team-username').evaluate(e=>e.validity.patternMismatch),true);
  await page.locator('[data-team-action="login"]').click();
  assert.equal(await page.locator('#team-username').inputValue(),'invalid account');
  checks.push('Account character validation and active tab preserve entered values');
  await page.locator('#team-username').fill('yanji_qa');await page.locator('#team-password').fill('synthetic-password');
  await page.locator('[data-team-form="login"] [type="submit"]').click();
  await page.getByRole('alert').filter({hasText:'账号或密码不正确'}).waitFor();
  assert.equal(requests[0].path,'/api/account/login');assert.equal(await page.locator('.team-auth-form [type="submit"]').isEnabled(),true);
  assert.equal(await intro.isVisible(),false);
  checks.push('Original login payload, server error and retry state with no welcome');
  await page.locator('[data-team-action="register"]').click();
  await page.locator('#team-username').fill('yanji_qa');await page.locator('#team-displayName').fill('研迹测试');await page.locator('#team-password').fill('synthetic-password');
  await page.locator('[data-team-form="register"] [type="submit"]').click();assert.equal(requests.length,1);
  await page.locator('#team-role-student').check();
  await page.screenshot({path:path.join(output,'desktop-register.png')});checks.push('Registration retains required identity and name');
  for(const [width,height,name] of [[1096,703,'laptop-register'],[768,600,'tablet-register'],[390,844,'mobile-register'],[320,568,'small-register']]){
    await page.setViewportSize({width,height});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    const b=await page.locator('.team-auth-branded').boundingBox();assert.ok(b.x>=0&&b.x+b.width<=width+1&&b.y>=0&&b.y+b.height<=height+1);
    await page.locator('.team-auth-form [type="submit"]').scrollIntoViewIfNeeded();assert.equal(await page.locator('.team-auth-form [type="submit"]').isVisible(),true);
    await page.locator('.team-auth-branded').evaluate(e=>e.scrollTop=0);
    await page.screenshot({path:path.join(output,name+'.png')});
  }
  checks.push('Registration fits laptop, tablet, mobile and 320px; submit remains reachable');
  await page.setViewportSize({width:390,height:844});await page.locator('[data-team-action="login"]').click();
  await page.screenshot({path:path.join(output,'mobile-login.png')});
  await page.locator('[data-action="close-modal"]').focus();await page.keyboard.press('Shift+Tab');assert.equal(await page.locator('.team-auth-form [type="submit"]').evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('Escape');assert.equal(await page.locator('.team-auth-branded').count(),0);checks.push('Mobile login, focus trap and Escape close');
  await page.setViewportSize({width:1440,height:900});await page.emulateMedia({reducedMotion:'reduce'});await open();
  const canvas=page.locator('.auth-art-canvas');const still=await canvas.evaluate(e=>e.toDataURL());await page.waitForTimeout(120);assert.equal(await canvas.evaluate(e=>e.toDataURL()),still);
  await page.screenshot({path:path.join(output,'reduced-motion.png')});checks.push('Reduced motion uses a static rendered canvas');
  await page.emulateMedia({reducedMotion:'no-preference'});await page.waitForTimeout(120);assert.notEqual(await canvas.evaluate(e=>e.toDataURL()),still);checks.push('Animation resumes when reduced motion is disabled');
  for(let i=0;i<4;i++){await page.locator('[data-team-action="register"]').click();await page.locator('[data-team-action="login"]').click();}
  fail=false;await page.locator('#team-username').fill('yanji_qa');await page.locator('#team-password').fill('synthetic-password');
  const workspaceUrl=page.url();
  // Keep the short welcome hold available even when screenshot capture is slow.
  const clockStart=Date.now();
  await page.clock.install({time:clockStart});
  await page.clock.pauseAt(clockStart+60000);
  await page.locator('.team-auth-form [type="submit"]').click();
  await intro.waitFor();
  assert.equal(await intro.evaluate(element=>element.matches(':modal')),true);
  const earlyFrame=await lettering.evaluate(element=>element.toDataURL());
  await page.clock.runFor(welcomeTimes.lettering);
  assert.notEqual(await lettering.evaluate(element=>element.toDataURL()),earlyFrame);
  const wordmark=await inkBounds();
  assert.ok(wordmark&&wordmark.width>wordmark.height*3);
  const originalInk=await originalInkMask();
  const firstPrefix=await inkBounds([0,.35]);
  const middlePrefix=await inkBounds([0,.25]);
  const terminalLetter=await inkBounds([.81,1]);
  assert.ok(firstPrefix&&middlePrefix&&terminalLetter);
  await page.screenshot({path:path.join(output,'desktop-welcome.png')});
  await page.clock.runFor(welcomeTimes.retraceStart-welcomeTimes.lettering);
  await page.screenshot({path:path.join(output,'desktop-welcome-retrace-early.png')});
  const earlyPrefix=await inkBounds([0,.35]);
  const earlyTerminal=await inkBounds([.81,1]);
  const earlyRetrace=await compareWithOriginalInk(originalInk);
  await page.clock.runFor(welcomeTimes.retraceMiddle-welcomeTimes.retraceStart);
  await page.screenshot({path:path.join(output,'desktop-welcome-retrace-middle.png')});
  const retainedMiddlePrefix=await inkBounds([0,.25]);
  const middleTerminal=await inkBounds([.81,1]);
  const middleRetrace=await compareWithOriginalInk(originalInk);
  await page.clock.runFor(welcomeTimes.retraceEnd-welcomeTimes.retraceMiddle);
  await page.screenshot({path:path.join(output,'desktop-welcome-retrace-late.png')});
  const lateRight=await inkBounds([.5,1]);
  const lateRetrace=await compareWithOriginalInk(originalInk);
  await page.clock.runFor(welcomeTimes.dashStart-welcomeTimes.retraceEnd);
  const dashStart=await inkBounds();
  await page.clock.runFor(welcomeTimes.dash-welcomeTimes.dashStart);
  await page.screenshot({path:path.join(output,'desktop-welcome-travel.png')});
  const dash=await inkBounds();
  const dashColors=await inkColors();
  await page.clock.runFor(welcomeTimes.logo-welcomeTimes.dash);
  await page.screenshot({path:path.join(output,'desktop-welcome-logo.png')});
  const logo=await inkBounds();
  const logoColors=await inkColors();
  assertSameInkShape(earlyPrefix,firstPrefix);
  assertSameInkShape(retainedMiddlePrefix,middlePrefix);
  assert.ok(earlyTerminal&&earlyTerminal.pixels<terminalLetter.pixels,
    `Expected the terminal j contour to shorten: ${JSON.stringify({terminalLetter,earlyTerminal})}`);
  assert.equal(middleTerminal,null,'Expected the terminal j contour to be gone mid-retrace');
  assert.equal(lateRight,null,'Expected the right half to be empty late in the retrace');
  for(const frame of [earlyRetrace,middleRetrace,lateRetrace]){
    assert.ok(frame.visible>0);
    assert.equal(frame.outside,0,'Retracing ink must remain on the original written curves');
  }
  assert.ok(earlyRetrace.visible>middleRetrace.visible&&middleRetrace.visible>lateRetrace.visible);
  for(const frame of [dashStart,dash])assert.ok(frame&&frame.width<wordmark.width*.25&&frame.height<wordmark.height*.2,
    `Expected only a short traveling dash after the text disappears: ${JSON.stringify(frame)}`);
  assert.ok(dash.centerX>dashStart.centerX+10,'The separate dash must move right');
  assertLogoOutline(logo);
  assert.ok(logoColors.opaque>0&&logoColors.chromatic/ logoColors.opaque>.9,'The outline should retain the colored ink');
  assert.ok(logoColors.hueBands.filter(band=>dashColors.hueBands.includes(band)).length>=3,
    `Expected a shared rainbow palette between the dash and outline: ${JSON.stringify({dashColors,logoColors})}`);
  await page.clock.runFor(welcomeTimes.expansion-welcomeTimes.logo);
  await intro.locator('.welcome-intro-expansion').waitFor();
  await page.clock.runFor(welcomeTimes.blackout-welcomeTimes.expansion);
  assert.equal(await intro.evaluate(element=>getComputedStyle(element).backgroundColor),'rgb(0, 0, 0)');
  await intro.locator('.welcome-intro-expansion').waitFor({state:'hidden'});
  await page.clock.runFor(welcomeTimes.closed-welcomeTimes.blackout);
  await intro.waitFor({state:'hidden'});
  await account.waitFor();
  assert.equal(page.url(),workspaceUrl);
  checks.push('Successful login retraces the original curves, draws the outline, expands it to black and returns to the workspace');
  await page.reload();
  await account.waitFor();
  assert.equal(await intro.isVisible(),false);
  assert.equal(await page.locator('.team-auth-branded').count(),0);
  const signedInTab=await context.newPage();
  await signedInTab.goto(new URL('/#writing',origin).href);
  await signedInTab.locator('.profile-account[data-session-status="ready"] .profile-name').filter({hasText:'研迹测试'}).waitFor({state:'attached'});
  assert.equal(await signedInTab.locator('.team-auth-branded').count(),0);
  assert.equal(new URL(signedInTab.url()).hash,'#writing');
  await signedInTab.close();
  checks.push('A valid session skips login and welcome on reload and direct navigation in a new tab');

  signedIn=false;await page.setViewportSize({width:390,height:844});
  await page.reload();await login.waitFor();await page.locator('[data-team-action="register"]').click();
  await page.locator('#team-username').fill('yanji_qa');await page.locator('#team-displayName').fill('研迹测试');await page.locator('#team-password').fill('synthetic-password');await page.locator('#team-role-student').check();
  await page.locator('.team-auth-form [type="submit"]').click();
  await intro.waitFor();
  assert.deepEqual(await intro.boundingBox(),{x:0,y:0,width:390,height:844});
  await page.clock.runFor(welcomeTimes.lettering);
  await page.screenshot({path:path.join(output,'mobile-welcome.png')});
  await page.clock.runFor(welcomeTimes.logo-welcomeTimes.lettering);
  await page.screenshot({path:path.join(output,'mobile-welcome-logo.png')});
  const mobileLogo=await inkBounds();
  assertLogoOutline(mobileLogo);
  await intro.locator('.welcome-intro-skip').click();
  await intro.waitFor({state:'hidden',timeout:600});
  await account.waitFor({state:'attached'});
  assert.equal(requests.at(-1).academicRole,'student');assert.equal(requests.at(-1).path,'/api/account/register');
  checks.push('Mobile registration preserves account fields, displays the full logo on screen and allows skipping');

  signedIn=false;await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});await page.reload();await login.waitFor();
  await page.locator('#team-username').fill('yanji_qa');await page.locator('#team-password').fill('synthetic-password');
  await page.locator('.team-auth-form [type="submit"]').click();
  await intro.waitFor();
  const welcomeStill=await lettering.evaluate(element=>element.toDataURL());
  await page.clock.runFor(100);
  assert.ok(await lettering.evaluate(element=>element.toDataURL())===welcomeStill,'Reduced-motion lettering must stay static');
  await page.clock.runFor(600);
  const reducedLogo=await inkBounds();
  assertLogoOutline(reducedLogo);
  assertSameInkShape(reducedLogo,logo);
  const reducedLogoFrame=await lettering.evaluate(element=>element.toDataURL());
  assert.ok(reducedLogoFrame!==welcomeStill,'Reduced motion must transition from lettering to the logo');
  await page.clock.runFor(100);
  assert.ok(await lettering.evaluate(element=>element.toDataURL())===reducedLogoFrame,'Reduced-motion logo must stay static');
  await page.clock.runFor(400);
  await intro.waitFor({state:'hidden'});
  await account.waitFor();
  checks.push('Reduced motion shows static welcome lettering and logo, then returns to the workspace');
  assert.deepEqual(errors,[]);
  const report={origin,checks,errors,requests:requests.map(({path,academicRole})=>({path,academicRole})),boxes,
    welcomeFrames:{wordmark,terminalLetter,earlyTerminal,earlyRetrace,middleRetrace,lateRetrace,dashStart,dash,dashColors,logo,logoColors,mobileLogo,reducedLogo}};
  await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
