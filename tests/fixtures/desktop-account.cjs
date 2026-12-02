const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const {DatabaseSync} = require('node:sqlite');
const {Readable} = require('node:stream');

// Exercise the local web project's real account handler with a disposable D1
// adapter. Nothing is sent to the shared account service during desktop QA.
async function startTestAccount() {
  const db = new DatabaseSync(':memory:');
  const root = path.resolve(__dirname,'../..');
  for (const name of ['0001_team_knowledge.sql','0002_team_academic_role.sql','0004_personal_model_credentials.sql']) {
    db.exec(await fs.readFile(path.join(root,'drizzle',name),'utf8'));
  }
  const DB = {prepare(sql) { return {bind(...params) {
    const statement = db.prepare(sql);
    return {first:()=>statement.get(...params)||null, run:()=>statement.run(...params),
      all:()=>({results:statement.all(...params)})};
  }};}};
  const {handleTeamKnowledge} = await import('../../server/team-knowledge.mjs');
  const {handleModelVault} = await import('../../server/model-vault.mjs');
  const username = 'desktop-test', password = 'independent-test-password';
  let url;
  const server = http.createServer(async (incoming,out) => {
    try {
      const request = new Request(url+incoming.url, {headers:incoming.headers,method:incoming.method,
        ...(['GET','HEAD'].includes(incoming.method)?{}:{body:Readable.toWeb(incoming),duplex:'half'})});
      const handle = incoming.url.startsWith('/api/model-vault') ? handleModelVault : handleTeamKnowledge;
      const response = await handle(request,{DB});
      out.writeHead(response.status,Object.fromEntries(response.headers));
      out.end(Buffer.from(await response.arrayBuffer()));
    } catch(error) { out.writeHead(500);out.end(JSON.stringify({error:error.message})); }
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  url='http://127.0.0.1:'+server.address().port;
  try {
    const response = await fetch(url+'/api/account/register',{method:'POST',
      headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify({username,password,
        displayName:'桌面验收',academicRole:'student'})});
    const result = await response.json();
    if(!response.ok)throw Error(result.error);
    return {url,username,password,userId:result.user.id,expire() {db.exec('DELETE FROM team_sessions');},
      async close() { server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close(); }};
  } catch(error) {server.close();db.close();throw error;}
}
module.exports = {startTestAccount};
