import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutoReader,createCompletionStatusSync} from '../public/knowledge-auto-reader.js';

const team={activeTeam:{id:'team'},user:{id:'owner'}};
const job={documentId:'paper',base:{id:'library'},lease:'first-lease'};
const model={id:'model',model:'test',baseUrl:'https://provider.invalid'};
const card={status:'complete',sourceSignature:'verified-source'};
const timeout=signal=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));

test('completion status refresh retries a transient list failure and stops on team change', {timeout:3000}, async t=>{
  let active='team',attempts=0,done;
  const refreshed=new Promise(resolve=>{done=resolve;});
  const sync=createCompletionStatusSync({activeTeam:()=>active,retryMs:10,refresh:async teamId=>{
    assert.equal(teamId,'team');if(++attempts===1)throw Error('temporary');done();
  }});
  t.after(()=>sync.stop());
  sync.update({teamId:'team',jobs:[{documentId:'one',state:'complete'}]});
  await refreshed;assert.equal(attempts,2);
  sync.update({teamId:'team',jobs:[{documentId:'one',state:'complete'}]});
  await new Promise(resolve=>setTimeout(resolve,25));assert.equal(attempts,2);
  active='other';sync.update({teamId:'other',jobs:[]});
});

test('a failed old-team refresh is not retried after switching teams', {timeout:3000}, async t=>{
  let active='team',attempts=0,failed;
  const first=new Promise(resolve=>{failed=resolve;});
  const sync=createCompletionStatusSync({activeTeam:()=>active,retryMs:15,refresh:async()=>{attempts++;failed();throw Error('temporary');}});
  t.after(()=>sync.stop());
  sync.update({teamId:'team',jobs:[{documentId:'one',state:'complete'}]});
  await first;active='other';sync.update({teamId:'other',jobs:[]});
  await new Promise(resolve=>setTimeout(resolve,40));assert.equal(attempts,1);
});

function harness(t,analyze,overrides={}) {
  const requests=[];let state='queued',paused=false,claimed=0;
  let done;const completed=new Promise(resolve=>{done=resolve;});
  const reader=createAutoReader({
    initTeam:async()=>team,model:()=>model,key:()=>'personal-test-key',
    getPaused:()=>paused,setPaused:value=>{paused=value;},
    list:async()=>({jobs:[{documentId:'paper',characters:20,state,availableAt:0}]}),
    post:async(name,body)=>{
      assert.ok(!JSON.stringify(body).includes('personal-test-key'));requests.push({name,body});
      if(name==='claim'){claimed++;state='reading';return {job:{...job,lease:'lease-'+claimed}};}
      if(name==='release')state='queued';
      if(name==='finish'){state='complete';assert.equal(body.sourceSignature,card.sourceSignature);}
      return {ok:true};
    },analyze,...overrides
  });
  reader.start({onComplete:done});
  t.after(()=>reader.stop());
  return {reader,requests,completed};
}

test('opening the app starts reading without a click and passes credentials only to the model', {timeout:3000}, async t=>{
  const h=harness(t,async(job,options)=>{
    assert.equal(options.apiKey,'personal-test-key');assert.equal(options.model,model);
    assert.equal(job.documentId,'paper');return card;
  });
  await h.completed;
  assert.deepEqual(h.requests.map(r=>r.name),['claim','finish']);
  assert.ok(!JSON.stringify(h.reader.snapshot()).includes('personal-test-key'));
});

test('closing a page releases its lease and back-forward restoration resumes reading', {timeout:3000}, async t=>{
  let begun,entered=new Promise(resolve=>{begun=resolve;}),attempt=0,exited;
  const h=harness(t,async(_job,{signal})=>{if(++attempt===1){begun();await timeout(signal);}return card;},{
    releaseOnExit(teamId,body){exited={teamId,body};}
  });
  await entered;h.reader.pageHidden();
  assert.deepEqual(exited,{teamId:'team',body:{documentId:'paper',lease:'lease-1'}});
  await new Promise(resolve=>setTimeout(resolve,15));
  assert.equal(attempt,1);
  h.reader.pageShown();
  await h.completed;assert.equal(attempt,2);
});

