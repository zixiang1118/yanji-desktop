import test from 'node:test';
import net from 'node:net';
import os from 'node:os';
import {createHash} from 'node:crypto';

// Node's test runner uses a separate process per file. A named pipe gives the
// three real-window fixtures exclusive access to the foreground and is released
// by Windows even if a test process terminates unexpectedly.
const user=createHash('sha256').update(os.userInfo().username).digest('hex').slice(0,16);
const pipe='\\\\.\\pipe\\yanji-native-ui-test-'+user;
async function lease() {
  for(;;){
    const server=net.createServer(socket=>socket.destroy());
    try {
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipe,resolve);});
      return ()=>new Promise(resolve=>server.close(resolve));
    } catch(e) {
      if(e.code!=='EADDRINUSE')throw e;
      await new Promise(resolve=>setTimeout(resolve,250));
    }
  }
}
export default function windowTest(title,options,run) {
  return test(title,{...options,timeout:options.timeout+180000},async t=>{
    const release=await lease();
    try {await t.test('dedicated foreground window',{timeout:options.timeout},run);}
    finally {await release();}
  });
}
