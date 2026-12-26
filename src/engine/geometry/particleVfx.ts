import * as THREE from 'three';
import {
  ParticleVfxParamsSchema,
  type ParticleVfxParams,
  type ParticleVfxStyle,
} from '../../types/blueprint';
import { mulberry32 } from './bevelUtils';
import type { BuildableElement, GeometryBuildContext } from './types';

const STYLE_INDEX: Record<ParticleVfxStyle, number> = {
  fireflies: 0,
  chimney_smoke: 1,
  falling_leaves: 2,
  embers: 3,
  magic_dust: 4,
  sparkles: 5,
};

const PARTICLE_VERT = /* glsl */ `
attribute vec3 aOrigin;
attribute vec3 aPhase;
attribute float aScale;
attribute float aColorMix;

uniform float uTime;
uniform float uStyle;
uniform float uAreaRadius;
uniform float uAreaHeight;
uniform float uSize;
uniform float uSpeed;
uniform vec2 uWind;

varying vec2 vUv;
varying float vAlpha;
varying float vColorMix;
varying float vSeed;

void main() {
  vUv = uv;
  vColorMix = aColorMix;
  vSeed = aPhase.x;

  float t = uTime * uSpeed;
  vec3 pos = aOrigin;
  float scaleMult = 1.0;
  float alpha = 1.0;
  float angle = 0.0;

  if ( uStyle < 0.5 ) {
    // 0: fireflies — gentle wandering Lissajous orbits + soft breathing pulse
    float ph = aPhase.x * 6.2831853;
    float fq = aPhase.y;
    float orb = aPhase.z * min( uAreaRadius * 0.42, 0.75 );
    pos.x += sin( t * 0.9 * fq + ph ) * orb + uWind.x * sin( t * 0.35 + ph ) * 0.25;
    pos.y += sin( t * 1.15 * fq + ph * 1.7 ) * min( uAreaHeight * 0.24, 0.38 );
    pos.z += cos( t * 0.78 * fq + ph * 1.3 ) * orb + uWind.y * cos( t * 0.35 + ph ) * 0.25;
    float breath = 0.45 + 0.55 * ( 0.5 + 0.5 * sin( t * 2.4 * fq + ph * 2.1 ) );
    scaleMult = 0.78 + 0.36 * breath;
    alpha = 0.35 + 0.65 * breath;
  } else if ( uStyle < 1.5 ) {
    // 1: chimney_smoke — rising expanding soft gouache cloud puffs drifting with wind
    float life = fract( t * 0.22 * aPhase.y + aPhase.x );
    float swirl = sin( life * 6.2831853 + aPhase.z * 6.2831853 ) * ( 0.08 + life * 0.24 );
    pos.x = aOrigin.x * ( 0.32 + life * 0.72 ) + uWind.x * life * uAreaHeight * 0.85 + swirl;
    pos.y = life * uAreaHeight;
    pos.z = aOrigin.z * ( 0.32 + life * 0.72 ) + uWind.y * life * uAreaHeight * 0.85 + cos( life * 5.0 + aPhase.x * 6.28 ) * 0.10;
    scaleMult = mix( 0.48, 1.95, life );
    alpha = smoothstep( 0.0, 0.16, life ) * ( 1.0 - smoothstep( 0.58, 1.0, life ) );
    angle = life * 1.4 * ( aPhase.z - 0.5 ) + aPhase.x * 6.2831853;
  } else if ( uStyle < 2.5 ) {
    // 2: falling_leaves — downward spiral flutter + tumble rotation + wind drift
    float life = fract( t * 0.19 * aPhase.y + aPhase.x );
    float flutter = t * 2.6 * aPhase.y + aPhase.x * 6.2831853;
    float spiralR = 0.16 + aPhase.z * 0.28;
    pos.x = aOrigin.x + sin( flutter ) * spiralR + uWind.x * life * uAreaHeight * 0.75;
    pos.y = ( 1.0 - life ) * uAreaHeight;
    pos.z = aOrigin.z + cos( flutter * 0.85 ) * spiralR + uWind.y * life * uAreaHeight * 0.75;
    scaleMult = 0.82 + 0.28 * sin( flutter * 1.3 );
    alpha = smoothstep( 0.0, 0.10, life ) * ( 1.0 - smoothstep( 0.82, 1.0, life ) );
    angle = flutter * 1.15;
  } else if ( uStyle < 3.5 ) {
    // 3: embers — rising flickering sparks spiraling upward
    float life = fract( t * 0.34 * aPhase.y + aPhase.x );
    float spin = life * 8.5 + aPhase.x * 6.2831853;
    float rad = ( 0.12 + aPhase.z * 0.32 ) * ( 0.5 + life * 0.8 );
    pos.x = aOrigin.x * 0.65 + cos( spin ) * rad + uWind.x * life * uAreaHeight * 0.65;
    pos.y = life * uAreaHeight;
    pos.z = aOrigin.z * 0.65 + sin( spin ) * rad + uWind.y * life * uAreaHeight * 0.65;
    float flick = 0.55 + 0.45 * sin( t * 11.0 * aPhase.y + aPhase.x * 19.0 );
    scaleMult = mix( 1.15, 0.32, life ) * ( 0.8 + 0.3 * flick );
    alpha = smoothstep( 0.0, 0.08, life ) * ( 1.0 - smoothstep( 0.62, 1.0, life ) ) * flick;
  } else if ( uStyle < 4.5 ) {
    // 4: magic_dust — slow shimmering upward drift with gentle horizontal swirl
    float life = fract( t * 0.15 * aPhase.y + aPhase.x );
    float ph = aPhase.x * 6.2831853;
    pos.x = aOrigin.x + sin( t * 0.8 + ph ) * 0.22 + uWind.x * life * 0.45;
    pos.y = life * uAreaHeight;
    pos.z = aOrigin.z + cos( t * 0.72 + ph * 1.4 ) * 0.22 + uWind.y * life * 0.45;
    float shimmer = 0.45 + 0.55 * ( 0.5 + 0.5 * sin( t * 3.6 * aPhase.y + ph * 3.0 ) );
    scaleMult = 0.7 + 0.45 * shimmer;
    alpha = smoothstep( 0.0, 0.16, life ) * ( 1.0 - smoothstep( 0.72, 1.0, life ) ) * ( 0.45 + 0.55 * shimmer );
  } else {
    // 5: sparkles — twinkling 4-point stars
    float ph = aPhase.x * 6.2831853;
    float tw = pow( max( 0.5 + 0.5 * sin( t * 3.2 * aPhase.y + ph ), 1e-4 ), 2.4 );
    pos.y += sin( t * 0.9 + ph ) * 0.12;
    scaleMult = 0.35 + 1.15 * tw;
    alpha = 0.18 + 0.82 * tw;
    angle = t * 0.55 * ( aPhase.z - 0.5 ) + ph;
  }

  vAlpha = alpha;

  // Camera-facing billboard in view space (invariant under building rotation & ortho/persp)
  float c = cos( angle );
  float s = sin( angle );
  vec2 qPos = position.xy;
  vec2 rotQuad = vec2( qPos.x * c - qPos.y * s, qPos.x * s + qPos.y * c );
  float finalSize = uSize * aScale * scaleMult;

  vec4 mvCenter = modelViewMatrix * vec4( pos, 1.0 );
  mvCenter.xy += rotQuad * finalSize;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const PARTICLE_FRAG = /* glsl */ `
