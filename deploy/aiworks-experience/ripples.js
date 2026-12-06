/** A small damped wave field; the surrounding interface remains ordinary DOM. */
export function createRippleSurface(container, {debugKey} = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'ripple-background';
  canvas.setAttribute('aria-hidden', 'true');
  let context;
  try { context = canvas.getContext('2d', {alpha: true}); }
  catch { context = null; }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  container.classList.add('ripple-surface');
  container.prepend(canvas);

  let width = 0, height = 0, columns = 0, rows = 0;
  let current, previous, pixels, boundary;
  let active = false, paused = reduced.matches, visible = true, disposed = false;
  let frame = 0, lastFrame = 0, lastPointer = 0, lastPoint;
  let energy = 0, disturbances = 0, frames = 0, quietFrames = 0;
  let welcomed = false;
  const interval = 1000 / 30;

  function allowed() {
    return !!context && active && visible && !paused && !reduced.matches && !document.hidden && !disposed && columns > 2 && rows > 2;
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
  }
  function clear() {
    current?.fill(0);
    previous?.fill(0);
    energy = 0;
    quietFrames = 0;
    if (context) context.clearRect(0, 0, columns, rows);
  }
  function resize() {
    if (disposed) return;
    const box = container.getBoundingClientRect();
    const nextWidth = Math.round(box.width), nextHeight = Math.round(box.height);
    if (!nextWidth || !nextHeight) { visible = false; stop(); return; }
    visible = true;
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    // The simulation has a fixed pixel budget rather than scaling with DPR.
    const cell = Math.max(5.5, Math.sqrt(width * height / 36000), width / 240, height / 280);
    columns = Math.max(3, Math.ceil(width / cell));
    rows = Math.max(3, Math.ceil(height / cell));
    canvas.width = columns;
    canvas.height = rows;
    current = new Float32Array(columns * rows);
    previous = new Float32Array(columns * rows);
    boundary = new Float32Array(columns * rows);
    pixels = context?.createImageData(columns, rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      const edge = Math.min(x, y, columns - 1 - x, rows - 1 - y);
      boundary[y * columns + x] = edge < 7 ? .89 + edge * .014 : .988;
    }
    energy = 0;
    quietFrames = 0;
  }
  function advance() {
    let peak = 0;
    for (let y = 1; y < rows - 1; y++) {
      const start = y * columns + 1, end = (y + 1) * columns - 1;
      for (let i = start; i < end; i++) {
        const next = ((current[i - 1] + current[i + 1] + current[i - columns] + current[i + columns]) * .5 - previous[i]) * boundary[i];
        previous[i] = next;
        const magnitude = Math.abs(next);
        if (magnitude > peak) peak = magnitude;
      }
    }
    const swap = previous;
    previous = current;
    current = swap;
    energy = peak;
  }
  function paint() {
    if (!pixels || !context) return;
    const data = pixels.data;
    for (let y = 1; y < rows - 1; y++) {
      const start = y * columns + 1, end = (y + 1) * columns - 1;
      for (let i = start; i < end; i++) {
        const slope = (current[i + 1] - current[i - 1]) * .62 + (current[i + columns] - current[i - columns]) * .85;
        const bend = current[i] - (current[i - 1] + current[i + 1] + current[i - columns] + current[i + columns]) * .25;
        const shade = slope + bend * 1.3;
        const alpha = Math.min(104, Math.abs(slope) * 69 + Math.abs(bend) * 84 + Math.abs(current[i]) * 1.8);
        const p = i * 4;
        // A grazing light reveals both faces of the moving water, on paper.
        data[p] = shade > 0 ? 94 : 255;
        data[p + 1] = shade > 0 ? 128 : 255;
        data[p + 2] = shade > 0 ? 111 : 249;
        data[p + 3] = alpha;
      }
    }
    context.putImageData(pixels, 0, 0);
  }
  function tick(now) {
    frame = 0;
    if (!allowed()) return;
    if (!lastFrame || now - lastFrame >= interval - .5) {
      lastFrame = now;
      // Two stable lattice steps per 30 fps picture, independent of display Hz.
      advance();
      advance();
      paint();
      frames++;
      quietFrames = energy < .018 ? quietFrames + 1 : 0;
      if (quietFrames > 12) { clear(); lastFrame = 0; return; }
    }
    frame = requestAnimationFrame(tick);
  }
  function wake() {
    if (allowed() && !frame && energy > 0) frame = requestAnimationFrame(tick);
  }
  function pulse({x = width * .7, y = height * .48, strength = 1} = {}) {
    if (!allowed() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    strength = Number.isFinite(strength) ? Math.max(.12, Math.min(2, strength)) : 1;
    const gx = x / width * (columns - 1), gy = y / height * (rows - 1);
    if (gx < 1 || gy < 1 || gx >= columns - 1 || gy >= rows - 1) return;
    const radius = Math.max(1.8, 22 / (width / columns));
    const reach = Math.ceil(radius * 2.5), power = strength * 4.8;
    for (let iy = Math.max(1, Math.floor(gy) - reach); iy <= Math.min(rows - 2, Math.ceil(gy) + reach); iy++) {
      for (let ix = Math.max(1, Math.floor(gx) - reach); ix <= Math.min(columns - 2, Math.ceil(gx) + reach); ix++) {
        const distance = ((ix - gx) ** 2 + (iy - gy) ** 2) / (radius * radius);
        const amount = Math.exp(-distance * 1.7) * power;
        const i = iy * columns + ix;
        current[i] = Math.min(16, current[i] + amount);
        previous[i] = Math.max(-16, previous[i] - amount * .35);
      }
    }
    energy = Math.max(energy, power);
    disturbances++;
    quietFrames = 0;
    paint();
    wake();
  }
  function point(event) {
    const box = container.getBoundingClientRect();
    return {x: event.clientX - box.left, y: event.clientY - box.top};
  }
  function pointerDown(event) {
    if (!allowed() || (event.pointerType === 'mouse' && event.button !== 0)) return;
    lastPoint = point(event);
    pulse({...lastPoint, strength: 1.15});
  }
  function pointerMove(event) {
    if (!allowed()) return;
    const now = performance.now();
    if (now - lastPointer < 32) return;
    lastPointer = now;
    const next = point(event);
    if (lastPoint && Math.hypot(next.x - lastPoint.x, next.y - lastPoint.y) < 6) return;
    pulse({...next, strength: event.buttons || event.pointerType === 'touch' ? .48 : .27});
    lastPoint = next;
  }
  function pointerLeave() { lastPoint = undefined; }
  function setActive(value) {
    active = !!value;
    lastPoint = undefined;
    if (!active) { stop(); return; }
    resize();
    if (!welcomed && allowed()) {
      welcomed = true;
      pulse({x: width * .76, y: height * .47, strength: .6});
    } else wake();
  }
  function setPaused(value) {
    paused = !!value;
    if (paused) stop();
    else wake();
  }
  function visibility() {
    if (document.hidden) stop();
    else wake();
  }
  function preference() {
    stop();
    if (reduced.matches) { paused = true; clear(); }
    else wake();
  }
  const observer = new ResizeObserver(() => { resize(); wake(); });
  observer.observe(container);
  const intersection = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    visible = entries[0]?.isIntersecting ?? true;
    if (visible) wake();
    else stop();
  }) : null;
  intersection?.observe(container);
  container.addEventListener('pointerdown', pointerDown, {passive: true});
  container.addEventListener('pointermove', pointerMove, {passive: true});
  container.addEventListener('pointerleave', pointerLeave, {passive: true});
  document.addEventListener('visibilitychange', visibility);
  reduced.addEventListener('change', preference);
  function snapshot() {
    return {ready: !!context && !disposed, active, paused: paused || reduced.matches, reducedMotion: reduced.matches, running: !!frame, disturbances, frames, energy, gridWidth: columns, gridHeight: rows};
  }
  const debug = {snapshot};
  if (debugKey) window[debugKey] = debug;
  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();
    observer.disconnect();
    intersection?.disconnect();
    container.removeEventListener('pointerdown', pointerDown);
    container.removeEventListener('pointermove', pointerMove);
    container.removeEventListener('pointerleave', pointerLeave);
    document.removeEventListener('visibilitychange', visibility);
    reduced.removeEventListener('change', preference);
    canvas.remove();
    container.classList.remove('ripple-surface');
    if (debugKey && window[debugKey] === debug) delete window[debugKey];
  }
  resize();
  return {setActive, setPaused, pulse, dispose, snapshot};
}
