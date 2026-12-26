import * as THREE from 'three';
import { WaterSurfaceParamsSchema, type WaterSurfaceParams } from '../../types/blueprint';
import { createStylizedWaterMaterial } from '../WaterShader';
import type { BuildableElement, GeometryBuildContext } from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds an organic subdivided oval pond disc on XZ with `aEdgeMask` (0 center -> 1 rim).
 */
function buildPondGeometry(
  rx: number,
  rz: number,
  segments: number,
  seed: number,
): THREE.BufferGeometry {
  const rings = Math.max(6, Math.round(segments * 0.4));
  const radialSegs = Math.max(16, segments);
  const rng = mulberry32(seed);
  const phase1 = rng() * Math.PI * 2;
  const phase2 = rng() * Math.PI * 2;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const edgeMasks: number[] = [];
  const indices: number[] = [];

  // Center vertex
  positions.push(0, 0, 0);
  normals.push(0, 1, 0);
  uvs.push(0.5, 0.5);
  edgeMasks.push(0);

  for (let r = 1; r <= rings; r++) {
    const frac = r / rings;
    for (let s = 0; s <= radialSegs; s++) {
      const theta = (s / radialSegs) * Math.PI * 2;
      const wobble =
        1.0 +
        (Math.sin(theta * 3 + phase1) * 0.08 + Math.cos(theta * 5 + phase2) * 0.045) *
          frac;
      const x = Math.cos(theta) * rx * frac * wobble;
      const z = Math.sin(theta) * rz * frac * wobble;
      positions.push(x, 0, z);
      normals.push(0, 1, 0);
      uvs.push(0.5 + (x / (rx * 2.2)), 0.5 + (z / (rz * 2.2)));
      edgeMasks.push(frac);
    }
  }

  const stride = radialSegs + 1;
  // Center fan
  for (let s = 0; s < radialSegs; s++) {
    indices.push(0, 1 + s + 1, 1 + s);
  }
  // Concentric rings
  for (let r = 1; r < rings; r++) {
    const rowA = 1 + (r - 1) * stride;
    const rowB = 1 + r * stride;
    for (let s = 0; s < radialSegs; s++) {
      const a = rowA + s;
      const b = rowA + s + 1;
      const c = rowB + s;
      const d = rowB + s + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aEdgeMask', new THREE.Float32BufferAttribute(edgeMasks, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a subdivided rounded-rectangle pool surface with exact perimeter `aEdgeMask`.
 */
function buildPoolGeometry(
  width: number,
  depth: number,
  segments: number,
): THREE.BufferGeometry {
  const segX = Math.max(8, segments);
  const segZ = Math.max(8, Math.round((segments * depth) / Math.max(0.1, width)));
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const edgeMasks = new Float32Array(pos.count);
  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const cornerR = Math.min(halfW, halfD) * 0.28;
  const innerW = Math.max(0.01, halfW - cornerR);
  const innerD = Math.max(0.01, halfD - cornerR);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let z = pos.getZ(i);

    // Pull sharp corners smoothly onto a rounded rectangle silhouette
    const ax = Math.abs(x);
    const az = Math.abs(z);
    if (ax > innerW && az > innerD && cornerR > 1e-4) {
      const dx = ax - innerW;
      const dz = az - innerD;
      const len = Math.hypot(dx, dz);
      if (len > cornerR) {
        const s = cornerR / len;
        x = Math.sign(x) * (innerW + dx * s);
        z = Math.sign(z) * (innerD + dz * s);
        pos.setXYZ(i, x, pos.getY(i), z);
      }
    }

    // Distance to rounded rectangle boundary normalized to 0..1
    const qx = Math.abs(x) - innerW;
    const qz = Math.abs(z) - innerD;
    const sdf =
      Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) +
      Math.min(Math.max(qx, qz), 0) -
      cornerR;
    const maxInterior = Math.min(halfW, halfD);
    const edge = Math.max(0, Math.min(1, 1.0 + sdf / Math.max(0.05, maxInterior)));
    edgeMasks[i] = edge;
  }

  pos.needsUpdate = true;
  geo.setAttribute('aEdgeMask', new THREE.BufferAttribute(edgeMasks, 1));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a gracefully arched stylized waterfall cascade ribbon curving smoothly
 * from the upper lip `(0, height, -depth * 0.45)` down to the splash pool `(0, 0, +depth * 0.45)`.
 */
function buildWaterfallGeometry(
  width: number,
  height: number,
  depth: number,
  segments: number,
): THREE.BufferGeometry {
  const segX = Math.max(8, Math.round(segments * 0.5));
  const segY = Math.max(12, segments);

  const positions: number[] = [];
  const uvs: number[] = [];
  const edgeMasks: number[] = [];
  const indices: number[] = [];

  // Smooth cubic Bezier profile from top horizontal lip curving into vertical plunge
  const p0 = new THREE.Vector2(-depth * 0.48, height);
  const p1 = new THREE.Vector2(depth * 0.08, height * 0.99);
  const p2 = new THREE.Vector2(depth * 0.36, height * 0.56);
  const p3 = new THREE.Vector2(depth * 0.46, 0);

  const evalCurve = (t: number): THREE.Vector2 => {
    const mt = 1 - t;
    const z =
      mt * mt * mt * p0.x +
      3 * mt * mt * t * p1.x +
      3 * mt * t * t * p2.x +
      t * t * t * p3.x;
    const y =
      mt * mt * mt * p0.y +
      3 * mt * mt * t * p1.y +
      3 * mt * t * t * p2.y +
      t * t * t * p3.y;
    return new THREE.Vector2(z, y);
  };

  for (let iy = 0; iy <= segY; iy++) {
    // v = 1 at top crest, v = 0 at splash base
    const t = iy / segY;
    const v = 1 - t;
    const pt = evalCurve(t);
    // Slight natural fanning at bottom splash
    const halfW = width * 0.5 * (0.94 + 0.14 * t);

    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const xFrac = u * 2 - 1;
      const archCrown = (1 - xFrac * xFrac) * Math.min(0.08, width * 0.06);
      const x = xFrac * halfW;
      const z = pt.x + archCrown;
      const y = pt.y;
      positions.push(x, y, z);
      uvs.push(u, v);
      edgeMasks.push(Math.abs(xFrac));
    }
  }

  const stride = segX + 1;
  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aEdgeMask', new THREE.Float32BufferAttribute(edgeMasks, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildWaterSurface(
  el: BuildableElement,
  _ctx: GeometryBuildContext,
): THREE.Group {
  const params: WaterSurfaceParams = WaterSurfaceParamsSchema.parse(el.params ?? {});
  const group = new THREE.Group();
  group.name = el.name || el.id;
  group.userData.isVfx = true;

  const isWaterfall = params.shape === 'waterfall';
  const { material, updateTime } = createStylizedWaterMaterial({
    shallowColor: params.shallowColor,
    deepColor: params.deepColor,
    foamColor: params.foamColor,
    opacity: params.opacity,
    foamWidth: params.foamWidth,
    waveScale: params.waveScale,
    waveSpeed: params.waveSpeed,
    causticsStrength: params.causticsStrength,
    sparkleStrength: params.sparkleStrength,
    isWaterfall,
  });

  let geo: THREE.BufferGeometry;
  if (params.shape === 'pond') {
    const rx = Math.max(0.2, params.width > 0 ? params.width * 0.5 : params.radius);
    const rz = Math.max(0.2, params.depth > 0 ? params.depth * 0.5 : params.radius);
    geo = buildPondGeometry(rx, rz, params.segments, params.seed);
  } else if (params.shape === 'pool') {
    geo = buildPoolGeometry(params.width, params.depth, params.segments);
  } else {
    geo = buildWaterfallGeometry(params.width, params.height, params.depth, params.segments);
  }

  const waterMesh = new THREE.Mesh(geo, material);
  waterMesh.name = `water_${params.shape}`;
  waterMesh.userData.isVfx = true;
  waterMesh.castShadow = false;
  waterMesh.receiveShadow = false;
  waterMesh.renderOrder = 2;
  group.add(waterMesh);

  // Batch cute stylized splash foam puffs into a single InstancedMesh (1 draw call)
  const splashPuffs: Array<{ px: number; py: number; pz: number; baseScale: number; phase: number }> = [];
  let splashMesh: THREE.InstancedMesh | null = null;
  const dummy = new THREE.Object3D();

  const updateSplashPuffs = (timeSec: number) => {
    if (!splashMesh || splashPuffs.length === 0) return;
    const spd = Math.max(0.1, params.waveSpeed);
    for (let i = 0; i < splashPuffs.length; i++) {
      const p = splashPuffs[i];
      const pulse = Math.sin(timeSec * 3.8 * spd + p.phase);
      const s = p.baseScale * (0.9 + 0.16 * pulse);
      dummy.position.set(p.px, p.py + pulse * 0.028, p.pz);
      dummy.scale.set(s * 1.15, s * 0.85, s * 1.1);
      dummy.updateMatrix();
      splashMesh.setMatrixAt(i, dummy.matrix);
    }
    splashMesh.instanceMatrix.needsUpdate = true;
  };

  if (isWaterfall) {
    const rng = mulberry32(params.seed + 37);
    const puffMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(params.foamColor),
      emissive: new THREE.Color(params.foamColor),
      emissiveIntensity: 0.25,
      roughness: 0.72,
      metalness: 0,
      transparent: true,
      opacity: Math.min(0.95, params.opacity + 0.05),
    });
    puffMat.userData.disposeWithObject = true;
    const puffCount = Math.max(5, Math.min(11, Math.round(params.width * 7)));
    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    splashMesh = new THREE.InstancedMesh(puffGeo, puffMat, puffCount);
    splashMesh.name = 'waterfall_splash_puffs';
    splashMesh.userData.isVfx = true;
    splashMesh.castShadow = false;
    splashMesh.receiveShadow = false;
    splashMesh.frustumCulled = false;

    for (let i = 0; i < puffCount; i++) {
      const frac = puffCount > 1 ? i / (puffCount - 1) - 0.5 : 0;
      const r = (0.075 + rng() * 0.085) * Math.min(1.35, Math.max(0.65, params.width * 0.8));
      const px = frac * params.width * 0.96 + (rng() - 0.5) * 0.08;
      const py = r * 0.58 + rng() * 0.05;
      const pz = params.depth * 0.44 + (rng() - 0.5) * 0.14;
      splashPuffs.push({ px, py, pz, baseScale: r, phase: rng() * Math.PI * 2 });
    }
    updateSplashPuffs(0);
    group.add(splashMesh);
  }

  group.userData.vfxUpdate = (timeSec: number) => {
    updateTime(timeSec);
    updateSplashPuffs(timeSec);
  };

  return group;
}
