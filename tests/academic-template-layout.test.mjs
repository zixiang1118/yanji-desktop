import test from 'node:test';
import assert from 'node:assert/strict';
import {describePdfTemplateLayout,normalizeAcademicTemplateLayout} from '../public/academic-template-layout.js';

test('normalizes valid layout metrics and strips unsafe or impossible fields', () => {
  const layout = normalizeAcademicTemplateLayout({
    page:{width:600,height:840,left:320,right:300,columns:2,columnGap:20,top:48,bottom:-1,unused:'sample text'},
    styles:{body:{font:'\u0000Times New Roman ',size:11.5,lineRule:'auto',lineHeight:1.4,bold:false,color:'ac329f',unused:'sample text'},
      heading3:{size:400,lineRule:'auto',lineHeight:280}},
    headings:[{text:'引言',level:1},{text:'Rejected',level:4}],pageNumbers:false,
  });
  assert.deepEqual(layout,{
    page:{width:600,height:840,top:48},
    styles:{body:{font:'Times New Roman',size:11.5,lineRule:'auto',lineHeight:1.4,bold:false,color:'AC329F'}},
    headings:[{text:'引言',level:1}],pageNumbers:false,
  });
  assert.equal(normalizeAcademicTemplateLayout({sample:'Other text'}),null);
});

test('estimates page geometry, body typography and heading roles from PDF samples', () => {
  const line = (text,x,y,width,size,font='serif') => ({text,x,y,width,size,font});
  const pages = [1,2].map(number => ({width:612,height:792,runs:[
    ...(number === 1 ? [line('An Example Manuscript',194,58,224,21)] : []),
    line(number === 1 ? 'Introduction' : 'Results',66,102,84,15),
    ...Array.from({length:35},(_,index) => line('A representative line where physical page margins can be estimated.',66,130+index*17,480,11.5)),
    line(String(number),302,757,6,8),
  ]}));
  const layout = describePdfTemplateLayout(pages);
  assert.equal(layout.page.width,612);
  assert.equal(layout.page.height,792);
  assert.equal(layout.page.left,66);
  assert.equal(layout.page.right,66);
  assert.equal(layout.page.footer,35);
  assert.equal(layout.pageNumbers,true);
  assert.deepEqual(layout.styles.body,{size:11.5,font:'serif',lineHeight:17,lineRule:'exact'});
  assert.deepEqual(layout.styles.title,{size:21,align:'center',font:'serif'});
  assert.deepEqual(layout.styles.heading1,{size:15,align:'left',font:'serif'});
  assert.deepEqual(layout.headings,[{text:'Introduction',level:1},{text:'Results',level:1}]);
});

test('sparse PDF samples retain dimensions without guessing paragraph styles', () => {
  assert.deepEqual(describePdfTemplateLayout([{width:595.276,height:841.89,runs:[]}]),
    {page:{width:595.3,height:841.9},styles:{},headings:[]});
});

test('recognizes overlapping PDF prose columns and estimates the gutter and leading', () => {
  const text = 'A representative line of prose showing regular typographic measures.';
  const runs = Array.from({length:31},(_,index) => [
    {text,x:52,y:150+index*14,width:244,size:10,font:'serif'},
    {text,x:316,y:150+index*14,width:244,size:10,font:'serif'},
  ]).flat();
  const layout = describePdfTemplateLayout([{width:612,height:792,runs}]);
  assert.equal(layout.page.columns,2);
  assert.equal(layout.page.columnGap,20);
  assert.equal(layout.styles.body.lineHeight,14);
});
