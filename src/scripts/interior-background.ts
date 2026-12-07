/**
 * Pure WebGL2 ambient interior background (zero Three.js dependency).
 * Renders the reference dark-blue simplex noise field, double vignette,
 * 64×64 hairline drafting grid, 9×9 intersection crosses, and interactive
 * desktop pointer wake ripple (~5 KB instead of ~550 KB Three.js bundle).
 */

const VERT_SRC = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID & 1) * 4 - 1, (gl_VertexID & 2) * 2 - 1);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

const NOISE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uAspect;

vec3 mod289(vec3 v) { return v - floor(v * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 v) { return v - floor(v * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 v) { return mod289(((v * 34.0) + 1.0) * v); }
vec4 taylorInvSqrt(vec4 v) { return 1.79284291400159 - 0.85373472095314 * v; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0)) +
    i.y + vec4(0.0, i1.y, i2.y, 1.0)) +
    i.x + vec4(0.0, i1.x, i2.x, 1.0));
  vec3 ns = 0.142857142857 * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m *= m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

void main() {
  float t = uTime * 0.10;
  vec2 aspectUv = vUv * vec2(uAspect, 1.0) - 0.5;
  vec2 nuv = aspectUv * 0.5;
  vec2 warp = vec2(snoise(vec3(nuv + 1234.0, t)), snoise(vec3(nuv + 5678.0, t + 10.0)));
  vec2 w = aspectUv * 0.6 + warp * 0.7;
  vec3 c = vec3(
    snoise(vec3(w + 1.0, t)),
    snoise(vec3(w + 2.0, t + 1.0)),
    snoise(vec3(w + 3.0, t + 2.0))
  );
  fragColor = vec4(c * 0.5 + 0.5, 1.0);
}`;

const MAIN_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uNoiseTex;
uniform float uAspect;
uniform float uScroll;
uniform vec4 uTrail[8]; // xy = uv, zw = velocity

float random(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  // Smooth multi-tap pointer wake field (replaces 9-pass fluid FBO on interior content pages).
  vec2 wake = vec2(0.0);
  vec2 aspectScale = vec2(max(uAspect, 0.001), 1.0);
  for (int i = 0; i < 8; i++) {
    vec2 vel = uTrail[i].zw;
    float mag = dot(vel, vel);
    if (mag < 1e-6) continue;
    vec2 d = (vUv - uTrail[i].xy) * aspectScale;
    float radius = 0.08 + float(i) * 0.018;
    float falloff = exp(-dot(d, d) / (radius * radius));
    wake += vel * falloff;
  }

  vec2 uv = vUv - wake * 0.014;
  vec3 noise = texture(uNoiseTex, uv).rgb + random(uv) * 0.18;
  vec3 color = vec3(
    smoothstep(0.5, 1.0, noise.x),
    smoothstep(0.2, 1.0, noise.y),
    smoothstep(0.0, 1.0, noise.z)
  );
  color *= vec3(0.3, 0.4, 0.6) * 0.3;
  color += vec3(0.01, 0.025, 0.06);
  color *= smoothstep(0.9, 0.3, length(uv - 0.5));
  color *= smoothstep(1.0, 0.0, length(uv - 0.5 + vec2(-0.3, 0.0))) * 0.8;

  // Square-aspect camera projection matching reference 75° FOV flat drafting grid.
  vec2 sqUv = (uv - 0.5) * (uAspect >= 1.0 ? vec2(1.0, 1.0 / uAspect) : vec2(uAspect, 1.0)) + 0.5;
  vec2 gridUv = sqUv * 64.0;
  gridUv.y -= uScroll * 1.5;
  float gx = smoothstep(0.455, 0.5, abs(fract(gridUv.x) - 0.5));
  float gy = smoothstep(0.455, 0.5, abs(fract(gridUv.y) - 0.5));
  float gridLine = max(gx, gy);
  vec3 gridTint = vec3(1.0 - wake.x * 0.12, 1.0 - wake.y * 0.12, 1.0);
  color = mix(color, gridTint, gridLine * 0.032);

  // 8×8 major cell intersection crosses (9×9 lattice matching reference).
  vec2 cell = sqUv * 8.0;
  cell.y -= uScroll * 0.1875;
  vec2 cf = fract(cell + 0.5) - 0.5;
  float arm = 0.075;
  float thick = 0.0085;
  float inArmX = step(abs(cf.x), arm) * smoothstep(thick, thick * 0.15, abs(cf.y));
  float inArmY = step(abs(cf.y), arm) * smoothstep(thick, thick * 0.15, abs(cf.x));
  float crossLine = max(inArmX, inArmY);
  color = mix(color, vec3(1.0), crossLine * 0.16);

  // Reference mixer boost + outer vignette + 1.3 display gain fused in a single pass.
  color *= 1.0 + min(length(wake) * 1.4, 0.85);
  color *= smoothstep(1.5, 0.3, length(vUv - 0.5));
  fragColor = vec4(color * 1.3, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to create WebGL shader');
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Unable to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'Program link error';
    gl.deleteProgram(prog);
    throw new Error(info);
  }
  return prog;
}

export function createInteriorBackground(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'default',
  });
  if (!gl) throw new Error('WebGL2 unavailable for interior background');

  let noiseProg: WebGLProgram | null = null;
  let mainProg: WebGLProgram | null = null;
  let noiseTex: WebGLTexture | null = null;
  let noiseFbo: WebGLFramebuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let uNoiseTime: WebGLUniformLocation | null = null;
  let uNoiseAspect: WebGLUniformLocation | null = null;
  let uMainNoise: WebGLUniformLocation | null = null;
  let uMainAspect: WebGLUniformLocation | null = null;
  let uMainScroll: WebGLUniformLocation | null = null;
  let uMainTrail: WebGLUniformLocation | null = null;

  const initResources = () => {
    noiseProg = link(gl, VERT_SRC, NOISE_FRAG);
    mainProg = link(gl, VERT_SRC, MAIN_FRAG);
    uNoiseTime = gl.getUniformLocation(noiseProg, 'uTime');
    uNoiseAspect = gl.getUniformLocation(noiseProg, 'uAspect');
    uMainNoise = gl.getUniformLocation(mainProg, 'uNoiseTex');
    uMainAspect = gl.getUniformLocation(mainProg, 'uAspect');
    uMainScroll = gl.getUniformLocation(mainProg, 'uScroll');
    uMainTrail = gl.getUniformLocation(mainProg, 'uTrail');

    vao = gl.createVertexArray();
    noiseTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, noiseTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const hasHalf =
      Boolean(gl.getExtension('EXT_color_buffer_float')) ||
      Boolean(gl.getExtension('EXT_color_buffer_half_float'));
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      hasHalf ? gl.RGBA16F : gl.RGBA8,
      64,
      64,
      0,
      gl.RGBA,
      hasHalf ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null,
    );

    noiseFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, noiseFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, noiseTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  };

  initResources();

  const trail = new Float32Array(32); // 8 × vec4(x, y, vx, vy)
  let trailHead = 0;
  let lastPtrX = -1;
  let lastPtrY = -1;
  let wakeEnergy = 0;
  let aspect = 1;
  let smoothedScroll = 0;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const abort = new AbortController();
  let raf = 0;
  let resizeRaf = 0;
  let previous = 0;
  let elapsed = 0;
  let inView = true;
  let suspended = false;
  let lost = false;

  const eligible = () => inView && !document.hidden && !suspended && !lost;

  const draw = () => {
    if (lost || !noiseProg || !mainProg || !noiseFbo || !noiseTex || !vao) return;
    gl.bindVertexArray(vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, noiseFbo);
    gl.viewport(0, 0, 64, 64);
    gl.useProgram(noiseProg);
    gl.uniform1f(uNoiseTime, elapsed);
    gl.uniform1f(uNoiseAspect, aspect);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(mainProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, noiseTex);
    gl.uniform1i(uMainNoise, 0);
    gl.uniform1f(uMainAspect, aspect);
    gl.uniform1f(uMainScroll, smoothedScroll);
    gl.uniform4fv(uMainTrail, trail);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const tick = (now: number) => {
    raf = 0;
    if (!eligible()) return;
    const dt = previous ? Math.min((now - previous) / 1000, 1 / 30) : 0;
    previous = now;

    if (!reducedMotion.matches) elapsed += dt;

    const targetScroll = window.scrollY / Math.max(window.innerHeight, 1);
    const scrollDiff = targetScroll - smoothedScroll;
    smoothedScroll += scrollDiff * (reducedMotion.matches ? 1 : Math.min(1, dt * 7));

    // Decay pointer wake smoothly to zero so reduced-motion mode goes completely idle.
    const decay = Math.exp(-dt * 3.8);
    let energy = 0;
    for (let i = 0; i < 32; i += 4) {
      const vx = (trail[i + 2] ?? 0) * decay;
      const vy = (trail[i + 3] ?? 0) * decay;
      trail[i + 2] = Math.abs(vx) < 0.0005 ? 0 : vx;
      trail[i + 3] = Math.abs(vy) < 0.0005 ? 0 : vy;
      energy += Math.abs(trail[i + 2] ?? 0) + Math.abs(trail[i + 3] ?? 0);
    }
    wakeEnergy = energy;

    draw();

    if (!reducedMotion.matches || wakeEnergy > 0 || Math.abs(scrollDiff) > 0.0005) {
      raf = requestAnimationFrame(tick);
    }
  };

  const schedule = () => {
    if (!eligible()) {
      cancelAnimationFrame(raf);
      raf = previous = 0;
    } else if (!raf) {
      previous = 0;
      raf = requestAnimationFrame(tick);
    }
  };

  const applyResize = () => {
    resizeRaf = 0;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    aspect = width / height;
    trail.fill(0);
    wakeEnergy = 0;
    lastPtrX = lastPtrY = -1;
    draw();
    schedule();
  };

  const onResize = () => {
    if (!resizeRaf) resizeRaf = requestAnimationFrame(applyResize);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!eligible() || event.pointerType === 'touch') return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const x = event.clientX / width;
    const y = 1 - event.clientY / height;
    if (lastPtrX >= 0) {
      const dx = Math.max(-0.22, Math.min(0.22, (x - lastPtrX) * 6.5));
      const dy = Math.max(-0.22, Math.min(0.22, (y - lastPtrY) * 6.5));
      if (Math.abs(dx) + Math.abs(dy) > 0.002) {
        const base = trailHead * 4;
        trail[base] = x;
        trail[base + 1] = y;
        trail[base + 2] = dx * (reducedMotion.matches ? 0.45 : 1);
        trail[base + 3] = dy * (reducedMotion.matches ? 0.45 : 1);
        trailHead = (trailHead + 1) % 8;
        wakeEnergy = 1;
        schedule();
      }
    }
    lastPtrX = x;
    lastPtrY = y;
  };

  const onScroll = () => {
    if (reducedMotion.matches && eligible()) schedule();
  };

  const intersection = new IntersectionObserver((entries) => {
    inView = entries.some((entry) => entry.isIntersecting);
    schedule();
  });
  const main = document.querySelector('main');
  if (main) intersection.observe(main);

  window.addEventListener('resize', onResize, { passive: true, signal: abort.signal });
  window.addEventListener('pointermove', onPointerMove, { passive: true, signal: abort.signal });
  window.addEventListener('scroll', onScroll, { passive: true, signal: abort.signal });
  document.addEventListener('visibilitychange', schedule, { signal: abort.signal });
  reducedMotion.addEventListener('change', schedule, { signal: abort.signal });
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      lost = true;
      schedule();
    },
    { signal: abort.signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      lost = false;
      initResources();
      applyResize();
    },
    { signal: abort.signal },
  );

  applyResize();

  return {
    suspend(value: boolean) {
      suspended = value;
      schedule();
    },
    dispose() {
      suspended = true;
      cancelAnimationFrame(resizeRaf);
      resizeRaf = 0;
      schedule();
      abort.abort();
      intersection.disconnect();
      if (!gl.isContextLost()) {
        if (noiseProg) gl.deleteProgram(noiseProg);
        if (mainProg) gl.deleteProgram(mainProg);
        if (noiseTex) gl.deleteTexture(noiseTex);
        if (noiseFbo) gl.deleteFramebuffer(noiseFbo);
        if (vao) gl.deleteVertexArray(vao);
      }
    },
  };
}
