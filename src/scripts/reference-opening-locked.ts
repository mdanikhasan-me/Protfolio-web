import * as THREE from 'three';
import {
  ANIK_GLYPH_BASELINE,
  ANIK_GLYPH_SCALE,
  ANIK_PATH_A,
  ANIK_PATH_I,
  ANIK_PATH_K,
  ANIK_PATH_N,
  clamp,
  smoothstep,
} from '../lib/anik-glyphs';
import { loadCardScreenGeometry, loadIdentityGeometry } from '../lib/glb-loader';
import {
  computeOptimalDpr,
  computeRefractionSize,
  createSeamlessNoiseTexture,
  detectGpuTier,
  waitForIdle,
  yieldAfterPaint,
  yieldToFrame,
} from '../lib/gpu-tier';
import { referenceMotionState } from '../lib/reference-motion-state';
import { advancePointerRotation, pointerBlend } from '../lib/pointer-rotation';
import { createQuaternionDisplaySync } from '../lib/quaternion-display';
import { selectHalfFloatRenderTargetType } from './noise-shader';
import { createReferenceBackgroundSystem } from './reference-background-system';
import { ReferenceFluid } from './reference-fluid';

const section = document.querySelector<HTMLElement>('[data-reference-opening]');
const world = document.querySelector<HTMLElement>('[data-reference-world]');
const canvas = world?.querySelector<HTMLCanvasElement>('[data-reference-canvas]');
const curveSection = document.querySelector<HTMLElement>('[data-curve-work]');
const stateReadout = world?.querySelector<HTMLElement>('[data-reference-state]');
const quaternionReadout = world?.querySelector<HTMLElement>('[data-reference-fold]');
const resetButton = world?.querySelector<HTMLButtonElement>('[data-reference-reset]');
const rotationGizmo = world?.querySelector<HTMLButtonElement>('[data-reference-gizmo]');
const controllerPanel = world?.querySelector<HTMLElement>('.reference-telemetry-right');
const reducedMotionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const gpuTier = detectGpuTier();
const coarsePointer = gpuTier.isTouch;
const pointerEffectsEnabled = !coarsePointer;

const loaderOverlay = document.getElementById('loading-overlay');
const loaderBar = loaderOverlay?.querySelector<HTMLElement>('[data-loader-bar]') ?? null;
const loaderPct = loaderOverlay?.querySelector<HTMLElement>('[data-loader-pct]') ?? null;
let loaderDismissed = false;

function setLoaderProgress(percent: number) {
  if (!loaderOverlay || loaderDismissed) return;
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  if (loaderBar) loaderBar.style.transform = `scaleX(${(clamped / 100).toFixed(3)})`;
  if (loaderPct) loaderPct.textContent = `${String(clamped).padStart(2, '0')}%`;
}

function dismissLoader(immediate = false) {
  if (!loaderOverlay || loaderDismissed) return;
  loaderDismissed = true;
  setLoaderProgress(100);
  if (immediate) {
    loaderOverlay.setAttribute('data-hidden', 'true');
    loaderOverlay.hidden = true;
    return;
  }
  loaderOverlay.setAttribute('data-hidden', 'true');
  window.setTimeout(() => {
    loaderOverlay.hidden = true;
  }, 560);
}

type ProjectSource = {
  media: string;
  route: string;
};

type GalleryVisual = {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  route: string;
  texture: THREE.Texture;
};

const fullScreenVertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const glassVertexShader = `
  varying vec3 vObjectPosition;
  varying vec3 vObjectNormal;
  varying vec3 vViewNormal;
  varying vec3 vViewPosition;

  void main() {
    vObjectPosition = position;
    vObjectNormal = normalize(normal);
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    vViewPosition = -viewPosition.xyz;
    vViewNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const glassFragmentShader = `
  precision highp float;

  uniform sampler2D uScene;
  uniform sampler2D uGlassNoise;
  uniform samplerCube uEnvironment;
  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uRoughness;
  uniform float uNoiseScale;
  uniform vec3 uMaterialColor;
  uniform vec3 uObjectBoundsMin;
  uniform vec3 uObjectBoundsMax;

  varying vec3 vObjectPosition;
  varying vec3 vObjectNormal;
  varying vec3 vViewNormal;
  varying vec3 vViewPosition;

  // Trig-free hash avoids slow sin() ALU and 16-bit banding on mobile GPUs.
  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  // Triplanar sampling of a seamlessly periodic RGBA gradient-noise texture in object space:
  // single texture read on flat front/back faces, seamless blend on bevels, zero 3D noise ALU.
  vec4 sampleGlassNoise(vec3 p, vec3 weights) {
    vec4 acc = vec4(0.0);
    if (weights.z > 0.01) acc += texture2D(uGlassNoise, p.xy) * weights.z;
    if (weights.x > 0.01) acc += texture2D(uGlassNoise, p.zy) * weights.x;
    if (weights.y > 0.01) acc += texture2D(uGlassNoise, p.xz) * weights.y;
    return acc;
  }

  float distributionGGX(float normalDotHalf, float roughness) {
    float roughnessSquared = roughness * roughness;
    roughnessSquared *= roughnessSquared;
    float normalDotHalfSquared = normalDotHalf * normalDotHalf;
    if (normalDotHalfSquared <= 0.0) return 0.0;
    return roughnessSquared /
      (
        3.14159265 *
        pow(normalDotHalfSquared * (roughnessSquared - 1.0) + 1.0, 2.0)
      );
  }

  float fresnel(float viewDotNormal) {
    const float baseReflectance = 0.1;
    float cosTheta = clamp(viewDotNormal, 0.0, 1.0);
    return baseReflectance +
      (1.0 - baseReflectance) * pow(1.0 - cosTheta, 5.0);
  }

  void main() {
    vec2 screenUv = gl_FragCoord.xy / uResolution;
    vec3 viewNormal = normalize(vViewNormal);
    vec3 viewDirection = normalize(vViewPosition);

    // Domain-warped organic frosted-ice roughness without UV seams or mirror folds.
    vec3 objectExtent = max(uObjectBoundsMax - uObjectBoundsMin, vec3(0.0001));
    float isotropicSpan = max(objectExtent.x, objectExtent.y);
    vec3 p = (vObjectPosition - uObjectBoundsMin) / isotropicSpan;
    vec3 triW = abs(normalize(vObjectNormal));
    triW = triW * triW * triW;
    triW /= max(triW.x + triW.y + triW.z, 0.0001);

    float t = uTime * 0.014;
    vec2 warp = sampleGlassNoise(
      p * (uNoiseScale * 0.14) + vec3(t, t * 0.61, t * 0.37),
      triW
    ).rg * 2.0 - 1.0;
    vec4 cloudSample = sampleGlassNoise(
      p * 0.48 + vec3(warp, (warp.x - warp.y) * 0.4) * 0.28 + vec3(-t * 0.45, t * 0.32, t * 0.22),
      triW
    );
    float cloud = cloudSample.b * 0.7 + cloudSample.a * 0.3;
    float roughness = smoothstep(0.28, 0.72, cloud) * uRoughness;

    float refractPower = 0.10;
    vec2 refractNormal = viewNormal.xy * (1.0 - viewNormal.z * 0.7);
    vec3 refractedColor = vec3(0.0);
    vec2 seedBase = gl_FragCoord.xy * 0.37;

    if (roughness < 0.004) {
      // Lossless fast path on crystal-clear glass facets (2 dispersed RGB taps instead of 8).
      for (int index = 0; index < 2; index++) {
        float fi = float(index);
        float slide = 0.005 + hash21(seedBase + vec2(fi * 17.3, fi * 9.1)) * 0.007;
        refractedColor += vec3(
          texture2D(uScene, screenUv - refractNormal * (refractPower + slide * 1.0)).r,
          texture2D(uScene, screenUv - refractNormal * (refractPower + slide * 2.0)).g,
          texture2D(uScene, screenUv - refractNormal * (refractPower + slide * 4.0)).b
        ) * 0.9;
      }
      refractedColor *= 0.5;
    } else {
      for (int index = 0; index < GLASS_SAMPLES; index++) {
        float fi = float(index);
        float h1 = hash21(seedBase + vec2(fi * 13.7, fi * 29.3));
        float h2 = hash21(seedBase + vec2(fi * 41.1, fi * 7.9));
        float slide = 0.005 + h2 * 0.007;
        vec2 roughnessDirection = (vec2(h1, h2) - 0.5) * roughness * 0.30;
        vec2 uvR = roughnessDirection + screenUv - refractNormal * (refractPower + slide * 1.0);
        vec2 uvG = roughnessDirection + screenUv - refractNormal * (refractPower + slide * 2.0);
        vec2 uvB = roughnessDirection + screenUv - refractNormal * (refractPower + slide * 4.0);
        refractedColor += vec3(
          texture2D(uScene, uvR).r,
          texture2D(uScene, uvG).g,
          texture2D(uScene, uvB).b
        ) * 0.9;
      }
      refractedColor /= float(GLASS_SAMPLES);
    }
    vec3 color = refractedColor;

    vec3 lightDirection = normalize(vec3(-1.0, 0.8, -1.0));
    vec3 halfVector = normalize(viewDirection + lightDirection);
    float specular = distributionGGX(
      max(0.0, dot(viewNormal, halfVector)),
      0.003 + roughness * 0.4
    );
    color += vec3(min(specular, 6.0));

    float fresnelAmount = fresnel(dot(viewDirection, viewNormal));
    vec3 environmentReflection = textureCube(
      uEnvironment,
      reflect(viewDirection, viewNormal)
    ).rgb;
    color += mix(color, environmentReflection, fresnelAmount * 0.9) * (1.0 - fresnelAmount);
    color *= 1.2;
    color *= uMaterialColor / 255.0;
    gl_FragColor = vec4(color, 1.0);
  }
`;

// Vertex shader for the curved, beveled 16:9 project screen mesh.
const galleryVertexShader = `
  uniform float uTextureAspect;
  #define MESH_ASPECT ( 16.0 / 9.0 )
  #define PI 3.14159265359

  varying vec2 vUv;
  varying vec2 vMeshUv;
  varying vec3 vNormal;
  varying vec3 vNormalGeo;
  varying vec3 vViewNormal;
  varying float vFront;
  varying vec3 vMVPosition;
  varying vec3 vRefDir;

  mat2 rotate(float rad) {
    return mat2(cos(rad), sin(rad), -sin(rad), cos(rad));
  }

  void main() {
    vec3 pos = position;
    pos.z *= 0.35;
    pos.z += cos(pos.x / 4.0 * PI / 2.0 * 0.5) * 1.5 - 1.0;
    vUv = uv;
    vMeshUv = uv;
    if (uTextureAspect <= MESH_ASPECT) {
      vUv.y -= 0.5;
      vUv.y *= uTextureAspect / MESH_ASPECT;
      vUv.y += 0.5;
    } else {
      vUv.x -= 0.5;
      vUv.x /= uTextureAspect / MESH_ASPECT;
      vUv.x += 0.5;
    }
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    vNormalGeo = normal;
    vNormal = normal * normalMatrix;
    vViewNormal = normalize(normalMatrix * normal);
    vFront = step(0.5, normal.z);
    vMVPosition = mvPosition.xyz;
    vRefDir = reflect(-vMVPosition, normalize(vNormal));
    vRefDir.yz *= rotate(0.2);
    vRefDir.xy *= rotate(-0.9);
    vRefDir.xz *= rotate(0.3);
  }
