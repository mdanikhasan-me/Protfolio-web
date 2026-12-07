import * as THREE from 'three';
import {
  ANIK_GLYPH_BASELINE,
  ANIK_GLYPH_SCALE,
  ANIK_PATH_A,
  ANIK_PATH_I,
  ANIK_PATH_K,
  ANIK_PATH_N,
} from '../lib/anik-glyphs';
import { noiseFragmentShader, selectHalfFloatRenderTargetType } from './noise-shader';

type PatternIndex = 0 | 1 | 2;

const REFERENCE_NOISE_TIME_OFFSET = 70.5;
const DISPLAY_GAIN = 0.5;

export interface ReferenceBackgroundSystem {
  group: THREE.Group;
  noiseTexture: THREE.Texture;
  setProjectTextures: (textures: readonly THREE.Texture[]) => void;
  setProjectTextureAt: (index: number, total: number, texture: THREE.Texture) => void;
  warmUpQuadtree: (index: number) => void;
  warmUpPattern: (index: 0 | 1 | 2) => Promise<void>;
  setWorksTitle: (texture: THREE.Texture, progress: number) => void;
  setOutro: (progress: number) => void;
  update: (
    elapsed: number,
    fluidTexture: THREE.Texture | null,
    galleryPresence?: number,
    worksProgress?: number,
  ) => void;
  resize: (camera: THREE.PerspectiveCamera, width: number, height: number, pixelRatio: number) => void;
  dispose: () => void;
}

const fullScreenVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const colorPatternFragmentShader = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform sampler2D uNoise;
  uniform float uTime;

  void main() {
    vec4 noise = texture2D(uNoise, vUv);
    vec3 color = vec3(
      smoothstep(0.5, 1.0, noise.r),
      smoothstep(0.2, 1.0, noise.g),
      smoothstep(0.0, 1.0, noise.b)
    );
    color *= vec3(0.60, 0.80, 1.20);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const binaryPatternFragmentShader = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform sampler2D uNoise;

  void main() {
    vec4 noise = texture2D(uNoise, vUv);
    float binary = step(0.5, fract(noise.a * 9.0));
    gl_FragColor = vec4(vec3(binary), 1.0);
  }
`;

const violetPatternFragmentShader = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform sampler2D uNoise;
  uniform float uTime;

  void main() {
    vec4 noise = texture2D(uNoise, vUv);
    vec3 color = vec3(0.3450980392, 0.0980392157, 0.9921568627) * vec3(0.60, 0.60, 1.0);
    color = mix(
      color,
      vec3(0.6980392157, 0.9294117647, 1.0),
      smoothstep(0.5, 0.9, noise.a)
    );
    color = mix(
      color,
      vec3(0.9921568627, 0.3725490196, 0.0470588235),
      smoothstep(0.5, 1.0, noise.g)
    );
    gl_FragColor = vec4(color, 1.0);
  }
`;

const tileVertexShader = /* glsl */ `
  precision highp float;

  attribute vec3 instancePosition;
  attribute vec2 instanceScale;
  attribute vec4 instanceId;
  attribute float instanceDepth;

  varying vec2 vUv;
  varying vec2 vGlobalUv;
  varying vec2 vScreenUv;
  varying float vFrontFace;
  varying float vEmitSide;
  varying float vPatternMix;
  varying float vBlackout;
  varying vec4 vInstanceId;
  varying vec2 vWorksUvCurrent;
  varying vec2 vWorksUvNext;
  varying float vDisplayWorks;
  varying vec2 vTitleScreenUv;
  varying float vMotifAspect;

  uniform vec2 uScale;
  uniform float uPatternMix;
  uniform float uOutro;
  uniform float uTransitionType;
  uniform float uBlackoutRate;
  uniform float uBlackoutSeed;
  uniform float uUvShiftRate;
  uniform float uUvShiftSeed;
  uniform float uUvShiftPower;
  uniform sampler2D uFluid;
  uniform float uWorksScroll;
  uniform float uWorksPage;
  uniform float uProjectCount;

  const float PI = 3.14159265359;

  float random(vec2 value) {
    return fract(sin(dot(value, vec2(12.9898, 78.233))) * 43758.5453);
  }

  mat2 rotate2d(float radians) {
    float sine = sin(radians);
    float cosine = cos(radians);
    return mat2(cosine, sine, -sine, cosine);
  }

  float exponentialOut(float t) {
    return t == 1.0 ? 1.0 : 1.0 - pow(2.0, -10.0 * t);
  }

  void main() {
    vec3 localPosition = position;
    vMotifAspect = mix(1.0, instanceScale.x * uScale.x /
      max(0.0001, instanceScale.y * uScale.y * 1.5), uOutro);
    float inset = 1.0 - 0.003 * pow(2.0, instanceDepth);
    localPosition.xy *= inset;
    localPosition.xy *= instanceScale;
    vec3 texturePosition = localPosition + instancePosition;
    float transition = uPatternMix;

    if (uTransitionType < 0.5) {
      vPatternMix = step(0.5, transition);
    } else if (uTransitionType < 1.5) {
      vPatternMix = step(instanceId.x, transition);
    } else {
      float wave = smoothstep(0.0, 1.0, -(instancePosition.x + 0.5) + transition * 2.0);
      wave = exponentialOut(wave);
      vPatternMix = wave;
      localPosition.xz *= rotate2d(wave * PI * 2.0);
    }

    vec2 globalUv = instancePosition.xy + vec2(0.5) + (uv - 0.5) * instanceScale;
    float uvSeed = floor(uUvShiftSeed * 5.0) / 5.0;
    vec2 uvShift = vec2(
      random(instanceId.xy + uvSeed),
      random(instanceId.xy + uvSeed + 10.0)
    ) - 0.5;
    float shiftGate = step(random(instanceId.xy + uvSeed), uUvShiftRate);
    uvShift *= uUvShiftPower * shiftGate;

    float blackoutSeed = floor(uBlackoutSeed * 5.0) / 5.0;
    vBlackout = step(random(instanceId.xy + blackoutSeed), uBlackoutRate);

    vec2 flatPosition = localPosition.xy + instancePosition.xy;
    vec3 screenFlatPosition = vec3(
      texturePosition.x * uScale.x,
      texturePosition.y * uScale.y,
      texturePosition.z
    );
    vec4 screenView = modelViewMatrix * vec4(screenFlatPosition * 0.5, 1.0);
    vec4 screenClip = projectionMatrix * screenView;
    vec2 projectedScreenUv = screenClip.xy / screenClip.w * 0.5 + 0.5;
    vTitleScreenUv = projectedScreenUv;
    vec2 screenUv = projectedScreenUv + uvShift;
    vec2 worksUvShift = vec2(0.0, random(instanceId.yz) - 0.5);
    float worksPage = uWorksPage;
    vWorksUvCurrent = projectedScreenUv - worksUvShift * worksPage * worksPage;
    vWorksUvCurrent.x -= worksPage * 0.5;
    float nextPage = 1.0 - worksPage;
    vWorksUvNext = projectedScreenUv - worksUvShift * nextPage * nextPage;
    vWorksUvNext.x += nextPage * 0.5;
    float displayWorks = smoothstep(
      0.0,
      0.3,
      -projectedScreenUv.x + (uWorksScroll * uProjectCount) * 1.6
    );
    float worksFadeOut = smoothstep(1.0, 0.9, uWorksScroll);
    vDisplayWorks = displayWorks * worksFadeOut;
    vEmitSide = length(texture2D(uFluid, projectedScreenUv).xy);
    float theta = flatPosition.x * PI;
    float radius = uScale.x * 0.5;
    vec3 curvedPosition = vec3(flatPosition, localPosition.z);
    curvedPosition.x *= 0.0;
    curvedPosition.xz *= rotate2d(PI * 0.5);
    curvedPosition.z -= radius;
    curvedPosition.y *= uScale.y * 1.5;
    curvedPosition.xz *= rotate2d(-theta);
    vec3 flatOutroPosition = vec3(flatPosition.x * uScale.x * 2.0,
      flatPosition.y * uScale.y * 1.5 * 2.0, -radius + localPosition.z);
    curvedPosition = mix(curvedPosition, flatOutroPosition, uOutro);

    vUv = uv;
    vGlobalUv = globalUv;
    vScreenUv = screenUv;
    vFrontFace = abs(normal.z);
    vInstanceId = instanceId;
    vec4 viewPosition = modelViewMatrix * vec4(curvedPosition, 1.0);
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const tileFragmentShader = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec2 vGlobalUv;
  varying vec2 vScreenUv;
  varying float vFrontFace;
  varying float vEmitSide;
  varying float vPatternMix;
  varying float vBlackout;
  varying vec4 vInstanceId;
  varying vec2 vWorksUvCurrent;
  varying vec2 vWorksUvNext;
  varying float vDisplayWorks;
  varying vec2 vTitleScreenUv;
  varying float vMotifAspect;

  uniform float uTime;
  uniform float uSymbolMode;
  uniform sampler2D uPatternCurrent;
  uniform sampler2D uPatternNext;
  uniform sampler2D uWordmark;
  uniform float uDisplayGain;
  uniform float uGallery;
  uniform float uWorksPage;
  uniform sampler2D uProjectCurrent;
  uniform sampler2D uProjectNext;
  uniform float uProjectCurrentAspect;
  uniform float uProjectNextAspect;
  uniform float uProjectTextureReady;
  uniform float uScreenAspectRatio;
  uniform vec2 uScreenResolution;
  uniform sampler2D uWorksTitle;
  uniform float uWorksTitleProgress;

  float random(vec2 value) {
    return fract(sin(dot(value, vec2(12.9898, 78.233))) * 43758.5453);
  }

  vec3 rgbToHsv(vec3 color) {
    vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    vec4 p = mix(vec4(color.bg, K.wz), vec4(color.gb, K.xy), step(color.b, color.g));
    vec4 q = mix(vec4(p.xyw, color.r), vec4(color.r, p.yzx), step(p.x, color.r));
    float d = q.x - min(q.w, q.y);
    float e = 1.0e-10;
    return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
  }

  vec3 hsvToRgb(vec3 color) {
    return (
      (clamp(abs(fract(color.x + vec3(0.0, 2.0, 1.0) / 3.0) * 6.0 - 3.0) - 1.0, 0.0, 1.0) - 1.0) *
        color.y +
      1.0
    ) * color.z;
  }

  vec2 projectCoverUv(vec2 uv, float textureAspect) {
    if (uScreenAspectRatio < textureAspect) {
      uv.x = (uv.x - 0.5) * uScreenAspectRatio / textureAspect + 0.5;
    } else {
      uv.y = (uv.y - 0.5) / (uScreenAspectRatio / textureAspect) + 0.5;
    }
    return uv;
  }

  vec3 sampleBlurredProject(sampler2D tex, vec2 uv) {
    vec2 r = vec2(0.018, 0.024);
    vec3 sum = texture2D(tex, clamp(uv, 0.002, 0.998)).rgb * 0.36;
    sum += texture2D(tex, clamp(uv + vec2(r.x, r.y), 0.002, 0.998)).rgb * 0.16;
    sum += texture2D(tex, clamp(uv + vec2(-r.x, r.y), 0.002, 0.998)).rgb * 0.16;
    sum += texture2D(tex, clamp(uv + vec2(r.x, -r.y), 0.002, 0.998)).rgb * 0.16;
    sum += texture2D(tex, clamp(uv + vec2(-r.x, -r.y), 0.002, 0.998)).rgb * 0.16;
    return sum;
  }

  void main() {
    vec3 currentPattern = texture2D(uPatternCurrent, vScreenUv).rgb;
    vec3 nextPattern = texture2D(uPatternNext, vScreenUv).rgb;
    vec3 displayColor = mix(currentPattern, nextPattern, vPatternMix);
    float titleVisibility = smoothstep(0.1, 0.3, uWorksTitleProgress) *
      (1.0 - smoothstep(0.9, 1.0, uWorksTitleProgress));
    displayColor *= 1.0 - titleVisibility * 0.5;
    displayColor *= 1.0 - vBlackout;

    vec2 currentProjectUv = projectCoverUv(vWorksUvCurrent, uProjectCurrentAspect);
    vec2 nextProjectUv = projectCoverUv(vWorksUvNext, uProjectNextAspect);
    vec3 currentProjectColor = sampleBlurredProject(uProjectCurrent, currentProjectUv);
    vec3 nextProjectColor = sampleBlurredProject(uProjectNext, nextProjectUv);
    float projectFraction = uWorksPage;
    float fragmentScreenX = gl_FragCoord.x / max(1.0, uScreenResolution.x);
    float projectBlend = smoothstep(
      fragmentScreenX - 0.03,
      fragmentScreenX + 0.03,
      projectFraction * 1.06 - 0.03
    );
    vec3 projectColor = mix(currentProjectColor, nextProjectColor, projectBlend);
    // Project textures decode from sRGB into linear space; lift midtones so darker project
    // cards reflect rich colorful light across the curved LED wall.
    projectColor = pow(max(projectColor, vec3(0.0)), vec3(0.68));
    projectColor *= mix(1.0, random(gl_FragCoord.xy / 1000.0), 0.10);
    vec3 projectHsv = rgbToHsv(projectColor);
    projectColor = hsvToRgb(vec3(projectHsv.x, clamp(projectHsv.y * 1.85, 0.0, 1.0), projectHsv.z));
    // Subtle dark metallic ambient base so halftone LED dots read crisply even around dark cards.
    projectColor = max(projectColor, vec3(0.055, 0.060, 0.072));
    displayColor = mix(
      displayColor,
      projectColor,
      vDisplayWorks * uProjectTextureReady
    );

    // The reference wall uses one 1204x250 identity atlas for both its isolated first glyph and
    // its full wordmark states. Keep that exact atlas aspect while drawing ANIK into it below.
    const float WORDMARK_ASPECT = 1204.0 / 250.0;
    vec2 logoUv = vGlobalUv;
    float logo = 0.0;
    if (uSymbolMode < 0.5) {
      logoUv -= 0.5;
      logoUv.y *= WORDMARK_ASPECT;
      logoUv += 0.5;
      vec2 tileUv = logoUv * 2.0;
      tileUv.x += sin(floor(tileUv.y) * 3.0 + uTime) * 0.1;
      logoUv = fract(tileUv) * 1.3;
      logo = texture2D(uWordmark, logoUv).a;
    } else if (uSymbolMode < 1.5) {
      logoUv -= 0.5;
      logoUv.y *= WORDMARK_ASPECT;
      logoUv *= 1.1;
      logoUv += 0.5;
      vec2 tileUv = logoUv;
      tileUv.x += uTime * 0.05 * sign(floor(tileUv.y));
      logoUv = fract(tileUv);
      if (abs(floor(tileUv.y)) < 0.5) logoUv = vec2(0.0);
      logo = texture2D(uWordmark, logoUv).a;
    } else {
      logoUv = vUv;
      logoUv -= 0.5;
      logoUv.x *= vMotifAspect / WORDMARK_ASPECT;
      logoUv += 0.5;
      logoUv.y -= uTime * 0.5 * vInstanceId.x;
      logoUv.y = fract(logoUv.y);
      logoUv -= 0.5;
      logoUv *= 1.3 + vInstanceId.z * 5.0;
      logoUv += 0.5;
      logoUv.x -= 0.38;
      if (
        logoUv.x > 0.23 || logoUv.x < 0.0 ||
        logoUv.y > 1.0 || logoUv.y < 0.0 ||
        vInstanceId.y < 0.0
      ) {
        logoUv = vec2(0.0);
      }
      logo = texture2D(uWordmark, logoUv).a;
    }
    float logoBounds =
      step(0.0, logoUv.x) * step(logoUv.x, 1.0) *
      step(0.0, logoUv.y) * step(logoUv.y, 1.0);
    float logoWeight = step(0.50, logo) * logoBounds;
    // Identity typography belongs only to the opening. Project cards and their color field take
    // over in Works; retaining repeated glyphs there made the rail look like a second homepage.
    logoWeight *= (1.0 - uGallery) * (1.0 - titleVisibility);
    // Apply 0.20 identity gain AFTER panel blackout so faint glyphs stay
    // legible inside blacked-out quadtree tiles.
    float logoGain = 0.20;
    float galleryLogoScale = mix(1.0, 0.30, uGallery);
    displayColor += vec3(logoWeight * logoGain * galleryLogoScale);

    displayColor *= smoothstep(1.9, 0.1, length(vUv - 0.5));
    // Project the title into the actual curved, segmented wall so its pattern,
    // LED texture and perspective remain visible through the lettering.
    // Pattern UV jitter belongs to the animated tiles. Applying it to typography
    // sheared individual letters whenever the stochastic pattern state changed.
    vec2 titleUv = (vTitleScreenUv - 0.5) * max(1.0, 1.6 / uScreenAspectRatio);
    titleUv.x *= uScreenAspectRatio;
    float tilt = 0.15;
    titleUv = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * titleUv;
    titleUv *= vec2(1.2, 4.5);
    titleUv.x += 0.18 - uWorksTitleProgress * 0.3;
    titleUv += 0.5;
    float titleBounds = step(0.0, titleUv.x) * step(titleUv.x, 1.0) *
      step(0.0, titleUv.y) * step(titleUv.y, 1.0);
    float titleInk = texture2D(uWorksTitle, titleUv).a * titleBounds * titleVisibility;

    vec2 dotUv = fract(vGlobalUv * 1800.0 * vec2(1.0) * 0.23) - 0.5;
    float dotMask = smoothstep(0.50, 0.18, length(dotUv));
    displayColor *= mix(dotMask, 1.0, mix(0.58, 0.34, uGallery)) * 0.92;

    float chamberFade = smoothstep(0.58, 0.04, length(vGlobalUv - 0.5));
    displayColor *= chamberFade;

    // Mouse fluid lighting reflection across both the LED wall faces and 3D tile bevel sides.
    float fluidGlow = min(vEmitSide * 0.95, 1.35);
    displayColor += (displayColor * 0.75 + vec3(0.09, 0.12, 0.18)) * fluidGlow * (0.45 + 0.55 * vDisplayWorks);

    vec3 sideColor = vec3(0.035, 0.040, 0.048) * uGallery + vec3(vEmitSide * 1.35 * (1.0 + vDisplayWorks));
    vec3 color = mix(sideColor, displayColor, vFrontFace);
    color *= mix(uDisplayGain, 0.86, uGallery);
    color += vec3(titleInk * mix(dotMask, 1.0, 0.52) * chamberFade * vFrontFace * 0.42);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const gridVertexShader = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform vec2 uScale;
  uniform float uOutro;

  const float PI = 3.14159265359;

  void main() {
    vec2 flatPosition = position.xy;
    float theta = flatPosition.x * PI;
    float radius = uScale.x * 0.5;
    vec3 curvedPosition = vec3(
      sin(theta) * radius,
      flatPosition.y * uScale.y * 1.5,
      -cos(theta) * radius
    );
    curvedPosition = mix(curvedPosition, vec3(flatPosition.x * uScale.x * 2.0,
      flatPosition.y * uScale.y * 1.5 * 2.0, -radius), uOutro);
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(curvedPosition, 1.0);
  }
`;

const gridFragmentShader = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform sampler2D uFluid;

  void main() {
    vec2 coordinate = vUv * 64.0;
    float vertical = smoothstep(0.46, 0.5, abs(fract(coordinate.x) - 0.5));
    float horizontal = smoothstep(0.46, 0.5, abs(fract(coordinate.y) - 0.5));
    float line = max(vertical, horizontal);
    vec4 fluid = texture2D(uFluid, vUv);
    vec3 color = vec3(1.0);
    color.xy -= fluid.xy * 0.005;
    gl_FragColor = vec4(color, line * 0.10);
  }
`;

const crossVertexShader = /* glsl */ `
  precision highp float;

  attribute vec2 instancePosition;
  varying vec2 vUv;
  uniform vec2 uScale;
  uniform float uOutro;

  const float PI = 3.14159265359;

  mat2 rotate2d(float radians) {
    float sine = sin(radians);
    float cosine = cos(radians);
    return mat2(cosine, sine, -sine, cosine);
  }

  void main() {
    float theta = instancePosition.x * PI;
    float radius = uScale.x * 0.5;
    vec3 anchorPosition = vec3(
      sin(theta) * radius,
      instancePosition.y * uScale.y * 1.5,
      -cos(theta) * radius
    );
    vec3 curvedPosition = position * 0.15;
    curvedPosition.xz *= rotate2d(-theta);
    curvedPosition += anchorPosition;
    vec3 flatOutroPosition = position * 0.15 + vec3(instancePosition.x * uScale.x * 2.0,
      instancePosition.y * uScale.y * 1.5 * 2.0, -radius);
    curvedPosition = mix(curvedPosition, flatOutroPosition, uOutro);
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(curvedPosition, 1.0);
  }
`;

const crossFragmentShader = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  void main() {
    vec2 centered = vUv - 0.5;
    float width = 0.08;
    float cross = smoothstep(width, 0.01, abs(centered.x));
    cross = max(cross, smoothstep(width, width * 0.1, abs(centered.y)));
    gl_FragColor = vec4(vec3(1.0), cross * 0.30);
  }
`;

function createSeededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function createQuadtreeGeometry(seed: number, densityOffset = 0) {
  const random = createSeededRandom(seed);
  // Chamber bends cylindrically only along X (vertical edges are straight): 3x1x1 keeps identical
  // curvature while cutting tile mesh geometry from 80 tris/tile to 28 tris/tile (-65% vertices).
  const source = new THREE.BoxGeometry(1, 1, 0.005, 3, 1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', source.getAttribute('position').clone());
  geometry.setAttribute('uv', source.getAttribute('uv').clone());
  geometry.setAttribute('normal', source.getAttribute('normal').clone());
  if (source.index) geometry.setIndex(source.index.clone());

  const positions: number[] = [];
  const scales: number[] = [];
  const ids: number[] = [];
  const depths: number[] = [];

  const subdivide = (centerX: number, centerY: number, depth: number) => {
    const size = 1 / 2 ** depth;
    const terminal =
      (depth > 2 + densityOffset && random() < 0.5) || depth > 3 + densityOffset;
    if (terminal) {
      positions.push(centerX, centerY, 0);
      scales.push(size, size);
      ids.push(random(), random(), random(), random());
      depths.push(depth);
      return;
    }

    // Keep the reference's authored recursion order. The stochastic subdivision decision is
    // consumed between children, so transposing row and column also changes every later tile.
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < 2; column += 1) {
        const x = centerX + (row * 2 - 1) * size * 0.25;
        const y = centerY + (column * 2 - 1) * size * 0.25;
        subdivide(x, y, depth + 1);
      }
    }
  };

  subdivide(0, 0, 0);
  geometry.setAttribute(
    'instancePosition',
    new THREE.InstancedBufferAttribute(new Float32Array(positions), 3),
  );
  geometry.setAttribute(
    'instanceScale',
    new THREE.InstancedBufferAttribute(new Float32Array(scales), 2),
  );
  geometry.setAttribute(
    'instanceId',
    new THREE.InstancedBufferAttribute(new Float32Array(ids), 4),
  );
  geometry.setAttribute(
    'instanceDepth',
    new THREE.InstancedBufferAttribute(new Float32Array(depths), 1),
  );
  geometry.instanceCount = positions.length / 3;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -5), 24);
  source.dispose();
  return geometry;
}

