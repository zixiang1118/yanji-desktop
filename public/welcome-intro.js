import {drawWelcomeExpansion, drawWelcomeFrame} from './welcome-lettering.js';

const writingTime = 1450;
const retraceTime = 1300;
const travelTime = 420;
const logoTime = 660;
const expansionTime = 860;
const blackoutTime = 120;
const retraceStarts = writingTime + 400;
const travelStarts = retraceStarts + retraceTime;
const logoStarts = travelStarts + travelTime;
const logoFinishes = logoStarts + logoTime;
const expansionStarts = logoFinishes + 250;
const expansionFinishes = expansionStarts + expansionTime;
const stillTextTime = 650;
const stillLogoTime = 380;

function animationFrame(elapsed) {
  if (elapsed < retraceStarts) return {writing: Math.min(elapsed / writingTime, 1)};
  if (elapsed < travelStarts) return {retrace: (elapsed - retraceStarts) / retraceTime};
  if (elapsed < logoStarts) return {travel: (elapsed - travelStarts) / travelTime};
  if (elapsed >= expansionStarts) return {expansion: (elapsed - expansionStarts) / expansionTime};
  return {logo: Math.min((elapsed - logoStarts) / logoTime, 1)};
}

export function playWelcomeIntro({onBlackout} = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'welcome-intro';
  dialog.setAttribute('aria-label', 'welcome yj');
  dialog.innerHTML = `
    <canvas class="welcome-intro-lettering" width="840" height="140" aria-hidden="true"></canvas>
    <canvas class="welcome-intro-expansion" hidden aria-hidden="true"></canvas>
    <button class="welcome-intro-skip" type="button" autofocus>跳过</button>
  `;

  const lettering = dialog.querySelector('.welcome-intro-lettering');
  const expansion = dialog.querySelector('.welcome-intro-expansion');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let visual = reduceMotion ? {} : {writing: 0};
  let frame, transitionTimer, closeTimer;
  const paint = () => {
    if (!visual) return;
    if (visual.expansion === undefined) {
      drawWelcomeFrame(lettering, visual);
      return;
    }
    dialog.classList.add('is-expanding');
    expansion.hidden = false;
    drawWelcomeExpansion(expansion, lettering, visual.expansion);
  };
  const resize = new ResizeObserver(paint);
  const close = () => { if (dialog.open) dialog.close(); };
  const blackout = () => {
    cancelAnimationFrame(frame);
    visual = null;
    dialog.classList.add('is-blackout');
    const ready = Promise.resolve().then(onBlackout).catch(() => {});
    closeTimer = setTimeout(() => { void ready.then(close); }, blackoutTime);
  };

  dialog.querySelector('button').addEventListener('click', close);
  dialog.addEventListener('close', () => {
    cancelAnimationFrame(frame);
    clearTimeout(transitionTimer);
    clearTimeout(closeTimer);
    resize.disconnect();
    dialog.remove();
  }, {once: true});

  document.body.append(dialog);
  dialog.showModal();
  paint();
  resize.observe(lettering);
  resize.observe(dialog);

  if (reduceMotion) {
    transitionTimer = setTimeout(() => {
      visual = {logo: 1};
      paint();
    }, stillTextTime);
    closeTimer = setTimeout(blackout, stillTextTime + stillLogoTime);
    return dialog;
  }

  const start = performance.now();
  const animate = (now) => {
    const elapsed = now - start;
    if (elapsed >= expansionFinishes) return;
    visual = animationFrame(elapsed);
    paint();
    frame = requestAnimationFrame(animate);
  };
  frame = requestAnimationFrame(animate);
  transitionTimer = setTimeout(blackout, expansionFinishes);
  return dialog;
}
