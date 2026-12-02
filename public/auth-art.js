// Decorative flowing light for the account panel. No account data is used.
const mounts = new WeakMap();

export function mountAuthArt(canvas) {
  mounts.get(canvas)?.();
  const context = canvas?.getContext?.('2d');
  if (!context || !canvas.isConnected) return () => {};

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const palette = ['150,126,255', '255,143,233', '96,204,255', '216,190,255'];
  let width = 0, height = 0, ratio = 1, time = 0;
  let frame = 0, lastFrame = 0, disposed = false, particles = [];
  let resizeObserver, removalObserver;

  function spawn() {
    return {
      x: Math.random() * width,
      y: Math.random() * height,
      life: 60 + Math.random() * 180,
      color: palette[Math.floor(Math.random() * palette.length)],
      alpha: .18 + Math.random() * .35,
      weight: .6 + Math.random() * .9
    };
  }

  function paintBase(alpha) {
    const gradient = context.createLinearGradient(0, 0, width * .25, height);
    gradient.addColorStop(0, '#251b4d');
    gradient.addColorStop(.55, '#3b2a8f');
    gradient.addColorStop(1, '#1a1240');
    context.globalAlpha = alpha;
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    const scale = Math.min(width / 448, height / 512);
    const orbs = [
      [width * .30 + Math.sin(time * .0009) * 30 * scale, height * .38 + Math.cos(time * .0011) * 36 * scale, 150 * scale, 'rgba(255,140,235,.16)'],
      [width * .72, height * .72 + Math.sin(time * .0013) * 34 * scale, 170 * scale, 'rgba(96,92,255,.20)'],
      [width * .62, height * .18, 110 * scale, 'rgba(64,200,255,.10)']
    ];
    for (const [x, y, radius, color] of orbs) {
      const glow = context.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, color);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      context.fillStyle = glow;
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  function paintStep(delta = 16.67) {
    const step = delta / 16.67;
    time += delta;
    paintBase(1 - Math.pow(.95, step));
    context.lineCap = 'round';
    for (let i = 0; i < particles.length; i++) {
      const particle = particles[i];
      const angle = Math.sin(particle.x * .0038 + time * .00042) * 1.6
        + Math.cos(particle.y * .0042 - time * .00035) * 1.6
        + Math.sin((particle.x + particle.y) * .0021 + time * .00028) * 1.2;
      const nextX = particle.x + Math.cos(angle) * 1.5 * step;
      const nextY = particle.y + Math.sin(angle) * 1.5 * step;
      context.strokeStyle = `rgba(${particle.color},${particle.alpha})`;
      context.lineWidth = particle.weight;
      context.beginPath();
      context.moveTo(particle.x, particle.y);
      context.lineTo(nextX, nextY);
      context.stroke();
      particle.x = nextX;
      particle.y = nextY;
      particle.life -= step;
      if (particle.life < 0 || nextX < -10 || nextX > width + 10 || nextY < -10 || nextY > height + 10) {
        particles[i] = spawn();
      }
    }
  }

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
  }

  function animate(timestamp) {
    frame = 0;
    if (!canvas.isConnected) return dispose();
    if (disposed || document.hidden || motion.matches || width <= 0 || height <= 0) return;
    paintStep(lastFrame ? Math.min(40, Math.max(1, timestamp - lastFrame)) : 16.67);
    lastFrame = timestamp;
    frame = requestAnimationFrame(animate);
  }

  function sync() {
    if (disposed) return;
    if (!canvas.isConnected) return dispose();
    const nextWidth = canvas.clientWidth;
    const nextHeight = canvas.clientHeight;
    const nextRatio = Math.min(window.devicePixelRatio || 1, 2);
    if (nextWidth !== width || nextHeight !== height || nextRatio !== ratio) {
      stop();
      width = nextWidth;
      height = nextHeight;
      ratio = nextRatio;
      if (width > 0 && height > 0) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        particles = Array.from({length: Math.min(900, Math.max(320, Math.round(width * height / 255)))}, spawn);
        time = 0;
        paintBase(1);
        // Render complete trails immediately, also serving as the still image
        // when the visitor requests reduced motion.
        for (let i = 0; i < 28; i++) paintStep();
      }
    }
    if (document.hidden || motion.matches || width <= 0 || height <= 0) stop();
    else if (!frame) frame = requestAnimationFrame(animate);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();
    resizeObserver?.disconnect();
    removalObserver?.disconnect();
    document.removeEventListener('visibilitychange', sync);
    window.removeEventListener('resize', sync);
    motion.removeEventListener('change', sync);
    particles = [];
    if (mounts.get(canvas) === dispose) mounts.delete(canvas);
  }

  mounts.set(canvas, dispose);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('resize', sync);
  motion.addEventListener('change', sync);
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(sync);
    resizeObserver.observe(canvas);
  }
  removalObserver = new MutationObserver(() => {
    if (!canvas.isConnected) dispose();
  });
  removalObserver.observe(document.querySelector('#modal-root') || document.body, {childList: true, subtree: true});
  sync();
  return dispose;
}
