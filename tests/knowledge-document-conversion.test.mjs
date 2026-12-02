import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {createKnowledgeBase, addKnowledgeDocument, getKnowledgeDocument, exportKnowledgeBackup} from '../public/knowledge-local-store.js';
import {validateDocumentConversion, isConvertedMarkdown} from '../public/document-conversion.js';

test('knowledge stores converted office Markdown, searchable text and provenance in its existing schema',async()=>{
  const base=await createKnowledgeBase({name:'转换结果'});
  for(const type of ['pptx','ppt','xlsx','docx']) {
    const original=new File(['original '+type],'研究.'+type), text='## 研究 '+type+'\n\n来源内容';
    const converted=validateDocumentConversion({version:1,engine:'markitdown',format:'markdown',text,markdown:text,warnings:[],
      coverage:{profile:'knowledge',truncated:false,extractedCharacters:text.length,sourceCharacters:text.length},
      metadata:{ocr:false,pageMapping:false,...(['ppt','pptx'].includes(type)?{slideCount:1}:{})}}, {profile:'knowledge',type});
    const saved=await addKnowledgeDocument(base.id,{...converted,name:original.name,type,size:original.size},original);
    const loaded=await getKnowledgeDocument(saved.id);
    assert.equal(loaded.type,type);assert.equal(loaded.text,text);assert.equal(loaded.pages,undefined);
    assert.equal(loaded.coverage.maxCharacters,500000);assert.equal(isConvertedMarkdown(loaded),true);
    assert.match(loaded.warnings.join(' '),/MarkItDown.*未执行 OCR/);
  }
  const backup=await exportKnowledgeBackup();
  assert.equal(backup.documents.filter(document=>isConvertedMarkdown(document)).length,4);
  const original=new File(['old'],'old.doc');
  await assert.rejects(addKnowledgeDocument(base.id,{name:original.name,type:'doc',size:original.size,text:'legacy',warnings:[]},original),/DOCX/);
});
