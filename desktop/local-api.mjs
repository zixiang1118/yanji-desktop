import { createMultiLiteratureSearchHandler } from '../server/multi-literature-search.mjs';
import { createLiteratureFulltextHandler } from '../server/literature-fulltext.mjs';
import { createDocumentConversionHandler } from '../server/document-conversion.mjs';
import { createZhipuChatHandler } from '../server/zhipu-chat.mjs';
import { createBailianImageHandler } from '../server/bailian-images.mjs';
import { createThesisWebSearchHandler } from '../server/thesis-web-search.mjs';
import { createSkillDiscoveryHandler } from '../server/skill-discovery.mjs';
import { searchAtcc } from '../server/atcc-search.mjs';
import { createLocalConverter } from './local-converter.mjs';
import { createThesisDatasetFileHandler } from './thesis-dataset-file.mjs';

const siteOrigin='https://yanji-research.yanji-research-20261025.workers.dev';
const converterRoutes=new Set(['/api/documents/convert','/api/documents/health','/api/documents/office-layout']);
const reject=(status,error)=>Response.json({error},{status,headers:{'Cache-Control':'no-store'}});

// The web converter's loopback request contract is internal to the main process.
// Preserve its method/body/size checks and validate the actual renderer origin first.
function documentRequest(request,origin) {
  if(request.headers.get('sec-fetch-site')==='cross-site' ||
    (request.method==='POST' && request.headers.get('origin')!==origin)) return null;
  const incoming=new URL(request.url), local=new URL('http://127.0.0.1');
  local.pathname=incoming.pathname; local.search=incoming.search;
  const headers=new Headers({origin:local.origin});
  for(const name of ['content-type','content-length','accept']){
    const value=request.headers.get(name); if(value)headers.set(name,value);
  }
  const body=['GET','HEAD'].includes(request.method)?null:request.body;
  return new Request(local,{method:request.method,headers,signal:request.signal,...(body?{body,duplex:'half'}:{})});
}

export function createLocalApi({origin=siteOrigin,fetchImpl=globalThis.fetch,converter,resourcesPath,thesisSearxngUrl=process.env.THESIS_SEARXNG_URL}={}) {
  origin=new URL(origin).origin;
  const sidecar=converter || createLocalConverter({resourcesPath});
  const search=createMultiLiteratureSearchHandler({fetchImpl});
  const fulltext=createLiteratureFulltextHandler({fetchImpl});
  const documents=createDocumentConversionHandler({fetchImpl:(url,options)=>sidecar.fetch(url,options)});
  const zhipu=createZhipuChatHandler({fetchImpl});
  const images=createBailianImageHandler({fetchImpl});
  const thesisSearch=createThesisWebSearchHandler({fetchImpl});
  const thesisDatasetFile=createThesisDatasetFileHandler();
  const skillDiscovery=createSkillDiscoveryHandler({fetchImpl});
  return {
    async handle(request){
      const url=new URL(request.url);
      if(url.origin!==origin)return null;
      if(url.pathname==='/api/literature/search') return search(request);
      if(url.pathname==='/api/literature/fulltext') return fulltext(request);
      if(url.pathname==='/api/thesis/web-search') return thesisSearch(request,{THESIS_SEARXNG_URL:thesisSearxngUrl});
      if(url.pathname==='/api/thesis/dataset-file') {
        const source=request.headers.get('origin');
        if(request.headers.get('sec-fetch-site')==='cross-site' || (source && source!==origin)) {
          return reject(403,'请在研迹页面读取公开数据文件。');
        }
        return thesisDatasetFile(request);
      }
      if(url.pathname==='/api/skills/discover') return skillDiscovery(request);
      if(url.pathname==='/api/cells/atcc/search') return searchAtcc(request,fetchImpl);
      if(url.pathname==='/api/models/zhipu/chat') return zhipu(request);
      if(url.pathname.startsWith('/api/images/qwen')) return images(request);
      if(url.pathname==='/api/documents/capabilities') {
        if(request.method!=='GET')return reject(405,'请使用 GET 请求。');
        if(request.headers.get('sec-fetch-site')==='cross-site')return reject(403,'只接受研迹桌面端请求。');
        return Response.json(await sidecar.capabilities(),{headers:{'Cache-Control':'no-store'}});
      }
      if(converterRoutes.has(url.pathname)){
        const local=documentRequest(request,origin);
        if(!local)return reject(403,'请从研迹页面上传文件。');
        // Select one transport explicitly; the web developer's optional second
        // preview listener is not part of this desktop process.
        return documents(local,{DOCUMENT_CONVERTER_URL:'http://127.0.0.1:8795'});
      }
      // Accounts, teams, the account-bound model vault, and the D1/R2 health
      // report remain on the real service with its existing session and CSRF logic.
      return null;
    },
    async close(){await sidecar.close();},
  };
}
