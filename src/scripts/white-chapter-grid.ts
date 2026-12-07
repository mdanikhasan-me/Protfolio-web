import * as THREE from 'three';

const gridVertexShader = /* glsl */ `
  varying vec2 vUv;
  uniform vec3 uScale;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x * uScale.x, position.y * uScale.y, 0.0, 1.0);
  }
`;

const gridFragmentShader = /* glsl */ `
  varying vec2 vUv;
  uniform vec2 uGrid;
  uniform float uScroll;
  void main() {
    vec2 gridUv = vUv * uGrid;
    gridUv.y -= uScroll * 1.5;
    float line = smoothstep(0.45, 0.5, abs(fract(gridUv.x) - 0.5));
    line = max(line, smoothstep(0.45, 0.5, abs(fract(gridUv.y) - 0.5)));
    gl_FragColor = vec4(0.0, 0.0, 0.0, line * 0.02);
  }
`;

const crossVertexShader = /* glsl */ `
  attribute vec2 instanceId;
  varying vec2 vUv;
  uniform vec3 uScale;
  uniform float uScroll;
  uniform float uCrossScale;
  void main() {
    vec2 loopPos = instanceId;
    loopPos.y = mod(loopPos.y + uScroll * 0.1, 1.0);
    vec2 center = (loopPos - 0.5) * uScale.xy;
    vec3 pos = position * (0.15 * uCrossScale) + vec3(center, 0.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    vUv = uv;
  }
`;

const crossFragmentShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vec2 gridUv = vUv - 0.5;
    float w = 0.08;
    float line = smoothstep(w, 0.01, abs(gridUv.x));
    line = max(line, smoothstep(w, w * 0.1, abs(gridUv.y)));
    gl_FragColor = vec4(0.0, 0.0, 0.0, line * 0.2);
  }
`;

/** Flat dark drafting grid for the light About/Vision chapters (164 tris vs 18,560). */
export function createWhiteChapterGrid(scroll: { value: number }) {
  const uniforms = {
    uScale: { value: new THREE.Vector3(1, 1, 1) },
    uGrid: { value: new THREE.Vector2(64, 64) },
    uScroll: scroll,
    uCrossScale: { value: 1 },
  };
  const gridGeometry = new THREE.PlaneGeometry(1, 1);
  const crossPlane = new THREE.PlaneGeometry(1, 1);
  const crossGeometry = new THREE.InstancedBufferGeometry();
  crossGeometry.setAttribute('position', crossPlane.getAttribute('position'));
  crossGeometry.setAttribute('uv', crossPlane.getAttribute('uv'));
  crossGeometry.setIndex(crossPlane.getIndex());
  const instances: number[] = [];
  for (let y = 0; y <= 8; y++) {
    for (let x = 0; x <= 8; x++) instances.push(x / 8, y / 8);
  }
  crossGeometry.setAttribute('instanceId', new THREE.InstancedBufferAttribute(new Float32Array(instances), 2));
  crossGeometry.instanceCount = 81;

  const gridMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: gridVertexShader,
    fragmentShader: gridFragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const crossMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: crossVertexShader,
    fragmentShader: crossFragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });

  const group = new THREE.Group();
  const grid = new THREE.Mesh(gridGeometry, gridMaterial);
  const crosses = new THREE.Mesh(crossGeometry, crossMaterial);
  grid.frustumCulled = crosses.frustumCulled = false;
  grid.renderOrder = -90;
  crosses.renderOrder = -89;
  group.add(grid, crosses);

  return {
    group,
    resize(camera: THREE.OrthographicCamera, aspect: number) {
      const span = Math.max(camera.right - camera.left, camera.top - camera.bottom);
      uniforms.uScale.value.set(span, span, 1);
      const referenceHeight = 8 / Math.min(1, Math.max(aspect, 0.001));
      uniforms.uCrossScale.value = (camera.top - camera.bottom) / referenceHeight;
    },
    dispose() {
      gridGeometry.dispose();
      crossPlane.dispose();
      crossGeometry.dispose();
      gridMaterial.dispose();
      crossMaterial.dispose();
    },
  };
}
