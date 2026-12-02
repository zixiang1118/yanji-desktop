import {DEFAULT_ACADEMIC_PDF_LAYOUT} from './academic-export-format.js';
import {JOURNAL_TEMPLATES} from './writing-journals.js';

const serif = {font:'Times New Roman',eastAsiaFont:'宋体'};
const sans = {font:'Arial',eastAsiaFont:'黑体'};
const line = (size, height) => ({size,lineHeight:height,lineRule:'exact'});
const inset = distance => ({leftIndent:distance,rightIndent:distance});

function journalLayout(page, styles, {pageNumbers = true, numberHeadings = false} = {}) {
  const base = DEFAULT_ACADEMIC_PDF_LAYOUT;
  // Publisher artwork and publication metadata are omitted from draft exports.
  return {
    page:{...base.page,...page},
    pageNumbers,numberHeadings,threeLineTable:true,
    styles:{
      ...base.styles,
      title:{...base.styles.title,...serif,...line(18,21),align:'left',after:10},
      authors:{...base.styles.authors,...line(10,12)},
      affiliation:{...base.styles.affiliation,...line(9,11)},
      abstractLabel:{...base.styles.abstractLabel,...line(10,12),before:10,after:4},
      abstract:{...base.styles.abstract,...line(9.5,11),...inset(0)},
      keywordsLabel:{...base.styles.keywordsLabel,...inset(0)},
      keywords:{...base.styles.keywords,...inset(0)},
      heading1:{...base.styles.heading1,...line(11,13),before:10,after:4},
      heading2:{...base.styles.heading2,...line(10,12),before:7,after:3},
      heading3:{...base.styles.heading3,...line(10,12),before:6,after:3},
      ...styles
    }
  };
}

