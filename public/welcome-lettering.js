const DESIGN_WIDTH = 840;
const DESIGN_HEIGHT = 140;
const TEXT_OFFSET = 70;
const INK_LEFT = 24;
const INK_RIGHT = 676;
const LINE_Y = 77;
const LOGO_X = 716;
const SPARKLE_SCALE = 3.8;
const SPARKLE_STROKE = 1.7;
const LINE_END = LOGO_X - 9 * SPARKLE_SCALE;
const THREAD_WIDTH = 2.8;
const RETRACE_LENGTH = 62;
const TRAVEL_LENGTH = 42;

// Each sextuple gives the two control points and endpoint of a cubic pen stroke.
const PEN_STROKES = [
  {
    start: [24, 75],
    curves: [
      // w
      [28, 62, 40, 59, 45, 65],
      [49, 70, 42, 91, 47, 98],
      [54, 110, 69, 102, 75, 90],
      [80, 80, 82, 72, 86, 64],
      [91, 57, 94, 61, 91, 69],
      [86, 82, 79, 98, 88, 103],
      [102, 110, 112, 89, 118, 70],
      [120, 64, 117, 62, 116, 67],
      [111, 83, 118, 96, 129, 92],
      // e
      [138, 89, 149, 80, 150, 73],
      [151, 63, 141, 62, 135, 71],
      [125, 84, 123, 100, 137, 103],
      [152, 107, 165, 95, 173, 87],
      // l
      [184, 76, 198, 54, 201, 35],
      [204, 19, 196, 18, 189, 26],
      [177, 39, 170, 74, 170, 88],
      [169, 102, 178, 108, 193, 101],
      [203, 97, 209, 91, 214, 83],
      // c
      [217, 74, 227, 67, 236, 67],
      [242, 67, 247, 71, 246, 74],
      [241, 67, 231, 66, 223, 72],
      [209, 81, 207, 99, 221, 103],
      [235, 106, 246, 102, 257, 94],
      // o
      [263, 86, 267, 75, 279, 70],
      [289, 64, 301, 66, 304, 75],
      [311, 89, 296, 104, 282, 104],
      [267, 104, 263, 92, 270, 81],
      [277, 67, 294, 64, 302, 73],
      [308, 80, 320, 80, 330, 71],
      // m
      [337, 64, 341, 66, 339, 75],
      [337, 85, 333, 95, 331, 102],
      [337, 84, 350, 67, 363, 67],
      [377, 66, 373, 80, 369, 90],
      [367, 95, 366, 99, 365, 103],
      [371, 85, 384, 67, 398, 67],
      [412, 66, 409, 81, 404, 93],
      [397, 111, 420, 105, 435, 94],
      // e
      [446, 89, 455, 81, 457, 72],
      [460, 61, 447, 61, 441, 70],
      [430, 83, 427, 99, 440, 103],
      [453, 108, 470, 103, 480, 94],
    ],
  },
  {
    start: [512, 76],
    curves: [
      // y
      [519, 68, 527, 65, 535, 67],
      [542, 68, 535, 84, 532, 93],
      [530, 101, 535, 106, 546, 104],
      [565, 101, 580, 81, 590, 67],
      [586, 79, 579, 97, 571, 112],
      [562, 132, 543, 133, 549, 123],
      [553, 116, 565, 112, 581, 104],
      [599, 95, 613, 82, 625, 72],
      // j
      [635, 64, 642, 66, 637, 81],
      [633, 95, 627, 108, 619, 120],
      [612, 132, 596, 135, 598, 126],
      [600, 116, 620, 112, 633, 108],
      [651, 104, 666, 95, 676, 84],
    ],
  },
  {start: [645, 45], curves: [[645, 46, 644, 47, 644, 48]]},
];

const COLORS = [
  [0, '#ff7796'],
  [.12, '#ff9983'],
  [.24, '#ffc271'],
  [.35, '#f8e985'],
  [.47, '#c9ed8d'],
  [.58, '#92eec0'],
  [.67, '#82e7e8'],
  [.77, '#91cffe'],
  [.88, '#c1aafa'],
  [1, '#ff9bd7'],
];

// The sidebar sparkle starts at its left tip so the incoming line can trace it.
const SPARKLE = [[3, 12], [9.6, 9.6], [12, 3], [14.4, 9.6], [21, 12],
  [14.4, 14.4], [12, 21], [9.6, 14.4], [3, 12]];
