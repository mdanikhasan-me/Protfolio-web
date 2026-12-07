import type { TextureDataType, WebGLRenderer } from 'three';
import { FloatType, HalfFloatType, UnsignedByteType } from 'three';

/** Pure GLSL 3D Ashima simplex noise fragment shader (shared across WebGL stages). */
export const noiseFragmentShader = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform float uTime;
  uniform float uScreenAspectRatio;

  vec3 mod289(vec3 value) {
    return value - floor(value * (1.0 / 289.0)) * 289.0;
  }

  vec4 mod289(vec4 value) {
    return value - floor(value * (1.0 / 289.0)) * 289.0;
  }

  vec4 permute(vec4 value) {
    return mod289(((value * 34.0) + 1.0) * value);
  }

  vec4 taylorInvSqrt(vec4 value) {
    return 1.79284291400159 - 0.85373472095314 * value;
  }

  float simplexNoise3D(vec3 value) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 index = floor(value + dot(value, C.yyy));
    vec3 x0 = value - index + dot(index, C.xxx);
    vec3 greater = step(x0.yzx, x0.xyz);
    vec3 lesser = 1.0 - greater;
    vec3 index1 = min(greater.xyz, lesser.zxy);
    vec3 index2 = max(greater.xyz, lesser.zxy);
    vec3 x1 = x0 - index1 + C.xxx;
    vec3 x2 = x0 - index2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    index = mod289(index);
    vec4 permutation = permute(
      permute(
        permute(index.z + vec4(0.0, index1.z, index2.z, 1.0)) +
          index.y + vec4(0.0, index1.y, index2.y, 1.0)
      ) + index.x + vec4(0.0, index1.x, index2.x, 1.0)
    );
    float inverseSeven = 0.142857142857;
    vec3 gradientScale = inverseSeven * D.wyz - D.xzx;
    vec4 j = permutation - 49.0 * floor(permutation * gradientScale.z * gradientScale.z);
    vec4 xIndex = floor(j * gradientScale.z);
    vec4 yIndex = floor(j - 7.0 * xIndex);
    vec4 x = xIndex * gradientScale.x + gradientScale.yyyy;
    vec4 y = yIndex * gradientScale.x + gradientScale.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 basis0 = vec4(x.xy, y.xy);
    vec4 basis1 = vec4(x.zw, y.zw);
    vec4 sign0 = floor(basis0) * 2.0 + 1.0;
    vec4 sign1 = floor(basis1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = basis0.xzyw + sign0.xzyw * sh.xxyy;
    vec4 a1 = basis1.xzyw + sign1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 normalization = taylorInvSqrt(
      vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3))
    );
    p0 *= normalization.x;
    p1 *= normalization.y;
    p2 *= normalization.z;
    p3 *= normalization.w;
    vec4 attenuation = max(
      0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)),
      0.0
    );
    attenuation *= attenuation;
    return 42.0 * dot(
      attenuation * attenuation,
      vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3))
    );
  }

  void main() {
    float time = uTime * 0.10;
    vec2 aspectUv = vUv * vec2(uScreenAspectRatio, 1.0) - 0.5;
    vec2 noiseUv = aspectUv * 0.5;
    float warpX = simplexNoise3D(vec3(noiseUv + 1234.0, time));
    float warpY = simplexNoise3D(vec3(noiseUv + 5678.0, time + 10.0));
    vec2 warpedUv = aspectUv * 0.6 + vec2(warpX, warpY) * 0.7;
    vec4 color = vec4(0.0);
    color.r = simplexNoise3D(vec3(warpedUv + 1.0, time));
    color.g = simplexNoise3D(vec3(warpedUv + 2.0, time + 1.0));
    color.b = simplexNoise3D(vec3(warpedUv + 3.0, time + 2.0));
    color.a = simplexNoise3D(
      vec3(
        aspectUv + simplexNoise3D(vec3(noiseUv + 1234.0, 0.0)),
        time * 0.05 + 3.0
      )
    );
    gl_FragColor = color * 0.5 + 0.5;
  }
`;

/** Pick highest supported renderable + linearly filterable FBO texture type. */
export function selectFloatRenderTargetType(renderer: WebGLRenderer): TextureDataType {
  if (
    renderer.extensions.has('EXT_color_buffer_float') &&
    renderer.extensions.has('OES_texture_float_linear')
  ) {
    return FloatType;
  }
  if (
    renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float')
  ) {
    return HalfFloatType;
  }
  return UnsignedByteType;
}

/** Pick HalfFloatType when renderable, otherwise safe UnsignedByteType. */
export function selectHalfFloatRenderTargetType(renderer: WebGLRenderer): TextureDataType {
  if (
    renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float')
  ) {
    return HalfFloatType;
  }
  return UnsignedByteType;
}