uniform float uStyle;
uniform vec3 uColor;
uniform vec3 uSecondaryColor;
uniform float uOpacity;

varying vec2 vUv;
varying float vAlpha;
varying float vColorMix;
varying float vSeed;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float dist = length( p );
  vec3 baseCol = mix( uColor, uSecondaryColor, vColorMix );
  float shapeAlpha = 0.0;
  vec3 outCol = baseCol;

  if ( uStyle < 0.5 ) {
    // 0: fireflies — warm luminous orb with hot HDR core
    float halo = pow( max( 1.0 - dist, 1e-4 ), 2.2 ) * step( dist, 1.0 );
    float core = 1.0 - smoothstep( 0.04, 0.42, dist );
    shapeAlpha = clamp( halo * 0.85 + core * 0.65, 0.0, 1.0 );
    outCol = mix( baseCol, vec3( 1.0, 0.98, 0.88 ), core * 0.72 ) * ( 1.25 + core * 1.1 );
  } else if ( uStyle < 1.5 ) {
    // 1: chimney_smoke — fluffy multi-lobe gouache smoke puff
    float d0 = length( p - vec2( 0.0, 0.02 ) ) * 1.15;
    float d1 = length( p - vec2( -0.28, -0.10 ) ) * 1.55;
    float d2 = length( p - vec2( 0.28, -0.06 ) ) * 1.52;
    float d3 = length( p - vec2( 0.04, 0.26 ) ) * 1.62;
    float puff = max(
      max( 1.0 - smoothstep( 0.35, 1.0, d0 ), 1.0 - smoothstep( 0.25, 1.0, d1 ) ),
      max( 1.0 - smoothstep( 0.25, 1.0, d2 ), 1.0 - smoothstep( 0.25, 1.0, d3 ) )
    );
    shapeAlpha = puff * ( 1.0 - smoothstep( 0.55, 1.0, dist ) );
    float topShade = clamp( p.y * 0.5 + 0.5, 0.0, 1.0 );
    outCol = mix( uSecondaryColor, uColor, 0.35 + 0.65 * topShade );
  } else if ( uStyle < 2.5 ) {
    // 2: falling_leaves — crisp pointed almond leaf SDF with midrib highlight
    float lx = abs( p.x ) / max( 1.0 - p.y * p.y * 0.85, 0.08 );
    float leafMask = ( 1.0 - smoothstep( 0.42, 0.58, lx ) ) * ( 1.0 - smoothstep( 0.82, 0.96, abs( p.y ) ) );
    float midrib = ( 1.0 - smoothstep( 0.0, 0.09, abs( p.x ) ) ) * ( 1.0 - smoothstep( 0.1, 0.85, abs( p.y ) ) );
    shapeAlpha = clamp( leafMask, 0.0, 1.0 );
    outCol = baseCol * ( 0.88 + 0.22 * ( p.y * 0.5 + 0.5 ) ) + vec3( 0.12, 0.10, 0.05 ) * midrib;
  } else if ( uStyle < 3.5 ) {
    // 3: embers — hot compact glowing spark
    float spark = pow( max( 1.0 - dist, 1e-4 ), 2.6 ) * step( dist, 1.0 );
    float core = 1.0 - smoothstep( 0.02, 0.34, dist );
    shapeAlpha = clamp( spark + core * 0.6, 0.0, 1.0 );
    outCol = mix( baseCol, vec3( 1.0, 0.96, 0.82 ), core * 0.82 ) * ( 1.45 + core * 1.4 );
  } else if ( uStyle < 4.5 ) {
    // 4: magic_dust — delicate shimmering mote
    float mote = pow( max( 1.0 - dist, 1e-4 ), 2.5 ) * step( dist, 1.0 );
    float glint = 1.0 - smoothstep( 0.0, 0.35, dist );
    shapeAlpha = clamp( mote * 0.8 + glint * 0.6, 0.0, 1.0 );
    outCol = mix( baseCol, vec3( 1.0, 0.98, 1.0 ), glint * 0.78 ) * ( 1.3 + glint * 1.0 );
  } else {
    // 5: sparkles — crisp twinkling 4-point star SDF
    vec2 ap = abs( p );
    float star = 1.0 - smoothstep( 0.0, 0.85, pow( max( ap.x, 1e-4 ), 0.55 ) + pow( max( ap.y, 1e-4 ), 0.55 ) );
    float core = 1.0 - smoothstep( 0.02, 0.34, dist );
    float softGlow = pow( max( 1.0 - dist, 1e-4 ), 3.0 ) * step( dist, 1.0 ) * 0.45;
    shapeAlpha = clamp( star + core * 0.8 + softGlow, 0.0, 1.0 );
    outCol = mix( baseCol, vec3( 1.0, 1.0, 0.96 ), clamp( core + star * 0.45, 0.0, 1.0 ) ) * ( 1.35 + core * 1.3 );
  }

  float finalAlpha = clamp( shapeAlpha * vAlpha * uOpacity, 0.0, 1.0 );
  if ( finalAlpha < 0.01 ) discard;
  gl_FragColor = vec4( outCol, finalAlpha );
}
`;

/**
 * Generates a single-draw-call GPU instanced particle system (`particle_vfx`):
 * - Uses `THREE.InstancedBufferGeometry` (billboarded quads) + custom GLSL `ShaderMaterial`
 * - Zero per-frame CPU vertex buffer loops (`vfxUpdate` updates only `uTime`)
 * - 6 artistic presets: `fireflies`, `chimney_smoke`, `falling_leaves`, `embers`, `magic_dust`, `sparkles`
 * - Works seamlessly with 24 FPS playback, `Space` pause, frame `0..47` scrubber, and deterministic PNG export
 */
export function buildParticleVfx(
  element: BuildableElement,
  _ctx: GeometryBuildContext,
): THREE.Group {
  const p = ParticleVfxParamsSchema.parse(element.params ?? {});
  const group = new THREE.Group();
  group.name = element.name || 'particle_vfx';
  group.userData.isVfx = true;

  const rng = mulberry32((p.seed ?? 1) * 7919 + 131);
  const count = Math.max(4, Math.min(200, Math.round(p.count)));

  // Base centered unit quad (-0.5..+0.5)
  const quadPositions = new Float32Array([
    -0.5, -0.5, 0,
     0.5, -0.5, 0,
     0.5,  0.5, 0,
    -0.5,  0.5, 0,
  ]);
  const quadNormals = new Float32Array([
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
  ]);
  const quadUvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);
  const quadIndices = new Uint16Array([0, 1, 2, 0, 2, 3]);

  const geo = new THREE.InstancedBufferGeometry();
  geo.instanceCount = count;
  geo.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(quadNormals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(quadUvs, 2));
  geo.setIndex(new THREE.BufferAttribute(quadIndices, 1));

  const origins = new Float32Array(count * 3);
  const phases = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const colorMixes = new Float32Array(count);

  const isChimney = p.style === 'chimney_smoke';

  for (let i = 0; i < count; i++) {
    const ang = rng() * Math.PI * 2;
    const radial = Math.sqrt(rng()) * p.areaRadius * (isChimney ? 0.35 : 1.0);
    const ox = Math.cos(ang) * radial;
    const oy = rng() * p.areaHeight;
    const oz = Math.sin(ang) * radial;

    origins[i * 3] = ox;
    origins[i * 3 + 1] = oy;
    origins[i * 3 + 2] = oz;

    phases[i * 3] = rng(); // normalized phase [0..1]
    phases[i * 3 + 1] = 0.72 + rng() * 0.56; // frequency multiplier
    phases[i * 3 + 2] = 0.25 + rng() * 0.75; // orbit / flutter weight

    scales[i] = 0.65 + rng() * 0.7;
    colorMixes[i] = rng();
  }

  geo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origins, 3));
  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 3));
  geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 1));
  geo.setAttribute('aColorMix', new THREE.InstancedBufferAttribute(colorMixes, 1));

  // Conservative bounding box & sphere covering the full particle emission volume
  const pad = Math.max(0.25, p.size * 1.5);
  const windPadX = Math.abs(p.windX) * p.areaHeight * 0.5;
  const windPadZ = Math.abs(p.windZ) * p.areaHeight * 0.5;
  geo.boundingBox = new THREE.Box3(
    new THREE.Vector3(-p.areaRadius - pad - windPadX, 0, -p.areaRadius - pad - windPadZ),
    new THREE.Vector3(p.areaRadius + pad + windPadX, p.areaHeight + pad, p.areaRadius + pad + windPadZ),
  );
  geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());

  const isAdditive =
    p.style === 'fireflies' ||
    p.style === 'embers' ||
    p.style === 'magic_dust' ||
    p.style === 'sparkles';

  const baseHex = element.customMaterial?.color ?? p.color ?? element.colorOverride ?? '#ffd966';

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uStyle: { value: STYLE_INDEX[p.style] ?? 0 },
      uAreaRadius: { value: p.areaRadius },
      uAreaHeight: { value: p.areaHeight },
      uSize: { value: p.size },
      uSpeed: { value: p.speed },
      uWind: { value: new THREE.Vector2(p.windX, p.windZ) },
      uColor: { value: new THREE.Color(baseHex) },
      uSecondaryColor: { value: new THREE.Color(p.secondaryColor) },
      uOpacity: { value: p.opacity },
    },
    vertexShader: PARTICLE_VERT,
    fragmentShader: PARTICLE_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: isAdditive ? THREE.AdditiveBlending : THREE.NormalBlending,
    toneMapped: !isAdditive,
  });
  mat.userData.disposeWithObject = true;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'particle_vfx_instances';
  mesh.userData.isVfx = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = isAdditive ? 11 : 7;
  mesh.frustumCulled = false;
  group.add(mesh);

  // Single uniform update — ZERO CPU vertex buffer loops!
  group.userData.vfxUpdate = (timeSec: number) => {
    mat.uniforms.uTime.value = Number.isFinite(timeSec) ? timeSec : 0;
  };

  return group;
}
