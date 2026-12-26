import * as THREE from 'three';
import { LightGlowParamsSchema, type LightGlowParams } from '../../types/blueprint';
import type { BuildableElement, GeometryBuildContext } from './types';

const VOLUMETRIC_HALO_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying vec3 vLocalPos;
void main() {
  vUv = uv;
  vLocalPos = position;
  vec4 mvPos = modelViewMatrix * vec4( position, 1.0 );
  vViewPos = -mvPos.xyz;
  vNormalView = normalize( normalMatrix * normal );
  gl_Position = projectionMatrix * mvPos;
}
`;

const VOLUMETRIC_HALO_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uCoreColor;
uniform float uIntensity;
uniform float uOpacity;
uniform float uTime;
uniform float uPulseSpeed;
uniform float uPulseAmount;
uniform float uStyle;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying vec3 vLocalPos;

void main() {
  vec3 viewDir = normalize( vViewPos );
  vec3 nrm = normalize( vNormalView );
  float ndv = clamp( abs( dot( nrm, viewDir ) ), 0.0, 1.0 );

  // Smooth 3D volumetric Fresnel falloff: bright center, zero hard silhouette bubble edge!
  float falloff = pow( max( ndv, 1e-4 ), 2.2 );

  float pulse = 1.0 + sin( uTime * uPulseSpeed * 3.14159265 ) * uPulseAmount;

  float shapeMask = 1.0;
  float coreMix = pow( max( ndv, 1e-4 ), 4.2 );

  if ( uStyle > 1.5 && uStyle < 2.5 ) {
    // window_beam: soft axial sunbeam / lantern cone fade from aperture outward
    float axial = smoothstep( 0.0, 0.25, vUv.y ) * ( 1.0 - smoothstep( 0.18, 1.0, vUv.y ) );
    float rayShimmer = 0.88 + 0.12 * sin( vUv.x * 18.84955 + uTime * uPulseSpeed * 1.4 );
    shapeMask = axial * rayShimmer;
  } else if ( uStyle > 2.5 ) {
    // crystal_aura: subtle mystical upward shimmer bands inside the aura volume
    float shimmer = 0.80 + 0.20 * sin( vLocalPos.y * 9.0 - uTime * uPulseSpeed * 2.4 );
    shapeMask = shimmer;
    coreMix = pow( max( ndv, 1e-4 ), 3.4 );
  } else if ( uStyle > 0.5 ) {
    // lantern_halo: gentle warm flame flicker
    float flicker = 1.0 + ( sin( uTime * uPulseSpeed * 5.2 ) * 0.55 + sin( uTime * uPulseSpeed * 11.7 ) * 0.45 ) * uPulseAmount * 0.7;
    pulse = flicker;
  }

  vec3 col = mix( uColor, uCoreColor, clamp( coreMix * 0.75, 0.0, 0.85 ) ) * ( uIntensity * pulse );
  float alpha = clamp( falloff * shapeMask * uOpacity, 0.0, 0.95 );
  gl_FragColor = vec4( col, alpha );
}
`;

const CORE_GLOW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uCoreColor;
uniform float uIntensity;
uniform float uOpacity;
uniform float uTime;
uniform float uPulseSpeed;
uniform float uPulseAmount;
varying vec3 vNormalView;
varying vec3 vViewPos;

