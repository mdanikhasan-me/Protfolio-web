/** Pure WebGL2 2-pass footer blue noise field (zero Three.js dependency). */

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
  vec2 uv = vUv - 0.5;
  vec2 nuv = uv * 0.5;
  vec2 warp = vec2(snoise(vec3(nuv + 1234.0, t)), snoise(vec3(nuv + 5678.0, t + 10.0)));
  vec2 w = uv * 0.6 + warp * 0.7;
  vec3 c = vec3(
    snoise(vec3(w + 1.0, t)),
    snoise(vec3(w + 2.0, t + 1.0)),
    snoise(vec3(w + 3.0, t + 2.0))
  );
  fragColor = vec4(c * 0.5 + 0.5, 1.0);
}`;

const FIELD_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uNoiseTex;
uniform float uVisibility;

float random(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec2 centered = (vUv - 0.5) * 2.0;
  vec3 color = texture(uNoiseTex, vUv).rgb * vec3(0.3, 0.5, 1.0);
  color *= smoothstep(1.0, 0.1, length(centered)) * 0.3;
  color *= 1.0 - random(vUv) * 0.1;
  fragColor = vec4(color * uVisibility, uVisibility);
}`;

function visibilityEase(progress: number): number {
  const a = Math.exp(-6 * (2 * progress - 1));
  const b = Math.exp(-6);
  return (1 + ((1 - a) / (1 + a)) * ((1 + b) / (1 - b))) / 2;
}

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

export function createFooterField(canvas: HTMLCanvasElement, epoch = performance.now()) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('WebGL2 unavailable for footer field');

  let noiseProg: WebGLProgram | null = null;
  let fieldProg: WebGLProgram | null = null;
  let noiseTex: WebGLTexture | null = null;
  let noiseFbo: WebGLFramebuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let uTime: WebGLUniformLocation | null = null;
  let uNoiseTex: WebGLUniformLocation | null = null;
  let uVisibility: WebGLUniformLocation | null = null;

  const initResources = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(300 * dpr);
    canvas.height = Math.round(150 * dpr);

    noiseProg = link(gl, VERT_SRC, NOISE_FRAG);
    fieldProg = link(gl, VERT_SRC, FIELD_FRAG);
    uTime = gl.getUniformLocation(noiseProg, 'uTime');
    uNoiseTex = gl.getUniformLocation(fieldProg, 'uNoiseTex');
    uVisibility = gl.getUniformLocation(fieldProg, 'uVisibility');

    vao = gl.createVertexArray();
    noiseTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, noiseTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const hasFloat =
      Boolean(gl.getExtension('EXT_color_buffer_float')) &&
      Boolean(gl.getExtension('OES_texture_float_linear'));
    const hasHalf = Boolean(gl.getExtension('EXT_color_buffer_half_float'));
    if (hasFloat) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 64, 64, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else if (hasHalf) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 64, 64, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }

    noiseFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, noiseFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, noiseTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  };

  initResources();

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let active = false;
  let inView = false;
  let suspended = false;
  let contextLost = false;
  let request = 0;
  let previous = 0;
  let fadeTime = 1;
  let fadeFrom = 0;
  let visibility = 0;
  let staticTime = 0;

  const draw = (time: number, opacity: number) => {
    if (contextLost || !noiseProg || !fieldProg || !noiseFbo || !noiseTex || !vao) return;
    gl.bindVertexArray(vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, noiseFbo);
    gl.viewport(0, 0, 64, 64);
    gl.useProgram(noiseProg);
    gl.uniform1f(uTime, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(fieldProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, noiseTex);
    gl.uniform1i(uNoiseTex, 0);
    gl.uniform1f(uVisibility, opacity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const eligible = () => inView && !suspended && !document.hidden && !contextLost;

  // Warm up shader & framebuffer once during preload.
  draw((performance.now() - epoch) / 1000, 0);

  const tick = (now: number) => {
    request = 0;
    if (!eligible()) return;
    if (reducedMotion.matches) {
      visibility = active ? 1 : 0;
      fadeTime = 1;
      draw(staticTime, visibility);
      return;
    }
    const delta = previous ? Math.min((now - previous) / 1000, 1 / 30) : 0;
    previous = now;
    const elapsed = (now - epoch) / 1000;
    staticTime = elapsed;
    fadeTime = Math.min(1, fadeTime + delta);
    const t = visibilityEase(fadeTime);
    visibility = fadeFrom + ((active ? 1 : 0) - fadeFrom) * t;
    draw(elapsed, visibility);
    if (active || fadeTime < 1) request = requestAnimationFrame(tick);
  };

  const schedule = () => {
    if (!eligible()) {
      cancelAnimationFrame(request);
      request = previous = 0;
    } else if (!request && (active || fadeTime < 1)) {
      previous = 0;
      request = requestAnimationFrame(tick);
    }
  };

  const intersection = new IntersectionObserver((entries) => {
    inView = entries.some((entry) => entry.isIntersecting);
    schedule();
  });
  intersection.observe(canvas);

  const abort = new AbortController();
  document.addEventListener('visibilitychange', schedule, { signal: abort.signal });
  reducedMotion.addEventListener('change', schedule, { signal: abort.signal });
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      contextLost = true;
      schedule();
    },
    { signal: abort.signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      contextLost = false;
      initResources();
      draw(staticTime, visibility);
      schedule();
    },
    { signal: abort.signal },
  );

  return {
    setActive(value: boolean) {
      if (active === value) return;
      fadeFrom = visibility;
      fadeTime = reducedMotion.matches ? 1 : 0;
      active = value;
      if (reducedMotion.matches && eligible()) {
        visibility = active ? 1 : 0;
        draw(staticTime, visibility);
        return;
      }
      schedule();
    },
    suspend(value: boolean) {
      suspended = value;
      schedule();
    },
    dispose() {
      suspended = true;
      schedule();
      abort.abort();
      intersection.disconnect();
      if (!gl.isContextLost()) {
        if (noiseProg) gl.deleteProgram(noiseProg);
        if (fieldProg) gl.deleteProgram(fieldProg);
        if (noiseTex) gl.deleteTexture(noiseTex);
        if (noiseFbo) gl.deleteFramebuffer(noiseFbo);
        if (vao) gl.deleteVertexArray(vao);
      }
    },
  };
}
