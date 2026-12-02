import { MCF7 } from './cell-line-mcf7.js';
import { K562 } from './cell-line-k562.js';

// These volumes apply to a T-75 only. Each of the five ATCC product sheets
// below specifies this same procedure, then gives its own seeding guidance.
function adherentPassage(seeding) {
  return [
    '以 T-75（75 cm²）培养瓶为例。吸去旧培养基，用 D-PBS 轻洗细胞层，去除残余血清。',
    '加入 2–3 mL 胰蛋白酶-EDTA（ATCC 30-2101）。在倒置显微镜下观察至细胞层分散，通常需 5–15 分钟；等待时避免敲打或摇晃培养瓶。',
    '用 6–8 mL 完全培养基终止消化，轻轻吹打使细胞分散。其他规格培养瓶按生长面积相应调整用量。',
    seeding,
  ];
}

const common = {
  growth: '贴壁生长',
  supplement: '胎牛血清（FBS），终浓度 10%',
  temperature: '37 °C',
  atmosphere: '空气中 5% CO₂',
  verifiedOn: '2026-11-09',
};

const ecaccCredit = 'ECACC / UK Health Security Agency，© Crown copyright';
const oglUrl = 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/';
// ECACC image reuse terms: https://www.culturecollections.org.uk/training-and-support/policies/terms-and-conditions-of-use/
export const CELL_LINES = [
  {
    ...common, id: 'CCL-2', name: 'HeLa', aliases: ['海拉', '人宫颈癌细胞', '人宫颈腺癌细胞'],
    species: '人', tissue: '子宫颈 · 腺癌', morphology: '上皮样',
    medium: 'EMEM（ATCC 30-2003）', splitRatio: '1:2 至 1:6', renewal: '每周 2–3 次',
    passageSteps: adherentPassage('按 1:2 至 1:6 分入新培养瓶，用完全培养基在 37 °C 下继续培养。'),
    sourceUrl: 'https://www.atcc.org/products/ccl-2',
    image: {
      src: './cell-images/hela.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:HeLa_Cells_Culture_Phase_Contrast_1_v1.jpg',
      credit: 'Catfaster', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      caption: '培养瓶中生长的 HeLa 活细胞，相差显微照片。',
    },
  },
  {
    ...common, id: 'CRL-1573', name: 'HEK-293', aliases: ['293', 'HEK293', '人胚肾293', '人胚肾细胞'],
    species: '人', tissue: '胚胎肾脏', morphology: '上皮样',
    medium: 'EMEM（ATCC 30-2003）', splitRatio: '每周约 1:6 至 1:10', renewal: '每 2–3 天',
    passageSteps: adherentPassage('按 1–4 × 10⁴ 个活细胞/cm² 接种并在 37 °C 培养。密度达 6–7 × 10⁴ 个细胞/cm² 时传代。该株贴壁较弱，日常换液沿瓶壁轻加，并回收仍有活性的漂浮细胞。'),
    sourceUrl: 'https://www.atcc.org/products/crl-1573',
    image: {
      src: './cell-images/hek293.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:HEK_293_cells_grown_in_tissue_culture_medium.jpg',
      credit: 'GerryShaw / EnCor Biotechnology', license: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
      caption: '组织培养基中的 HEK-293 细胞，图中可见相邻细胞聚集生长。',
    },
  },
  {
    ...common, id: 'CCL-61', name: 'CHO-K1', aliases: ['CHOK1', '中国仓鼠卵巢', 'CHO K1细胞'],
    species: '中国仓鼠', tissue: '卵巢', morphology: '上皮样',
    medium: 'F-12K（ATCC 30-2004，含脯氨酸）', splitRatio: '1:4 至 1:8', renewal: '两次传代之间换液 1–2 次',
    passageSteps: adherentPassage('按 1:4 至 1:8 分瓶，在 37 °C 培养。这株贴壁细胞生长需要培养基提供脯氨酸。'),
    sourceUrl: 'https://www.atcc.org/products/ccl-61',
    image: {
      src: './cell-images/cho-k1.jpg', sourceUrl: 'https://www.culturecollections.org.uk/products/cell-cultures/ecacc-cell-line-profiles/cho-k1/',
      credit: ecaccCredit, license: 'Open Government Licence v3.0', licenseUrl: oglUrl,
      caption: 'ECACC 的 CHO-K1 细胞，接种后 6 小时。图中可见细胞散在或成簇贴壁。',
    },
  },
  {
    ...common, id: 'CRL-1658', name: 'NIH/3T3', aliases: ['NIH3T3', 'NIH Swiss小鼠胚胎成纤维细胞'],
    species: '小鼠（NIH Swiss）', tissue: '胚胎', morphology: '成纤维细胞样',
    medium: 'DMEM（ATCC 30-2002）', splitRatio: '按密度接种，每 cm² 3,000–5,000 个细胞', renewal: '每周 2 次',
    passageSteps: adherentPassage('按每 cm² 3,000–5,000 个细胞重新接种，37 °C 培养。ATCC 产品说明建议每周至少传代两次，汇合度在 80% 或以下时传代，避免长满。'),
    sourceUrl: 'https://www.atcc.org/products/crl-1658',
    image: {
      src: './cell-images/nih3t3.jpg', sourceUrl: 'https://www.culturecollections.org.uk/nop/product/nih-3t3',
      credit: ecaccCredit, license: 'Open Government Licence v3.0', licenseUrl: oglUrl,
      caption: 'ECACC 93061524 的 NIH 3T3，接种后 24 小时。视野中可见细长或呈多角形的贴壁细胞。',
    },
  },
  {
    ...common, id: 'CCL-185', name: 'A549', aliases: ['A-549', '人肺腺癌', '人肺癌细胞'],
    species: '人', tissue: '肺 · 癌', morphology: '上皮样',
    medium: 'F-12K（ATCC 30-2004）', splitRatio: '1:3 至 1:8', renewal: '每周 2–3 次',
    passageSteps: adherentPassage('按 1:3 至 1:8 分瓶，建议每 cm² 接种 2,000–10,000 个活细胞，37 °C 培养。ATCC 提示密度勿超过每 cm² 70,000 个细胞。'),
    sourceUrl: 'https://www.atcc.org/products/ccl-185',
    image: {
      src: './cell-images/a549.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:A549_cell_line.jpg',
      credit: 'Pinyapat Prisananuntakul', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      caption: '独立来源的 A549 显微照片。视野中可见贴壁伸展的细胞及其边界。',
    },
  },
  MCF7,
  K562,
];