const SPARKLE_LENGTH = 8 * Math.hypot(6.6, 2.4);
const mix = (from, to, progress) => from + (to - from) * progress;
const clamp = (value) => Math.max(0, Math.min(value, 1));
const ease = (progress) => progress * progress * (3 - 2 * progress);

let paths;
let totalLength;

function measureCurve(startX, startY, [controlX1, controlY1, controlX2, controlY2, endX, endY]) {
  let length = 0;
  let previousX = startX;
  let previousY = startY;
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    const x = u ** 3 * startX + 3 * u * u * t * controlX1 + 3 * u * t * t * controlX2 + t ** 3 * endX;
    const y = u ** 3 * startY + 3 * u * u * t * controlY1 + 3 * u * t * t * controlY2 + t ** 3 * endY;
    length += Math.hypot(x - previousX, y - previousY);
    previousX = x;
    previousY = y;
  }
  return length;
}

function compileStroke({start, curves}) {
  const path = new Path2D();
  let [x, y] = start;
  let length = 0;
  path.moveTo(...start);
  for (const curve of curves) {
    path.bezierCurveTo(...curve);
    length += measureCurve(x, y, curve);
    [x, y] = curve.slice(4);
  }
  return {path, length};
}

function rainbow(context, from = INK_LEFT, to = INK_RIGHT) {
  const ink = context.createLinearGradient(from, 0, to, 0);
  for (const [offset, color] of COLORS) ink.addColorStop(offset, color);
  return ink;
}

function between([startX, startY], [endX, endY], progress) {
  return [mix(startX, endX, progress), mix(startY, endY, progress)];
}

function strokeLength(context, stroke, visibleLength) {
  if (visibleLength <= 0) return;
  // A long gap masks the unwritten portion without changing the original shape.
  context.setLineDash(visibleLength >= stroke.length ? [] : [visibleLength, totalLength]);
  context.stroke(stroke.path);
}

function drawLettering(context, writing) {
  let remaining = writing * totalLength;
  for (const stroke of paths) {
    if (remaining <= 0) break;
    strokeLength(context, stroke, writing === 1 ? stroke.length : remaining);
    remaining -= stroke.length;
  }
}

function strokeRange(context, stroke, from, to) {
  const start = Math.max(0, from);
  const end = Math.min(stroke.length, to);
  if (end <= start) return;
  context.setLineDash([end - start, totalLength]);
  context.lineDashOffset = -start;
  context.stroke(stroke.path);
  context.lineDashOffset = 0;
}

function drawRetrace(context, progress) {
  const [welcome, yj, dot] = paths;
  const [gapStartX, gapStartY] = PEN_STROKES[0].curves.at(-1).slice(4);
  const [gapEndX, gapEndY] = PEN_STROKES[1].start;
  const yjStart = welcome.length + Math.hypot(gapEndX - gapStartX, gapEndY - gapStartY);
  const remaining = (yjStart + yj.length) * (1 - ease(progress));
  const yjRemaining = remaining - yjStart;
  strokeLength(context, welcome, remaining);
  strokeLength(context, yj, yjRemaining);

  const dotRemaining = 1 - clamp(progress / 0.15);
  if (dotRemaining > 0) {
    context.globalAlpha = dotRemaining;
    strokeLength(context, dot, dot.length * dotRemaining);
    context.globalAlpha = 1;
  }

  // The thin trail uses the same curves as the ink, including the descenders.
  // The space between the words stays blank while the pen moves across it.
  const trail = RETRACE_LENGTH * clamp(remaining / 40);
  context.lineWidth = THREAD_WIDTH;
  strokeRange(context, welcome, remaining, remaining + trail);
  strokeRange(context, yj, yjRemaining, yjRemaining + trail);
}

function drawTravel(context, progress, trailLength = TRAVEL_LENGTH) {
  if (progress <= 0 || trailLength <= 0) return;
  const start = PEN_STROKES[0].start;
  const destination = [LINE_END, LINE_Y];
  const distance = Math.hypot(destination[0] - start[0], destination[1] - start[1]);
  const advance = ease(progress);
  const [x, y] = between(start, destination, Math.max(0, advance - trailLength / distance));
  const [tipX, tipY] = between(start, destination, advance);
  context.strokeStyle = rainbow(context, x, tipX);
  context.lineWidth = THREAD_WIDTH;
  context.beginPath();
  context.moveTo(x, y);
  context.lineTo(tipX, tipY);
  context.stroke();
}

function traceSparklePath(context, points) {
  const [[x, y], ...rest] = points;
  context.beginPath();
  context.moveTo(x, y);
  for (const [nextX, nextY] of rest) context.lineTo(nextX, nextY);
}