test('pausing releases the current job and resuming uses a new lease', {timeout:3000}, async t=>{
  let begun,entered=new Promise(resolve=>{begun=resolve;}),attempt=0;
  const h=harness(t,async(_job,{signal})=>{if(++attempt===1){begun();await timeout(signal);}return card;});
  await entered;
  await h.reader.handleAction('ka-auto-pause',{dataset:{}});
  assert.equal(h.reader.snapshot().paused,true);
  await h.reader.handleAction('ka-auto-resume',{dataset:{}});
  await h.completed;
  assert.deepEqual(h.requests.map(r=>r.name),['claim','release','claim','finish']);
  assert.notEqual(h.requests[1].body.lease,h.requests[3].body.lease);
});

test('changing the reading model releases the current lease and resumes with the new model', {timeout:3000}, async t=>{
  let chosen=model,begun,attempt=0;
  const entered=new Promise(resolve=>{begun=resolve;});
  const next={id:'other',model:'other-model',baseUrl:'https://other.invalid'};
  const h=harness(t,async(_job,options)=>{
    if(++attempt===1){assert.equal(options.model,model);begun();await timeout(options.signal);}
    assert.equal(options.model,next);return card;
  },{model:()=>chosen});
  await entered;chosen=next;h.reader.credentialsChanged();
  await h.completed;
  assert.deepEqual(h.requests.map(r=>r.name),['claim','release','claim','finish']);
});

test('changing the reading model while a claim is pending releases the stale claim before analysis', {timeout:3000}, async t=>{
  const next={id:'other',model:'other-model',baseUrl:'https://other.invalid'};
  let chosen=model, state='queued', count=0, resolveClaim, claimStarted, completed;
  const claiming=new Promise(resolve=>{claimStarted=resolve;});
  const finished=new Promise(resolve=>{completed=resolve;});
  const requests=[], used=[];
  const reader=createAutoReader({
    initTeam:async()=>team,model:()=>chosen,key:()=>'key',getPaused:()=>false,
    list:async()=>({jobs:[{documentId:'paper',characters:20,state,availableAt:0}]}),
    post:async(name,body)=>{
      requests.push({name,body});
      if(name==='claim'){
        state='reading';count++;
        if(count===1){claimStarted();return new Promise(resolve=>{resolveClaim=resolve;});}
        return {job:{...job,lease:'new-lease'}};
      }
      if(name==='release')state='queued';
      if(name==='finish')state='complete';
      return {ok:true};
    },
    analyze:async(_job,options)=>{used.push(options.model);return card;}
  });
  reader.start({onComplete:completed});t.after(()=>reader.stop());
  await claiming;chosen=next;reader.credentialsChanged();
  resolveClaim({job:{...job,lease:'old-lease'}});
  await finished;
  assert.deepEqual(used,[next]);
  assert.deepEqual(requests.map(item=>item.name),['claim','release','claim','finish']);
  assert.equal(requests[1].body.lease,'old-lease');
});

test('authentication failure stops model use until the saved credential is replaced even with the same handle', {timeout:3000}, async t=>{
  let attempt=0,rejected;
  const firstFailure=new Promise(resolve=>{rejected=resolve;});
  const h=harness(t,async()=>{
    if(++attempt===1){rejected();throw Error('模型请求失败（HTTP 401）');}
    return card;
  });
  await firstFailure;
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(h.reader.snapshot().waitingModel,true);
  h.reader.wake();
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(attempt,1);
  h.reader.credentialsChanged();
  await h.completed;
  assert.equal(attempt,2);
});

test('temporary model errors release the lease instead of failing the document', {timeout:3000}, async t=>{
  let reject; const failed=new Promise(resolve=>{reject=resolve;});
  const h=harness(t,async()=>{reject();throw Error('模型请求失败（HTTP 503）');});
  await failed; await new Promise(resolve=>setTimeout(resolve,20));
  assert.deepEqual(h.requests.map(item=>item.name),['claim','release']);
  assert.ok(h.reader.snapshot().cooldown>Date.now());
});

test('failed jobs show the saved explanation as escaped text', {timeout:3000}, async t=>{
  let updated;const ready=new Promise(resolve=>{updated=resolve;});
  const reader=createAutoReader({initTeam:async()=>team,model:()=>model,key:()=>'key',getPaused:()=>false,
    list:async()=>({jobs:[{documentId:'paper',characters:20,state:'failed',availableAt:0}]}),
    errorForDocument:async()=>'<invalid> quotation'});
  reader.start({onUpdate:snapshot=>{if(snapshot.jobs[0]?.error)updated();}});
  t.after(()=>reader.stop());await ready;
  assert.match(reader.markup('paper'),/&lt;invalid&gt; quotation/);
  assert.doesNotMatch(reader.markup('paper'),/<invalid>/);
});
