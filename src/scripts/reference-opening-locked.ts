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
const coarsePointer = matchMedia('(hover: none) and (pointer: coarse)').matches;
const pointerEffectsEnabled = !coarsePointer;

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

  // Continuous 3D Ashima simplex noise (matches noise-shader.ts) evaluated directly in object
  // space so the frosted-ice marbling has zero UV seams and zero mirror-symmetry folds at any
  // noiseScale (0.1..20.0) across front, back, and angled side walls.
  vec3 mod289v3(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289v4(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289v4(((x * 34.0) + 1.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise3D(vec3 v) {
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
    i = mod289v3(i);
    vec4 p = permute(
      permute(
        permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) +
          i.y + vec4(0.0, i1.y, i2.y, 1.0)
      ) + i.x + vec4(0.0, i1.x, i2.x, 1.0)
    );
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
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
    p0 *= norm.x;
    p1 *= norm.y;
    p2 *= norm.z;
    p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  float random(vec2 coordinate) {
    return fract(sin(dot(coordinate, vec2(12.9898, 78.233))) * 43758.5453);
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

    // Domain-warped organic frosted-ice roughness without repeating tile seams
    // or mirror-symmetry artifacts.
    vec3 objectExtent = max(uObjectBoundsMax - uObjectBoundsMin, vec3(0.0001));
    float isotropicSpan = max(objectExtent.x, objectExtent.y);
    vec3 p = (vObjectPosition - uObjectBoundsMin) / isotropicSpan;
    float t = uTime * 0.08;
    vec3 scaledP = p * (uNoiseScale * 0.56);
    float warpX = snoise3D(scaledP + vec3(3.1, 7.4, t));
    float warpY = snoise3D(scaledP + vec3(19.7, 2.3, t + 4.2));
    float cloud = snoise3D(p * 1.45 + vec3(warpX, warpY, (warpX - warpY) * 0.35) * 1.15 + vec3(0.0, 0.0, t * 0.6)) * 0.5 + 0.5;
    float roughness = smoothstep(0.30, 0.78, cloud) * uRoughness;

    float refractPower = 0.10;
    vec2 refractNormal = viewNormal.xy * (1.0 - viewNormal.z * 0.7);
    vec3 refractedColor = vec3(0.0);

    for (int index = 0; index < 8; index++) {
      float sampleIndex = float(index);
      float slide = 0.005 + random(screenUv + sampleIndex * 0.2) * 0.007;
      vec2 roughnessDirection = vec2(
        random(screenUv + sampleIndex * 0.1) - 0.5,
        random(screenUv + sampleIndex * 0.2) - 0.5
      ) * roughness * 0.30;
      vec2 uvR = roughnessDirection + screenUv - refractNormal * (refractPower + slide * 1.0);
      vec2 uvG = roughnessDirection + screenUv - refractNormal * (refractPower + slide * 2.0);
      vec2 uvB = roughnessDirection + screenUv - refractNormal * (refractPower + slide * 4.0);
      refractedColor += vec3(
        texture2D(uScene, uvR).r,
        texture2D(uScene, uvG).g,
        texture2D(uScene, uvB).b
      ) * 0.9;
    }
    refractedColor /= 8.0;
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
        // The authored project exports are deliberately 16:9, but their 1600x900 and
        // 960x540 dimensions are not powers of two. Asking WebGL to allocate/generate
        // mipmaps for those images produces GL_INVALID_VALUE/GL_INVALID_OPERATION on
        // mobile GPUs and can leave the gallery surface black. Keep the same linear
        // sampling quality while selecting the mipmapped path only when it is valid.
        const image = texture.image as { width?: number; height?: number } | undefined;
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

  const wordTextureWidth = 2048;
  const renderer = new THREE.WebGLRenderer({
    canvas: outputCanvas,
    // The initial transparent buffer reveals a neutral black stage while assets
    // compile; the first rendered scene replaces it without a placeholder-grid flash.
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

  const openingBackground = createReferenceBackgroundSystem(renderer);
  baseScene.add(openingBackground.group);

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
  // Aspect-matched 768x432 8-bit refraction buffer (~331k px) keeps clear-glass LED grid
  // crossbars and ANIK strokes equally sharp horizontally and vertically.
  const backgroundTarget = new THREE.WebGLRenderTarget(768, 432, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  // Refraction deliberately samples beyond the screen edges. The live material wraps those
  // samples back into the chamber; clamping them produces the solid rectangular edge slabs that
  // appeared during pointer motion.
  backgroundTarget.texture.wrapS = THREE.RepeatWrapping;
  backgroundTarget.texture.wrapT = THREE.RepeatWrapping;
  const studioEnvironmentTexturePromise = loadStudioEnvironmentTexture();
  const glassUniforms = {
    uScene: { value: backgroundTarget.texture },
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
  const identityPromise = loadIdentity(glassMaterial);

  const useCompactMedia = innerWidth <= 820;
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
  const galleryGeometryPromise = loadCardScreenGeometry().catch(() => createGalleryGlassGeometry());
  let galleryGeometry: THREE.BufferGeometry | null = null;
  const projectTextureLoader = new THREE.TextureLoader();
  const projectAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);
  const galleryVisuals: GalleryVisual[] = [];
  const galleryVisualsPromise = Promise.allSettled(
    projectSources.map(async (project) => {
      const [texture, cardGeo, envTexture] = await Promise.all([
        loadTexture(projectTextureLoader, project.media),
        galleryGeometryPromise,
        studioEnvironmentTexturePromise,
      ]);
      galleryGeometry = cardGeo;
      texture.anisotropy = projectAnisotropy;
      texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
      texture.needsUpdate = true;
      const textureImage = texture.image as { width?: number; height?: number };
      const textureAspect =
        Math.max(1, textureImage.width ?? 16) / Math.max(1, textureImage.height ?? 9);
      const material = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: texture },
          uEnvironment: { value: envTexture },
          uTextureAspect: { value: textureAspect },
          uOpacity: { value: 0 },
          uHover: { value: 0 },
        },
        vertexShader: galleryVertexShader,
        fragmentShader: galleryFragmentShader,
        transparent: true,
        // Depth-test each 3D beveled card cleanly after clearing depth on compositeTarget
        // so the background identity never punches through foreground project slabs.
        depthTest: true,
        depthWrite: true,
        side: THREE.FrontSide,
      });
      const mesh = new THREE.Mesh(cardGeo, material);
      mesh.visible = false;
      mesh.renderOrder = 30;
      return { mesh, material, route: project.route, texture };
    }),
  ).then((results) => {
    const visuals: GalleryVisual[] = [];
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        visuals.push(result.value);
        return;
      }
      console.error(`Project texture failed to load: ${projectSources[index]?.media ?? 'unknown'}`, result.reason);
    });
    return visuals;
  });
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
  const fluid = pointerEffectsEnabled ? new ReferenceFluid(renderer) : null;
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
    uFluid: { value: fluid?.texture ?? zeroVelocityTexture },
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
    uFluid: { value: fluid?.texture ?? zeroVelocityTexture },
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
      const pointerTiltY = coarsePointer ? 0 : cameraPointerOffset.x * 0.095;
      const pointerTiltX = coarsePointer ? 0 : -cameraPointerOffset.y * 0.065;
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
    const baseMaxDpr = width * height > 2_000_000 ? 1.25 : 1.5;
    const rawDpr = Math.min(baseMaxDpr, devicePixelRatio || 1);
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
      (width <= 820 ? clamp(camera.aspect / 0.74, 0.62, 0.94) : desktopIdentityFit);
    responsiveWordScale = width <= 820 ? clamp(camera.aspect * 1.28, 0.52, 0.64) : 1.5;
    const wordScaleX = width <= 820 ? responsiveWordScale : 1.74;
    const wordScaleY = width <= 820 ? responsiveWordScale : 1.35;
    heroWord.scale.set(wordScaleX, wordScaleY, 1);
    heroWord.updateMatrix();
    refractionWord.scale.set(wordScaleX, wordScaleY, 1);
    refractionWord.updateMatrix();
    galleryGroup.scale.setScalar(width <= 820 ? 0.54 : 0.96);
    galleryGroup.updateMatrix();
    const renderWidth = Math.max(1, outputCanvas.width);
    const renderHeight = Math.max(1, outputCanvas.height);
    sceneTarget.setSize(renderWidth, renderHeight);
    mixedSceneTarget.setSize(renderWidth, renderHeight);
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
    renderer.initRenderTarget(mixedSceneTarget);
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

  const onPointerMove = (event: PointerEvent) => {
    if (!worldInView || coarsePointer) return;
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
  }
  resetButton?.addEventListener('click', resetOrientation);
  rotationGizmo?.addEventListener('pointerdown', beginGizmoDrag);
  rotationGizmo?.addEventListener('pointermove', moveGizmo);
  rotationGizmo?.addEventListener('pointerleave', leaveGizmo);
  rotationGizmo?.addEventListener('keydown', keyGizmo);
  rotationGizmo?.addEventListener('pointerup', releaseGizmo);
  rotationGizmo?.addEventListener('pointercancel', releaseGizmo);
  rotationGizmo?.addEventListener('lostpointercapture', releaseGizmo);

  const render = (time: number) => {
    animationFrame = 0;
    if (disposed || contextLost || document.hidden || !worldInView) return;
    const rawFrameMs = time - lastFrame;
    const deltaSeconds = Math.min(1 / 30, Math.max(1 / 240, rawFrameMs / 1000));
    lastFrame = time;
    if (adaptiveScale > 0.72 && rawFrameMs > 24 && rawFrameMs < 180 && time - lastScaleDropTime > 2500) {
      slowFrameCount += 1;
      if (slowFrameCount >= 24) {
        adaptiveScale = adaptiveScale > 0.86 ? 0.85 : 0.72;
        slowFrameCount = 0;
        lastScaleDropTime = time;
        requestResize();
      }
    } else if (rawFrameMs <= 20) {
      slowFrameCount = 0;
    }
    const elapsed = Math.max(0, (time - revealStart) * 0.001);
    glassUniforms.uTime.value = 70.5 + elapsed;
    compositeUniforms.uBoot.value = startupEnabled && !reducedMotionQuery.matches ? smoothstep(0, 2.2, elapsed) : 1;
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

    // Keep camera mouse parallax live across both the opening hero and Works,
    // fading out smoothly during the Works outro transition.
    const cameraParallaxWeight = coarsePointer ? 0 : 1 - outroProgress;
    const cameraTargetX = pointerNdc.x * 0.62 * cameraParallaxWeight;
    const cameraTargetY = pointerNdc.y * 0.48 * cameraParallaxWeight;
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
        -scrollRotation + (coarsePointer ? 0 : cameraPointerOffset.x * 0.22),
      );
    }
    if (!gizmoDragging && !gizmoAutoFrame) {
      interactionQuaternion.slerp(
        rotationEnabled ? identityQuaternion : deltaQuaternion,
        rotationEnabled
          ? pointerBlend(returnForce, deltaSeconds)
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
    if (worldElement.dataset.frameReady !== 'true' && compositeUniforms.uBoot.value >= 0.25) {
      worldElement.dataset.frameReady = 'true';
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

  resize();
  if (document.fonts?.ready) {
    void document.fonts.ready.then(requestResize).catch(() => undefined);
  }
  if (heroWordMaterial.map) renderer.initTexture(heroWordMaterial.map);
  renderer.initTexture(studioEnvironmentTexture);
  await Promise.all([
    renderer.compileAsync(baseScene, camera),
    renderer.compileAsync(refractionTypographyScene, camera),
    renderer.compileAsync(identityScene, camera),
    renderer.compileAsync(sceneMixerScene, postCamera),
    renderer.compileAsync(postScene, postCamera),
    renderer.compileAsync(fxaaScene, postCamera),
  ]);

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

  worldElement.dataset.modelReady = 'true';
  openingElement.dataset.modelReady = 'true';
  renderReady = true;
  revealStart = performance.now();
  resumeRender();

  void galleryVisualsPromise.then(async (loadedGalleryVisuals) => {
    if (disposed || loadedGalleryVisuals.length !== projectSources.length) {
      loadedGalleryVisuals.forEach((visual) => {
        visual.material.dispose();
        visual.texture.dispose();
      });
      if (!disposed) {
        openingElement.dataset.galleryReady = 'false';
      }
      return;
    }

    openingBackground.setProjectTextures(loadedGalleryVisuals.map((visual) => visual.texture));
    loadedGalleryVisuals.forEach((visual) => {
      galleryGroup.add(visual.mesh);
      galleryVisuals.push(visual);
      galleryMeshes.push(visual.mesh);
      galleryVisualByMesh.set(visual.mesh, visual);
    });
    if (loadedGalleryVisuals.length > 0) curveSection?.setAttribute('data-webgl-gallery', 'true');
    try {
      loadedGalleryVisuals.forEach((visual) => renderer.initTexture(visual.texture));
      await renderer.compileAsync(galleryScene, camera);
      if (disposed) return;
      openingElement.dataset.galleryReady = 'true';
      openingElement.dataset.galleryCount = `${loadedGalleryVisuals.length}/${projectSources.length}`;
    } catch {
      openingElement.dataset.galleryReady = 'false';
    }
  });

  addEventListener('pagehide', onPageHide);
  addEventListener('pageshow', onPageShow);
}

if (section && world && canvas) {
  startReferenceWorld(world, section, canvas).catch((error: unknown) => {
    console.error('Reference world failed to initialize', error);
    section.dataset.modelError = 'true';
    world.dataset.modelError = 'true';
  });
}
