// Culture instructions are for the ATCC CCL-243 stock. ECACC identifies its
// 89121407 deposit as the same line: https://www.culturecollections.org.uk/nop/product/k562
export const K562 = {
  id: 'CCL-243',
  name: 'K-562',
  aliases: ['K562', 'K 562', '人慢性髓性白血病细胞', '人慢性粒细胞白血病细胞'],
  species: '人',
  tissue: '造血系统 · 慢性髓性白血病急变期，建系样本来自胸腔积液',
  morphology: '淋巴母细胞样。悬浮的细胞多呈圆形，可见单个或小群细胞。',
  growth: '悬浮生长',
  medium: 'IMDM（ATCC 30-2005）',
  supplement: '胎牛血清（FBS，ATCC 30-2020），终浓度 10%',
  temperature: '37 °C',
  atmosphere: '5% CO₂，95% 空气',
  passageSteps: [
    '轻轻混匀悬浮培养物，取样计数。培养物达到 1 × 10⁶ 个细胞/mL 时传代。',
    '根据活细胞浓度和计划培养体积计算取样量，将所需的细胞悬液分入新培养瓶。ATCC 推荐使用 T-75 瓶。',
    '加入新鲜完全培养基，使新培养物的起始密度为 1 × 10⁵ 个活细胞/mL，放回培养箱。后续按密度补加或更换培养基。'
  ],
  splitRatio: '按活细胞密度接种，起始为 1 × 10⁵ 个活细胞/mL',
  renewal: '每 2–3 天',
  sourceUrl: 'https://www.atcc.org/products/ccl-243',
  verifiedOn: '2026-11-09',
  image: {
    src: './cell-images/k562.jpg',
    sourceUrl: 'https://www.culturecollections.org.uk/nop/Download/DownloadFile?downloadGuid=1b6bd9ca-45e3-4219-9694-7e2fb76008d8',
    credit: 'ECACC / Public Health England，© Crown copyright',
    license: 'Open Government Licence v3.0',
    licenseUrl: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
    caption: 'ECACC 89121407 的 K562 悬浮培养物，复苏后 24 小时。ECACC 此株使用 RPMI 1640 培养；本页培养步骤对应 ATCC CCL-243 的 IMDM 配方。'
  }
};