void main() {
  float ndv = clamp( abs( dot( normalize( vNormalView ), normalize( vViewPos ) ) ), 0.0, 1.0 );
  float hot = pow( max( ndv, 1e-4 ), 1.45 );
  float pulse = 1.0 + sin( uTime * uPulseSpeed * 3.14159265 ) * uPulseAmount;
  // HDR radiance > 1.0 triggers SelectiveBloomPass cleanly!
  vec3 col = mix( uColor, uCoreColor, clamp( hot * 0.9, 0.0, 1.0 ) ) * ( max( uIntensity, 0.25 ) * 1.55 * pulse );
  float alpha = clamp( pow( max( ndv, 1e-4 ), 1.2 ) * min( 1.0, uOpacity * 1.25 ), 0.0, 1.0 );
  gl_FragColor = vec4( col, alpha );
}
`;

const STYLE_INDEX: Record<LightGlowParams['style'], number> = {
  orb: 0,
  lantern_halo: 1,
  window_beam: 2,
  crystal_aura: 3,
};

function markVfxMesh(mesh: THREE.Mesh, renderOrder: number): void {
  mesh.userData.isVfx = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = renderOrder;
}

/**
 * Generates a stylized volumetric light-source glow element (`light_glow`):
 * - Smooth 3D Fresnel falloff outer halo (`pow(abs(dot(N, V)), 2.2)` — zero hard bubble rim!)
 * - Hot HDR inner core that triggers `SelectiveBloomPass` cleanly
 * - Optional live `THREE.PointLight` illuminating adjacent walls, roofs, and water
 * - Deterministic 24 FPS `vfxUpdate` pulse synchronization
 */
export function buildLightGlow(
  element: BuildableElement,
  _ctx: GeometryBuildContext,
): THREE.Group {
  const p = LightGlowParamsSchema.parse(element.params ?? {});
  const group = new THREE.Group();
  group.name = element.name || 'light_glow';
  group.userData.isVfx = true;

  const baseHex = element.customMaterial?.color ?? p.color ?? element.colorOverride ?? '#ffbe55';
  const coreHex = p.coreColor ?? '#fff6d6';
  const r = Math.max(0.05, p.radius);
  const styleIdx = STYLE_INDEX[p.style] ?? 0;

  const haloMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(baseHex) },
      uCoreColor: { value: new THREE.Color(coreHex) },
      uIntensity: { value: p.intensity },
      uOpacity: { value: p.haloOpacity },
      uTime: { value: 0 },
      uPulseSpeed: { value: p.pulseSpeed },
      uPulseAmount: { value: p.pulseAmount },
      uStyle: { value: styleIdx },
    },
    vertexShader: VOLUMETRIC_HALO_VERT,
    fragmentShader: VOLUMETRIC_HALO_FRAG,
    transparent: true,
    depthWrite: false,
    side: p.style === 'window_beam' ? THREE.DoubleSide : THREE.FrontSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  haloMat.userData.disposeWithObject = true;

  const coreMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(baseHex) },
      uCoreColor: { value: new THREE.Color(coreHex) },
      uIntensity: { value: p.intensity },
      uOpacity: { value: p.haloOpacity },
      uTime: { value: 0 },
      uPulseSpeed: { value: p.pulseSpeed },
      uPulseAmount: { value: p.pulseAmount },
    },
    vertexShader: VOLUMETRIC_HALO_VERT,
    fragmentShader: CORE_GLOW_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  coreMat.userData.disposeWithObject = true;

  let haloGeo: THREE.BufferGeometry;
  let coreGeo: THREE.BufferGeometry;

  if (p.style === 'lantern_halo') {
    haloGeo = new THREE.SphereGeometry(r, 22, 16);
    haloGeo.scale(1.0, 1.18, 1.0);
    coreGeo = new THREE.SphereGeometry(r * 0.34, 16, 12);
    coreGeo.scale(0.88, 1.22, 0.88);
  } else if (p.style === 'window_beam') {
    const beamLen = r * 2.4;
    haloGeo = new THREE.CylinderGeometry(r * 0.38, r * 1.12, beamLen, 22, 1, true);
    haloGeo.translate(0, -beamLen * 0.5, 0);
    haloGeo.rotateX(Math.PI * 0.32);
    coreGeo = new THREE.SphereGeometry(r * 0.32, 14, 10);
    coreGeo.scale(1.0, 1.15, 0.45);
  } else if (p.style === 'crystal_aura') {
    haloGeo = new THREE.OctahedronGeometry(r, 2);
    haloGeo.scale(0.95, 1.24, 0.95);
    coreGeo = new THREE.OctahedronGeometry(r * 0.36, 1);
    coreGeo.scale(0.85, 1.35, 0.85);
  } else {
    // 'orb'
    haloGeo = new THREE.SphereGeometry(r, 24, 18);
    coreGeo = new THREE.SphereGeometry(r * 0.34, 16, 12);
  }

  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.name = 'light_glow_halo';
  markVfxMesh(haloMesh, 8);
  group.add(haloMesh);

  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.name = 'light_glow_core';
  markVfxMesh(coreMesh, 10);
  group.add(coreMesh);

  let pointLight: THREE.PointLight | null = null;
  if (p.castPointLight && p.lightIntensity > 0.001) {
    pointLight = new THREE.PointLight(
      new THREE.Color(baseHex),
      p.lightIntensity,
      p.lightDistance,
      1.6,
    );
    pointLight.name = 'light_glow_point_light';
    pointLight.castShadow = false;
    group.add(pointLight);
  }

  const baseLightIntensity = p.lightIntensity;
  const pulseSpeed = p.pulseSpeed;
  const pulseAmount = p.pulseAmount;

  group.userData.vfxUpdate = (timeSec: number) => {
    const safeT = Number.isFinite(timeSec) ? timeSec : 0;
    haloMat.uniforms.uTime.value = safeT;
    coreMat.uniforms.uTime.value = safeT;
    if (pointLight) {
      const pulse = 1.0 + Math.sin(safeT * pulseSpeed * Math.PI) * pulseAmount;
      pointLight.intensity = Math.max(0, baseLightIntensity * pulse);
    }
  };

  return group;
}
