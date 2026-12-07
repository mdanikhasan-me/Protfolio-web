import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { clamp, smoothstep } from '../lib/anik-glyphs';
import { loadIdentityGeometry } from '../lib/glb-loader';
import { computeOptimalDpr, detectGpuTier, yieldToFrame } from '../lib/gpu-tier';
import { noiseFragmentShader, selectHalfFloatRenderTargetType } from './noise-shader';
import { ReferenceFluid } from './reference-fluid';
import { createWhiteChapterGrid } from './white-chapter-grid';

const root = document.querySelector<HTMLElement>('[data-light-chapters]');
const canvas = root?.querySelector<HTMLCanvasElement>('[data-light-canvas]');
const vision = root?.querySelector<HTMLElement>('.vision-chapter');
const serviceSection = root?.querySelector<HTMLElement>('[data-service-dimension]');

const SERVICE_MEDIA_BASES = [
  '/media/projects/boilabin-preview',
  '/media/projects/soctukit',
  '/media/projects/uiu-discord-bot',
  '/media/projects/salty-steak',
] as const;

const LINEAR_TO_SRGB_GLSL = /* glsl */ `
  vec3 encodeSrgb(vec3 linear) {
    vec3 clamped = max(linear, vec3(0.0));
    return mix(
      clamped * 12.92,
      1.055 * pow(clamped, vec3(1.0 / 2.4)) - 0.055,
      step(vec3(0.0031308), clamped)
    );
  }
`;

const SERVICE_LIST_VERT = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform float uServiceIn;
  uniform vec3 uScale;
  uniform float uTime;
  uniform float uThumbnailScroll;
  uniform float uSpotlightIn;
  uniform float uSpotlightView;
  uniform float uCompact;

  const float PI = 3.14159265359;

  mat2 rotate2d(float rad) {
    float s = sin(rad);
    float c = cos(rad);
    return mat2(c, s, -s, c);
  }

  #ifdef IS_CROSS
  attribute vec2 instanceCoord;
  #endif

  #ifdef IS_THUMBNAIL
  uniform float uInstanceId;
  #endif

  #ifdef IS_SPOTLIGHT
  uniform float uCanvasAspect;
  uniform float uMediaAspect;

  vec2 getCoverUv(vec2 uv, float canvasAspect, float mediaAspect) {
    vec2 outUv = uv - 0.5;
    if (canvasAspect > mediaAspect) {
      outUv.y = outUv.y * mediaAspect / max(canvasAspect, 0.001);
    } else {
      outUv.x = outUv.x * canvasAspect / max(mediaAspect, 0.001);
    }
    return outUv + 0.5;
  }
  #endif

  void main() {
    vUv = uv;
    vec2 localPos = position.xy;

    #ifdef IS_CROSS
    vec2 loopPos = instanceCoord;
    loopPos.x = mod(loopPos.x - uTime * 0.01 - uThumbnailScroll * 0.24 - uServiceIn * 0.18, 1.0);
    localPos = (loopPos - 0.5) * 1.4;
    #endif

    #ifdef IS_THUMBNAIL
    float xSlot = uInstanceId - uThumbnailScroll;
    float cardScale = mix(0.295, 0.44, uCompact);
    localPos = position.xy * cardScale;
    localPos.x *= (16.0 / 9.0) * 0.88;
    localPos.x += xSlot * mix(1.18, 1.06, uCompact);
    localPos.x += mix(-0.16, 0.0, uCompact) * (1.0 - uSpotlightIn);
    #ifndef IS_SPOTLIGHT
    localPos.x -= uSpotlightView * 0.72;
    #endif
    #endif

    #if !defined(IS_THUMBNAIL) && !defined(IS_CROSS)
    localPos.x *= 1.4;
    #endif

    float theta = localPos.x * PI + (1.0 - uServiceIn) * 6.5 - uSpotlightIn * 2.0;
    float wavePow = 3.8 * uServiceIn * (1.0 - uSpotlightIn) * (1.0 - uCompact * 0.25);
    vec3 curvedPos = vec3(
      localPos.x * uScale.x,
      localPos.y * uScale.y,
      -sin(theta) * wavePow
    );

    #ifndef IS_THUMBNAIL
    curvedPos.y *= 1.7;
    #else
    curvedPos.y += mix(0.0, 0.14 * uScale.y, uCompact) * (1.0 - uSpotlightView);
    #endif

    vec3 worldPos = curvedPos;
    #ifdef IS_CROSS
    float tangentAngle = cos(theta) * (uServiceIn * (1.0 - uSpotlightIn)) * 0.68;
    vec3 crossOffset = position * 0.18;
    crossOffset.xz *= rotate2d(tangentAngle);
    worldPos = curvedPos + crossOffset;
    #endif

    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);

    #ifdef IS_SPOTLIGHT
    float curve = mix(0.32, 0.2, uCompact);
    float wipe = smoothstep(0.0, 1.0, -uv.x * curve + uSpotlightView * (1.0 + curve));
    gl_Position = mix(gl_Position, vec4(position.xy * 2.0, 0.0, 1.0), wipe);
    vUv = mix(vUv, getCoverUv(vUv, uCanvasAspect, uMediaAspect), wipe);
    #endif
  }
`;

const SERVICE_TITLE_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform sampler2D uTitleTex;
  uniform sampler2D uPrevTex;
  uniform sampler2D uNextTex;
  uniform float uBlend;
  uniform float uHasPrev;
  uniform float uHasNext;
  uniform float uServiceIn;
  uniform float uThumbnailScroll;
  uniform float uTime;
  uniform float uSpotlightView;
  uniform float uEncodeSrgb;

  ${LINEAR_TO_SRGB_GLSL}

  vec3 sampleSoftGlow(sampler2D tex, vec2 uv) {
    vec2 r = vec2(0.065, 0.085);
    vec3 sum = texture2D(tex, clamp(uv, 0.0, 1.0)).rgb * 0.24;
    sum += texture2D(tex, clamp(uv + vec2(r.x, r.y), 0.0, 1.0)).rgb * 0.14;
    sum += texture2D(tex, clamp(uv + vec2(-r.x, r.y), 0.0, 1.0)).rgb * 0.14;
    sum += texture2D(tex, clamp(uv + vec2(r.x, -r.y), 0.0, 1.0)).rgb * 0.14;
    sum += texture2D(tex, clamp(uv + vec2(-r.x, -r.y), 0.0, 1.0)).rgb * 0.14;
    sum += texture2D(tex, clamp(uv + vec2(r.x * 1.7, 0.0), 0.0, 1.0)).rgb * 0.10;
    sum += texture2D(tex, clamp(uv - vec2(r.x * 1.7, 0.0), 0.0, 1.0)).rgb * 0.10;
    return sum;
  }

  void main() {
    vec2 titleUv = vUv;
    titleUv.y *= 4.4;
    titleUv.x *= 1.15;
    titleUv.x += uThumbnailScroll * 0.18 + uTime * 0.015;
    titleUv.x = fract(titleUv.x) * 1.12;
    titleUv.y = fract(titleUv.y);
    float inBounds = step(titleUv.x, 1.0);
    float titleAlpha = texture2D(uTitleTex, clamp(titleUv, 0.0, 1.0)).a * inBounds;
    float entryBanner = 1.0 - smoothstep(-0.78, -0.05, uThumbnailScroll);
    titleAlpha *= max(mix(0.55, 0.0, smoothstep(0.45, 0.96, uServiceIn)), entryBanner * 0.24);

    vec2 glowUv = vec2((vUv.x - 0.5) * 0.62 + 0.5, (vUv.y - 0.5) * 0.72 + 0.5);
    vec3 prevCol = uHasPrev > 0.5
      ? sampleSoftGlow(uPrevTex, glowUv + vec2(uBlend * 0.04, 0.0))
      : vec3(0.0);
    vec3 nextCol = uHasNext > 0.5
      ? sampleSoftGlow(uNextTex, glowUv - vec2((1.0 - uBlend) * 0.04, 0.0))
      : vec3(0.0);
    // Track the lead card glow from right -> left as Boilabin sweeps into the Services stage.
    float glowCenter = mix(0.18, 0.78, clamp(-uThumbnailScroll, 0.0, 1.0));
    float sideFade = mix(pow(clamp(1.0 - vUv.x, 0.0, 1.0), 1.55), exp(-pow((vUv.x - glowCenter) * 1.9, 2.0)), clamp(-uThumbnailScroll * 1.25, 0.0, 1.0));
    vec3 rawGlow = mix(prevCol, nextCol, uBlend);
    rawGlow = pow(max(rawGlow, vec3(0.0)), vec3(0.78));
    vec3 glow = rawGlow * sideFade * 0.42 * (1.0 - uSpotlightView * 0.65);
    vec3 col = glow + vec3(titleAlpha * 0.58);

    if (uEncodeSrgb > 0.5) {
      gl_FragColor = vec4(encodeSrgb(col), 1.0);
    } else {
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }
  }
`;

