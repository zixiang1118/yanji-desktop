import { createMultiLiteratureSearchHandler } from '../server/multi-literature-search.mjs';
import { createLiteratureFulltextHandler } from '../server/literature-fulltext.mjs';
import { acquireLiteratureLease } from '../server/arxiv-lease';
import { handleTeamKnowledge, cleanTeamStorage } from '../server/team-knowledge.mjs';
import { createBailianImageHandler } from '../server/bailian-images.mjs';
import { searchAtcc } from '../server/atcc-search.mjs';
import { handleModelVault } from '../server/model-vault.mjs';
import { createZhipuChatHandler } from '../server/zhipu-chat.mjs';
import { createDocumentConversionHandler } from '../server/document-conversion.mjs';
import { createThesisWebSearchHandler } from '../server/thesis-web-search.mjs';
import { createSkillDiscoveryHandler } from '../server/skill-discovery.mjs';

interface Env {
  ASSETS: Fetcher;
  DB?: D1Database;
  KNOWLEDGE_FILES?: R2Bucket;
  MODEL_VAULT_KEY?: string;
  MODEL_VAULT_BASE_URLS?: string;
  DOCUMENT_CONVERTER_URL?: string;
  DOCUMENT_CONVERTER_TOKEN?: string;
  THESIS_SEARXNG_URL?: string;
}

const search = createMultiLiteratureSearchHandler({ acquireLease: acquireLiteratureLease });
const literatureFulltext = createLiteratureFulltextHandler();
const images = createBailianImageHandler();
const zhipuChat = createZhipuChatHandler();
const documents = createDocumentConversionHandler();
const thesisWebSearch = createThesisWebSearchHandler();
const skillDiscovery = createSkillDiscoveryHandler();
const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) { ctx.waitUntil(cleanTeamStorage(env)); },
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/documents/convert' || pathname === '/api/documents/health' || pathname === '/api/documents/office-layout') return documents(request, env);
    if (pathname === '/api/model-vault' || pathname.startsWith('/api/model-vault/')) return handleModelVault(request, env);
    if (pathname === '/api/models/zhipu/chat') return zhipuChat(request);
    if (pathname.startsWith('/api/account/') || pathname.startsWith('/api/teams/')) return handleTeamKnowledge(request, env);
    if (pathname === '/api/literature/search') return search(request);
    if (pathname === '/api/literature/fulltext') return literatureFulltext(request);
    if (pathname === '/api/thesis/web-search') return thesisWebSearch(request, env);
    if (pathname === '/api/skills/discover') return skillDiscovery(request);
    if (pathname === '/api/cells/atcc/search') return searchAtcc(request);
    if (pathname.startsWith('/api/images/qwen')) return images(request);
    if (pathname === '/api/health') {
      if (request.method !== 'GET') {
        return Response.json({ error: 'Method not allowed' }, {
          status: 405, headers: { ...headers, Allow: 'GET' },
        });
      }
      try {
        if (!env.DB) throw new Error('Missing DB');
        await env.DB.prepare('SELECT id FROM literature_provider_lease LIMIT 1').all();
        await env.DB.prepare('SELECT id FROM research_teams LIMIT 1').all();
        if (!env.KNOWLEDGE_FILES) throw new Error('Missing KNOWLEDGE_FILES');
        return Response.json({ status: 'ok', literatureDatabase: 'ready', teamKnowledgeDatabase: 'ready', knowledgeFiles: 'bound' }, { headers });
      } catch {
        return Response.json({ status: 'unavailable', literatureDatabase: 'not-ready' }, {
          status: 503, headers,
        });
      }
    }
    if (pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404, headers });
    }
    return env.ASSETS.fetch(request);
  },
};