function traceSparkleStroke(context, points, length, progress) {
  if (progress <= 0) return;
  context.setLineDash(progress < 1 ? [length * progress, length] : []);
  traceSparklePath(context, points);
  context.stroke();
}

function drawSparkleAccent(context, vertical, horizontal) {
  traceSparkleStroke(context, [[20, 2], [20, 6]], 4, vertical);
  traceSparkleStroke(context, [[18, 4], [22, 4]], 4, horizontal);
}

function drawLogo(context, progress) {
  drawTravel(context, 1, TRAVEL_LENGTH * (1 - ease(clamp(progress / 0.28))));

  context.translate(LOGO_X - 12 * SPARKLE_SCALE, LINE_Y - 12 * SPARKLE_SCALE);
  context.scale(SPARKLE_SCALE, SPARKLE_SCALE);
  // The pink end of the moving strand meets the same pink at the left point.
  context.strokeStyle = rainbow(context, 22, 3);
  context.lineWidth = SPARKLE_STROKE;
  traceSparkleStroke(context, SPARKLE, SPARKLE_LENGTH, clamp(progress / 0.76));
  drawSparkleAccent(context, clamp((progress - 0.76) / 0.12), clamp((progress - 0.88) / 0.12));
}

function clearCanvas(canvas) {
  const bounds = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(bounds.width * ratio);
  const height = Math.round(bounds.height * ratio);
  if (!width || !height) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const context = canvas.getContext('2d');
  if (!context) return;
  context.resetTransform();
  context.clearRect(0, 0, width, height);
  return {context, bounds, ratio, width, height};
}

function letteringPlacement(width, height) {
  const scale = Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT);
  return {
    scale,
    x: (width - DESIGN_WIDTH * scale) / 2 + TEXT_OFFSET * scale,
    y: (height - DESIGN_HEIGHT * scale) / 2 - 7 * scale,
  };
}

export function drawWelcomeFrame(canvas, {writing = 1, retrace = null, travel = null, logo = null} = {}) {
  const surface = clearCanvas(canvas);
  if (!surface) return;
  const {context, width, height} = surface;
  if (!paths) {
    paths = PEN_STROKES.map(compileStroke);
    totalLength = paths.reduce((sum, stroke) => sum + stroke.length, 0);
  }

  const {scale, x, y} = letteringPlacement(width, height);
  context.setTransform(scale, 0, 0, scale, x, y);
  context.strokeStyle = rainbow(context);
  context.lineWidth = 7.5;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.setLineDash([]);
  if (logo !== null) drawLogo(context, logo);
  else if (travel !== null) drawTravel(context, travel);
  else if (retrace !== null) drawRetrace(context, retrace);
  else drawLettering(context, writing);
}

export function drawWelcomeExpansion(canvas, lettering, progress) {
  const surface = clearCanvas(canvas);
  if (!surface) return;
  const {context, bounds, ratio, width, height} = surface;
  const art = lettering.getBoundingClientRect();
  const placement = letteringPlacement(Math.round(art.width * ratio), Math.round(art.height * ratio));
  const centerX = (art.left - bounds.left) * ratio + placement.x + LOGO_X * placement.scale;
  const centerY = (art.top - bounds.top) * ratio + placement.y + LINE_Y * placement.scale;
  const startScale = SPARKLE_SCALE * placement.scale;

  // The circle inside the four inner corners must cover even the farthest viewport corner.
  const clearRadius = Math.hypot(2.4, 2.4) - SPARKLE_STROKE / 2;
  const farthestCorner = Math.hypot(Math.max(centerX, width - centerX), Math.max(centerY, height - centerY));
  const endScale = Math.max(startScale, farthestCorner / clearRadius + startScale);
  const scale = startScale * (endScale / startScale) ** ease(progress);
  context.setTransform(scale, 0, 0, scale, centerX - 12 * scale, centerY - 12 * scale);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.lineWidth = SPARKLE_STROKE;
  context.strokeStyle = rainbow(context, 22, 3);
  traceSparklePath(context, SPARKLE);
  context.fillStyle = '#000';
  context.globalAlpha = ease(clamp(progress / 0.22));
  context.fill();
  context.globalAlpha = 1;
  context.stroke();

  if (progress < 0.12) {
    context.globalAlpha = 1 - ease(progress / 0.12);
    drawSparkleAccent(context, 1, 1);
    context.globalAlpha = 1;
  }
}