function createCrossGeometry() {
  const source = new THREE.PlaneGeometry(1, 1, 1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', source.getAttribute('position').clone());
  geometry.setAttribute('uv', source.getAttribute('uv').clone());
  if (source.index) geometry.setIndex(source.index.clone());

  const positions: number[] = [];
  for (let row = 0; row <= 8; row += 1) {
    for (let column = 0; column <= 8; column += 1) {
      positions.push(column / 8 - 0.5, row / 8 - 0.5);
    }
  }
  geometry.setAttribute(
    'instancePosition',
    new THREE.InstancedBufferAttribute(new Float32Array(positions), 2),
  );
  geometry.instanceCount = positions.length / 2;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -5), 24);
  source.dispose();
  return geometry;
}

function createIdentityTextures() {
  const createTexture = (canvas: HTMLCanvasElement) => {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.NoColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  };

  const aPath = new Path2D(ANIK_PATH_A);
  const wordCanvas = document.createElement('canvas');
  wordCanvas.width = 2048;
  wordCanvas.height = 425;
  const wordContext = wordCanvas.getContext('2d');
  if (!wordContext) throw new Error('Unable to create authored ANIK texture');
  wordContext.fillStyle = '#ffffff';
  const sourceWidth = (1204 / 250) * 209;
  const sourceHeight = 209;
  const wordScale = Math.min(
    (wordCanvas.width * 0.98) / sourceWidth,
    (wordCanvas.height * 0.98) / sourceHeight,
  );
  wordContext.save();
  wordContext.translate(
    (wordCanvas.width - sourceWidth * wordScale) * 0.5,
    (wordCanvas.height - sourceHeight * wordScale) * 0.5,
  );
  wordContext.scale(wordScale, wordScale);
  wordContext.fill(aPath, 'evenodd');
  const glyphs = [
    { x: 311.66, path: ANIK_PATH_N },
    { x: 621.77, path: ANIK_PATH_I },
    { x: 766.76, path: ANIK_PATH_K },
  ] as const;
  glyphs.forEach((glyph) => {
    wordContext.save();
    wordContext.translate(glyph.x, ANIK_GLYPH_BASELINE);
    wordContext.scale(ANIK_GLYPH_SCALE, -ANIK_GLYPH_SCALE);
    wordContext.fill(new Path2D(glyph.path));
    wordContext.restore();
  });
  wordContext.restore();

  return createTexture(wordCanvas);
}

