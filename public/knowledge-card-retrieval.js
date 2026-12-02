import { rankChunks } from './knowledge-local-store.js';
import { retrieveLocalEvidence } from './knowledge-retrieval.js';
import { buildKnowledgeOverview, isKnowledgeOverviewQuery } from './knowledge-overview.js';

// Browser memory only. A fresh, authenticated document listing supplies the version
// for every read. Local legacy records without a revision use the per-request cache.
const textCache = new Map();
let cacheSize = 0;
const MAX_CACHE_CHARS = 4000000;

export function sourceQuoteOffset(doc, text, hit) {
  if (!doc?.text || !text || (hit?.documentHash && hit.documentHash!==doc.hash)) return -1;
  if (!hit?.page) return doc.text.indexOf(text);
  const pages=[...doc.text.matchAll(/^\s*\[第\s*(\d{1,4})\s*页\][ \t]*\n?/gm)];
  const page=pages.findIndex(match=>Number(match[1])===hit.page);
  if (page<0) return -1;
  const begin=pages[page].index+pages[page][0].length,end=pages[page+1]?.index??doc.text.length;
  const offset=doc.text.indexOf(text,begin);
  return offset>=begin && offset+text.length<=end ? offset : -1;
}

function createReader(baseNames, readDocument, scope, signal) {
  const pending = new Map();
  return async doc => {
    signal?.throwIfAborted();
    if (pending.has(doc.id)) return pending.get(doc.id);
    const load = async () => {
      const key=scope && doc.revision ? JSON.stringify([scope,doc.id,doc.created,doc.hash,doc.revision]) : '';
      let text=key ? textCache.get(key) : undefined;
      if (text===undefined) {
        const full=await readDocument(doc.id,{signal});
        if (!full || full.baseId!==doc.baseId || full.hash!==doc.hash || full.revision!==doc.revision) throw Error('资料已变化，请重新检索。');
        text=full.text||'';
        if (key && text.length && text.length<=MAX_CACHE_CHARS && !textCache.has(key)) {
          textCache.set(key,text);cacheSize+=text.length;
          while(cacheSize>MAX_CACHE_CHARS){const oldest=textCache.keys().next().value;cacheSize-=textCache.get(oldest).length;textCache.delete(oldest);}
        }
      }
      return {...doc,baseName:baseNames.get(doc.baseId),text};
    };
    const result=load();pending.set(doc.id,result);return result;
  };
}

function rankCardIds(query, index, byId) {
  const docs=index.map(item=>({id:item.documentId,name:byId.get(item.documentId).name,title:byId.get(item.documentId).title,text:item.searchText}));
  return [...new Set(rankChunks(query,docs,{limit:16,maxChars:16000}).map(hit=>hit.documentId))];
}

// Hand-written cards are user annotations, not extracted text or verified
// quotations. Keep them on a separate lane so they never acquire source labels.
function manualCardDocs(documents) {
  return documents.filter(doc=>doc.manualCard && typeof doc.manualCard==='object' &&
    ['summary','researchQuestion','methods','findings','limitations','keywords']
      .some(key=>typeof doc.manualCard[key]==='string' && doc.manualCard[key].trim()));
}
function manualCardSelection(docs,query,overview) {
  const selected=overview?docs.slice(0,8):[...new Set(rankChunks(query,docs.map(doc=>({id:doc.id,name:doc.name,title:doc.title,
    text:['summary','researchQuestion','methods','findings','limitations','keywords'].map(key=>typeof doc.manualCard[key]==='string'?doc.manualCard[key]:'').join('\n')})),{limit:10,maxChars:12000}).map(hit=>hit.documentId))]
      .slice(0,5).map(id=>docs.find(doc=>doc.id===id));
  const bounded=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
  return selected.map(doc=>({documentId:doc.id,title:bounded(doc.title||doc.name,240),
    summary:bounded(doc.manualCard.summary,500),researchQuestion:bounded(doc.manualCard.researchQuestion,250),
    methods:bounded(doc.manualCard.methods,400),findings:bounded(doc.manualCard.findings,400),
    limitations:bounded(doc.manualCard.limitations,250),keywords:bounded(doc.manualCard.keywords,250),
    sourceChanged:!!doc.hash && doc.manualCard.sourceHash!==doc.hash}));
}

