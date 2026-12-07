/** Lightweight rotating 3D ASCII 'A' emblem for /404.html (zero Three.js). */

const GLYPHS = " .'`,-:;+=*$&#%@";

export function mountAscii404(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cols = 54;
  const rows = 28;
  const cellW = 11;
  const cellH = 18;
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;

  const insideA = (x: number, y: number): boolean => {
    // Normalized ANIK A triangle silhouette matching FooterBrand proportions.
    // y in [-1 (bottom), +1 (top)], x in [-1, 1]
    if (y < -0.82 || y > 0.88) return false;
    const halfOuter = ((0.88 - y) / 1.7) * 0.96;
    if (Math.abs(x) > halfOuter) return false;
    // Inner triangle counter
    if (y > -0.52 && y < 0.24) {
      const halfInner = ((0.24 - y) / 0.76) * 0.44;
      if (Math.abs(x) < halfInner) return false;
    }
    // Slight underside notch matching the ANIK A feet
    if (y < -0.75 && Math.abs(x) < 0.58) return false;
    return true;
  };

  let angleY = 0.42;
  let angleX = 0.14;
  let targetY = 0;
  let targetX = 0;
  let raf = 0;

  const draw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = '500 13px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textBaseline = 'top';

    const cy = Math.cos(angleY);
    const sy = Math.sin(angleY);
    const cx = Math.cos(angleX);
    const sx = Math.sin(angleX);

    const zBuf = new Float32Array(cols * rows).fill(-999);
    const lBuf = new Float32Array(cols * rows).fill(0);

    // Sample extruded A shell + bevel faces into an ASCII depth buffer.
    const steps = 42;
    const depthSteps = 7;
    const halfD = 0.24;
    for (let iy = 0; iy <= steps; iy++) {
      const y = -0.85 + (iy / steps) * 1.76;
      for (let ix = 0; ix <= steps; ix++) {
        const x = -0.98 + (ix / steps) * 1.96;
        if (!insideA(x, y)) continue;
        const onEdge =
          !insideA(x + 0.055, y) ||
          !insideA(x - 0.055, y) ||
          !insideA(x, y + 0.055) ||
          !insideA(x, y - 0.055);

        for (let iz = 0; iz < depthSteps; iz++) {
          const isCap = iz === 0 || iz === depthSteps - 1;
          if (!isCap && !onEdge) continue;
          const z = -halfD + (iz / (depthSteps - 1)) * (halfD * 2);

          // Rotate Y then X
          const rx = x * cy + z * sy;
          const rz1 = -x * sy + z * cy;
          const ry = y * cx - rz1 * sx;
          const rz = y * sx + rz1 * cx;

          const persp = 2.9 / (3.4 - rz);
          const col = Math.floor(cols * 0.5 + rx * persp * 17.5);
          const row = Math.floor(rows * 0.5 - ry * persp * 10.2);
          if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
          const idx = row * cols + col;
          if (rz <= (zBuf[idx] ?? -999)) continue;
          zBuf[idx] = rz;

          // Approximate normal for directional specular lighting
          let nx = 0;
          let ny = 0;
          let nz = iz === depthSteps - 1 ? 1 : -1;
          if (!isCap) {
            nx = !insideA(x + 0.055, y) ? 0.85 : !insideA(x - 0.055, y) ? -0.85 : 0;
            ny = !insideA(x, y + 0.055) ? 0.52 : -0.52;
            nz = 0;
          }
          const rnx = nx * cy + nz * sy;
          const rnz1 = -nx * sy + nz * cy;
          const rny = ny * cx - rnz1 * sx;
          const rnz = ny * sx + rnz1 * cx;
          const diff = Math.max(0.14, rnx * -0.45 + rny * 0.55 + rnz * 0.72);
          lBuf[idx] = Math.min(1, diff + (onEdge ? 0.22 : 0));
        }
      }
    }

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const lum = lBuf[r * cols + c] ?? 0;
        if (lum <= 0.01) continue;
        const gIdx = Math.min(GLYPHS.length - 1, Math.floor(lum * GLYPHS.length));
        const ch = GLYPHS[gIdx] ?? ' ';
        const bright = Math.round(135 + lum * 120);
        ctx.fillStyle = lum > 0.82 ? '#d7ff00' : `rgb(${bright},${bright + 4},255)`;
        ctx.fillText(ch, c * cellW, r * cellH);
      }
    }
  };

  let last = performance.now();
  const tick = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!reduced.matches) {
      angleY += dt * 0.65 + (targetY - angleY) * dt * 0.4;
      angleX += (0.14 + targetX - angleX) * Math.min(1, dt * 4);
    }
    draw();
    if (!reduced.matches && !document.hidden) {
      raf = requestAnimationFrame(tick);
    }
  };

  const onMove = (event: PointerEvent) => {
    if (reduced.matches) return;
    targetY = ((event.clientX / Math.max(1, window.innerWidth)) - 0.5) * 1.4;
    targetX = ((event.clientY / Math.max(1, window.innerHeight)) - 0.5) * 0.6;
  };

  const start = () => {
    cancelAnimationFrame(raf);
    last = performance.now();
    draw();
    if (!reduced.matches && !document.hidden) raf = requestAnimationFrame(tick);
  };

  window.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('visibilitychange', start);
  reduced.addEventListener('change', start);
  window.addEventListener('pagehide', () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onMove);
    document.removeEventListener('visibilitychange', start);
    reduced.removeEventListener('change', start);
  });

  start();
}