function createBlackTexture() {
  const texture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createPatternTarget(
  width = 512,
  height = 288,
  type: THREE.TextureDataType = THREE.UnsignedByteType,
) {
  const target = new THREE.WebGLRenderTarget(width, height, {
    type,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  target.texture.wrapS = THREE.RepeatWrapping;
  target.texture.wrapT = THREE.RepeatWrapping;
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.generateMipmaps = false;
  return target;
}

export function createReferenceBackgroundSystem(
  renderer: THREE.WebGLRenderer,
  noiseTimeOffset = REFERENCE_NOISE_TIME_OFFSET,
  halfRateNoise = false,
): ReferenceBackgroundSystem {
  const group = new THREE.Group();
  group.name = 'desktop-opening-background';

  const blackTexture = createBlackTexture();
  const wordmarkTexture = createIdentityTextures();
  wordmarkTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // HalfFloat (16-bit) cuts TBDR mobile memory bandwidth in half vs 32-bit Float without banding.
  const noiseTarget = createPatternTarget(64, 64, selectHalfFloatRenderTargetType(renderer));
  const patternTargets = [
    createPatternTarget(),
    createPatternTarget(),
    createPatternTarget(),
  ] as const;

  const proceduralScene = new THREE.Scene();
  const proceduralCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const proceduralGeometry = new THREE.PlaneGeometry(2, 2);
  proceduralGeometry.deleteAttribute('normal');
  const noiseUniforms = {
    uTime: { value: 0 },
    uScreenAspectRatio: { value: 16 / 9 },
  };
  const noiseMaterial = new THREE.ShaderMaterial({
    uniforms: noiseUniforms,
    vertexShader: fullScreenVertexShader,
    fragmentShader: noiseFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const colorPatternUniforms = {
    uNoise: { value: noiseTarget.texture },
    uTime: { value: 0 },
  };
  const binaryPatternUniforms = {
    uNoise: { value: noiseTarget.texture },
  };
  const violetPatternUniforms = {
    uNoise: { value: noiseTarget.texture },
    uTime: { value: 0 },
  };
  const patternMaterials = [
    new THREE.ShaderMaterial({
      uniforms: colorPatternUniforms,
      vertexShader: fullScreenVertexShader,
      fragmentShader: colorPatternFragmentShader,
      depthTest: false,
      depthWrite: false,
    }),
    new THREE.ShaderMaterial({
      uniforms: binaryPatternUniforms,
      vertexShader: fullScreenVertexShader,
      fragmentShader: binaryPatternFragmentShader,
      depthTest: false,
      depthWrite: false,
    }),
    new THREE.ShaderMaterial({
      uniforms: violetPatternUniforms,
      vertexShader: fullScreenVertexShader,
      fragmentShader: violetPatternFragmentShader,
      depthTest: false,
      depthWrite: false,
    }),
  ] as const;
  const proceduralMesh = new THREE.Mesh(proceduralGeometry, noiseMaterial);
  proceduralMesh.frustumCulled = false;
  proceduralScene.add(proceduralMesh);

  const scaleUniform = { value: new THREE.Vector2(13, 13) };
  const outroUniform = { value: 0 };
  const tileUniforms = {
    uTime: { value: 0 },
    uScale: scaleUniform,
    uOutro: outroUniform,
    uPatternCurrent: { value: patternTargets[0].texture },
    uPatternNext: { value: patternTargets[0].texture },
    uPatternMix: { value: 1 },
    uTransitionType: { value: 0 },
    uSymbolMode: { value: 2 },
    uBlackoutRate: { value: 0 },
    uBlackoutSeed: { value: 0 },
    uUvShiftRate: { value: 0 },
    uUvShiftSeed: { value: 0 },
    uUvShiftPower: { value: 0 },
    uWordmark: { value: wordmarkTexture },
    uFluid: { value: blackTexture as THREE.Texture },
    uDisplayGain: { value: DISPLAY_GAIN },
    uGallery: { value: 0 },
    uWorksPage: { value: 0 },
    uProjectCurrent: { value: blackTexture as THREE.Texture },
    uProjectNext: { value: blackTexture as THREE.Texture },
    uProjectCurrentAspect: { value: 16 / 9 },
    uProjectNextAspect: { value: 16 / 9 },
    uProjectTextureReady: { value: 0 },
    uWorksScroll: { value: 0 },
    uProjectCount: { value: 4 },
    uScreenAspectRatio: { value: 16 / 9 },
    uScreenResolution: { value: new THREE.Vector2(1, 1) },
    uWorksTitle: { value: blackTexture as THREE.Texture },
    uWorksTitleProgress: { value: 0 },
  };
  const tileMaterial = new THREE.ShaderMaterial({
    uniforms: tileUniforms,
    vertexShader: tileVertexShader,
    fragmentShader: tileFragmentShader,
    side: THREE.FrontSide,
    depthTest: true,
    depthWrite: true,
  });
  const quadtreeSeeds = [0x1a2b3c4d, 0x2b3c4d5e, 0x3c4d5e6f, 0x4d5e6f70] as const;
  // Build only the initial quadtree layout at boot (-75% startup geometry CPU);
  // remaining 3 layouts build lazily one per idle frame.
  const quadtreeGeometries: Array<THREE.InstancedBufferGeometry | null> = [
    createQuadtreeGeometry(quadtreeSeeds[0]),
    null,
    null,
    null,
  ];
  const ensureQuadtree = (index: number): THREE.InstancedBufferGeometry => {
    const safeIndex = Math.max(0, Math.min(quadtreeSeeds.length - 1, index));
    let existing = quadtreeGeometries[safeIndex];
    if (!existing) {
      existing = createQuadtreeGeometry(quadtreeSeeds[safeIndex]!);
      quadtreeGeometries[safeIndex] = existing;
    }
    return existing;
  };
  const tileMesh = new THREE.Mesh(quadtreeGeometries[0]!, tileMaterial);
  tileMesh.name = 'quadtree-display';
  tileMesh.frustumCulled = false;
  tileMesh.renderOrder = 0;
  group.add(tileMesh);

  // Cylinder only curves horizontally along X: 48x1 = 96 tris vs 64x64 = 8,192 tris (-98.8%).
  const gridGeometry = new THREE.PlaneGeometry(1, 1, 48, 1);
  const gridMaterial = new THREE.ShaderMaterial({
    uniforms: { uScale: scaleUniform, uFluid: tileUniforms.uFluid, uOutro: outroUniform },
    vertexShader: gridVertexShader,
    fragmentShader: gridFragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const gridMesh = new THREE.Mesh(gridGeometry, gridMaterial);
  gridMesh.name = 'curved-display-grid';
  gridMesh.frustumCulled = false;
  gridMesh.renderOrder = 1;
  group.add(gridMesh);

  const crossGeometry = createCrossGeometry();
  const crossMaterial = new THREE.ShaderMaterial({
    uniforms: { uScale: scaleUniform, uOutro: outroUniform },
    vertexShader: crossVertexShader,
    fragmentShader: crossFragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const crossMesh = new THREE.Mesh(crossGeometry, crossMaterial);
  crossMesh.name = 'curved-display-crosses';
  crossMesh.frustumCulled = false;
  crossMesh.renderOrder = 2;
  group.add(crossMesh);

  let projectColorTextures: Array<THREE.CanvasTexture | null> = [];
  let activeProjectTextureIndex = -1;

  const setProjectTexturePair = (progress: number) => {
    const readyCount = projectColorTextures.length;
    if (readyCount === 0) return;
    const maximumIndex = readyCount - 1;
    const pageIndex = Math.max(0, Math.floor(progress));
    const currentIndex = Math.min(maximumIndex, Math.max(0, pageIndex - 1));
    const nextIndex = Math.min(maximumIndex, pageIndex);
    const currentTexture = projectColorTextures[currentIndex] ?? projectColorTextures.find(Boolean);
    const nextTexture = projectColorTextures[nextIndex] ?? currentTexture;
    if (!currentTexture || !nextTexture) return;
    const pairKey = currentIndex * readyCount + nextIndex;
    if (pairKey === activeProjectTextureIndex) return;
    tileUniforms.uProjectCurrent.value = currentTexture;
    tileUniforms.uProjectNext.value = nextTexture;
    tileUniforms.uProjectCurrentAspect.value = currentTexture.userData.projectAspect as number;
    tileUniforms.uProjectNextAspect.value = nextTexture.userData.projectAspect as number;
    activeProjectTextureIndex = pairKey;
  };

  const deriveProjectColorTexture = (sourceTexture: THREE.Texture): THREE.CanvasTexture => {
    const sourceImage = sourceTexture.image as CanvasImageSource & {
      width?: number;
      height?: number;
    };
    const sourceWidth = Math.max(1, sourceImage.width ?? 16);
    const sourceHeight = Math.max(1, sourceImage.height ?? 9);
    const sourceAspect = sourceWidth / sourceHeight;
    const canvas = document.createElement('canvas');
    // 256x256 cuts getImageData CPU readback 4x while staying identical behind the 5-tap blur + LED dots.
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Unable to derive project color field');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(sourceImage, 0, 0, canvas.width, canvas.height);
    const field = context.getImageData(0, 0, canvas.width, canvas.height);
    const valueHistogram = new Uint32Array(256);
    let totalValue = 0;
    const data = field.data;
    for (let offset = 0; offset < data.length; offset += 4) {
      const value = Math.max(data[offset]!, data[offset + 1]!, data[offset + 2]!);
      valueHistogram[value] = valueHistogram[value]! + 1;
      totalValue += value;
    }
    const pixelCount = canvas.width * canvas.height;
    const meanValue = totalValue / (255 * pixelCount);
    let exposure = 1;
    if (meanValue > 0 && meanValue < 0.5) {
      let lower = 1;
      let upper = 6;
      for (let iteration = 0; iteration < 10; iteration += 1) {
        exposure = (lower + upper) * 0.5;
        let exposedValue = 0;
        for (let value = 1; value < valueHistogram.length; value += 1) {
          const normalized = value / 255;
          exposedValue += (valueHistogram[value]! * normalized) / (normalized + (1 - normalized) / exposure);
        }
        if (exposedValue / pixelCount < 0.5) lower = exposure;
        else upper = exposure;
      }
    }
    if (exposure > 1) {
      const invExp = 1 / exposure;
      for (let offset = 0; offset < data.length; offset += 4) {
        const value = Math.max(data[offset]!, data[offset + 1]!, data[offset + 2]!) / 255;
        const gain = 1 / (value + (1 - value) * invExp);
        data[offset] = data[offset]! * gain;
        data[offset + 1] = data[offset + 1]! * gain;
        data[offset + 2] = data[offset + 2]! * gain;
      }
      context.putImageData(field, 0, 0);
    }
    const colorTexture = new THREE.CanvasTexture(canvas);
    colorTexture.colorSpace = THREE.NoColorSpace;
    colorTexture.minFilter = THREE.LinearFilter;
    colorTexture.magFilter = THREE.LinearFilter;
    colorTexture.generateMipmaps = false;
    colorTexture.userData.projectAspect = sourceAspect;
    colorTexture.needsUpdate = true;
    return colorTexture;
  };

  const setProjectTextureAt = (index: number, total: number, sourceTexture: THREE.Texture) => {
    if (projectColorTextures.length !== total) {
      projectColorTextures.forEach((t) => t?.dispose());
      projectColorTextures = Array.from({ length: total }, () => null);
    }
    projectColorTextures[index]?.dispose();
    const derived = deriveProjectColorTexture(sourceTexture);
    renderer.initTexture(derived);
    projectColorTextures[index] = derived;
    activeProjectTextureIndex = -1;
    tileUniforms.uProjectCount.value = Math.max(1, total);
    tileUniforms.uProjectTextureReady.value = 1;
    setProjectTexturePair(renderedProjectProgress);
  };

  const setProjectTextures = (textures: readonly THREE.Texture[]) => {
    projectColorTextures.forEach((texture) => texture?.dispose());
    projectColorTextures = textures.map((sourceTexture) => deriveProjectColorTexture(sourceTexture));
    activeProjectTextureIndex = -1;
    tileUniforms.uProjectCount.value = Math.max(1, projectColorTextures.length);
    tileUniforms.uProjectTextureReady.value = projectColorTextures.length > 0 ? 1 : 0;
    setProjectTexturePair(0);
  };

  const warmUpPattern = async (index: PatternIndex) => {
    const previousMat = proceduralMesh.material;
    proceduralMesh.material = patternMaterials[index];
    await renderer.compileAsync(proceduralScene, proceduralCamera);
    proceduralMesh.material = previousMat;
  };

  let layoutIndex = 0;
  let currentPattern: PatternIndex = 0;
  let nextPattern: PatternIndex = 0;
  let transitionStart = 0;
  let transitionDuration = 0;
  // Seeded, balanced pattern order: greet on cool sapphire/emerald (0), then move through
  // indigo-violet/cyan/coral (2) and monochrome contour bands (1) without repeating back-to-back.
  const patternCycle: readonly PatternIndex[] = [2, 1, 2, 0, 2, 1, 0, 2, 1, 2];
  let patternCycleCursor = 0;
  const patternRandom = createSeededRandom(0x50414e4c);
  const symbolRandom = createSeededRandom(0x4e414d45);
  const panelRandom = createSeededRandom(0x4c454453);
  let nextLiveSymbolTime = 2.0;
  let nextLivePatternTime = 4.6;
  let nextLiveLayoutTime = 4.0;
  let liveBlackout = 0;
  let blackoutStart = 0;
  let blackoutFrom = 0;
  let blackoutTo = 0;
  let nextLiveUvTime = 1.6;
  let uvStart = 0;
  let uvPowerFrom = 0;
  let uvPowerTo = 0;
  let uvHashFrom = 0;
  let uvHashTo = 0;
  let previousProjectElapsed = 0;
  let renderedProjectProgress = 0;

  const beginPatternChange = (
    elapsed: number,
    pattern: PatternIndex,
    transition: number,
    duration: number,
  ) => {
    currentPattern = nextPattern;
    nextPattern = pattern;
    tileUniforms.uPatternCurrent.value = patternTargets[currentPattern].texture;
    tileUniforms.uPatternNext.value = patternTargets[nextPattern].texture;
    tileUniforms.uPatternMix.value = duration === 0 ? 1 : 0;
    tileUniforms.uTransitionType.value = transition;
    tileUniforms.uDisplayGain.value = DISPLAY_GAIN;
    if (pattern === 0) {
      liveBlackout = 0;
      tileUniforms.uBlackoutRate.value = 0;
      tileUniforms.uUvShiftRate.value = 0;
    } else {
      // Seed stochastic panel blackout and UV shift immediately on entry so pattern 1 & 2
      // never flash a flat un-blacked grid before the next 1s timer tick.
      liveBlackout = 0.16 + panelRandom() * 0.30;
      blackoutFrom = tileUniforms.uBlackoutSeed.value;
      blackoutTo = panelRandom();
      blackoutStart = elapsed;
      tileUniforms.uBlackoutRate.value = liveBlackout;
      tileUniforms.uUvShiftRate.value = 0.5;
      uvPowerFrom = tileUniforms.uUvShiftPower.value;
      uvPowerTo = 0.15 + panelRandom() * 0.55;
      uvHashFrom = tileUniforms.uUvShiftSeed.value;
      uvHashTo = panelRandom();
      uvStart = elapsed;
    }
    transitionStart = elapsed;
    transitionDuration = duration;
  };

  let noiseFrameTick = 0;
  const renderNoiseTarget = (elapsed: number) => {
    noiseFrameTick += 1;
    if (halfRateNoise && noiseFrameTick > 1 && (noiseFrameTick & 1) === 0) return;
    const proceduralElapsed = elapsed + noiseTimeOffset;
    const previousTarget = renderer.getRenderTarget();
    noiseUniforms.uTime.value = proceduralElapsed;
    proceduralMesh.material = noiseMaterial;
    renderer.setRenderTarget(noiseTarget);
    renderer.render(proceduralScene, proceduralCamera);
    renderer.setRenderTarget(previousTarget);
  };

  const renderPatternTargets = (elapsed: number) => {
    const proceduralElapsed = elapsed + noiseTimeOffset;
    const previousTarget = renderer.getRenderTarget();
    colorPatternUniforms.uTime.value = proceduralElapsed;
    violetPatternUniforms.uTime.value = proceduralElapsed;

    const renderPattern = (index: PatternIndex) => {
      proceduralMesh.material = patternMaterials[index];
      renderer.setRenderTarget(patternTargets[index]);
      renderer.render(proceduralScene, proceduralCamera);
    };
    renderPattern(nextPattern);
    if (currentPattern !== nextPattern && tileUniforms.uPatternMix.value < 1) {
      renderPattern(currentPattern);
    }
    renderer.setRenderTarget(previousTarget);
  };

  const update = (
    elapsed: number,
    fluidTexture: THREE.Texture | null,
    galleryPresence = 0,
    worksProgress = 0,
  ) => {
    tileUniforms.uTime.value = elapsed + noiseTimeOffset;
    tileUniforms.uFluid.value = fluidTexture ?? blackTexture;
    tileUniforms.uGallery.value = THREE.MathUtils.clamp(galleryPresence, 0, 1);

    const projectDelta =
      elapsed >= previousProjectElapsed
        ? THREE.MathUtils.clamp(elapsed - previousProjectElapsed, 0, 1 / 30)
        : 0;
    previousProjectElapsed = elapsed;
    const projectTarget =
      THREE.MathUtils.clamp(worksProgress, 0, 1) * (projectColorTextures.length + 1);
    renderedProjectProgress +=
      (projectTarget - renderedProjectProgress) * Math.min(1, projectDelta * 7);
    tileUniforms.uWorksScroll.value = THREE.MathUtils.clamp(worksProgress, 0, 1);
    tileUniforms.uWorksPage.value = THREE.MathUtils.euclideanModulo(renderedProjectProgress, 1);
    setProjectTexturePair(renderedProjectProgress);

    const opening = window.scrollY < window.innerHeight * 0.95;
    if (elapsed >= nextLivePatternTime) {
      const pattern = patternCycle[patternCycleCursor % patternCycle.length]!;
      patternCycleCursor += 1;
      // Live playback uses crisp hard cuts (0) and 0.3s staggered tile pops (1),
      // excluding the 360° spinning tile flip rejected by the owner.
      const transition = opening ? (patternRandom() < 0.55 ? 0 : 1) : 0;
      const duration = transition === 1 ? 0.3 : 0;
      beginPatternChange(elapsed, pattern, transition, duration);
      const holdSeconds =
        pattern === 2
          ? 3.4 + patternRandom() * 1.4
          : pattern === 0
            ? 3.0 + patternRandom() * 1.2
            : 2.4 + patternRandom() * 1.1;
      nextLivePatternTime = elapsed + duration + holdSeconds;
    }

    if (transitionDuration > 0) {
      tileUniforms.uPatternMix.value = THREE.MathUtils.clamp(
        (elapsed - transitionStart) / transitionDuration,
        0,
        1,
      );
    }

    if (elapsed >= nextLiveLayoutTime) {
      if (opening && tileUniforms.uPatternMix.value >= 1) {
        layoutIndex = Math.floor(patternRandom() * quadtreeSeeds.length);
        tileMesh.geometry = ensureQuadtree(layoutIndex);
      }
      nextLiveLayoutTime = elapsed + 4;
    }

    if (elapsed >= nextLiveSymbolTime) {
      tileUniforms.uSymbolMode.value = Math.floor(symbolRandom() * 3);
      nextLiveSymbolTime = elapsed + 1.4;
      liveBlackout = nextPattern === 0 ? 0 : 0.1 + panelRandom() * 0.4;
      blackoutFrom = tileUniforms.uBlackoutSeed.value;
      blackoutTo = panelRandom();
      blackoutStart = elapsed;
    }

    const stochasticPattern = nextPattern === 0 ? 0 : 1;
    if (elapsed >= nextLiveUvTime) {
      uvPowerFrom = tileUniforms.uUvShiftPower.value;
      uvHashFrom = tileUniforms.uUvShiftSeed.value;
      uvPowerTo = panelRandom();
      uvHashTo = panelRandom();
      uvStart = elapsed;
      tileUniforms.uUvShiftRate.value = 0.5 * stochasticPattern;
      nextLiveUvTime =
        elapsed +
        (stochasticPattern ? 0.4 + panelRandom() * 3.8 : 0.2 + panelRandom() * 0.5);
    }
    tileUniforms.uBlackoutRate.value = stochasticPattern ? liveBlackout : 0;
    tileUniforms.uBlackoutSeed.value = THREE.MathUtils.lerp(
      blackoutFrom,
      blackoutTo,
      THREE.MathUtils.clamp((elapsed - blackoutStart) / 0.3, 0, 1),
    );
    const powerProgress = THREE.MathUtils.clamp((elapsed - uvStart) / 0.8, 0, 1);
    tileUniforms.uUvShiftPower.value = THREE.MathUtils.lerp(
      uvPowerFrom,
      uvPowerTo,
      1 - Math.pow(1 - powerProgress, 3),
    );
    tileUniforms.uUvShiftSeed.value = THREE.MathUtils.lerp(
      uvHashFrom,
      uvHashTo,
      THREE.MathUtils.clamp((elapsed - uvStart) / 0.3, 0, 1),
    );

    renderNoiseTarget(elapsed);
    renderPatternTargets(elapsed);
  };

  const resize = (
    _camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    pixelRatio: number,
  ) => {
    const safeWidth = Math.max(1, width);
    const safeHeight = Math.max(1, height);
    const aspect = safeWidth / safeHeight;
    const baseDistance = 10;
    const baseFov = 35 + 18 / Math.max(aspect, 0.45);
    const frustumHeight = 2 * baseDistance * Math.tan(THREE.MathUtils.degToRad(baseFov) * 0.5);
    const frustumWidth = frustumHeight * aspect;
    const scale = Math.max(frustumWidth, frustumHeight);
    scaleUniform.value.set(scale, scale);

    noiseUniforms.uScreenAspectRatio.value = aspect;
    tileUniforms.uScreenAspectRatio.value = aspect;
    tileUniforms.uScreenResolution.value.set(
      Math.max(1, Math.round(safeWidth * pixelRatio)),
      Math.max(1, Math.round(safeHeight * pixelRatio)),
    );
    const colorWidth = Math.max(1, Math.round(safeWidth * pixelRatio * 0.15));
    const colorHeight = Math.max(1, Math.round(safeHeight * pixelRatio * 0.15));
    const displayWidth = Math.max(1, Math.round(safeWidth * pixelRatio * 0.4));
    const displayHeight = Math.max(1, Math.round(safeHeight * pixelRatio * 0.4));
    patternTargets[0].setSize(colorWidth, colorHeight);
    patternTargets[1].setSize(displayWidth, displayHeight);
    patternTargets[2].setSize(displayWidth, displayHeight);
  };

  const dispose = () => {
    group.remove(tileMesh, gridMesh, crossMesh);
    quadtreeGeometries.forEach((geometry) => geometry?.dispose());
    tileMaterial.dispose();
    gridGeometry.dispose();
    gridMaterial.dispose();
    crossGeometry.dispose();
    crossMaterial.dispose();
    proceduralGeometry.dispose();
    noiseMaterial.dispose();
    patternMaterials.forEach((material) => material.dispose());
    noiseTarget.dispose();
    patternTargets.forEach((target) => target.dispose());
    wordmarkTexture.dispose();
    projectColorTextures.forEach((texture) => texture?.dispose());
    blackTexture.dispose();
  };

  return {
    group,
    noiseTexture: noiseTarget.texture,
    setProjectTextures,
    setProjectTextureAt,
    warmUpQuadtree: (index: number) => {
      ensureQuadtree(index);
    },
    warmUpPattern,
    setWorksTitle: (texture, progress) => {
      tileUniforms.uWorksTitle.value = texture;
      tileUniforms.uWorksTitleProgress.value = progress;
    },
    setOutro: (progress) => {
      outroUniform.value = THREE.MathUtils.smoothstep(progress, 0.18, 0.85);
    },
    update,
    resize,
    dispose,
  };
}