function cardQuotes(record, doc, query, overview) {
  const quotes=[], sources=new Map(record.sources.map(source=>[source.sourceId,source]));
  for (const entry of record.card.evidence) {
    const source=sources.get(entry.sourceId),quote=entry.quote;
    if (!source || !quote?.trim() || !source.text.includes(quote)) continue;
    const start=source.text.indexOf(quote);
    const excerpt=source.text.slice(Math.max(0,start-180),start+quote.length+180).trim();
    quotes.push({name:doc.title||doc.name,documentId:doc.id,baseId:doc.baseId,baseName:doc.baseName,
      text:excerpt,chunkIndex:source.chunkIndex,...(source.page?{page:source.page}:{}),documentHash:doc.hash});
  }
  if (overview || quotes.length<2) return quotes.slice(0,overview?1:2);
  const ranked=rankChunks(query,quotes.map((hit,i)=>({id:String(i),text:hit.text})),{limit:6}).map(hit=>Number(hit.documentId));
  return [...new Set([...ranked,...quotes.keys()])].slice(0,2).map(i=>quotes[i]);
}

export async function retrieveWithCards({query,documents,bases,readIndex,readCard,readDocument,expandQuery,signal,onProgress,scope='',teamId=''}) {
  const baseNames=new Map(bases.map(base=>[base.id,base.name]));
  const docs=documents.filter(doc=>baseNames.has(doc.baseId));
  const byId=new Map(docs.map(doc=>[doc.id,doc]));
  const read=createReader(baseNames,readDocument,scope,signal);
  const overview=isKnowledgeOverviewQuery(query);
  const manualDocs=manualCardDocs(docs);
  let manualCards=manualCardSelection(manualDocs,query,overview);
  let warning='';
  let index=[], indexAvailable=true;
  if (docs.some(doc=>doc.characters)) {
    try {
      index=(await readIndex(docs,signal)).filter(item=>{
        const doc=byId.get(item.documentId);
        return doc?.characters>0 && doc.baseId===item.baseId && doc.hash===item.hash;
      });
    } catch(error) {
      if (signal?.aborted || error.name==='AbortError') throw error;
      indexAvailable=false;
      warning='本轮文献卡索引暂不可用，已使用可读取的原文。';
    }
  }
  signal?.throwIfAborted();
  let result, rankedIds=[], expanded='', cardInventory;
  const checkedCards=new Map();
  if (overview) {
    onProgress?.({phase:'overview',message:'正在读取文献卡与原文摘录…'});
    const textIds=new Set(docs.filter(doc=>doc.characters>0).slice(0,20).map(doc=>doc.id));
    const catalog=[];
    for (const doc of docs) catalog.push(textIds.has(doc.id)?await read(doc):{...doc,baseName:baseNames.get(doc.baseId)});
    result=buildKnowledgeOverview(catalog);
    // The index is only a candidate list. Verify each bounded item against the
    // actual current text before reporting that its generated card exists.
    const checked=catalog.slice(0,20), items=[];
    for(let offset=0;offset<checked.length;offset+=4){
      signal?.throwIfAborted();
      const batch=checked.slice(offset,offset+4);
      const results=await Promise.all(batch.map(async doc=>{
        if(!doc.characters)return {status:'unavailable',record:null};
        try {
          const record=await readCard(doc.id,{document:doc,signal});
          const valid=record?.status==='complete' && record.documentHash===doc.hash && record.baseId===doc.baseId;
          return {status:valid?'available':'unavailable',record:valid?record:null};
        } catch(error) {
          if(signal?.aborted || error.name==='AbortError')throw error;
          return {status:'unknown',record:null};
        }
      }));
      signal?.throwIfAborted();
      for(let i=0;i<batch.length;i++){
        const doc=batch[i],{status,record}=results[i];
        if(doc.characters>0)checkedCards.set(doc.id,record);
        if(status==='unknown')warning='部分文献卡暂不可用，本轮仅列出实际取得的资料。';
        items.push({title:String(doc.title||doc.name||'').slice(0,240),status,manual:manualDocs.some(item=>item.id===doc.id)});
      }
    }
    cardInventory={totalDocuments:docs.length,checkedDocuments:items.length,truncated:items.length<docs.length,
      indexedCandidates:indexAvailable?index.length:null,verifiedAvailable:items.filter(item=>item.status==='available').length,items};
    rankedIds=[...checked.filter(doc=>checkedCards.get(doc.id)).map(doc=>doc.id),...index.map(item=>item.documentId)];
  } else {
    rankedIds=rankCardIds(query,index,byId);
    const search=async (question,_baseIds,options)=>{
      const raw=[];
      for(const doc of docs) if(doc.characters>0) raw.push(await read(doc));
      return rankChunks(question,raw,options);
    };
    result=await retrieveLocalEvidence({query,baseIds:[...baseNames.keys()],search,signal,onProgress,expectedDocumentCount:docs.filter(doc=>doc.characters>0).length,
      expandQuery:expandQuery && (async value=>{expanded=await expandQuery(value);return expanded;})});
    if (expanded) rankedIds.push(...rankCardIds(expanded,index,byId));
    if (expanded) {
      const seen=new Set(manualCards.map(card=>card.documentId));
      for(const card of manualCardSelection(manualDocs,expanded,false))if(!seen.has(card.documentId)){manualCards.push(card);seen.add(card.documentId);}
      manualCards=manualCards.slice(0,5);
    }
    const indexedIds=new Set(index.map(item=>item.documentId));
    rankedIds.push(...result.hits.map(hit=>hit.documentId).filter(id=>indexedIds.has(id)));
  }
  const cards=[], quotes=[];
  for (const id of [...new Set(rankedIds)].slice(0,overview?16:10)) {
    signal?.throwIfAborted();
    if (cards.length>=(overview?8:5)) break;
    const doc=await read(byId.get(id));
    let record;
    try { record=checkedCards.has(id)?checkedCards.get(id):await readCard(id,{document:doc,signal}); }
    catch(error) {
      if (signal?.aborted || error.name==='AbortError') throw error;
      warning='部分文献卡暂不可用，本轮仅列出实际取得的资料。';continue;
    }
    if (record?.status!=='complete' || record.documentHash!==doc.hash || record.baseId!==doc.baseId) continue;
    const card=record.card;
    cards.push({documentId:id,title:doc.title||doc.name,summary:card.summary.slice(0,500),researchQuestion:card.researchQuestion.slice(0,250),
      methods:card.methods.slice(0,400),findings:card.findings.slice(0,400),limitations:card.limitations.slice(0,250),
      sourceLimited:record.coverage.sourceLimited});
    quotes.push(...cardQuotes(record,doc,expanded||query,overview));
  }
  // Reserve space for both lanes. A raw-text match can be absent from the card.
  const preferred=overview?[...quotes,...result.hits]:[...result.hits.slice(0,3),...quotes,...result.hits.slice(3)];
  const hits=[];let characters=0;
  for (const hit of preferred) {
    if (hits.length>=(overview?20:14) || characters>=16000) break;
    if (hits.some(old=>old.documentId===hit.documentId && old.page===hit.page && old.text.includes(hit.text))) continue;
    const text=hit.text.slice(0,16000-characters);characters+=text.length;
    hits.push({...hit,text,documentHash:byId.get(hit.documentId)?.hash,...(teamId?{teamId}:{}),label:'知识库'+(hits.length+1)});
  }
  for (const card of cards) card.citations=hits.filter(hit=>hit.documentId===card.documentId).map(hit=>'['+hit.label+']');
  if (result.overview) {
    result.overview.sampledDocuments=new Set(hits.map(hit=>hit.documentId)).size;
    result.overview.usedCards=cards.length;
    result.overview.cardChecked=cardInventory.checkedDocuments;
    result.overview.cardAvailable=cardInventory.verifiedAvailable;
    result.overview.cardUnknown=cardInventory.items.filter(item=>item.status==='unknown').length;
  }
  if(cardInventory)cardInventory.usedCards=cards.length;
  signal?.throwIfAborted();
  return {...result,hits,cards,manualCards,...(cardInventory?{cardInventory}:{}),...(!overview && (hits.length || cards.length || manualCards.length)?{status:'matched'}:{}),...(warning?{cardWarning:warning}:{})};
}