const profiles = {
  'ieee-tai': {
    source:{
      title:'Engineering Trustworthy AI: A Developer Guide for Empirical Risk Minimization',
      url:'https://aaltodoc.aalto.fi/bitstreams/39c4c955-a688-4009-9e5a-88a74fd0e399/download'
    },
    headingNumberStyle:'roman',
    abstractSpansColumns:false,
    layout:journalLayout(
      {top:54,right:49,bottom:42,left:49,columns:2,columnGap:12,header:29,footer:24},
      {
        body:{...serif,...line(10,12),align:'justify',firstIndent:10,after:2},
        title:{...serif,...line(24,28),bold:false,align:'center',after:12},
        authors:{...line(11,13),align:'center',after:4},
        affiliation:{...line(9,11),align:'center',after:5},
        abstractLabel:{...line(9,10),bold:true,italic:true,before:13,after:4},
        abstract:{...serif,...line(9,10),bold:true,align:'justify',after:6},
        keywordsLabel:{...line(9,10),bold:true,italic:true,before:3,after:3},
        keywords:{...serif,...line(9,10),bold:true,align:'justify',after:6},
        heading1:{...serif,...line(10,12),bold:false,align:'center',before:12,after:5},
        heading2:{...serif,...line(10,12),bold:false,italic:true,before:8,after:4},
        referencesHeading:{...serif,...line(10,12),bold:false,align:'center',before:12,after:5},
        reference:{...line(8,10),align:'left',after:2},
        figureCaption:{...line(8,10),before:4,after:6},
        tableCaption:{...line(8,10),align:'center',before:4,after:4},
        tableText:{...line(8,10)}
      },
      {numberHeadings:true}
    )
  },
  aaai: {
    source:{
      title:'Harnessing the Unseen: The Hidden Influence of Intrinsic Knowledge in Long-Context Language Models',
      url:'https://ojs.aaai.org/index.php/AAAI/article/download/40333/44294'
    },
    // AAAI's author kit specifies US Letter, 7-inch text width and a 0.375-inch gutter.
    firstPageTop:90,
    abstractSpansColumns:false,
    layout:journalLayout(
      {top:54,right:54,bottom:90,left:54,columns:2,columnGap:27,footer:55},
      {
        body:{...serif,...line(10,11),align:'justify',firstIndent:10,after:2},
        title:{...serif,...line(14.5,16),bold:true,align:'center',after:10},
        authors:{...line(12,14),bold:true,align:'center',after:3},
        affiliation:{...line(10,11),align:'center',after:3},
        abstractLabel:{...line(10,12),bold:true,align:'center',before:10,after:4},
        abstract:{...line(9,10),...inset(10),align:'justify',after:7},
        heading1:{...serif,...line(12,14),bold:true,align:'center',before:9,after:3},
        referencesHeading:{...serif,...line(12,14),bold:true,align:'center',before:9,after:3},
        reference:{...line(10,11),align:'left',after:2}
      },
      {pageNumbers:false}
    )
  },
  'scientific-reports': {
    source:{
      title:'Training-free AI for earth observation change detection using physics aware neuromorphic networks',
      url:'https://www.nature.com/articles/s41598-025-19057-9.pdf'
    },
    firstPageTop:72,
    layout:journalLayout(
      {width:595.3,height:782.4,top:48,right:41,bottom:42,left:156,columns:1,footer:24},
      {
        body:{...serif,...line(9,10.5),align:'justify',firstIndent:12,after:2},
        title:{...sans,...line(26,30),bold:true,after:8},
        authors:{...sans,...line(10,12),bold:true,align:'left',after:3},
        affiliation:{...sans,...line(8.5,10),align:'left',after:3},
        abstractLabel:{...sans,...line(9,11),bold:true,before:8,after:3},
        abstract:{...sans,...line(9,11),bold:true,align:'left',after:6},
        heading1:{...sans,...line(11,13),bold:true,before:9,after:3},
        heading2:{...sans,...line(10,12),bold:true,before:7,after:3},
        referencesHeading:{...sans,...line(11,13),bold:true,before:9,after:4},
        reference:{...line(9,10.5),align:'left',after:2}
      }
    )
  },
  'plos-one': {
    source:{
      title:'Approaches for handling imbalanced data used in machine learning in the healthcare field: A case study on Chagas disease database prediction',
      url:'https://journals.plos.org/plosone/article/file?id=10.1371%2Fjournal.pone.0320966&type=printable'
    },
    firstPageTop:87,
    headerRule:true,
    layout:journalLayout(
      {top:76,right:40,bottom:78,left:200.5,columns:1,header:61,footer:33},
      {
        body:{...serif,...line(10,13),align:'left',firstIndent:12,after:2},
        title:{...sans,...line(18,23),bold:false,after:10},
        authors:{...sans,...line(9,11),bold:true,align:'left',after:6},
        affiliation:{...sans,...line(8,10),align:'left',after:4},
        abstractLabel:{...sans,...line(15,18),before:12,after:7},
        abstract:{...sans,...line(9.5,14),align:'left',after:7},
        heading1:{...sans,...line(12,15),bold:true,before:11,after:5},
        heading2:{...sans,...line(10.5,13),bold:true,before:8,after:4},
        referencesHeading:{...sans,...line(12,15),bold:true,before:11,after:5},
        reference:{...line(9,12),align:'left',after:3}
      }
    )
  },
  'acs-applied-materials-interfaces': {
    source:{
      title:'Localized Nanopore Fabrication in Silicon Nitride Membranes by Femtosecond Laser Exposure and Subsequent Controlled Breakdown',
      url:'https://publications.rwth-aachen.de/record/1004275/files/1004275.pdf'
    },
    firstPageTop:72,
    headerRule:true,
    abstractSpansColumns:true,
    layout:journalLayout(
      {width:607.4,height:800.9,top:54,right:51.5,bottom:48,left:51.5,columns:2,columnGap:23.5,header:40,footer:31},
      {
        body:{...serif,...line(10,11),align:'justify',firstIndent:10,after:2},
        title:{...sans,...line(17,20),bold:true,after:8},
        authors:{...sans,...line(13,14),align:'left',after:5},
        affiliation:{...sans,...line(9,11),align:'left',after:4},
        abstractLabel:{...sans,...line(10,11),bold:true,before:10,after:4},
        abstract:{...serif,...line(10,11),align:'justify',after:6},
        keywordsLabel:{...sans,...line(9,11),bold:true,before:4,after:3},
        heading1:{...sans,...line(10,12),bold:true,before:10,after:4},
        heading2:{...sans,...line(9.5,11.5),bold:true,before:8,after:4},
        referencesHeading:{...sans,...line(10,12),bold:true,before:10,after:4},
        reference:{...line(8,10),align:'left',after:2}
      }
    )
  },
  iclr: {
    source:{
      title:'ReAct: Synergizing Reasoning and Acting in Language Models',
      url:'https://openreview.net/pdf?id=WE_vluYUL-X'
    },
    headerRule:true,
    headingNumberStyle:'decimal',
    layout:DEFAULT_ACADEMIC_PDF_LAYOUT
  }
};

const normalizeName = name => String(name ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');

export function journalExportProfile(academicTemplateId, journalName) {
  if (Object.hasOwn(profiles,academicTemplateId)) return profiles[academicTemplateId];
  if (academicTemplateId === 'generic') return null;
  const name = normalizeName(journalName);
  if (!name) return null;
  const match = JOURNAL_TEMPLATES.find(template =>
    Object.hasOwn(profiles,template.id) &&
    [template.name,template.fullName].some(label => normalizeName(label) === name)
  );
  return match ? profiles[match.id] : null;
}