const SERVICE_GRID_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform vec2 uGrid;
  uniform float uTime;
  uniform float uThumbnailScroll;
  uniform float uSpotlightView;

  void main() {
    vec2 gridUv = vUv * uGrid;
    gridUv.x *= 0.6;
    gridUv.x += uTime * 0.16 + uThumbnailScroll * 2.2;
    float line = smoothstep(0.475, 0.5, abs(fract(gridUv.x) - 0.5));
    line = max(line, smoothstep(0.475, 0.5, abs(fract(gridUv.y) - 0.5)));
    float fade = 1.0 - smoothstep(0.55, 0.98, uSpotlightView);
    gl_FragColor = vec4(vec3(1.0), line * 0.11 * fade);
  }
`;

const SERVICE_CROSS_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform float uSpotlightView;

  void main() {
    vec2 centered = vUv - 0.5;
    float w = 0.085;
    float cross = smoothstep(w, 0.01, abs(centered.x));
    cross = max(cross, smoothstep(w, w * 0.12, abs(centered.y)));
    float fade = 1.0 - smoothstep(0.5, 0.95, uSpotlightView);
    gl_FragColor = vec4(vec3(1.0), cross * 0.42 * fade);
  }
`;

const SERVICE_THUMB_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform float uLoaded;
  uniform float uInstanceId;
  uniform float uThumbnailScroll;
  uniform float uServiceIn;
  uniform float uSpotlightView;
  uniform float uEncodeSrgb;

  ${LINEAR_TO_SRGB_GLSL}

  void main() {
    vec4 tex = texture2D(uMap, clamp(vUv, 0.0, 1.0));
    vec3 col = tex.rgb * mix(0.86, 0.72, uSpotlightView);

    float slotDist = uInstanceId - uThumbnailScroll;
    // Card #0 entering from the right (uThumbnailScroll < 0) stays visible across the full
    // right-to-left sweep. Subsequent cards peek on the far right without covering active copy.
    float enteringLead = (uInstanceId < 0.5 && uThumbnailScroll < 0.0) ? 1.0 : 0.0;
    float rightFadeStart = mix(0.42, 0.98, enteringLead);
    float rightFadeEnd = mix(0.88, 1.42, enteringLead);
    float neighborFade = slotDist > 0.0
      ? 1.0 - smoothstep(rightFadeStart, rightFadeEnd, slotDist)
      : 1.0 - smoothstep(0.58, 1.18, -slotDist);
    float alpha = tex.a * uLoaded * smoothstep(0.28, 0.88, uServiceIn);
    #ifndef IS_SPOTLIGHT
    alpha *= smoothstep(1.0, 0.30, length(vUv - 0.5));
    alpha *= neighborFade;
    alpha *= 1.0 - smoothstep(0.12, 0.68, uSpotlightView);
    #else
    float edgeMask = smoothstep(1.0, 0.30, length(vUv - 0.5));
    float spotPresence = mix(neighborFade * edgeMask, 1.0, smoothstep(0.04, 0.50, uSpotlightView));
    alpha *= spotPresence;
    #endif
    if (alpha < 0.005) discard;
    if (uEncodeSrgb > 0.5) {
      gl_FragColor = vec4(encodeSrgb(col), alpha);
    } else {
      gl_FragColor = vec4(col, alpha);
      #include <colorspace_fragment>
    }
  }
