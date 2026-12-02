const genericFigureRequests = new Set(['请提供该图所需的原图或绘图数据。','需要补充图片或绘图数据。']);

export function specificFigureDetail(value) {
  let detail = typeof value === 'string' ? value.trim() : '';
  for (const generic of genericFigureRequests) detail = detail.replaceAll(generic, '');
  return detail.trim();
}

export function pendingVisualSourceKind(issue, node) {
  if (!node || !['thesisFigure','thesisPending'].includes(node.type)) return '';
  const attrs = node.attrs || {};
  if (attrs.kind === 'chart' || attrs.datasetId || attrs.tableId) return 'boundChart';
  const label = attrs.caption || attrs.label || '';
  const details = [attrs.detail, attrs.missing, issue?.detail, issue?.remaining]
    .map(specificFigureDetail).filter(Boolean).join(' ');
  const diagramLabel = /(?:流程|结构|架构|关系|原理|机制|示意)图/u.test(label);
  const needsImage = /截图|照片|扫描件|原始图像|原图|显微图|\b(?:screenshots?|photographs?|photos?|micrographs?)\b/iu;
  const requiresSource = /(?:请上传|需上传|提供|补交|补充|附上|需用)[^，。；\n]{0,16}(?:截图|照片|扫描件|原始图像|原图|显微图)/u.test(details);
  if (attrs.assetId || attrs.sourceFigureId || (!diagramLabel && needsImage.test(label)) ||
      (needsImage.test(details) && ((!diagramLabel && attrs.kind !== 'diagram') || requiresSource)))
    return 'image';
  if (/(?:实测|测试|实验|统计|测量|性能|训练|验证|预测|误差)(?:结果|数据)?(?:对比|分析|变化|分布|趋势)?(?:曲线|分布图|趋势图|结果图|对比图)|实测(?:数据|结果)?图|(?:柱状|折线|散点|直方|箱线)图|(?:ROC|PR)\s*曲线/iu.test((diagramLabel ? '' : label) + ' ' + details))
    return 'chart';
  return '';
}

export function pendingVisualSourceHint(issue, node) {
  const kind = pendingVisualSourceKind(issue, node);
  if (kind === 'boundChart') return '这处数据图需要真实数据，可提交 CSV 或在“编辑对象”中选择数据表。';
  if (kind === 'image') return '这处需要原始图像，可通过“去对话补充”上传对应文件。';
  if (kind === 'chart') return '这处图需要对应的结果数据，可通过“去对话补充”提交记录。';
  return '';
}

export function pendingVisualKinds(issue, node) {
  if (!issue || !node || pendingVisualSourceHint(issue,node)) return [];
  if (issue.code === 'placeholder' && node.type === 'thesisPending' && ['material','content'].includes(issue.category))
    return ['figure','table'];
  if (issue.code === 'object' && node.type === 'thesisFigure') return ['figure'];
  if (issue.code === 'object' && ['thesisTable','table'].includes(node.type)) return ['table'];
  return [];
}