function searchable(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s_‐‑‒–—−/\-]/g, '').replace(/细胞(?:系|株)?/g, '');
}

export function searchCellLines(query = '', records = CELL_LINES) {
  const raw = String(query).trim();
  if (!raw) return [...records];
  if (raw.length > 500) return [];
  const plain = raw.normalize('NFKC').trim().replace(/[。？！?!]+$/, '').trim()
    .replace(/^(?:我(?:打算|准备|想要|想|要)|请问|请告诉我|请帮我|如何|怎么|怎样|我该如何|帮我查一下|查找|查询|查看|请)\s*/u, '')
    .replace(/^(?:如何培养|怎么培养|怎样培养|培养|查找|查询|查看)\s*/u, '')
    .replace(/(?:[\s的、，,和与及]*(?:培养条件|培养方法|如何培养|怎么培养|怎样培养|怎么养|如何传代|怎么传代|传代步骤|正常(?:细胞)?形态(?:图片|图)?|形态图片))+(?:是什么|有哪些)?$/u, '')
    .replace(/^ATCC\s*[:：]?\s*/i, '');
  const needle = searchable(plain);
  if (!needle) return [];
  const keys = record => [record.catalog ?? record.id, record.name, ...record.aliases].map(searchable);
  const exact = records.filter(record => keys(record).includes(needle));
  if (exact.length) return exact;
  // Full identifiers must match exactly: e.g. 293T, CCL-61.4 and HeLa S3
  // refer to different cultures and cannot inherit the parental protocol.
  if (/^(?:ccl|crl|htb)\d|\d/.test(needle)) return [];
  return records.filter(record =>
    [...keys(record), ...[record.species, record.tissue, record.growth, record.morphology].map(searchable)]
      .some(field => field.includes(needle)));
}
