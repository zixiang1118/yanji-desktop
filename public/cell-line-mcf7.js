export const MCF7 = {
  id: 'HTB-22',
  name: 'MCF7',
  aliases: ['MCF-7', '人乳腺腺癌细胞', '人乳腺癌细胞'],
  species: '人',
  tissue: '乳腺腺癌，取自转移性胸腔积液',
  morphology: '上皮样。生长初期可见松散附着的三维细胞团，部分有活性的细胞也会漂浮；贴附的细胞岛随后可向周围铺展。',
  growth: '贴壁和／或悬浮',
  medium: 'EMEM（ATCC 30-2003）',
  supplement: '胎牛血清终浓度 10%，另加重组人胰岛素（Gibco 12585-014）。胰岛素用量按该产品说明书及实际配液体积核对。',
  temperature: '37 °C',
  atmosphere: '5% CO₂，95% 空气',
  passageSteps: [
    '前两次传代如有漂浮细胞，先将含细胞的旧培养液收集在离心管中。',
    '用 D-PBS 轻洗贴壁层。以 T-75 瓶为例，加入 2–3 mL 胰酶–EDTA，在倒置显微镜下观察至细胞散开，通常需 5–15 分钟。',
    '加 6–8 mL 完全培养基并轻柔吹打。需要保留漂浮细胞时合并两部分，以约 125 × g 离心 5–10 分钟，弃上清。',
    '用新鲜完全培养基重悬，按推荐比例或活细胞密度分装，置回培养箱。'
  ],
  splitRatio: '1:3 至 1:6，或按每 cm² 4 × 10⁴ 至 1 × 10⁵ 个活细胞接种',
  renewal: '每周 2–3 次',
  sourceUrl: 'https://www.atcc.org/products/htb-22',
  verifiedOn: '2026-11-09',
  image: {
    src: './cell-images/mcf7.jpg',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:MCF-7_Cells.jpg',
    credit: 'SubtleGuest',
    license: 'CC BY-SA 3.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    caption: 'MCF-7 培养物实拍，可见散在和成团的细胞。原图未注明放大倍数与样本批次。'
  }
};