`;

function createServicesBannerTexture() {
  const banner = document.createElement('canvas');
  banner.width = 1024;
  banner.height = 180;
  const ctx = banner.getContext('2d');
  const draw = (family: string) => {
    if (!ctx) return;
    ctx.clearRect(0, 0, banner.width, banner.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 152px ${family}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SERVICES', 512, 94, 980);
  };
  draw('"Archivo Variable", system-ui, sans-serif');
  const texture = new THREE.CanvasTexture(banner);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { texture, redraw: () => { draw('"Archivo Variable", sans-serif'); texture.needsUpdate = true; } };
}

async function startLightChapters(
  rootEl: HTMLElement,
  canvasEl: HTMLCanvasElement,
  visionEl: HTMLElement,
) {
  let abortedBeforeReady = false;
  const abortPreload = (event: PageTransitionEvent) => {
    if (!event.persisted) abortedBeforeReady = true;
  };
  window.addEventListener('pagehide', abortPreload);

  const coarsePointer = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const renderer = new THREE.WebGLRenderer({
    canvas: canvasEl,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-6.2, 6.2, 3.2, -3.2, 0.1, 100);
  camera.position.z = 10;

  const fluid = coarsePointer ? null : new ReferenceFluid(renderer, window.innerWidth, window.innerHeight);
  const fallbackFluid = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  fallbackFluid.needsUpdate = true;

  const backgroundUniforms = {
    uFluid: { value: fluid ? fluid.texture : fallbackFluid },
    uScroll: { value: window.scrollY / Math.max(window.innerHeight, 1) },
    uServiceProximity: { value: 0 },
  };
  const backgroundMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: backgroundUniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.999, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D uFluid;
      uniform float uScroll;
      uniform float uServiceProximity;
      void main() {
        vec2 wake = texture2D(uFluid, vUv).xy;
        vec3 color = vec3(0.875, 0.910, 0.918);
        color *= 1.0 - 0.13 * smoothstep(0.15, 0.78, length((vUv - 0.5) * vec2(1.15, 1.0)));
        float glowGain = (0.4 + uServiceProximity * 6.0) * length(wake) * 0.08;
        color += vec3(min(glowGain, 0.14));
        color = mix(color, vec3(0.84, 0.89, 0.93), uServiceProximity * 0.25);
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
  const backgroundGeometry = new THREE.PlaneGeometry(2, 2);
  const background = new THREE.Mesh(backgroundGeometry, backgroundMaterial);
  background.frustumCulled = false;
  background.renderOrder = -100;
  scene.add(background);

  const chapterGrid = createWhiteChapterGrid(backgroundUniforms.uScroll);
  scene.add(chapterGrid.group);

  // Lazy-allocated targets (never created until pointer fluid or portal zoom activates).
  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let serviceTarget: THREE.WebGLRenderTarget | null = null;

  const compositeScene = new THREE.Scene();
  const compositeUniforms = {
    uScene: { value: fallbackFluid as THREE.Texture },
    uFluid: { value: fluid ? fluid.texture : fallbackFluid },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uWaveRegime: { value: 0 },
    uTime: { value: 0 },
  };
  const compositeMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    uniforms: compositeUniforms,
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uScene;
      uniform sampler2D uFluid;
      uniform vec2 uResolution;
      uniform float uWaveRegime;
      uniform float uTime;
      void main() {
        vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
        vec2 f0 = texture2D(uFluid, screenUv).xy;
        float step1 = mix(0.001, 0.0022, uWaveRegime);
        float step2 = mix(0.010, 0.0155, uWaveRegime);
        vec2 uv = screenUv - f0 * step1;
        vec2 f1 = texture2D(uFluid, uv).xy;
        float ripple = sin(length(f1) * 18.0 - uTime * 3.2) * 0.0016 * uWaveRegime * min(1.0, length(f1) * 4.0);
        uv -= f1 * step2 + vec2(ripple, -ripple * 0.6);
        gl_FragColor = texture2D(uScene, clamp(uv, 0.0, 1.0));
      }
    `,
  });
  const compositeQuad = new THREE.Mesh(backgroundGeometry, compositeMaterial);
  compositeQuad.frustumCulled = false;
  compositeScene.add(compositeQuad);

  const noiseTarget = new THREE.WebGLRenderTarget(64, 64, {
    type: selectHalfFloatRenderTargetType(renderer),
    depthBuffer: false,
    stencilBuffer: false,
  });
  noiseTarget.texture.wrapS = THREE.RepeatWrapping;
  noiseTarget.texture.wrapT = THREE.RepeatWrapping;
  const noiseUniforms = {
    uTime: { value: 0 },
    uScreenAspectRatio: { value: Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight) },
  };
  const noiseMaterial = new THREE.ShaderMaterial({
    uniforms: noiseUniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: noiseFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const noiseScene = new THREE.Scene();
  noiseScene.add(new THREE.Mesh(backgroundGeometry, noiseMaterial));

  // Stage C: Dark curved-wave 3D Services dimension (exact TopPageServiceScene / ServiceList math).
  const serviceScene = new THREE.Scene();
  serviceScene.background = new THREE.Color(0x000000);
  const serviceCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
  serviceCamera.position.set(0, 0, 10);

  const sharedServiceUniforms = {
    uServiceIn: { value: 0 },
    uScale: { value: new THREE.Vector3(16, 16, 1) },
    uTime: { value: 0 },
    uThumbnailScroll: { value: 0 },
    uSpotlightIn: { value: 0 },
    uSpotlightView: { value: 0 },
    uCompact: { value: 0 },
    uEncodeSrgb: { value: 0 },
  };

  const bannerAsset = createServicesBannerTexture();
  const titleGeometry = new THREE.PlaneGeometry(1, 1, 36, 1);
  const titleUniforms = {
    ...sharedServiceUniforms,
    uTitleTex: { value: bannerAsset.texture },
    uPrevTex: { value: fallbackFluid as THREE.Texture },
    uNextTex: { value: fallbackFluid as THREE.Texture },
    uBlend: { value: 0 },
    uHasPrev: { value: 0 },
    uHasNext: { value: 0 },
  };
  const titleMaterial = new THREE.ShaderMaterial({
    vertexShader: SERVICE_LIST_VERT,
    fragmentShader: SERVICE_TITLE_FRAG,
    uniforms: titleUniforms,
    depthWrite: false,
    depthTest: false,
  });
  const titleMesh = new THREE.Mesh(titleGeometry, titleMaterial);
  titleMesh.frustumCulled = false;
  titleMesh.renderOrder = 0;
  serviceScene.add(titleMesh);

  const svcGridDims = new THREE.Vector2(75, 50);
  const svcGridGeo = new THREE.PlaneGeometry(1, 1, 48, 1);
  const svcGridMat = new THREE.ShaderMaterial({
    vertexShader: SERVICE_LIST_VERT,
    fragmentShader: SERVICE_GRID_FRAG,
    uniforms: { ...sharedServiceUniforms, uGrid: { value: svcGridDims } },
    transparent: true,
    depthWrite: false,
    depthTest: false,
  });
  const svcGridMesh = new THREE.Mesh(svcGridGeo, svcGridMat);
  svcGridMesh.frustumCulled = false;
  svcGridMesh.renderOrder = 1;
  serviceScene.add(svcGridMesh);

  const crossBase = new THREE.PlaneGeometry(1, 1, 1, 1);
  const crossGeo = new THREE.InstancedBufferGeometry();
  crossGeo.setAttribute('position', crossBase.getAttribute('position').clone());
  crossGeo.setAttribute('uv', crossBase.getAttribute('uv').clone());
  if (crossBase.index) crossGeo.setIndex(crossBase.index.clone());
  crossBase.dispose();
  const crossCoords: number[] = [];
  const cols = 15;
  const rows = 10;
  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      crossCoords.push(col / cols, row / rows);
    }
  }
  crossGeo.setAttribute('instanceCoord', new THREE.InstancedBufferAttribute(new Float32Array(crossCoords), 2));
  crossGeo.instanceCount = crossCoords.length / 2;
  const svcCrossMat = new THREE.ShaderMaterial({
    vertexShader: SERVICE_LIST_VERT,
    fragmentShader: SERVICE_CROSS_FRAG,
    uniforms: sharedServiceUniforms,
    defines: { IS_CROSS: '' },
    transparent: true,
    depthWrite: false,
    depthTest: false,
  });
  const svcCrossMesh = new THREE.Mesh(crossGeo, svcCrossMat);
  svcCrossMesh.frustumCulled = false;
  svcCrossMesh.renderOrder = 2;
  serviceScene.add(svcCrossMesh);

  const thumbGeo = new THREE.PlaneGeometry(1, 1, 20, 4);
  const loadedServiceTextures: Array<THREE.Texture | null> = SERVICE_MEDIA_BASES.map(() => null);
  const thumbMaterials: THREE.ShaderMaterial[] = [];
  const thumbLoader = new THREE.TextureLoader();
  const useCompactMedia = window.innerWidth <= 820;

  SERVICE_MEDIA_BASES.forEach((base, index) => {
    const isSpotlight = index === SERVICE_MEDIA_BASES.length - 1;
    const defines: Record<string, string> = { IS_THUMBNAIL: '' };
    if (isSpotlight) defines.IS_SPOTLIGHT = '';
    const mat = new THREE.ShaderMaterial({
      vertexShader: SERVICE_LIST_VERT,
      fragmentShader: SERVICE_THUMB_FRAG,
      uniforms: {
        ...sharedServiceUniforms,
        uInstanceId: { value: index },
        uMap: { value: fallbackFluid as THREE.Texture },
        uLoaded: { value: 0 },
        uCanvasAspect: { value: 16 / 9 },
        uMediaAspect: { value: 16 / 9 },
      },
      defines,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const cardMesh = new THREE.Mesh(thumbGeo, mat);
    cardMesh.frustumCulled = false;
    cardMesh.renderOrder = isSpotlight ? 5 : 4;
    serviceScene.add(cardMesh);
    thumbMaterials.push(mat);

    const src = `${base}-${useCompactMedia ? '960' : '1600'}.webp`;
    thumbLoader.load(
      src,
      (tex) => {
        if (stopped || abortedBeforeReady) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        const img = tex.image as { width?: number; height?: number } | undefined;
        if (img?.width && img?.height) {
          mat.uniforms.uMediaAspect!.value = img.width / img.height;
        }
        mat.uniforms.uMap!.value = tex;
        mat.uniforms.uLoaded!.value = 1;
        loadedServiceTextures[index] = tex;
      },
      undefined,
      () => undefined,
    );
  });

  const geometry = await loadIdentityGeometry();
  if (abortedBeforeReady) {
    window.removeEventListener('pagehide', abortPreload);
    disposeEarly();
    return;
  }

  function disposeEarly() {
    geometry?.dispose();
    fallbackFluid.dispose();
    backgroundGeometry.dispose();
    backgroundMaterial.dispose();
    chapterGrid.dispose();
    noiseMaterial.dispose();
    noiseTarget.dispose();
    compositeMaterial.dispose();
    bannerAsset.texture.dispose();
    titleGeometry.dispose();
    titleMaterial.dispose();
    svcGridGeo.dispose();
    svcGridMat.dispose();
    crossGeo.dispose();
    svcCrossMat.dispose();
    thumbGeo.dispose();
    thumbMaterials.forEach((m) => m.dispose());
    loadedServiceTextures.forEach((t) => t?.dispose());
    fluid?.dispose();
    renderer.dispose();
  }

  const bounds = geometry.boundingBox!;
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  geometry.translate(-center.x, -center.y, -center.z);
  const normScale = 4.35 / Math.max(size.y, 0.001);
  geometry.scale(normScale, normScale, normScale);
  geometry.computeBoundingBox();

  // Extract closed front-face rim segments (internal triangulation edges cancel out)
  // plus exact left-bevel foot & apex points for the portal SideScreen quad.
  const positions = geometry.getAttribute('position');
  const indices = geometry.index!;
  const frontZ = geometry.boundingBox!.max.z;
  const backZ = geometry.boundingBox!.min.z;
  const edges = new Map<string, { count: number; points: number[] }>();
  let footX = geometry.boundingBox!.min.x;
  let footY = geometry.boundingBox!.min.y;
  let apexX = 0;
  let apexY = geometry.boundingBox!.max.y;
  let minLeftScore = Infinity;
  let maxTopY = -Infinity;

  for (let i = 0; i < positions.count; i += 1) {
    const px = positions.getX(i);
    const py = positions.getY(i);
    if (py > maxTopY) {
      maxTopY = py;
      apexX = px;
      apexY = py;
    }
    if (py < 0 && px < minLeftScore) {
      minLeftScore = px;
      footX = px;
      footY = py;
    }
  }

  for (let i = 0; i < indices.count; i += 3) {
    const tri = [indices.getX(i), indices.getX(i + 1), indices.getX(i + 2)];
    if (tri.some((index) => Math.abs(positions.getZ(index) - frontZ) > 0.0001)) continue;
    for (let e = 0; e < 3; e++) {
      const a = tri[e]!;
      const b = tri[(e + 1) % 3]!;
      const pa = [positions.getX(a), positions.getY(a), positions.getZ(a)];
      const pb = [positions.getX(b), positions.getY(b), positions.getZ(b)];
      const key = [pa.map((n) => n.toFixed(4)).join(','), pb.map((n) => n.toFixed(4)).join(',')].sort().join('|');
      const edge = edges.get(key);
      if (edge) edge.count++;
      else edges.set(key, { count: 1, points: [...pa, ...pb] });
    }
  }

  const rimGeometry = new LineSegmentsGeometry();
  rimGeometry.setPositions([...edges.values()].filter((edge) => edge.count === 1).flatMap((edge) => edge.points));
  const rimMaterial = new LineMaterial({
    color: 0xffffff,
    linewidth: 1.5,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 1,
  });
  const rim = new LineSegments2(rimGeometry, rimMaterial);
  rim.renderOrder = 4;

  const sideScreenUniforms = {
    uReveal: { value: 0 },
    uServiceRotate: { value: 0 },
    uServiceIn: { value: 0 },
    uNoise: { value: noiseTarget.texture },
    uSceneTex: { value: fallbackFluid as THREE.Texture },
    uScreenNoiseScale: { value: 1 },
    uHalfDepth: { value: frontZ },
    uResolution: { value: new THREE.Vector2(1, 1) },
  };

  // Iridescent noise dissolves with 5-tap chromatic radial lens distortion
  // straight into the live dark services scene as uServiceIn climbs 0 -> 1.
  const portalFragmentGlsl = /* glsl */ `
    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }
    vec2 lensDistortion(vec2 r, float alpha) {
      return r * (1.0 - alpha * dot(r, r));
    }
    vec3 evalPortalColor(vec2 geoUv, vec2 screenUv) {
      vec4 n1 = texture2D(uNoise, geoUv * uScreenNoiseScale);
      vec4 n2 = texture2D(
        uNoise,
        geoUv * (0.3 * uScreenNoiseScale) + n1.xy * (2.3 + hash(screenUv) * 0.2)
      );
      vec3 effectCol = n2.rgb * 1.25;
      if (uServiceIn <= 0.001) return effectCol;

      vec2 uv = mix(geoUv, screenUv, pow(uServiceIn, 0.2));
      float inv = 1.0 - uServiceIn;
      vec3 sceneCol = vec3(0.0);
      for (int i = 0; i < 5; i++) {
        float fi = float(i) / 5.0;
        vec2 distorted = uv + (n2.xy - 0.5) * inv;
        float power = inv * 4.5 + fi * 0.2 * inv;
        sceneCol.r += texture2D(uSceneTex, clamp(lensDistortion(distorted - 0.5, 1.00 * power) + 0.5, 0.0, 1.0)).r;
        sceneCol.g += texture2D(uSceneTex, clamp(lensDistortion(distorted - 0.5, 1.05 * power) + 0.5, 0.0, 1.0)).g;
        sceneCol.b += texture2D(uSceneTex, clamp(lensDistortion(distorted - 0.5, 1.10 * power) + 0.5, 0.0, 1.0)).b;
      }
      sceneCol /= 5.0;
      sceneCol *= 1.0 + inv * 1.1;
      sceneCol *= mix(0.5 + effectCol * 0.75, vec3(1.0), uServiceIn);
      float w = smoothstep(0.0, max(0.001, smoothstep(0.0, 1.0, n2.z)), -n2.y + uServiceIn * 2.0);
      return mix(effectCol, sceneCol, w);
    }
  `;

  // Chamfered left bevel on the GLB mesh (flush with A's exact silhouette while viewing Vision).
  const bevelMaterial = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: sideScreenUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vPosition;
      varying vec3 vNormal;
      void main() {
        vPosition = position;
        vNormal = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vPosition;
      varying vec3 vNormal;
      uniform float uReveal;
      uniform float uServiceRotate;
      uniform float uServiceIn;
      uniform sampler2D uNoise;
      uniform sampler2D uSceneTex;
      uniform float uScreenNoiseScale;
      uniform float uHalfDepth;
      uniform vec2 uResolution;
      ${portalFragmentGlsl}
      void main() {
        float bevelAlpha = uReveal * (1.0 - smoothstep(0.02, 0.14, uServiceRotate));
        if (abs(vNormal.z) > 0.45 || vNormal.x > -0.2 || vPosition.x > 0.0 || bevelAlpha < 0.001) discard;
        vec2 geoUv = vec2(0.5 + vPosition.z / max(2.0 * uHalfDepth, 0.001) * 0.15, vPosition.y / 4.35 + 0.5);
        vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
        gl_FragColor = vec4(evalPortalColor(geoUv, screenUv), bevelAlpha);
      }
    `,
  });

  // 4-vertex side-screen quad matching A's slanted left bevel, morphing cleanly into
  // exact NDC [-1.02, 1.02] fullscreen during uServiceRotate so every aspect ratio fills 100%.
  const portalQuadGeo = new THREE.BufferGeometry();
  const insetZ = frontZ * 0.88;
  const backInsetZ = backZ * 0.88;
  portalQuadGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        footX, footY, backInsetZ,   // bottom-left (u=0, v=0)
        footX, footY, insetZ,       // bottom-right (u=1, v=0)
        apexX, apexY, backInsetZ,   // top-left (u=0, v=1)
        apexX, apexY, insetZ,       // top-right (u=1, v=1)
      ]),
      3,
    ),
  );
  portalQuadGeo.setAttribute(
    'uv',
    new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2),
  );
  portalQuadGeo.setIndex([0, 1, 2, 2, 1, 3]);

  const portalQuadMat = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    uniforms: sideScreenUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uServiceRotate;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec4 orthoPos = projectionMatrix * mv;
        orthoPos.xyz /= max(orthoPos.w, 0.0001);
        orthoPos.w = 1.0;
        vec2 screenCorner = (uv * 2.0 - 1.0) * 1.02;
        float morph = uServiceRotate * uServiceRotate * (3.0 - 2.0 * uServiceRotate);
        gl_Position = vec4(
          mix(orthoPos.xy, screenCorner, morph),
          mix(orthoPos.z, -0.5, morph),
          1.0
        );
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uReveal;
      uniform float uServiceRotate;
      uniform float uServiceIn;
      uniform sampler2D uNoise;
      uniform sampler2D uSceneTex;
      uniform float uScreenNoiseScale;
      uniform vec2 uResolution;
      ${portalFragmentGlsl}
      void main() {
        float quadAlpha = smoothstep(0.0, 0.10, uServiceRotate) * smoothstep(0.0, 0.12, uReveal);
        if (quadAlpha < 0.001) discard;
        vec2 geoUv = vec2((vUv.x - 0.5) * 0.15 + 0.5, vUv.y);
        vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
        gl_FragColor = vec4(evalPortalColor(geoUv, screenUv), quadAlpha);
      }
    `,
  });

  const identity = new THREE.Group();
  const bevelMesh = new THREE.Mesh(geometry, bevelMaterial);
  const portalQuadMesh = new THREE.Mesh(portalQuadGeo, portalQuadMat);
  const maskMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  const mask = new THREE.Mesh(geometry, maskMaterial);
  mask.renderOrder = 1;
  bevelMesh.renderOrder = 3;
  portalQuadMesh.renderOrder = 6;
  portalQuadMesh.frustumCulled = false;
  bevelMaterial.depthFunc = THREE.LessEqualDepth;
  bevelMaterial.polygonOffset = true;
  bevelMaterial.polygonOffsetFactor = -1;
  bevelMaterial.polygonOffsetUnits = -1;
  identity.add(mask, bevelMesh, rim, portalQuadMesh);
  scene.add(identity);

  const ensureSceneTarget = () => {
    if (sceneTarget) return sceneTarget;
    sceneTarget = new THREE.WebGLRenderTarget(
      Math.max(1, sideScreenUniforms.uResolution.value.x),
      Math.max(1, sideScreenUniforms.uResolution.value.y),
      { samples: 0, depthBuffer: true, stencilBuffer: false },
    );
    sceneTarget.resolveDepthBuffer = false;
    sceneTarget.resolveStencilBuffer = false;
    compositeUniforms.uScene.value = sceneTarget.texture;
    renderer.initRenderTarget(sceneTarget);
    return sceneTarget;
  };

  const ensureServiceTarget = () => {
    if (serviceTarget) return serviceTarget;
    const w = Math.max(1, Math.round(sideScreenUniforms.uResolution.value.x * 0.75));
    const h = Math.max(1, Math.round(sideScreenUniforms.uResolution.value.y * 0.75));
    serviceTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    sideScreenUniforms.uSceneTex.value = serviceTarget.texture;
    renderer.initRenderTarget(serviceTarget);
    return serviceTarget;
  };

  // Bind Vision bottom-left Identity Screen noiseScale control.
  const screenNoiseInput = document.querySelector<HTMLInputElement>('[data-screen-noise]');
  const screenNoiseOutput = document.querySelector<HTMLOutputElement>('[data-screen-noise-value]');
  const syncScreenNoise = () => {
    if (!screenNoiseInput) return;
    const val = clamp(Number(screenNoiseInput.value), 0.1, 5);
    sideScreenUniforms.uScreenNoiseScale.value = Number.isFinite(val) ? val : 1;
    if (screenNoiseOutput) screenNoiseOutput.value = sideScreenUniforms.uScreenNoiseScale.value.toFixed(1);
  };
  syncScreenNoise();

  const serviceItems = [...(serviceSection?.querySelectorAll<HTMLElement>('[data-service-item]') ?? [])];
  const serviceCountEl = serviceSection?.querySelector<HTMLElement>('[data-service-count]') ?? null;
  const spotlightEl = serviceSection?.querySelector<HTMLElement>('[data-service-spotlight]') ?? null;
  const spotlightStopEl = serviceSection?.querySelector<HTMLElement>('[data-service-stop="spotlight"]') ?? null;

  let active = false;
  let frame = 0;
  let resizeFrame = 0;
  let last = performance.now();
  let stopped = false;
  let contextLost = false;
  let visionTop = 0;
  let serviceTop = 0;
  let serviceHeight = 1;
  let spotlightStopTop = 0;
  let spotlightStopHeight = 1;
  let lastBlur = '';
  let lastCopyOpacity = '';
  let lastListOpacity = '';
  let lastSpotOpacity = '';
  let lastSpotFrame = '';
  let lastServiceStage = '';
  let lastActiveServiceIndex = -1;
  let smoothedServiceRotate = 0;
  let smoothedServiceIn = 0;
  let smoothedThumbScroll = -0.95;
  let smoothedSpotIn = 0;
  let smoothedSpotView = 0;
  const cameraMouseOffset = new THREE.Vector2();

  const pointer = new THREE.Vector2();
  const filteredPointer = new THREE.Vector2();
  const velocity = new THREE.Vector2();
  const residual = new THREE.Vector2();
  let pointerPrimed = false;
  let noiseClock = 0;
  const events = new AbortController();

  screenNoiseInput?.addEventListener('input', syncScreenNoise, { signal: events.signal });

  function measure() {
    resizeFrame = 0;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const pageY = window.scrollY;
    visionTop = visionEl.getBoundingClientRect().top + pageY;
    if (serviceSection) {
      const sb = serviceSection.getBoundingClientRect();
      serviceTop = sb.top + pageY;
      serviceHeight = Math.max(1, sb.height);
    }
    if (spotlightStopEl) {
      const sp = spotlightStopEl.getBoundingClientRect();
      spotlightStopTop = sp.top + pageY;
      spotlightStopHeight = Math.max(1, sp.height);
    }
    const lightTier = detectGpuTier();
    renderer.setPixelRatio(computeOptimalDpr(width, height, lightTier.isLegacy));
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(sideScreenUniforms.uResolution.value);
    sceneTarget?.setSize(sideScreenUniforms.uResolution.value.x, sideScreenUniforms.uResolution.value.y);
    const serviceScale = lightTier.isLegacy ? 0.62 : 0.85;
    serviceTarget?.setSize(
      Math.max(1, Math.round(sideScreenUniforms.uResolution.value.x * serviceScale)),
      Math.max(1, Math.round(sideScreenUniforms.uResolution.value.y * serviceScale)),
    );
    compositeUniforms.uResolution.value.copy(sideScreenUniforms.uResolution.value);
    rimMaterial.resolution.set(width, height);

    const aspect = width / height;
    const halfHeight = Math.max(3.2, 3.1 / aspect);
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.left = -halfHeight * aspect;
    camera.right = -camera.left;
    camera.updateProjectionMatrix();

    serviceCamera.aspect = aspect;
    serviceCamera.updateProjectionMatrix();
    const svcH = 2 * Math.abs(serviceCamera.position.z) * Math.tan(THREE.MathUtils.degToRad(serviceCamera.fov) * 0.5);
    const svcW = svcH * aspect;
    const svcSpan = Math.max(svcW, svcH);
    sharedServiceUniforms.uScale.value.set(svcSpan, svcSpan, 1);
    const compactWeight = clamp((16 / 9 - aspect) / (16 / 9 - 9 / 16), 0, 1);
    sharedServiceUniforms.uCompact.value = width <= 760 ? 1 : compactWeight * 0.5;
    thumbMaterials.forEach((m) => {
      m.uniforms.uCanvasAspect!.value = aspect;
    });

    chapterGrid.resize(camera, aspect);
    fluid?.resize(width, height);
    noiseUniforms.uScreenAspectRatio.value = aspect;
  }

  const scheduleMeasure = () => {
    if (!resizeFrame) resizeFrame = requestAnimationFrame(measure);
  };

  function updateServiceTitleBlend(scrollIdx: number) {
    const maxIdx = SERVICE_MEDIA_BASES.length - 1;
    const clamped = clamp(scrollIdx, 0, maxIdx);
    const low = Math.floor(clamped);
    const high = Math.min(maxIdx, low + 1);
    const prev = loadedServiceTextures[low] ?? null;
    const next = loadedServiceTextures[high] ?? prev;
    titleUniforms.uPrevTex.value = prev ?? fallbackFluid;
    titleUniforms.uNextTex.value = next ?? fallbackFluid;
    titleUniforms.uHasPrev.value = prev ? 1 : 0;
    titleUniforms.uHasNext.value = next ? 1 : 0;
    titleUniforms.uBlend.value = low === high ? 0 : clamped - low;
  }

  function render(time: number) {
    frame = 0;
    if (stopped || !active || document.hidden || contextLost) return;
    const dt = Math.min(0.033, Math.max(0, (time - last) / 1000));
    last = time;
    const isReduced = reducedMotion.matches;
    const sy = window.scrollY;
    const vh = Math.max(1, window.innerHeight);

    backgroundUniforms.uScroll.value +=
      (sy / vh - backgroundUniforms.uScroll.value) * (isReduced ? 1 : Math.min(1, dt * 5));

    const travel = (sy - visionTop) / vh;
    const tilt = smoothstep(-0.75, 0.22, travel);
    // Vision rests comfortably for travel 0..0.65, then zooms through the left side-bevel portal
    // (0.65..1.90) and dissolves directly into the dark Services stage right as serviceTop arrives (2.10).
    const targetRotate = smoothstep(0.65, 1.9, travel);
    const targetServiceIn = smoothstep(0.9, 2.02, travel);
    const lerpRate = isReduced ? 1 : Math.min(1, dt * 11);
    smoothedServiceRotate += (targetRotate - smoothedServiceRotate) * lerpRate;
    smoothedServiceIn += (targetServiceIn - smoothedServiceIn) * lerpRate;
    if (Math.abs(targetRotate - smoothedServiceRotate) < 0.0008) smoothedServiceRotate = targetRotate;
    if (Math.abs(targetServiceIn - smoothedServiceIn) < 0.0008) smoothedServiceIn = targetServiceIn;

    // Inside Services dimension: cards enter from the RIGHT and sweep RIGHT -> LEFT
    // so stop 0 starts off-screen right during portal entry.
    // -0.95..0 = Boilabin sweeping in from right to left, 0 = Website dev (Boilabin),
    // 1 = Windows (SoctuKit), 2 = Custom software (UIU Bot), 3 = Salty Steak spotlight.
    let targetThumbScroll = -0.95;
    let targetSpotIn = 0;
    let targetSpotView = 0;
    if (serviceSection) {
      const stopSpan = Math.max(1, (spotlightStopTop - serviceTop) / 3);
      const entryStart = serviceTop - vh * 0.35;
      const entryEnd = serviceTop + stopSpan * 0.46;
      if (sy < entryEnd) {
        const enterP = smoothstep(entryStart, entryEnd, sy);
        targetThumbScroll = THREE.MathUtils.lerp(-0.92, 0, enterP) - (1 - smoothedServiceIn) * 0.25;
      } else {
        const slideSpan = Math.max(1, (spotlightStopTop - entryEnd - stopSpan * 0.32) / 2);
        const rawIdx = clamp((sy - entryEnd) / slideSpan, 0, 2);
        const nearest = Math.round(rawIdx);
        const magnet = nearest - (nearest - rawIdx) * 0.45;
        const spotEnter = smoothstep(spotlightStopTop - vh * 0.55, spotlightStopTop + vh * 0.12, sy);
        targetThumbScroll = clamp(THREE.MathUtils.lerp(magnet, 3, spotEnter), 0, 3);
      }
      targetSpotIn = smoothstep(spotlightStopTop - vh * 0.38, spotlightStopTop + vh * 0.18, sy);
      targetSpotView = smoothstep(
        spotlightStopTop - vh * 0.15,
        spotlightStopTop + Math.min(vh * 0.48, spotlightStopHeight * 0.30),
        sy,
      );
    }
    const scrollLerp = isReduced ? 1 : Math.min(1, dt * 9);
    smoothedThumbScroll += (targetThumbScroll - smoothedThumbScroll) * scrollLerp;
    smoothedSpotIn += (targetSpotIn - smoothedSpotIn) * scrollLerp;
    smoothedSpotView += (targetSpotView - smoothedSpotView) * scrollLerp;

    // Live parallax across About, Vision, and Services cameras (mouse on desktop, gentle float + touch on phones).
    const camParallaxScale = isReduced ? 0 : 1 - smoothedSpotView * 0.65;
    const camLerp = isReduced ? 1 : Math.min(1, dt * 3.8);
    const mobileFloatX = coarsePointer ? Math.sin(noiseClock * 0.52) * 0.28 : 0;
    const mobileFloatY = coarsePointer ? Math.cos(noiseClock * 0.41) * 0.18 : 0;
    cameraMouseOffset.x +=
      ((pointer.x * (coarsePointer ? 0.42 : 0.55) + mobileFloatX) * camParallaxScale -
        cameraMouseOffset.x) *
      camLerp;
    cameraMouseOffset.y +=
      ((pointer.y * (coarsePointer ? 0.28 : 0.38) + mobileFloatY) * camParallaxScale -
        cameraMouseOffset.y) *
      camLerp;
    serviceCamera.position.set(cameraMouseOffset.x, cameraMouseOffset.y, 10);
    serviceCamera.lookAt(0, 0, 0);

    const waveRegime = smoothstep(-0.1, 1.05, travel);
    backgroundUniforms.uServiceProximity.value = waveRegime;
    compositeUniforms.uWaveRegime.value = waveRegime;

    const visionFade = clamp(1 - smoothedServiceRotate * 1.9, 0, 1);
    const blur = `${(smoothedServiceRotate * 7).toFixed(2)}px`;
    const copyOpacity = visionFade.toFixed(3);
    if (blur !== lastBlur) {
      visionEl.style.setProperty('--vision-blur', blur);
      lastBlur = blur;
    }
    if (copyOpacity !== lastCopyOpacity) {
      visionEl.style.setProperty('--vision-copy-opacity', copyOpacity);
      lastCopyOpacity = copyOpacity;
    }

    // Update Service overlay typography & Salty Steak corner-crosshair frame.
    if (serviceSection) {
      const stickySettled = smoothstep(serviceTop - vh * 0.12, serviceTop + vh * 0.18, sy);
      // Let Boilabin glide across from the right edge before fading in right-column copy.
      const leadClearedRight = smoothstep(-0.18, -0.01, smoothedThumbScroll);
      const listOp =
        smoothstep(0.72, 0.98, smoothedServiceIn) *
        stickySettled *
        leadClearedRight *
        (1 - smoothstep(0.06, 0.42, smoothedSpotView));
      const spotOp = smoothstep(0.32, 0.82, smoothedSpotView);
      const spotFrame = smoothstep(0.22, 0.92, smoothedSpotView);
      const listStr = listOp.toFixed(3);
      const spotStr = spotOp.toFixed(3);
      const frameStr = spotFrame.toFixed(3);
      if (listStr !== lastListOpacity) {
        serviceSection.style.setProperty('--service-list-opacity', listStr);
        lastListOpacity = listStr;
      }
      if (spotStr !== lastSpotOpacity) {
        serviceSection.style.setProperty('--spotlight-opacity', spotStr);
        lastSpotOpacity = spotStr;
      }
      if (frameStr !== lastSpotFrame) {
        serviceSection.style.setProperty('--spotlight-frame', frameStr);
        lastSpotFrame = frameStr;
      }

      const stage = spotOp > 0.45 ? 'spotlight' : listOp > 0.25 ? 'list' : 'portal';
      if (stage !== lastServiceStage) {
        serviceSection.dataset.stage = stage;
        if (spotlightEl) spotlightEl.dataset.active = String(stage === 'spotlight');
        lastServiceStage = stage;
      }

      const activeIdx = Math.round(clamp(smoothedThumbScroll, 0, Math.max(0, serviceItems.length - 1)));
      if (activeIdx !== lastActiveServiceIndex) {
        lastActiveServiceIndex = activeIdx;
        serviceItems.forEach((item, i) => {
          item.dataset.active = String(i === activeIdx);
        });
        if (serviceCountEl) {
          serviceCountEl.textContent = `${String(activeIdx + 1).padStart(2, '0')} / ${String(serviceItems.length).padStart(2, '0')}`;
        }
      }
    }

    if (fluid && pointerPrimed) {
      residual.copy(pointer).sub(filteredPointer);
      filteredPointer.addScaledVector(residual, Math.min(1, dt * 10));
      velocity.lerp(residual, Math.min(1, dt * 20));
      const mult = isReduced ? 0.35 : 1;
      fluid.update({
        x: filteredPointer.x,
        y: filteredPointer.y,
        space: 'ndc',
        deltaX: velocity.x * mult,
        deltaY: velocity.y * mult,
      });
    }
    fluid?.step(dt);

    if (!isReduced) noiseClock += dt;
    compositeUniforms.uTime.value = noiseClock;
    sharedServiceUniforms.uTime.value = noiseClock;
    sharedServiceUniforms.uServiceIn.value = smoothedServiceIn;
    sharedServiceUniforms.uThumbnailScroll.value = smoothedThumbScroll;
    sharedServiceUniforms.uSpotlightIn.value = smoothedSpotIn;
    sharedServiceUniforms.uSpotlightView.value = smoothedSpotView;

    const fullyInService = Boolean(serviceSection) && smoothedServiceIn >= 0.994 && smoothedServiceRotate >= 0.994;
    const serviceVisible = Boolean(serviceSection) && smoothedServiceIn > 0.001;

    if (serviceVisible) {
      updateServiceTitleBlend(smoothedThumbScroll);
    }

    if (fullyInService) {
      // Fast path: inside Services / Salty Steak dimension, skip light drafting scene & portal FBO completely.
      if (fluid?.hasActivity) {
        const target = ensureSceneTarget();
        sharedServiceUniforms.uEncodeSrgb.value = 1;
        renderer.setRenderTarget(target);
        renderer.render(serviceScene, serviceCamera);
        renderer.setRenderTarget(null);
        renderer.render(compositeScene, camera);
      } else {
        sharedServiceUniforms.uEncodeSrgb.value = 0;
        renderer.setRenderTarget(null);
        renderer.render(serviceScene, serviceCamera);
      }
      frame = requestAnimationFrame(render);
      return;
    }

    // Light drafting stage (About / Vision) + portal transition into Services.
    const scale = 1 + smoothedServiceRotate * 1.15;
    const visionTiltWeight = (1 - smoothedServiceRotate) * (isReduced ? 0 : 1);
    identity.rotation.set(
      -tilt * 0.1 - smoothedServiceRotate * 0.2 - cameraMouseOffset.y * 0.14 * visionTiltWeight,
      tilt * 0.236 + smoothedServiceRotate * 0.785 + cameraMouseOffset.x * 0.16 * visionTiltWeight,
      0,
    );
    identity.scale.setScalar(scale);
    identity.position.set(
      smoothedServiceRotate * 0.35 - cameraMouseOffset.x * 0.12 * visionTiltWeight,
      -0.05 - cameraMouseOffset.y * 0.10 * visionTiltWeight,
      0,
    );
    rimMaterial.opacity = clamp(1 - smoothedServiceRotate * 1.5, 0, 1);

    sideScreenUniforms.uReveal.value = tilt;
    sideScreenUniforms.uServiceRotate.value = smoothedServiceRotate;
    sideScreenUniforms.uServiceIn.value = smoothedServiceIn;

    const coloredSideVisible = tilt >= 0.001;
    mask.visible = bevelMesh.visible = coloredSideVisible;
    portalQuadMesh.visible = coloredSideVisible && smoothedServiceRotate > 0.015;

    if (coloredSideVisible) {
      noiseUniforms.uTime.value = noiseClock;
      renderer.setRenderTarget(noiseTarget);
      renderer.render(noiseScene, camera);
      renderer.setRenderTarget(null);
    }

    if (serviceVisible) {
      const rt = ensureServiceTarget();
      sharedServiceUniforms.uEncodeSrgb.value = 1;
      renderer.setRenderTarget(rt);
      renderer.render(serviceScene, serviceCamera);
      renderer.setRenderTarget(null);
    }

    if (fluid?.hasActivity) {
      const target = ensureSceneTarget();
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(compositeScene, camera);
    } else {
      renderer.render(scene, camera);
    }

    frame = requestAnimationFrame(render);
  }

  function resume() {
    if (!frame && active && !stopped && !document.hidden && !contextLost) {
      last = performance.now();
      frame = requestAnimationFrame(render);
    }
  }

  const observer = new IntersectionObserver(([entry]) => {
    active = entry?.isIntersecting ?? false;
    if (!active) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else {
      resume();
    }
  });

  measure();
  sideScreenUniforms.uReveal.value = 1;
  renderer.getContext().getExtension('KHR_parallel_shader_compile');
  await renderer.compileAsync(scene, camera);
  await yieldToFrame();
  await renderer.compileAsync(noiseScene, camera);
  await yieldToFrame();
  await renderer.compileAsync(serviceScene, serviceCamera);
  if (!coarsePointer) {
    await yieldToFrame();
    await renderer.compileAsync(compositeScene, camera);
  }
  sideScreenUniforms.uReveal.value = 0;

  window.removeEventListener('pagehide', abortPreload);
  if (abortedBeforeReady) {
    disposeAll();
    return;
  }

  function disposeAll() {
    stopped = true;
    cancelAnimationFrame(frame);
    cancelAnimationFrame(resizeFrame);
    frame = resizeFrame = 0;
    events.abort();
    observer.disconnect();
    geometry.dispose();
    rimGeometry.dispose();
    rimMaterial.dispose();
    bevelMaterial.dispose();
    portalQuadGeo.dispose();
    portalQuadMat.dispose();
    maskMaterial.dispose();
    backgroundGeometry.dispose();
    backgroundMaterial.dispose();
    chapterGrid.dispose();
    noiseMaterial.dispose();
    noiseTarget.dispose();
    compositeMaterial.dispose();
    sceneTarget?.dispose();
    serviceTarget?.dispose();
    bannerAsset.texture.dispose();
    titleGeometry.dispose();
    titleMaterial.dispose();
    svcGridGeo.dispose();
    svcGridMat.dispose();
    crossGeo.dispose();
    svcCrossMat.dispose();
    thumbGeo.dispose();
    thumbMaterials.forEach((m) => m.dispose());
    loadedServiceTextures.forEach((t) => t?.dispose());
    fallbackFluid.dispose();
    fluid?.dispose();
    renderer.dispose();
  }

  rootEl.dataset.lightReady = 'true';
  observer.observe(rootEl);

  window.addEventListener('resize', scheduleMeasure, { passive: true, signal: events.signal });
  if (document.fonts?.ready) {
    document.fonts.ready
      .then(() => {
        if (stopped) return;
        bannerAsset.redraw();
        scheduleMeasure();
      })
      .catch(() => undefined);
  }
  window.addEventListener(
    'pointermove',
    (event) => {
      if (!active || event.pointerType === 'touch') return;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      pointer.set((event.clientX / w) * 2 - 1, 1 - (event.clientY / h) * 2);
      if (!pointerPrimed) filteredPointer.copy(pointer);
      pointerPrimed = true;
    },
    { passive: true, signal: events.signal },
  );
  if (coarsePointer) {
    window.addEventListener(
      'touchmove',
      (event) => {
        const t = event.touches[0];
        if (!active || !t) return;
        const w = Math.max(1, window.innerWidth);
        const h = Math.max(1, window.innerHeight);
        pointer.set((t.clientX / w) * 2 - 1, 1 - (t.clientY / h) * 2);
      },
      { passive: true, signal: events.signal },
    );
    window.addEventListener(
      'touchend',
      () => {
        pointer.set(0, 0);
      },
      { passive: true, signal: events.signal },
    );
  }
  document.addEventListener('visibilitychange', resume, { signal: events.signal });
  reducedMotion.addEventListener('change', resume, { signal: events.signal });
  canvasEl.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      contextLost = true;
      cancelAnimationFrame(frame);
      frame = 0;
    },
    { signal: events.signal },
  );
  canvasEl.addEventListener(
    'webglcontextrestored',
    () => {
      contextLost = false;
      measure();
      resume();
    },
    { signal: events.signal },
  );
  window.addEventListener(
    'pageshow',
    (event) => {
      if (!event.persisted) return;
      stopped = false;
      measure();
      resume();
    },
    { signal: events.signal },
  );
  window.addEventListener(
    'pagehide',
    (event) => {
      stopped = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(resizeFrame);
      frame = resizeFrame = 0;
      if (!event.persisted) disposeAll();
    },
    { signal: events.signal },
  );

  // Trigger one synchronous measurement/render if user loaded mid-page (e.g. #services-dimension).
  if (serviceHeight > 0 && window.scrollY > visionTop - window.innerHeight) {
    active = true;
    resume();
  }
}

if (root && canvas && vision) {
  // Reserve full sticky scroll-stop geometry synchronously before lazy WebGL boot
  // so document height and section rail offsets never jump mid-scroll.
  root.dataset.serviceEnhanced = 'true';
  const loader = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      loader.disconnect();
      startLightChapters(root, canvas, vision).catch((error) => {
        canvas.hidden = true;
        console.error('Light chapter failed', error);
      });
    },
    { rootMargin: '250% 0px' },
  );
  loader.observe(root);
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) loader.disconnect();
  });
}