`;

// Fragment shader with chamfer normal refraction and 4-tap chromatic lens distortion
// across MirroredRepeatWrapping textures on the beveled screen mesh.
const galleryFragmentShader = `
  precision highp float;
  uniform sampler2D uMap;
  uniform samplerCube uEnvironment;
  uniform float uOpacity;
  uniform float uHover;

  varying vec2 vUv;
  varying vec2 vMeshUv;
  varying vec3 vNormal;
  varying vec3 vNormalGeo;
  varying vec3 vViewNormal;
  varying float vFront;
  varying vec3 vMVPosition;
  varying vec3 vRefDir;

  vec2 lens_distortion(vec2 r, float alpha) {
    return r * (1.0 - alpha * dot(r, r));
  }

  void main() {
    if (uOpacity < 0.012) discard;
    vec2 uv = vUv;
    vec2 meshCuv = vMeshUv - 0.5;
    vec2 normalOffset = vec2(0.0);
    float frontDir = dot(normalize(vNormal), vec3(0.0, 0.0, 1.0));
    normalOffset -= vNormal.xy * 0.5 * smoothstep(0.8, 1.0, frontDir);

    vec4 col = vec4(0.0);
    if (vFront < 0.5) {
      uv.x *= 0.01;
      uv.x += 1.0 - vNormalGeo.x * 0.19;
      uv.x += -vNormal.x * 0.5;
    }
    for (int i = 0; i < 4; i++) {
      float fi = float(i) / 4.0;
      vec2 cuv = uv - 0.5;
      cuv *= 1.3;
      cuv.x *= 0.9;
      float distBase = 0.1 + fi * 0.03;
      col.x += texture2D(uMap, lens_distortion(cuv, distBase + 0.10) + 0.5 + normalOffset * 1.00).x;
      col.y += texture2D(uMap, lens_distortion(cuv, distBase + 0.12) + 0.5 + normalOffset * 1.01).y;
      col.z += texture2D(uMap, lens_distortion(cuv, distBase + 0.14) + 0.5 + normalOffset * 1.02).z;
    }
    col.xyz /= 4.0;
    col.w = uOpacity;

    // Encode linear sample back to sRGB so reference vignette & 0.05 specular sweep match directly.
    vec3 srgb = mix(
      col.xyz * 12.92,
      1.055 * pow(max(col.xyz, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
      step(vec3(0.0031308), col.xyz)
    );
    srgb *= smoothstep(0.9, 0.49, length(meshCuv));
    srgb = mix(srgb, vec3(smoothstep(0.0, 0.2, vRefDir.x)), 0.05 + uHover * 0.025);
    // Physical cubemap specular + internal groove strictly on the 3D ThumbnailScreen chamfer rings.
    float bevelBand = 1.0 - smoothstep(0.55, 0.992, clamp(vNormalGeo.z, 0.0, 1.0));
    if (bevelBand > 0.001) {
      vec3 viewDir = normalize(-vMVPosition);
      vec3 viewNorm = normalize(vViewNormal);
      float ndv = clamp(dot(viewNorm, viewDir), 0.0, 1.0);
      float edgeFresnel = pow(1.0 - ndv, 2.2);
      vec3 envRef = textureCube(uEnvironment, reflect(-viewDir, viewNorm)).rgb;
      float innerGroove =
        smoothstep(0.68, 0.86, vNormalGeo.z) * (1.0 - smoothstep(0.86, 0.992, vNormalGeo.z));
      float ridgeGlint = smoothstep(0.05, 0.72, bevelBand) * (0.28 + 0.72 * edgeFresnel);
      srgb *= 1.0 - innerGroove * 0.34;
      vec3 glassTint = mix(
        envRef * 1.15 + vec3(0.08, 0.11, 0.16),
        vec3(0.92, 0.96, 1.0),
        edgeFresnel * 0.45
      );
      srgb = mix(srgb, glassTint, clamp(ridgeGlint * 0.62, 0.0, 0.72));
    }
    gl_FragColor = vec4(srgb, col.w);
  }
`;

const bloomBrightFragmentShader = `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uScene;
  uniform float uThreshold;
  uniform float uDirectVignette;

  void main() {
    vec3 color = texture2D(uScene, vUv).rgb;
    if (uDirectVignette > 0.5) {
      color *= smoothstep(1.2, 0.0, length(vUv - 0.5));
    }
    vec3 bright = max(color - vec3(uThreshold), vec3(0.0));
    gl_FragColor = vec4(color * bright, 1.0);
  }
`;

const bloomBlurFragmentShader = `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uInput;
  uniform vec2 uResolution;
  uniform vec2 uDirection;

  void main() {
    const float weight0 = 0.2129735046;
    const float weight1 = 0.2046226940;
    const float weight2 = 0.1888905537;
    vec2 pixel = uDirection / uResolution;
    vec3 sum = texture2D(uInput, vUv).rgb * weight0;
    sum += texture2D(uInput, vUv + pixel * 2.0).rgb * weight1;
    sum += texture2D(uInput, vUv - pixel * 2.0).rgb * weight1;
    sum += texture2D(uInput, vUv + pixel * 4.0).rgb * weight2;
    sum += texture2D(uInput, vUv - pixel * 4.0).rgb * weight2;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const sceneMixerFragmentShader = `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uScene;
  uniform sampler2D uFluid;

  void main() {
    vec2 velocity = vec2(0.0);
    float wake = 0.0;
    #if POINTER_FX == 1
    velocity = texture2D(uFluid, vUv).xy;
    wake = length(velocity);
    #endif

    // Distort and energize the fully composed main scene before thresholding it for bloom.
    // Keeping this as its own pass prevents a dimmer, flatter panel.
    vec2 sceneUv = vUv + velocity * 0.012;
    vec3 color = texture2D(uScene, sceneUv).rgb;
    color *= smoothstep(1.25, 0.0, length(vUv - 0.5));
    color *= 1.0 + wake * 0.95;
    gl_FragColor = vec4(color, 1.0);
  }
`;

const compositeFragmentShader = `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uScene;
  uniform sampler2D uFluid;
  uniform sampler2D uBloomTexture0;
  uniform sampler2D uBloomTexture1;
  uniform sampler2D uBloomTexture2;
  uniform float uBoot;
  uniform float uAspect;
  uniform float uDirectVignette;

  void main() {
    vec2 velocity = vec2(0.0);
    #if POINTER_FX == 1
    if (uDirectVignette < 0.5) {
      velocity = texture2D(uFluid, vUv).xy;
    }
    #endif
    vec2 warpedUv = vUv - velocity * 0.001;
    float reveal = 1.0;
    if (uBoot < 0.999) {
      vec2 radial = vUv - 0.5;
      if (uAspect > 1.0) radial.y /= uAspect;
      else radial.x *= uAspect;
      float ring = smoothstep(0.0, 0.2 + uBoot * 0.7, uBoot * 1.4 - length(radial));
      vec2 direction = radial / max(length(radial), 0.0001);
      warpedUv = (warpedUv - 0.5) * (0.5 + uBoot * 0.5) + 0.5;
      warpedUv -= sin(ring * 3.14159265) * direction * 0.1;
      reveal = smoothstep(0.0, 0.5, ring);
    }
    vec3 color = texture2D(uScene, warpedUv).rgb;
    if (uDirectVignette > 0.5) {
      color *= smoothstep(1.2, 0.0, length(warpedUv - 0.5));
    }

    vec3 bloomQuarter = texture2D(uBloomTexture0, warpedUv).rgb;
    vec3 bloomEighth = texture2D(uBloomTexture1, warpedUv).rgb;
    vec3 bloomSixteenth = texture2D(uBloomTexture2, warpedUv).rgb;
    color +=
      bloomQuarter * 0.075 + bloomEighth * 0.15 + bloomSixteenth * 0.225;
    color *= 1.30;
    gl_FragColor = vec4(color * reveal, 1.0);
  }
`;

const fxaaFragmentShader = `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uBackBuffer;
  uniform vec2 uResolutionInv;

  #define FXAA_REDUCE_MIN (1.0 / 128.0)
  #define FXAA_REDUCE_MUL (1.0 / 8.0)
  #define FXAA_SPAN_MAX 8.0

  void main() {
    vec3 rgbNW = texture2D(uBackBuffer, vUv + vec2(-1.0, 1.0) * uResolutionInv).rgb;
    vec3 rgbNE = texture2D(uBackBuffer, vUv + vec2(1.0, 1.0) * uResolutionInv).rgb;
    vec3 rgbSW = texture2D(uBackBuffer, vUv + vec2(-1.0, -1.0) * uResolutionInv).rgb;
    vec3 rgbSE = texture2D(uBackBuffer, vUv + vec2(1.0, -1.0) * uResolutionInv).rgb;
    vec3 rgbM = texture2D(uBackBuffer, vUv).rgb;
    const vec3 luma = vec3(0.299, 0.587, 0.114);
    float lumaNW = dot(rgbNW, luma);
    float lumaNE = dot(rgbNE, luma);
    float lumaSW = dot(rgbSW, luma);
    float lumaSE = dot(rgbSE, luma);
    float lumaM = dot(rgbM, luma);
    float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
    float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
    vec2 dir;
    dir.x = -((lumaNW + lumaNE) - (lumaSW + lumaSE));
    dir.y = (lumaNW + lumaSW) - (lumaNE + lumaSE);
    float dirReduce = max(
      (lumaNW + lumaNE + lumaSW + lumaSE) * (0.25 * FXAA_REDUCE_MUL),
      FXAA_REDUCE_MIN
    );
    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = min(
      vec2(FXAA_SPAN_MAX),
      max(vec2(-FXAA_SPAN_MAX), dir * rcpDirMin)
    ) * uResolutionInv;
    vec3 rgbA = 0.5 * (
      texture2D(uBackBuffer, vUv + dir * (1.0 / 3.0 - 0.5)).rgb +
      texture2D(uBackBuffer, vUv + dir * (2.0 / 3.0 - 0.5)).rgb
    );
    vec3 rgbB = rgbA * 0.5 + 0.25 * (
      texture2D(uBackBuffer, vUv + dir * -0.5).rgb +
      texture2D(uBackBuffer, vUv + dir * 0.5).rgb
    );
    float lumaB = dot(rgbB, luma);
    gl_FragColor = vec4((lumaB < lumaMin || lumaB > lumaMax) ? rgbA : rgbB, 1.0);
  }
`;

function createGalleryGlassGeometry() {
  // Fallback rounded beveled 16:9 glass slab with regular front tessellation
  // for smooth cylindrical curvature.
  const geometry = new THREE.BoxGeometry(8, 4.5, 0.16, 64, 24, 4);
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const point = new THREE.Vector3();
  const core = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const radius = 0.08;
  for (let i = 0; i < positions.count; i += 1) {
    point.fromBufferAttribute(positions, i);
    core.set(
      THREE.MathUtils.clamp(point.x, -3.92, 3.92),
      THREE.MathUtils.clamp(point.y, -2.17, 2.17),
      0,
    );
    direction.copy(point).sub(core).normalize();
    point.copy(core).addScaledVector(direction, radius);
    positions.setXYZ(i, point.x, point.y, point.z);
    normals.setXYZ(i, direction.x, direction.y, direction.z);
  }
  geometry.computeBoundingSphere();
  return geometry;
}

function createWordTexture(textureWidth = 4096) {
  const wordCanvas = document.createElement('canvas');
  wordCanvas.width = textureWidth;
  wordCanvas.height = Math.round(textureWidth / 4);
  const context = wordCanvas.getContext('2d');
  if (!context) throw new Error('Unable to create environmental word texture');
  context.clearRect(0, 0, wordCanvas.width, wordCanvas.height);
  context.fillStyle = '#ffffff';

  const sourceWidth = 787.842;
  const sourceHeight = 209;
  const scale = Math.min(
    (wordCanvas.width * 0.92) / sourceWidth,
    (wordCanvas.height * 0.9) / sourceHeight,
  );
  const targetWidth = sourceWidth * scale;
  const targetHeight = sourceHeight * scale;
  context.save();
  context.translate((wordCanvas.width - targetWidth) / 2, (wordCanvas.height - targetHeight) / 2);
  context.scale(scale, scale);

  context.fill(new Path2D(ANIK_PATH_A), 'evenodd');
  const glyphs = [
    { x: 238.794, path: ANIK_PATH_N },
    { x: 476.005, path: ANIK_PATH_I },
    { x: 548.098, path: ANIK_PATH_K },
  ] as const;
  glyphs.forEach((glyph) => {
    context.save();
    context.translate(glyph.x, ANIK_GLYPH_BASELINE);
    context.scale(ANIK_GLYPH_SCALE, -ANIK_GLYPH_SCALE);
    context.fill(new Path2D(glyph.path));
    context.restore();
  });
  context.restore();
  const texture = new THREE.CanvasTexture(wordCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function loadStudioEnvironmentTexture() {
  const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'].map(
    (face) => `/media/identity/environment/${face}.webp`,
  );
  return new Promise<THREE.CubeTexture>((resolve, reject) => {
    new THREE.CubeTextureLoader().load(
      faces,
      (texture) => {
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        resolve(texture);
      },
      undefined,
      reject,
    );
  });
}

function loadTexture(loader: THREE.TextureLoader, source: string) {
  return new Promise<THREE.Texture>((resolve, reject) => {
    loader.load(
      source,
      (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.magFilter = THREE.LinearFilter;
        const image = texture.image as (HTMLImageElement & { width?: number; height?: number }) | undefined;
        const isPowerOfTwo = (value: number) => value > 0 && (value & (value - 1)) === 0;
        const width = image?.width ?? 0;
        const height = image?.height ?? 0;
        const canGenerateMipmaps = isPowerOfTwo(width) && isPowerOfTwo(height);
        texture.minFilter = canGenerateMipmaps
          ? THREE.LinearMipmapLinearFilter
          : THREE.LinearFilter;
        texture.generateMipmaps = canGenerateMipmaps;
        texture.wrapS = THREE.ClampToEdgeWrapping;
        texture.wrapT = THREE.ClampToEdgeWrapping;
        if (image && typeof image.decode === 'function') {
          void image.decode().catch(() => undefined).then(() => resolve(texture));
          return;
        }
        resolve(texture);
      },
      undefined,
      reject,
    );
  });
}

async function loadIdentity(material: THREE.ShaderMaterial) {
  const geometry = await loadIdentityGeometry();
  const root = new THREE.Group();
  const sculpture = new THREE.Mesh(geometry, material);
  // Keep uniform identity geometry proportions (x:y:z = 1.11672 : 1.0 : 0.36197).
  root.add(sculpture);
  const bounds = new THREE.Box3().setFromObject(root);
  const boundsMinUniform = material.uniforms.uObjectBoundsMin?.value as THREE.Vector3 | undefined;
  const boundsMaxUniform = material.uniforms.uObjectBoundsMax?.value as THREE.Vector3 | undefined;
  if (geometry.boundingBox) {
    boundsMinUniform?.copy(geometry.boundingBox.min);
    boundsMaxUniform?.copy(geometry.boundingBox.max);
  } else {
    boundsMinUniform?.copy(bounds.min);
    boundsMaxUniform?.copy(bounds.max);
  }
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  root.position.sub(center);
  root.position.y -= 0.18;
  root.scale.setScalar(4.856 / Math.max(size.y, 0.001));
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.material = material;
      child.castShadow = false;
      child.receiveShadow = false;
      child.frustumCulled = false;
      child.renderOrder = 20;
      child.updateMatrix();
      child.matrixAutoUpdate = false;
    }
  });
  root.rotation.set(0, 0, 0);
  return root;
}

async function startReferenceWorld(
  worldElement: HTMLElement,
  openingElement: HTMLElement,
  outputCanvas: HTMLCanvasElement,
) {
  let abortedBeforeReady = false;
  const abortPreload = (event: PageTransitionEvent) => {
    if (!event.persisted) abortedBeforeReady = true;
  };
  addEventListener('pagehide', abortPreload);

  const skipIntroLoader = reducedMotionQuery.matches || scrollY > 40;
  if (skipIntroLoader) dismissLoader(true);
  else setLoaderProgress(14);

  // Kick off core hero network downloads immediately in parallel BEFORE WebGL context creation.
  const identityGeoPrefetch = loadIdentityGeometry();
  const studioEnvironmentTexturePromise = loadStudioEnvironmentTexture();
  // Yield strictly past the first committed paint so the inline ANIK loader renders immediately (fast FCP).
  await yieldAfterPaint();
  if (abortedBeforeReady) return;
  setLoaderProgress(28);

  const wordTextureWidth = gpuTier.isLegacy ? 1024 : 2048;
  const renderer = new THREE.WebGLRenderer({
    canvas: outputCanvas,
    alpha: true,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.setClearColor(0x020109, 0);
  // Enable non-blocking shader compilation when supported by the GPU driver (e.g. Safari/ANGLE).
  renderer.getContext().getExtension('KHR_parallel_shader_compile');
  await yieldToFrame();
  if (abortedBeforeReady) {
    renderer.dispose();
    return;
  }
  setLoaderProgress(42);

  const baseScene = new THREE.Scene();
  baseScene.background = new THREE.Color(0x020109);
  const refractionTypographyScene = new THREE.Scene();
  const identityScene = new THREE.Scene();
  const galleryScene = new THREE.Scene();
  baseScene.matrixAutoUpdate = false;
  refractionTypographyScene.matrixAutoUpdate = false;
  identityScene.matrixAutoUpdate = false;
  galleryScene.matrixAutoUpdate = false;
  const camera = new THREE.PerspectiveCamera(41, 1, 0.1, 50);
  camera.position.set(0, 0, 9.5);
  camera.lookAt(0, 0, -0.2);
  camera.updateMatrix();
  camera.matrixAutoUpdate = false;

  const openingBackground = createReferenceBackgroundSystem(renderer, 70.5, gpuTier.isLegacy);
  baseScene.add(openingBackground.group);
  await yieldToFrame();
  if (abortedBeforeReady) {
    openingBackground.dispose();
    renderer.dispose();
    return;
  }
  setLoaderProgress(56);

  // Keep ANIK as the large environmental word behind the refractive identity. The wall shader
  // still supplies its smaller picture-indexed motifs, while this plane preserves the authored
  // hero typography the user expects in the opening composition.
  const heroWordBaseOpacity = 1;
  const heroWordPromise = Promise.resolve().then(() => {
    const heroWordTexture = createWordTexture(wordTextureWidth);
    const heroWordMaterial = new THREE.MeshBasicMaterial({
      map: heroWordTexture,
      // The reference emits one 1.5x word texture and lets the shared bloom pyramid create its
      // halo. A second additive plane overexposed the object whenever that word was refracted.
      color: new THREE.Color(1.5, 1.5, 1.5),
      transparent: true,
      alphaTest: 0.012,
      // ANIK belongs to the opening/home composition. updateProjectScene keeps it fully present
      // at the top and removes it before the project rail owns the stage.
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const heroWordGeometry = new THREE.PlaneGeometry(9.8, 2.45);
    heroWordGeometry.deleteAttribute('normal');
    const heroWord = new THREE.Mesh(heroWordGeometry, heroWordMaterial);
    heroWord.position.set(-0.18, -0.17, -2.1);
    heroWord.frustumCulled = false;
    heroWord.updateMatrix();
    heroWord.matrixAutoUpdate = false;
    heroWord.renderOrder = -10;

    // The crisp visible word stays in the final identity pass so it can bloom at full intensity.
    identityScene.add(heroWord);

    // Feed a separate SDR copy into the screen-space refraction target. The object therefore bends
    // and reveals ANIK like the reference, while the broad HDR glyphs never enter the intermediate
    // target that previously amplified pointer wake into rectangular white flash blocks.
    const refractionWordMaterial = new THREE.MeshBasicMaterial({
      map: heroWordTexture,
      color: new THREE.Color(1, 1, 1),
      transparent: true,
      alphaTest: 0.012,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const refractionWord = new THREE.Mesh(heroWordGeometry, refractionWordMaterial);
    refractionWord.position.copy(heroWord.position);
    refractionWord.frustumCulled = false;
    refractionWord.updateMatrix();
    refractionWord.matrixAutoUpdate = false;
    refractionTypographyScene.add(refractionWord);
    return {
      heroWord,
      heroWordMaterial,
      refractionWord,
      refractionWordMaterial,
    };
  });

  const halfFloatType = selectHalfFloatRenderTargetType(renderer);
  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: halfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  // Resized dynamically in resize() to match exact portrait or landscape aspect ratio.
  const backgroundTarget = new THREE.WebGLRenderTarget(512, 512, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  backgroundTarget.texture.wrapS = THREE.RepeatWrapping;
  backgroundTarget.texture.wrapT = THREE.RepeatWrapping;
  const glassNoiseTexture = createSeamlessNoiseTexture(128);
  const glassUniforms = {
    uScene: { value: backgroundTarget.texture },
    uGlassNoise: { value: glassNoiseTexture },
    uEnvironment: { value: null as THREE.CubeTexture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 70.5 },
    uRoughness: { value: 0.1 },
    uNoiseScale: { value: 9 },
    uMaterialColor: { value: new THREE.Vector3(255, 255, 255) },
    uObjectBoundsMin: { value: new THREE.Vector3(-4.272865, -3.665, -1.385) },
    uObjectBoundsMax: { value: new THREE.Vector3(4.272865, 3.987541, 1.385) },
  };
  const glassMaterial = new THREE.ShaderMaterial({
    defines: { GLASS_SAMPLES: gpuTier.glassSamples },
    uniforms: glassUniforms,
    vertexShader: glassVertexShader,
    fragmentShader: glassFragmentShader,
    transparent: true,
  });
  const materialControlDisposers: Array<() => void> = [];
  const bindMaterialControl = (selector: string, outputSelector: string, apply: (value: string) => string) => {
    const input = document.querySelector<HTMLInputElement>(selector);
    const output = document.querySelector<HTMLOutputElement>(outputSelector);
    if (!input) return;
    const update = () => { const text = apply(input.value); if (output) output.value = text; };
    input.addEventListener('input', update);
    update();
    materialControlDisposers.push(() => input.removeEventListener('input', update));
  };
  bindMaterialControl('[data-material-roughness]', '[data-material-roughness-value]', (value) => {
    const parsed = clamp(Number(value), 0, 1);
    glassUniforms.uRoughness.value = Number.isFinite(parsed) ? parsed : 0.1;
    return glassUniforms.uRoughness.value.toFixed(2);
  });
  bindMaterialControl('[data-material-noise]', '[data-material-noise-value]', (value) => {
    const parsed = clamp(Number(value), 0.1, 20);
    glassUniforms.uNoiseScale.value = Number.isFinite(parsed) ? parsed : 9;
    return glassUniforms.uNoiseScale.value.toFixed(1);
  });
  bindMaterialControl('[data-material-color]', '[data-material-color-value]', (value) => {
    const clean = /^#[0-9a-fA-F]{6}$/.test(value) ? value.slice(1) : 'ffffff';
    const rgb = Number.parseInt(clean, 16);
    const r = (rgb >> 16) & 255;
    const g = (rgb >> 8) & 255;
    const b = rgb & 255;
    glassUniforms.uMaterialColor.value.set(r, g, b);
    return `{r: ${r}, g: ${g}, b: ${b}}`;
  });
  const identityPromise = identityGeoPrefetch.then(() => loadIdentity(glassMaterial));

  // Keep full 1600w assets on desktop AND modern high-DPR Retina phones; use 960w on low-end/1x phones.
  const useCompactMedia =
    gpuTier.isLegacy || (innerWidth <= 820 && (window.devicePixelRatio || 1) < 2);
  const projectSources = Array.from(document.querySelectorAll<HTMLElement>('[data-curve-card]'))
    .map((card) => {
      const desktopMedia = card.dataset.projectMedia ?? '';
      const media = useCompactMedia
        ? desktopMedia.replace(/-1600\.webp$/, '-960.webp')
        : desktopMedia;
      return {
        media,
        route: card.dataset.projectRoute ?? '',
      };
    })
    .filter((project): project is ProjectSource => Boolean(project.media));
  const galleryGroup = new THREE.Group();
  galleryGroup.position.set(0, 0, 0);
  galleryGroup.matrixAutoUpdate = false;
  galleryScene.add(galleryGroup);
  let galleryGeometry: THREE.BufferGeometry | null = null;
  const projectTextureLoader = new THREE.TextureLoader();
  const projectAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), gpuTier.isLegacy ? 2 : 4);
  const galleryVisuals: GalleryVisual[] = [];
  let galleryLoadStarted = false;
  const [
    {
      heroWord,
      heroWordMaterial,
      refractionWord,
      refractionWordMaterial,
    },
    identity,
    studioEnvironmentTexture,
  ] = await Promise.all([
    heroWordPromise,
    identityPromise,
    studioEnvironmentTexturePromise,
  ]);
  glassUniforms.uEnvironment.value = studioEnvironmentTexture;
  const identityBaseScale = identity.scale.x;
  const identityBaseQuaternion = identity.quaternion.clone();
  // Keep the GLB bounds-centering offset established by loadIdentity. Resetting the root to the
  // world origin discarded that authored correction and held the ANIK mark visibly too high.
  identity.updateMatrix();
  identity.matrixAutoUpdate = false;
  identityScene.add(identity);
  // Draw WORK wall title immediately without blocking first paint on webfont download;
  // refresh cleanly once Archivo Variable finishes loading.
  const worksCanvas = document.createElement('canvas');
  worksCanvas.width = 2048;
  worksCanvas.height = 512;
  const worksContext = worksCanvas.getContext('2d');
  if (!worksContext) throw new Error('Unable to create Works title texture');
  const drawWorksTitle = (fontFamily: string) => {
    worksContext.clearRect(0, 0, worksCanvas.width, worksCanvas.height);
    worksContext.fillStyle = '#ffffff';
    worksContext.font = `700 420px ${fontFamily}`;
    worksContext.textAlign = 'center';
    worksContext.textBaseline = 'middle';
    worksContext.fillText('WORK', 1024, 276, 1960);
  };
  drawWorksTitle('"Archivo Variable", system-ui, sans-serif');
  const worksTexture = new THREE.CanvasTexture(worksCanvas);
  worksTexture.colorSpace = THREE.SRGBColorSpace;
  worksTexture.needsUpdate = true;
  if (document.fonts?.load) {
    void document.fonts
      .load('700 160px "Archivo Variable"')
      .then(() => {
        if (disposed) return;
        drawWorksTitle('"Archivo Variable", sans-serif');
        worksTexture.needsUpdate = true;
      })
      .catch(() => undefined);
  }
  let worksTitleProgress = 0;
  let openingWordPresence = 1;
  const galleryMeshes: THREE.Object3D[] = [];
  const galleryVisualByMesh = new Map<THREE.Object3D, GalleryVisual>();

  const postScene = new THREE.Scene();
  postScene.matrixAutoUpdate = false;
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  postCamera.matrixAutoUpdate = false;
  const postGeometry = new THREE.PlaneGeometry(2, 2);
  postGeometry.deleteAttribute('normal');
  // Match the reference TransparentBufferRenderer: copy the already-rendered half-float chamber
  // through a full-screen shader into an ordinary 8-bit target. WebGL copyTextureToTexture is a
  // storage copy and cannot reliably convert the source/destination render-target formats; on the
  // current renderer that left the transmission buffer black.
  const backgroundCopyMaterial = new THREE.ShaderMaterial({
    uniforms: { uSource: { value: sceneTarget.texture } },
    vertexShader: fullScreenVertexShader,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D uSource;

      void main() {
        gl_FragColor = texture2D(uSource, vUv);
      }
    `,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const backgroundCopyScene = new THREE.Scene();
  backgroundCopyScene.matrixAutoUpdate = false;
  const backgroundCopyQuad = new THREE.Mesh(postGeometry, backgroundCopyMaterial);
  backgroundCopyQuad.frustumCulled = false;
  backgroundCopyQuad.matrixAutoUpdate = false;
  backgroundCopyScene.add(backgroundCopyQuad);
  let fluid: ReferenceFluid | null = null;
  let sceneMixerCompiled = false;
  const ensureFluid = () => {
    if (!pointerEffectsEnabled || fluid || disposed) return;
    fluid = new ReferenceFluid(renderer);
    if (canvasWidth > 0 && canvasHeight > 0) fluid.resize(canvasWidth, canvasHeight);
    if (!sceneMixerCompiled) {
      sceneMixerCompiled = true;
      void renderer.compileAsync(sceneMixerScene, postCamera).catch(() => undefined);
    }
  };
  const zeroVelocityTexture = new THREE.DataTexture(
    new Uint8Array([0, 0, 0, 255]),
    1,
    1,
    THREE.RGBAFormat,
  );
  zeroVelocityTexture.minFilter = THREE.NearestFilter;
  zeroVelocityTexture.magFilter = THREE.NearestFilter;
  zeroVelocityTexture.needsUpdate = true;
  const mixedSceneTargetOptions: THREE.RenderTargetOptions = {
    type: halfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  };
  const bloomTargetOptions: THREE.RenderTargetOptions = {
    // Threshold the half-float scene into ordinary 8-bit bloom targets.
    // Preserving over-range values here over-energizes the blur and creates white flash blocks.
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  };
  const bloomScales = [4, 8, 16] as const;
  // Keep the scene mixer in half-float; only the thresholded bloom pyramid is clamped to 8-bit.
  const mixedSceneTarget = new THREE.WebGLRenderTarget(1, 1, mixedSceneTargetOptions);
  const bloomBrightTarget = new THREE.WebGLRenderTarget(1, 1, bloomTargetOptions);
  const bloomVerticalTargets = bloomScales.map(
    () => new THREE.WebGLRenderTarget(1, 1, bloomTargetOptions),
  );
  const bloomHorizontalTargets = bloomScales.map(
    () => new THREE.WebGLRenderTarget(1, 1, bloomTargetOptions),
  );
  const bloomScene = new THREE.Scene();
  bloomScene.matrixAutoUpdate = false;
  const bloomBrightUniforms = {
    uScene: { value: sceneTarget.texture },
    uThreshold: { value: 0.90 },
    uDirectVignette: { value: 1 },
  };
  const bloomBrightMaterial = new THREE.ShaderMaterial({
    uniforms: bloomBrightUniforms,
    vertexShader: fullScreenVertexShader,
    fragmentShader: bloomBrightFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const bloomBlurUniforms = {
    uInput: { value: bloomBrightTarget.texture },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uDirection: { value: new THREE.Vector2(0, 1) },
  };
  const bloomBlurMaterial = new THREE.ShaderMaterial({
    uniforms: bloomBlurUniforms,
    vertexShader: fullScreenVertexShader,
    fragmentShader: bloomBlurFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const bloomQuad = new THREE.Mesh(postGeometry, bloomBrightMaterial);
  bloomQuad.frustumCulled = false;
  bloomQuad.matrixAutoUpdate = false;
  bloomScene.add(bloomQuad);
  const sceneMixerUniforms = {
    uScene: { value: sceneTarget.texture },
    uFluid: { value: zeroVelocityTexture as THREE.Texture },
  };
  const sceneMixerMaterial = new THREE.ShaderMaterial({
    defines: { POINTER_FX: pointerEffectsEnabled ? 1 : 0 },
    uniforms: sceneMixerUniforms,
    vertexShader: fullScreenVertexShader,
    fragmentShader: sceneMixerFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const sceneMixerScene = new THREE.Scene();
  sceneMixerScene.matrixAutoUpdate = false;
  const sceneMixerQuad = new THREE.Mesh(postGeometry, sceneMixerMaterial);
  sceneMixerQuad.frustumCulled = false;
  sceneMixerQuad.matrixAutoUpdate = false;
  sceneMixerScene.add(sceneMixerQuad);
  const compositeUniforms = {
    uScene: { value: mixedSceneTarget.texture },
    uFluid: { value: zeroVelocityTexture as THREE.Texture },
    uBloomTexture0: { value: bloomHorizontalTargets[0]!.texture },
    uBloomTexture1: { value: bloomHorizontalTargets[1]!.texture },
    uBloomTexture2: { value: bloomHorizontalTargets[2]!.texture },
    uBoot: { value: 1 },
    uAspect: { value: innerWidth / Math.max(1, innerHeight) },
    uDirectVignette: { value: 1 },
  };
  const compositeMaterial = new THREE.ShaderMaterial({
    defines: { POINTER_FX: pointerEffectsEnabled ? 1 : 0 },
    uniforms: compositeUniforms,
    vertexShader: fullScreenVertexShader,
    fragmentShader: compositeFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const postQuad = new THREE.Mesh(postGeometry, compositeMaterial);
  postQuad.frustumCulled = false;
  postQuad.matrixAutoUpdate = false;
  postScene.add(postQuad);
  const compositeTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  const fxaaUniforms = {
    uBackBuffer: { value: compositeTarget.texture },
    uResolutionInv: { value: new THREE.Vector2(1, 1) },
  };
  const fxaaMaterial = new THREE.ShaderMaterial({
    uniforms: fxaaUniforms,
    vertexShader: fullScreenVertexShader,
    fragmentShader: fxaaFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const fxaaScene = new THREE.Scene();
  fxaaScene.matrixAutoUpdate = false;
  const fxaaQuad = new THREE.Mesh(postGeometry, fxaaMaterial);
  fxaaQuad.frustumCulled = false;
  fxaaQuad.matrixAutoUpdate = false;
  fxaaScene.add(fxaaQuad);

  const identityQuaternion = new THREE.Quaternion();
  const interactionQuaternion = new THREE.Quaternion();
  const composedIdentityQuaternion = new THREE.Quaternion();
  const deltaQuaternion = new THREE.Quaternion();
  const scrollRotationAxis = new THREE.Vector3(0, 1, 0);
  const hoverEuler = new THREE.Euler();
  const pointerStepEuler = new THREE.Euler();
  const fluidPointer = new THREE.Vector2();
  const fluidVelocity = new THREE.Vector2();
  const fluidResidual = new THREE.Vector2();
  const pointerNdc = new THREE.Vector2();
  const filteredPointerNdc = new THREE.Vector2();
  const pointerVelocityNdc = new THREE.Vector2();
  const cameraPointerOffset = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  const appliedIdentityQuaternion = interactionQuaternion.clone();
  let appliedIdentityScale = identity.scale.x;
  let pointerInitialized = false;
  let hoveredGalleryVisual: GalleryVisual | null = null;
  let pointerEnergy = 0;
  let gizmoDragging = false;
  const gizmoQuaternionStart = new THREE.Quaternion();
  const gizmoDragDelta = new THREE.Quaternion();
  const gizmoRotationAxis = new THREE.Vector3();
  const gizmoLastPointer = new THREE.Vector2();
  let gizmoRing = '';
  let gizmoStartAngle = 0;
  let gizmoReverseAngle = false;
  let gizmoAutoFrame = 0;
  const gizmoProjectedAxis = new THREE.Vector3();
  const gizmoAxes = ([
    ['nx', new THREE.Vector3(-1, 0, 0)],
    ['ny', new THREE.Vector3(0, -1, 0)],
    ['nz', new THREE.Vector3(0, 0, -1)],
    ['x', new THREE.Vector3(1, 0, 0)],
    ['y', new THREE.Vector3(0, 1, 0)],
    ['z', new THREE.Vector3(0, 0, 1)],
  ] as const).map(([name, vector]) => {
    const group = rotationGizmo?.querySelector<SVGGElement>(`[data-reference-axis="${name}"]`);
    return {
      name,
      depth: 0,
      vector,
      group,
      line: group?.querySelector<SVGLineElement>('line') ?? null,
      point: group?.querySelector<SVGCircleElement>('circle') ?? null,
      label: group?.querySelector<SVGTextElement>('text') ?? null,
    };
  });
  const gizmoOrbits = (['xy', 'xz', 'yz'] as const).map(plane => ({
    plane, path: rotationGizmo?.querySelector<SVGPathElement>(`[data-reference-orbit="${plane}"]`),
    hit: rotationGizmo?.querySelector<SVGPathElement>(`[data-reference-ring="${plane}"]`),
  }));
  // Reference projector: 30-degree perspective, camera at z=5, 136-square viewport.
  const gizmoProjectionScale = 68 / Math.tan(Math.PI / 12);
  const gizmoDepthOrder = [...gizmoAxes];
  let previousGizmoDepthOrder = '';
  const updateQuaternionController = (quaternion: THREE.Quaternion) => {
    gizmoOrbits.forEach(({plane,path,hit}) => {
      if (!path) return;
      let d = '';
      for (let step = 0; step <= 64; step += 1) {
        const angle = step / 64 * Math.PI * 2;
        const a = Math.cos(angle), b = Math.sin(angle);
        gizmoProjectedAxis.set(plane === 'yz' ? 0 : a, plane === 'xz' ? 0 : plane === 'yz' ? a : b, plane === 'xy' ? 0 : b).applyQuaternion(quaternion);
        const scale = gizmoProjectionScale / (5 - gizmoProjectedAxis.z);
        d += `${step ? 'L' : 'M'}${(68 + gizmoProjectedAxis.x * scale).toFixed(3)} ${(68 - gizmoProjectedAxis.y * scale).toFixed(3)}`;
      }
      path.setAttribute('d', d);
      hit?.setAttribute('d', d);
    });
    gizmoAxes.forEach((axis) => {
      const { vector, group, line, point, label } = axis;
      if (!group || !line || !point || !label) return;
      gizmoProjectedAxis.copy(vector).multiplyScalar(0.7).applyQuaternion(quaternion);
      axis.depth = gizmoProjectedAxis.z;
      const scale = gizmoProjectionScale / (5 - gizmoProjectedAxis.z);
      const x = 68 + gizmoProjectedAxis.x * scale;
      const y = 68 - gizmoProjectedAxis.y * scale;
      const labelDistance = 0;
      const labelX = x + gizmoProjectedAxis.x * labelDistance;
      const labelY = y - gizmoProjectedAxis.y * labelDistance;
      line.setAttribute('x2', x.toFixed(2));
      line.setAttribute('y2', y.toFixed(2));
      point.setAttribute('cx', x.toFixed(2));
      point.setAttribute('cy', y.toFixed(2));
      label.setAttribute('x', labelX.toFixed(2));
      label.setAttribute('y', labelY.toFixed(2));
    });
    gizmoDepthOrder.sort((a, b) => a.depth - b.depth);
    const order = gizmoDepthOrder.map(axis => axis.name).join(',');
    if (order !== previousGizmoDepthOrder) {
      gizmoDepthOrder.forEach(({group}) => { if (group) group.parentElement?.appendChild(group); });
      previousGizmoDepthOrder = order;
    }
  };
  updateQuaternionController(interactionQuaternion);
  const syncQuaternionController = createQuaternionDisplaySync(interactionQuaternion, updateQuaternionController);
  let revealStart = performance.now();
  const startupEnabled = !reducedMotionQuery.matches && scrollY < 1;
  let animationFrame = 0;
  let lastFrame = performance.now();
  let renderedGalleryProgress = 0;
  let renderedGalleryPresence = 0;
  let galleryHasVisibleVisual = false;
  let galleryLayoutActive = false;
  let responsiveIdentityScale = identityBaseScale;
  let responsiveWordScale = 1;
  let worldInView = true;
  let worldIntersects = true;
  let worldVisibleEnd = Number.POSITIVE_INFINITY;
  const followingChapter = document.querySelector<HTMLElement>('[data-light-chapters]');
  let renderReady = false;
  let disposed = false;
  let contextLost = false;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let renderPixelRatio = 0;
  let adaptiveScale = 1;
  let slowFrameCount = 0;
  let lastScaleDropTime = 0;
  let resizeFrame = 0;
  let compactGallery = innerWidth <= 820;
  let pendingHoverX = -1;
  let pendingHoverY = -1;
  let hoverCheckDirty = false;

  const galleryVisualAt = (clientX: number, clientY: number) => {
    if (renderedGalleryPresence < 0.72) return null;
    pointerNdc.set(
      (clientX / Math.max(1, canvasWidth)) * 2 - 1,
      -((clientY / Math.max(1, canvasHeight)) * 2 - 1),
    );
    galleryGroup.updateWorldMatrix(true, true);
    raycaster.setFromCamera(pointerNdc, camera);
    const intersections = raycaster.intersectObjects(galleryMeshes, false);
    for (const intersection of intersections) {
      const visual = galleryVisualByMesh.get(intersection.object);
      if (visual?.mesh.visible && Number(visual.material.uniforms.uOpacity?.value ?? 0) > 0.18) {
        return visual;
      }
    }
    return null;
  };

  const setCurveCursor = (cursor: '' | 'pointer') => {
    if (curveSection && curveSection.style.cursor !== cursor) curveSection.style.cursor = cursor;
  };

  const updateProjectScene = (deltaSeconds: number) => {
    if (!curveSection) return;
    renderedGalleryProgress = referenceMotionState.curveProgress;
    const galleryEntrance = Math.min(1, renderedGalleryProgress * 2);
    const galleryExit = Math.min(
      1,
      (galleryVisuals.length + 1 - renderedGalleryProgress) * 2,
    );
    renderedGalleryPresence = clamp(Math.min(galleryEntrance, galleryExit), 0, 1);
    const galleryProgress = renderedGalleryProgress;
    const openingScroll = scrollY / Math.max(1, innerHeight);
    const openingWordTarget = openingScroll >= 0.95 || renderedGalleryProgress > 0.015 ? 0 : 1;
    openingWordPresence += (openingWordTarget - openingWordPresence) * (1 - Math.exp(-12 * deltaSeconds));
    if (Math.abs(openingWordTarget - openingWordPresence) < 0.001) openingWordPresence = openingWordTarget;
    const heroWordPresence = openingWordPresence;
    const worksTarget = openingScroll < 1.65
      ? clamp((openingScroll - 0.95) / 0.7, 0, 1) * 0.65
      : 0.65 + smoothstep(2.25, 2.65, openingScroll) * 0.35;
    worksTitleProgress = THREE.MathUtils.lerp(worksTitleProgress, worksTarget, 1 - Math.exp(-3 * deltaSeconds));
    openingBackground.setWorksTitle(worksTexture, worksTitleProgress);
    const heroWordOpacity = heroWordBaseOpacity * heroWordPresence;
    if (heroWordMaterial.opacity !== heroWordOpacity) heroWordMaterial.opacity = heroWordOpacity;
    const refractionWordOpacity = heroWordOpacity * 0.68;
    if (refractionWordMaterial.opacity !== refractionWordOpacity) {
      refractionWordMaterial.opacity = refractionWordOpacity;
    }
    const heroWordVisible = heroWordOpacity > 0;
    if (heroWord.visible !== heroWordVisible) heroWord.visible = heroWordVisible;
    if (refractionWord.visible !== heroWordVisible) refractionWord.visible = heroWordVisible;

    if (galleryVisuals.length === 0) return;

    galleryHasVisibleVisual = false;
    if (galleryEntrance <= 0 || galleryExit <= 0) {
      if (!galleryLayoutActive) return;
      galleryVisuals.forEach((visual) => {
        if (visual.mesh.visible) visual.mesh.visible = false;
        if (visual.material.uniforms.uOpacity!.value !== 0) {
          visual.material.uniforms.uOpacity!.value = 0;
        }
      });
      galleryLayoutActive = false;
      return;
    }
    galleryLayoutActive = true;
    galleryVisuals.forEach((visual, index) => {
      visual.material.uniforms.uHover!.value = THREE.MathUtils.lerp(
        visual.material.uniforms.uHover!.value as number,
        hoveredGalleryVisual === visual ? 1 : 0,
        1 - Math.exp(-10 * deltaSeconds),
      );
      const offset = index + 1 - galleryProgress;
      const distance = Math.abs(offset);
      const visibility = (1 - smoothstep(0.8, 2.5, distance)) * galleryEntrance * galleryExit;
      visual.mesh.visible = visibility > 0.002;
      galleryHasVisibleVisual ||= visual.mesh.visible;
      visual.mesh.position.set(Math.sin(offset) * 11, -offset, Math.cos(offset) * 5 - 6);
      const pointerTiltY = cameraPointerOffset.x * (coarsePointer ? 0.14 : 0.095);
      const pointerTiltX = -cameraPointerOffset.y * (coarsePointer ? 0.09 : 0.065);
      visual.mesh.rotation.set(pointerTiltX, offset * 0.6 + pointerTiltY, 0);
      const scale = 0.9 + (compactGallery ? 0.1 : 0.2) * (1 - Math.min(1, distance));
      visual.mesh.scale.setScalar(scale);
      if (visual.material.uniforms.uOpacity!.value !== visibility) {
        visual.material.uniforms.uOpacity!.value = visibility;
      }
      visual.mesh.renderOrder = 30 - Math.round(distance * 4);
    });
  };

  const resize = () => {
    // The world includes a viewport of overlap behind the opaque About chapter.
    // Cache its actual visible end during layout work, not on each scroll/frame.
    worldVisibleEnd = followingChapter
      ? followingChapter.getBoundingClientRect().top + scrollY
      : Number.POSITIVE_INFINITY;
    updateWorldVisibility();
    const width = Math.max(1, Math.round(outputCanvas.clientWidth || innerWidth));
    const height = Math.max(1, Math.round(outputCanvas.clientHeight || innerHeight));
    const rawDpr = computeOptimalDpr(width, height, gpuTier.isLegacy);
    const pixelRatio = Math.max(1, Number((rawDpr * adaptiveScale).toFixed(2)));
    if (width === canvasWidth && height === canvasHeight && pixelRatio === renderPixelRatio) {
      return;
    }
    canvasWidth = width;
    canvasHeight = height;
    renderPixelRatio = pixelRatio;
    compactGallery = innerWidth <= 820;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    openingBackground.resize(camera, width, height, pixelRatio);
    const desktopIdentityFit = clamp(Math.min(width / 1280, height / 820), 0.90, 1);
    responsiveIdentityScale =
      identityBaseScale *
      (width <= 820 ? clamp(camera.aspect / 0.62, 0.72, 1.0) : desktopIdentityFit);
    responsiveWordScale = width <= 820 ? clamp(camera.aspect * 1.56, 0.66, 0.84) : 1.5;
    const wordScaleX = width <= 820 ? responsiveWordScale : 1.74;
    const wordScaleY = width <= 820 ? responsiveWordScale * 0.96 : 1.35;
    heroWord.scale.set(wordScaleX, wordScaleY, 1);
    heroWord.updateMatrix();
    refractionWord.scale.set(wordScaleX, wordScaleY, 1);
    refractionWord.updateMatrix();
    galleryGroup.scale.setScalar(width <= 820 ? 0.68 : 0.96);
    galleryGroup.updateMatrix();
    const renderWidth = Math.max(1, outputCanvas.width);
    const renderHeight = Math.max(1, outputCanvas.height);
    const refractSize = computeRefractionSize(renderWidth, renderHeight, gpuTier.isLegacy);
    backgroundTarget.setSize(refractSize.width, refractSize.height);
    sceneTarget.setSize(renderWidth, renderHeight);
    if (pointerEffectsEnabled) mixedSceneTarget.setSize(renderWidth, renderHeight);
    compositeTarget.setSize(renderWidth, renderHeight);
    fxaaUniforms.uResolutionInv.value.set(1 / renderWidth, 1 / renderHeight);
    // Half-resolution bloom threshold preserves 2x supersampled highlights ahead of the 1/4, 1/8,
    // 1/16 Gaussian pyramid while cutting bright-pass fill-rate by 4x.
    bloomBrightTarget.setSize(
      Math.max(1, Math.floor(renderWidth / 2)),
      Math.max(1, Math.floor(renderHeight / 2)),
    );
    bloomScales.forEach((scale, index) => {
      // Match PostProcessPass.resize: fractional bloom dimensions round down.
      const bloomWidth = Math.max(1, Math.floor(renderWidth / scale));
      const bloomHeight = Math.max(1, Math.floor(renderHeight / scale));
      bloomVerticalTargets[index]!.setSize(bloomWidth, bloomHeight);
      bloomHorizontalTargets[index]!.setSize(bloomWidth, bloomHeight);
    });
    renderer.initRenderTarget(sceneTarget);
    renderer.initRenderTarget(backgroundTarget);
    if (pointerEffectsEnabled) renderer.initRenderTarget(mixedSceneTarget);
    renderer.initRenderTarget(compositeTarget);
    renderer.initRenderTarget(bloomBrightTarget);
    bloomVerticalTargets.forEach((target) => renderer.initRenderTarget(target));
    bloomHorizontalTargets.forEach((target) => renderer.initRenderTarget(target));
    glassUniforms.uResolution.value.set(renderWidth, renderHeight);
    fluid?.resize(width, height);
  };

  const renderReferenceBloom = () => {
    bloomQuad.material = bloomBrightMaterial;
    renderer.setRenderTarget(bloomBrightTarget);
    renderer.render(bloomScene, postCamera);

    bloomScales.forEach((_scale, index) => {
      const verticalTarget = bloomVerticalTargets[index]!;
      const horizontalTarget = bloomHorizontalTargets[index]!;
      bloomQuad.material = bloomBlurMaterial;
      bloomBlurUniforms.uInput.value =
        index === 0 ? bloomBrightTarget.texture : bloomHorizontalTargets[index - 1]!.texture;
      bloomBlurUniforms.uResolution.value.set(verticalTarget.width, verticalTarget.height);
      bloomBlurUniforms.uDirection.value.set(0, 1);
      renderer.setRenderTarget(verticalTarget);
      renderer.render(bloomScene, postCamera);

      bloomBlurUniforms.uInput.value = verticalTarget.texture;
      bloomBlurUniforms.uResolution.value.set(horizontalTarget.width, horizontalTarget.height);
      bloomBlurUniforms.uDirection.value.set(1, 0);
      renderer.setRenderTarget(horizontalTarget);
      renderer.render(bloomScene, postCamera);
    });
  };

  const requestResize = () => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      resize();
    });
  };
  const canvasResizeObserver =
    'ResizeObserver' in window ? new ResizeObserver(requestResize) : null;
  canvasResizeObserver?.observe(outputCanvas);
  canvasResizeObserver?.observe(worldElement);

  let touchActive = false;
  let lastTouchX = 0;
  let lastTouchY = 0;
  const onTouchStart = (event: TouchEvent) => {
    const t = event.touches[0];
    if (!t || !worldInView) return;
    touchActive = true;
    lastTouchX = t.clientX;
    lastTouchY = t.clientY;
    pointerNdc.set(
      (t.clientX / Math.max(1, canvasWidth)) * 2 - 1,
      -((t.clientY / Math.max(1, canvasHeight)) * 2 - 1),
    );
  };
  const onTouchMove = (event: TouchEvent) => {
    const t = event.touches[0];
    if (!t || !worldInView) return;
    const dx = t.clientX - lastTouchX;
    const dy = t.clientY - lastTouchY;
    lastTouchX = t.clientX;
    lastTouchY = t.clientY;
    pointerNdc.set(
      (t.clientX / Math.max(1, canvasWidth)) * 2 - 1,
      -((t.clientY / Math.max(1, canvasHeight)) * 2 - 1),
    );
    // Horizontal touch swipe gently spins the 3D A sculpture at the top without blocking vertical scroll.
    if (scrollY < innerHeight * 0.9 && Math.abs(dx) > Math.abs(dy) * 0.75) {
      gizmoDragDelta.setFromAxisAngle(
        scrollRotationAxis,
        clamp(dx / Math.max(180, canvasWidth), -0.18, 0.18) * 1.4,
      );
      interactionQuaternion.premultiply(gizmoDragDelta).normalize();
    }
  };
  const onTouchEnd = () => {
    touchActive = false;
    pointerNdc.set(0, 0);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!worldInView || coarsePointer) return;
    ensureFluid();
    const normalizedX = (event.clientX / Math.max(1, canvasWidth)) * 2 - 1;
    const normalizedY = -((event.clientY / Math.max(1, canvasHeight)) * 2 - 1);
    pointerNdc.set(normalizedX, normalizedY);
    if (!pointerInitialized) {
      filteredPointerNdc.copy(pointerNdc);
      fluidPointer.copy(pointerNdc);
      fluidVelocity.set(0, 0);
      pointerInitialized = true;
      return;
    }
    if (renderedGalleryPresence >= 0.72) {
      pendingHoverX = event.clientX;
      pendingHoverY = event.clientY;
      hoverCheckDirty = true;
    } else if (hoveredGalleryVisual) {
      hoveredGalleryVisual = null;
      setCurveCursor('');
    }
  };

  const onPointerLeave = () => {
    pointerInitialized = false;
    pointerNdc.set(0, 0);
    filteredPointerNdc.set(0, 0);
    pointerVelocityNdc.set(0, 0);
    fluidVelocity.set(0, 0);
    fluid?.update({ x: 0, y: 0, active: false, space: 'ndc' });
    hoveredGalleryVisual = null;
    setCurveCursor('');
  };

  const onGalleryClick = (event: MouseEvent) => {
    if (!worldInView) return;
    const eventTarget = event.target instanceof Element ? event.target : null;
    if (eventTarget?.closest('a, button, summary, details')) return;
    const visual = galleryVisualAt(event.clientX, event.clientY);
    if (visual?.route) window.location.assign(visual.route);
  };

  addEventListener('click', onGalleryClick);
  addEventListener('resize', requestResize, { passive: true });

  const resetOrientation = () => {
    cancelAnimationFrame(gizmoAutoFrame);
    gizmoAutoFrame = 0;
    identityQuaternion.identity();
    interactionQuaternion.identity();
    hoverEuler.set(0, 0, 0);
    pointerEnergy = 0;
    pointerInitialized = false;
    fluid?.update({ x: 0.5, y: 0.5, active: false });
  };
  const beginGizmoDrag = (event: PointerEvent) => {
    if (event.button !== 0 || scrollY >= innerHeight * 1.25) return;
    event.preventDefault();
    cancelAnimationFrame(gizmoAutoFrame);
    gizmoAutoFrame = 0;
    const target = event.target instanceof Element ? event.target : null;
    const axis = target?.closest<SVGGElement>('[data-reference-axis]')?.dataset.referenceAxis;
    if (axis && target?.tagName.toLowerCase() === 'circle') {
      const half = Math.SQRT1_2;
      const poses: Record<string, [number, number, number, number]> = {
        x: [0, -half, 0, half], nx: [0, half, 0, half],
        y: [half, 0, 0, half], ny: [-half, 0, 0, half],
        z: [0, 0, 0, 1], nz: [0, 1, 0, 0],
      };
      const pose = poses[axis];
      if (!pose) return;
      gizmoQuaternionStart.copy(interactionQuaternion);
      identityQuaternion.set(...pose);
      const start = performance.now();
      const snap = (time: number) => {
        const t = clamp((time - start) / 300);
        const r = 1 - t;
        interactionQuaternion.slerpQuaternions(gizmoQuaternionStart, identityQuaternion, 1 - r ** 6 * (7 - 6 * r));
        if (t < 1) gizmoAutoFrame = requestAnimationFrame(snap);
        else gizmoAutoFrame = 0;
      };
      gizmoAutoFrame = requestAnimationFrame(snap);
      pointerInitialized = false;
      pointerEnergy = 0;
      return;
    }
    gizmoDragging = true;
    gizmoRing = target?.closest<SVGElement>('[data-reference-ring]')?.dataset.referenceRing ?? '';
    gizmoQuaternionStart.copy(interactionQuaternion);
    const bounds = rotationGizmo!.getBoundingClientRect();
    gizmoLastPointer.set(event.clientX, event.clientY);
    gizmoStartAngle = Math.atan2(event.clientY - bounds.top - bounds.height / 2, event.clientX - bounds.left - bounds.width / 2);
    gizmoRotationAxis.set(gizmoRing === 'yz' ? 1 : 0, gizmoRing === 'xz' ? 1 : 0, gizmoRing === 'xy' || gizmoRing === 'outer' ? 1 : 0);
    gizmoReverseAngle = gizmoRing === 'outer' || gizmoProjectedAxis.copy(gizmoRotationAxis).applyQuaternion(gizmoQuaternionStart).z > 0;
    hoverEuler.set(0, 0, 0);
    pointerEnergy = 0;
    pointerInitialized = false;
    fluid?.update({
      x: event.clientX / Math.max(1, canvasWidth),
      y: 1 - event.clientY / Math.max(1, canvasHeight),
      active: false,
    });
    rotationGizmo?.setPointerCapture(event.pointerId);
    if (rotationGizmo) {
      rotationGizmo.dataset.dragging = 'true';
      rotationGizmo.dataset.ring = gizmoRing;
    }
  };
  const moveGizmo = (event: PointerEvent) => {
    if (!gizmoDragging) {
      const target = event.target instanceof Element ? event.target : null;
      if (rotationGizmo) rotationGizmo.dataset.ring = target?.closest<SVGElement>('[data-reference-ring]')?.dataset.referenceRing ?? '';
      return;
    }
    event.preventDefault();
    const bounds = rotationGizmo!.getBoundingClientRect();
    if (gizmoRing) {
      const angle = Math.atan2(event.clientY - bounds.top - bounds.height / 2, event.clientX - bounds.left - bounds.width / 2);
      let delta = Math.atan2(Math.sin(angle - gizmoStartAngle), Math.cos(angle - gizmoStartAngle));
      if (gizmoReverseAngle) delta = -delta;
      gizmoDragDelta.setFromAxisAngle(gizmoRotationAxis, delta);
      interactionQuaternion.copy(gizmoQuaternionStart);
      if (gizmoRing === 'outer') interactionQuaternion.premultiply(gizmoDragDelta);
      else interactionQuaternion.multiply(gizmoDragDelta);
    } else {
      const dx = (event.clientX - gizmoLastPointer.x) * 136 / bounds.width;
      const dy = (event.clientY - gizmoLastPointer.y) * 136 / bounds.height;
      const distance = Math.hypot(dx, dy);
      if (distance) {
        gizmoRotationAxis.set(dy / distance, dx / distance, 0);
        gizmoDragDelta.setFromAxisAngle(gizmoRotationAxis, distance / 68);
        interactionQuaternion.premultiply(gizmoDragDelta);
      }
      gizmoLastPointer.set(event.clientX, event.clientY);
    }
    interactionQuaternion.normalize();
  };
  const releaseGizmo = (event: PointerEvent) => {
    if (!gizmoDragging) return;
    gizmoDragging = false;
    identityQuaternion.copy(interactionQuaternion);
    if (rotationGizmo?.hasPointerCapture(event.pointerId)) {
      rotationGizmo.releasePointerCapture(event.pointerId);
    }
    rotationGizmo?.removeAttribute('data-dragging');
    rotationGizmo?.removeAttribute('data-ring');
    pointerInitialized = false;
    fluid?.update({
      x: event.clientX / Math.max(1, canvasWidth),
      y: 1 - event.clientY / Math.max(1, canvasHeight),
      active: false,
    });
  };
  const leaveGizmo = () => { if (!gizmoDragging) rotationGizmo?.removeAttribute('data-ring'); };
  const keyGizmo = (event: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || rotationGizmo?.disabled) return;
    event.preventDefault();
    cancelAnimationFrame(gizmoAutoFrame);
    gizmoAutoFrame = 0;
    gizmoRotationAxis.set(event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0, event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0, 0);
    interactionQuaternion.premultiply(gizmoDragDelta.setFromAxisAngle(gizmoRotationAxis, Math.PI / 16)).normalize();
    identityQuaternion.copy(interactionQuaternion);
  };
  if (!coarsePointer) {
    addEventListener('pointermove', onPointerMove, { passive: true });
    addEventListener('pointerleave', onPointerLeave, { passive: true });
  } else {
    addEventListener('touchstart', onTouchStart, { passive: true });
    addEventListener('touchmove', onTouchMove, { passive: true });
    addEventListener('touchend', onTouchEnd, { passive: true });
    addEventListener('touchcancel', onTouchEnd, { passive: true });
  }
  resetButton?.addEventListener('click', resetOrientation);
  rotationGizmo?.addEventListener('pointerdown', beginGizmoDrag);
  rotationGizmo?.addEventListener('pointermove', moveGizmo);
  rotationGizmo?.addEventListener('pointerleave', leaveGizmo);
  rotationGizmo?.addEventListener('keydown', keyGizmo);
  rotationGizmo?.addEventListener('pointerup', releaseGizmo);
  rotationGizmo?.addEventListener('pointercancel', releaseGizmo);
  rotationGizmo?.addEventListener('lostpointercapture', releaseGizmo);

  let fastFrameCount = 0;
  const ambientEuler = new THREE.Euler();
  const ambientQuaternion = new THREE.Quaternion();

  const render = (time: number) => {
    animationFrame = 0;
    if (disposed || contextLost || document.hidden || !worldInView) return;
    const rawFrameMs = time - lastFrame;
    const deltaSeconds = Math.min(1 / 30, Math.max(1 / 240, rawFrameMs / 1000));
    lastFrame = time;
    const elapsed = Math.max(0, (time - revealStart) * 0.001);
    // Ignore warm-up frames; only scale down on sustained <23fps drops and auto-recover when fast.
    if (elapsed > 4 && time - lastScaleDropTime > 3000) {
      if (adaptiveScale > 0.8 && rawFrameMs > 44 && rawFrameMs < 240) {
        slowFrameCount += 1;
        fastFrameCount = 0;
        if (slowFrameCount >= 28) {
          adaptiveScale = adaptiveScale > 0.9 ? 0.9 : 0.8;
          slowFrameCount = 0;
          lastScaleDropTime = time;
          requestResize();
        }
      } else if (adaptiveScale < 1 && rawFrameMs > 0 && rawFrameMs < 15) {
        fastFrameCount += 1;
        slowFrameCount = 0;
        if (fastFrameCount >= 45) {
          adaptiveScale = adaptiveScale < 0.9 ? 0.9 : 1;
          fastFrameCount = 0;
          lastScaleDropTime = time;
          requestResize();
        }
      } else {
        slowFrameCount = 0;
        fastFrameCount = 0;
      }
    }
    glassUniforms.uTime.value = 70.5 + elapsed;
    compositeUniforms.uBoot.value = startupEnabled && !reducedMotionQuery.matches ? smoothstep(0, 1.35, elapsed) : 1;
    compositeUniforms.uAspect.value = canvasWidth / Math.max(1, canvasHeight);
    updateProjectScene(deltaSeconds);

    if (hoverCheckDirty) {
      hoverCheckDirty = false;
      hoveredGalleryVisual = galleryVisualAt(pendingHoverX, pendingHoverY);
      setCurveCursor(hoveredGalleryVisual ? 'pointer' : '');
    }

    const outroProgress = referenceMotionState.worksOutroProgress;
    const outroEase = smoothstep(0.45, 1, outroProgress);
    openingBackground.setOutro(outroEase);
    const inWorksOutro = outroProgress > 0;
    const rotationEnabled = !inWorksOutro && scrollY < innerHeight * 1.25;
    if (controllerPanel && controllerPanel.hidden === rotationEnabled) {
      controllerPanel.hidden = !rotationEnabled;
      controllerPanel.inert = !rotationEnabled;
    }
    if (resetButton && resetButton.disabled === rotationEnabled) resetButton.disabled = !rotationEnabled;
    if (rotationGizmo && rotationGizmo.disabled === rotationEnabled) {
      rotationGizmo.disabled = !rotationEnabled;
      rotationGizmo.title = rotationEnabled ? 'Drag to rotate' : 'Rotation is available at the top';
    }
    if (!rotationEnabled) {
      gizmoDragging = false;
      rotationGizmo?.removeAttribute('data-dragging');
      hoverEuler.set(0, 0, 0);
      pointerVelocityNdc.set(0, 0);
      pointerEnergy = 0;
    }
    if (!coarsePointer && rotationEnabled) {
      if (gizmoDragging || gizmoAutoFrame) {
        filteredPointerNdc.copy(pointerNdc);
        pointerVelocityNdc.set(0, 0);
        hoverEuler.set(0, 0, 0);
        pointerEnergy = 0;
      } else {
        const inputEnergy = advancePointerRotation(
          pointerNdc, filteredPointerNdc, pointerVelocityNdc, hoverEuler,
          pointerStepEuler, deltaQuaternion, interactionQuaternion,
          deltaSeconds, 1,
        );
        pointerEnergy = Math.max(
          inputEnergy,
          pointerEnergy * Math.pow(0.91, deltaSeconds * 60),
        );
        if (pointerEnergy < 0.0005) pointerEnergy = 0;
      }
    }

    // Keep camera parallax live across both desktop mouse and mobile touch/ambient sway.
    const cameraParallaxWeight = reducedMotionQuery.matches ? 0 : 1 - outroProgress;
    const mobileIdleX =
      coarsePointer && !touchActive ? Math.sin(elapsed * 0.55) * 0.36 : 0;
    const mobileIdleY =
      coarsePointer && !touchActive ? Math.cos(elapsed * 0.42) * 0.22 : 0;
    const cameraTargetX =
      (coarsePointer ? pointerNdc.x * 0.48 + mobileIdleX : pointerNdc.x * 0.62) *
      cameraParallaxWeight;
    const cameraTargetY =
      (coarsePointer ? pointerNdc.y * 0.36 + mobileIdleY : pointerNdc.y * 0.48) *
      cameraParallaxWeight;
    cameraPointerOffset.x = THREE.MathUtils.lerp(
      cameraPointerOffset.x,
      cameraTargetX,
      Math.min(1, deltaSeconds * 3),
    );
    cameraPointerOffset.y = THREE.MathUtils.lerp(
      cameraPointerOffset.y,
      cameraTargetY,
      Math.min(1, deltaSeconds * 3),
    );
    const openingPullback = smoothstep(0.35, 1.25, scrollY / Math.max(1, innerHeight));
    const cameraStageMix = openingPullback * (1 - smoothstep(0, 0.35, outroProgress));
    const baseDist = 9.5 + cameraStageMix * 0.5;
    const referenceBaseFov = 35 + 18 / Math.max(0.45, camera.aspect);
    const baseFov = referenceBaseFov - 4 * (1 - cameraStageMix);
    const orthoMix = smoothstep(0.35, 1, outroProgress);
    const fov = THREE.MathUtils.lerp(baseFov, Math.max(16, baseFov * 0.48), orthoMix);
    const halfSpan = baseDist * Math.tan(THREE.MathUtils.degToRad(baseFov) * 0.5);
    const dist = halfSpan / Math.tan(THREE.MathUtils.degToRad(fov) * 0.5);
    camera.position.set(cameraPointerOffset.x, cameraPointerOffset.y, dist);
    camera.fov = fov;
    camera.far = Math.max(50, dist + 40);
    camera.lookAt(0, 0, 0);
    camera.updateMatrix();
    camera.updateProjectionMatrix();

    const returnForce = rotationEnabled ? 2 : 12;
    const scrollRotation =
      (smoothstep(1.25, 2.45, scrollY / Math.max(1, innerHeight)) * 0.16 +
        clamp(referenceMotionState.wallProjectProgress / 5, 0, 1) * 0.6) *
      (1 - smoothstep(0, 0.35, outroProgress));
    if (!rotationEnabled) {
      deltaQuaternion.setFromAxisAngle(
        scrollRotationAxis,
        -scrollRotation + cameraPointerOffset.x * (coarsePointer ? 0.28 : 0.22),
      );
    } else if (coarsePointer && !reducedMotionQuery.matches) {
      // Gentle living figure-8 float on touch devices so the 3D A catches continuous light & reflections.
      ambientEuler.set(
        Math.cos(elapsed * 0.48) * 0.085 - pointerNdc.y * 0.14,
        Math.sin(elapsed * 0.62) * 0.20 + pointerNdc.x * 0.22,
        Math.sin(elapsed * 0.36) * 0.025,
      );
      ambientQuaternion.setFromEuler(ambientEuler);
    }
    if (!gizmoDragging && !gizmoAutoFrame) {
      const restTarget =
        rotationEnabled && coarsePointer && !reducedMotionQuery.matches
          ? ambientQuaternion
          : rotationEnabled
            ? identityQuaternion
            : deltaQuaternion;
      interactionQuaternion.slerp(
        restTarget,
        rotationEnabled
          ? pointerBlend(coarsePointer && !touchActive ? 1.8 : returnForce, deltaSeconds)
          : THREE.MathUtils.clamp(deltaSeconds * returnForce, 0, 1),
      );
    }
    composedIdentityQuaternion.copy(interactionQuaternion).normalize();
    let identityTransformChanged = false;
    if (!appliedIdentityQuaternion.equals(composedIdentityQuaternion)) {
      identity.quaternion.copy(identityBaseQuaternion).multiply(composedIdentityQuaternion);
      appliedIdentityQuaternion.copy(composedIdentityQuaternion);
      identityTransformChanged = true;
    }
    if (rotationEnabled) syncQuaternionController(composedIdentityQuaternion);
    const identityScale = responsiveIdentityScale;
    if (appliedIdentityScale !== identityScale) {
      identity.scale.setScalar(identityScale);
      appliedIdentityScale = identityScale;
      identityTransformChanged = true;
    }
    if (identityTransformChanged) identity.updateMatrix();

    if (fluid) {
      if (pointerInitialized && !gizmoDragging && pointerEffectsEnabled) {
        fluidResidual.copy(pointerNdc).sub(fluidPointer);
        fluidPointer.addScaledVector(fluidResidual, Math.min(1, deltaSeconds * 10));
        fluidVelocity.lerp(fluidResidual, Math.min(1, deltaSeconds * 20));
        fluid.update({
          x: fluidPointer.x,
          y: fluidPointer.y,
          space: 'ndc',
          deltaX: fluidVelocity.x,
          deltaY: fluidVelocity.y,
        });
      }
      fluid.step(deltaSeconds);
      sceneMixerUniforms.uFluid.value = fluid.texture;
      compositeUniforms.uFluid.value = fluid.texture;
    }
    openingBackground.group.visible = true;
    openingBackground.update(
      elapsed,
      fluid?.texture ?? null,
      renderedGalleryPresence,
      referenceMotionState.worksProgress,
    );
    renderer.setRenderTarget(sceneTarget);
    renderer.clear(true, true, false);
    renderer.render(baseScene, camera);
    const autoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(backgroundTarget);
      renderer.render(backgroundCopyScene, postCamera);
      if (refractionWord.visible) renderer.render(refractionTypographyScene, camera);
    } finally {
      renderer.autoClear = autoClear;
    }
    renderer.setRenderTarget(sceneTarget);
    renderer.render(identityScene, camera);

    const fluidActive = Boolean(fluid?.hasActivity);
    if (fluidActive) {
      renderer.setRenderTarget(mixedSceneTarget);
      renderer.render(sceneMixerScene, postCamera);
      bloomBrightUniforms.uScene.value = mixedSceneTarget.texture;
      bloomBrightUniforms.uDirectVignette.value = 0;
      compositeUniforms.uScene.value = mixedSceneTarget.texture;
      compositeUniforms.uDirectVignette.value = 0;
    } else {
      // Bypass full-res RGBA16F sceneMixer pass when pointer wake is idle (saves 1 full-screen FBO write+read).
      bloomBrightUniforms.uScene.value = sceneTarget.texture;
      bloomBrightUniforms.uDirectVignette.value = 1;
      compositeUniforms.uScene.value = sceneTarget.texture;
      compositeUniforms.uDirectVignette.value = 1;
    }
    renderReferenceBloom();
    renderer.setRenderTarget(compositeTarget);
    renderer.render(postScene, postCamera);
    if (galleryHasVisibleVisual) {
      const prevAutoClear = renderer.autoClear;
      try {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(galleryScene, camera);
      } finally {
        renderer.autoClear = prevAutoClear;
      }
    }
    renderer.setRenderTarget(null);
    renderer.render(fxaaScene, postCamera);
    if (worldElement.dataset.frameReady !== 'true') {
      if (compositeUniforms.uBoot.value >= 0.02 || !startupEnabled) {
        dismissLoader(false);
      }
      if (compositeUniforms.uBoot.value >= 0.25) {
        worldElement.dataset.frameReady = 'true';
      }
    }

    if (!coarsePointer && stateReadout) {
      const workIndex = clamp(Math.round(renderedGalleryProgress), 1, Math.max(1, galleryVisuals.length));
      const nextState =
        renderedGalleryPresence > 0.55
          ? `WORK ${String(workIndex).padStart(2, '0')}`
          : gizmoDragging || pointerEnergy > 0.04
            ? 'MOVING'
            : 'REST';
      if (stateReadout.textContent !== nextState) stateReadout.textContent = nextState;
    }
    if (!coarsePointer && rotationEnabled && quaternionReadout) {
      const quaternion = composedIdentityQuaternion;
      const nextQuaternion = `${quaternion.x.toFixed(2)} ${quaternion.y.toFixed(2)} ${quaternion.z.toFixed(2)} ${quaternion.w.toFixed(2)}`;
      if (quaternionReadout.textContent !== nextQuaternion) {
        quaternionReadout.textContent = nextQuaternion;
      }
    }
    if (worldInView && !document.hidden && !contextLost) {
      animationFrame = requestAnimationFrame(render);
    }
  };

  const resumeRender = () => {
    if (!renderReady || disposed || contextLost || animationFrame || document.hidden || !worldInView) {
      return;
    }
    lastFrame = performance.now();
    animationFrame = requestAnimationFrame(render);
  };

  function updateWorldVisibility() {
    worldInView = worldIntersects && scrollY < worldVisibleEnd;
    if (scrollY > 40) startGalleryLoad();
    if (worldInView) resumeRender();
    else {
      cancelAnimationFrame(animationFrame);
      animationFrame = 0;
    }
  }
  addEventListener('scroll', updateWorldVisibility, { passive: true });

  const worldObserver = new IntersectionObserver(
    ([entry]) => {
      worldIntersects = entry?.isIntersecting ?? true;
      updateWorldVisibility();
    },
    { rootMargin: '120px 0px' },
  );
  worldObserver.observe(worldElement);

  const onVisibilityChange = () => {
    if (document.hidden) {
      cancelAnimationFrame(animationFrame);
      animationFrame = 0;
    } else {
      resumeRender();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  };
  const onContextRestored = () => {
    contextLost = false;
    canvasWidth = 0;
    resize();
    resumeRender();
  };
  outputCanvas.addEventListener('webglcontextlost', onContextLost);
  outputCanvas.addEventListener('webglcontextrestored', onContextRestored);

  setLoaderProgress(70);
  resize();
  if (document.fonts?.ready) {
    void document.fonts.ready.then(requestResize).catch(() => undefined);
  }
  renderer.initTexture(glassNoiseTexture);
  if (heroWordMaterial.map) renderer.initTexture(heroWordMaterial.map);
  renderer.initTexture(studioEnvironmentTexture);
  await yieldToFrame();
  if (abortedBeforeReady) return;
  setLoaderProgress(80);
  // Compile core hero scenes across yielded frames so shader linking never locks the main thread.
  await renderer.compileAsync(baseScene, camera);
  await yieldToFrame();
  if (abortedBeforeReady) return;
  setLoaderProgress(88);
  await renderer.compileAsync(identityScene, camera);
  await renderer.compileAsync(refractionTypographyScene, camera);
  await yieldToFrame();
  if (abortedBeforeReady) return;
  setLoaderProgress(96);
  await renderer.compileAsync(postScene, postCamera);
  await renderer.compileAsync(fxaaScene, postCamera);
  await openingBackground.warmUpPattern(0);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    removeEventListener('pagehide', abortPreload);
    cancelAnimationFrame(animationFrame);
    cancelAnimationFrame(resizeFrame);
    cancelAnimationFrame(gizmoAutoFrame);
    worldObserver.disconnect();
    removeEventListener('scroll', updateWorldVisibility);
    canvasResizeObserver?.disconnect();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    outputCanvas.removeEventListener('webglcontextlost', onContextLost);
    outputCanvas.removeEventListener('webglcontextrestored', onContextRestored);
    removeEventListener('pointermove', onPointerMove);
    removeEventListener('pointerleave', onPointerLeave);
    removeEventListener('touchstart', onTouchStart);
    removeEventListener('touchmove', onTouchMove);
    removeEventListener('touchend', onTouchEnd);
    removeEventListener('touchcancel', onTouchEnd);
    removeEventListener('click', onGalleryClick);
    removeEventListener('resize', requestResize);
    resetButton?.removeEventListener('click', resetOrientation);
    rotationGizmo?.removeEventListener('pointerdown', beginGizmoDrag);
    rotationGizmo?.removeEventListener('pointermove', moveGizmo);
    rotationGizmo?.removeEventListener('pointerleave', leaveGizmo);
    rotationGizmo?.removeEventListener('keydown', keyGizmo);
    rotationGizmo?.removeEventListener('pointerup', releaseGizmo);
    rotationGizmo?.removeEventListener('pointercancel', releaseGizmo);
    rotationGizmo?.removeEventListener('lostpointercapture', releaseGizmo);
    setCurveCursor('');
    fluid?.dispose();
    zeroVelocityTexture.dispose();
    backgroundCopyMaterial.dispose();
    sceneTarget.dispose();
    backgroundTarget.dispose();
    mixedSceneTarget.dispose();
    compositeTarget.dispose();
    bloomBrightTarget.dispose();
    bloomVerticalTargets.forEach((target) => target.dispose());
    bloomHorizontalTargets.forEach((target) => target.dispose());
    baseScene.remove(openingBackground.group);
    openingBackground.dispose();
    heroWord.geometry.dispose();
    heroWordMaterial.map?.dispose();
    heroWordMaterial.dispose();
    refractionWordMaterial.dispose();
    worksTexture.dispose();
    studioEnvironmentTexture.dispose();
    glassNoiseTexture.dispose();
    identity.traverse((child) => {
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    });
    glassMaterial.dispose();
    materialControlDisposers.forEach((disposeControl) => disposeControl());
    galleryGeometry?.dispose();
    galleryVisuals.forEach((visual) => {
      visual.material.dispose();
      visual.texture.dispose();
    });
    postQuad.geometry.dispose();
    bloomBrightMaterial.dispose();
    bloomBlurMaterial.dispose();
    sceneMixerMaterial.dispose();
    compositeMaterial.dispose();
    fxaaMaterial.dispose();
    renderer.dispose();
    removeEventListener('pagehide', onPageHide);
    removeEventListener('pageshow', onPageShow);
    document.documentElement.dataset.referenceSurface = 'dark';
  };

  const onPageHide = (event: PageTransitionEvent) => {
    if (!event.persisted) {
      dispose();
      return;
    }
    cancelAnimationFrame(animationFrame);
    cancelAnimationFrame(resizeFrame);
    cancelAnimationFrame(gizmoAutoFrame);
    animationFrame = 0;
    resizeFrame = 0;
    gizmoAutoFrame = 0;
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (!event.persisted || disposed) return;
    resize();
    resumeRender();
  };

  removeEventListener('pagehide', abortPreload);
  if (abortedBeforeReady) {
    dispose();
    return;
  }

  function startGalleryLoad() {
    if (galleryLoadStarted || disposed || projectSources.length === 0) return;
    galleryLoadStarted = true;
    void (async () => {
      try {
        const cardGeo = await loadCardScreenGeometry().catch(() => createGalleryGlassGeometry());
        if (disposed) {
          cardGeo.dispose();
          return;
        }
        galleryGeometry = cardGeo;
        // Fetch and decode all project WebPs concurrently, then upload + derive light fields 1 per frame.
        const texturePromises = projectSources.map((project) =>
          loadTexture(projectTextureLoader, project.media),
        );
        const total = projectSources.length;
        let loadedCount = 0;
        for (let i = 0; i < total; i += 1) {
          const project = projectSources[i]!;
          let texture: THREE.Texture;
          try {
            texture = await texturePromises[i]!;
          } catch (error) {
            console.error(`Project texture failed to load: ${project.media}`, error);
            continue;
          }
          if (disposed) {
            texture.dispose();
            return;
          }
          texture.anisotropy = projectAnisotropy;
          texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
          texture.needsUpdate = true;
          const textureImage = texture.image as { width?: number; height?: number };
          const textureAspect =
            Math.max(1, textureImage.width ?? 16) / Math.max(1, textureImage.height ?? 9);
          const material = new THREE.ShaderMaterial({
            uniforms: {
              uMap: { value: texture },
              uEnvironment: { value: studioEnvironmentTexture },
              uTextureAspect: { value: textureAspect },
              uOpacity: { value: 0 },
              uHover: { value: 0 },
            },
            vertexShader: galleryVertexShader,
            fragmentShader: galleryFragmentShader,
            transparent: true,
            depthTest: true,
            depthWrite: true,
            side: THREE.FrontSide,
          });
          const mesh = new THREE.Mesh(cardGeo, material);
          mesh.visible = false;
          mesh.renderOrder = 30;
          const visual: GalleryVisual = { mesh, material, route: project.route, texture };
          galleryGroup.add(mesh);
          galleryVisuals.push(visual);
          galleryMeshes.push(mesh);
          galleryVisualByMesh.set(mesh, visual);
          renderer.initTexture(texture);
          openingBackground.setProjectTextureAt(i, total, texture);
          loadedCount += 1;
          // Yield after each card upload + exposure pass so scrolling & animations stay locked at 60fps.
          await yieldToFrame();
        }
        if (disposed) return;
        if (loadedCount > 0) curveSection?.setAttribute('data-webgl-gallery', 'true');
        await renderer.compileAsync(galleryScene, camera);
        if (disposed) return;
        openingElement.dataset.galleryReady = loadedCount === total ? 'true' : 'false';
        openingElement.dataset.galleryCount = `${loadedCount}/${total}`;
      } catch {
        if (!disposed) openingElement.dataset.galleryReady = 'false';
      }
    })();
  }

  worldElement.dataset.modelReady = 'true';
  openingElement.dataset.modelReady = 'true';
  renderReady = true;
  revealStart = performance.now();
  setLoaderProgress(100);
  resumeRender();

  // Pre-warm remaining background patterns & quadtree layouts during idle frames BEFORE t=4.6s
  // to prevent mid-animation shader compile stalls, then gently pre-load Works cards.
  void (async () => {
    await waitForIdle(900);
    if (disposed) return;
    await openingBackground.warmUpPattern(2);
    await yieldToFrame();
    if (disposed) return;
    await openingBackground.warmUpPattern(1);
    for (let layout = 1; layout <= 3; layout += 1) {
      await yieldToFrame();
      if (disposed) return;
      openingBackground.warmUpQuadtree(layout);
    }
    await waitForIdle(1600);
    if (!disposed) startGalleryLoad();
  })();

  if (scrollY > 40) startGalleryLoad();

  addEventListener('pagehide', onPageHide);
  addEventListener('pageshow', onPageShow);
}

if (section && world && canvas) {
  startReferenceWorld(world, section, canvas).catch((error: unknown) => {
    console.error('Reference world failed to initialize', error);
    dismissLoader(true);
    section.dataset.modelError = 'true';
    world.dataset.modelError = 'true';
  });
} else {
  dismissLoader(true);
}
