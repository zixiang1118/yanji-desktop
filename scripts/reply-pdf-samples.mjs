// Generate deterministic local validation samples without model calls.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildReplyPdf} from '../public/reply-pdf.js';
const output=process.env.REPLY_PDF_OUTPUT||fileURLToPath(new URL('../../../outputs/document-download-20261115/',import.meta.url));
await mkdir(output,{recursive:true});
const fontBytes=await readFile(new URL('../public/vendor/reply-pdf/NotoSansSC-Regular.ttf',import.meta.url));
const cases=[
 {file:'literal-123.pdf',options:{text:'123',title:'文档',includeTitle:false,includePageNumbers:false}},
 {file:'paper-layout.pdf',options:{title:'中文科研文稿导出验收',text:'# 中文科研文稿导出验收\n\n## 摘要\n这是一份合成排版验收材料，不包含真实实验结论。FIRST_SOURCE_2Q 中文测试：中文可以选择、搜索和复制。Greek α β γ；统计表达 p < 0.05；公式保留原文本 $E = mc^2$。\n\n## 方法\n1. 保存已有正文，不调用模型重写。\n2. 字体仅嵌入本次使用的字形，便于跨设备查看。\n\n| 指标 | 方法甲 | 方法乙 | 证据范围 |\n| --- | ---: | ---: | --- |\n| 完整性 | 100% | 待核实 | 合成样本，仅用于版式检查 |\n| 引用定位 | 第 3 页 | 第 6 页 | [来源文档](https://example.org/paper) |\n\n### 链接与代码\n[来源示例](https://example.org/reference)\n\n```text\nvalue = 123\ncontrol <script> remains inert\n```\n\n## 结论\nDOCUMENT_DOWNLOAD_LAST_8Q 本样本的唯一目标是核对导出文字与布局，不对科学正确性作承诺。'}},
 {file:'long-paper.pdf',options:{title:'长篇中文文稿分页验收',text:'# 长篇中文文稿分页验收\n\n'+Array.from({length:18},(_,i)=>`## 第${i+1}节：可追溯研究材料\n\n`+('合成正文测试。每段必须保留中文、英文术语与引用标记 [附件1，第3页]，不补造参考文献或实验结果。论文中的结论与已有证据保持对应；PDF 的可搜索文本应完整保留，从首段到末段都可核对。'.repeat(6))+'\n\n').join('')+'## 附表\n\n| 编号 | 说明 |\n| --- | --- |\n'+Array.from({length:55},(_,i)=>`| ${i+1} | 跨页表格第${i+1}行，末列内容保留 TABLEROW_${i+1} |`).join('\n')+'\n\nFINAL_LONG_PAPER_9Z 这是整篇文稿的真实末段，必须在导出文件中完整可检索。'}},
 {file:'tall-table.pdf',options:{title:'超长表格单元格',text:'# 超长表格单元格\n\n| 项目 | 内容 |\n| --- | --- |\n| 长单元格 | '+('持续保留每一行正文，不越过页底。'.repeat(180))+' TALL_CELL_END_7F |\n\nAFTER_TALL_TABLE_1X'}}
];
for(const sample of cases){const bytes=await buildReplyPdf({...sample.options,fontBytes});await writeFile(path.join(output,sample.file),bytes);console.log(sample.file+': '+bytes.length+' bytes');}
