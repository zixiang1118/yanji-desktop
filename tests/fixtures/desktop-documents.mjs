import { crc32 } from 'node:zlib';

// Deliberately omits an embedded ToUnicode map. Correct Chinese extraction requires
// the local UniGB-UCS2-H and Adobe-GB1-UCS2 character maps shipped with PDF.js.
export function cjkPdf() {
  const instruction = 'BT /F1 14 Tf 40 750 Td <78148FF979BB7EBF> Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length '+Buffer.byteLength(instruction)+' >>\nstream\n'+instruction+'\nendstream',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 >>',
  ];
  let pdf = '%PDF-1.5\n'; const offsets=[0];
  for (const [i,object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf)); pdf += (i+1)+' 0 obj\n'+object+'\nendobj\n';
  }
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 '+offsets.length+'\n0000000000 65535 f \n';
  for (const position of offsets.slice(1)) pdf += String(position).padStart(10,'0')+' 00000 n \n';
  return Buffer.from(pdf+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
}

// Minimal ZIP containing only the OpenXML parts required for a synthetic Word document.
export function docx() {
  const parts = {
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Synthetic evidence · 离线文稿</w:t></w:r></w:p></w:body></w:document>',
  };
  const body = [], central = []; let offset = 0;
  for (const [filename,xml] of Object.entries(parts)) {
    const name = Buffer.from(filename), data = Buffer.from(xml);
    const local = Buffer.alloc(30), c = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20,4); local.writeUInt32LE(crc32(data),14);
    local.writeUInt32LE(data.length,18); local.writeUInt32LE(data.length,22); local.writeUInt16LE(name.length,26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20,4); local.copy(c,6,4,28); c.writeUInt32LE(offset,42);
    body.push(local,name,data); central.push(c,name); offset += local.length + name.length + data.length;
  }
  const index = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(3,8);end.writeUInt16LE(3,10);
  end.writeUInt32LE(index.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...body,index,end]);
}

