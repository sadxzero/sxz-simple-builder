import * as THREE from 'three';
import type { TaperedCurveParams } from '../../types/blueprint';
import { createStyledMesh, sanitizeGeometry } from './bevelUtils';
import {
  hasMaterialColorOverrideOrDisabled,
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

function sampleRadiusProfile(p: TaperedCurveParams, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (p.profile && p.profile.length >= 2) {
    const scaled = clamped * (p.profile.length - 1);
    const idx = Math.min(p.profile.length - 2, Math.floor(scaled));
    const frac = scaled - idx;
    return p.profile[idx] * (1 - frac) + p.profile[idx + 1] * frac;
  }
  const r0 = p.radiusStart;
  const r1 = p.radiusEnd;
  if (p.radiusMid !== undefined) {
    // Quadratic Bezier blend r0 -> rMid -> r1
    const u = 1 - clamped;
    return u * u * r0 + 2 * u * clamped * p.radiusMid + clamped * clamped * r1;
  }
  // Smooth organic horn/tusk taper curve (fuller base, crisp sharp tip)
  return r0 * Math.pow(1 - clamped, 0.78) + r1 * clamped;
}

/**
 * Generates a single seamless, smoothly tapered curved 3D mesh along a Catmull-Rom
 * spline (`tapered_curve`) with optional smooth base->tip vertexColor gradient.
 * Ideal for stylized tusks, horns, curved rafters, bent spires, tree boughs, arches,
 * hanging ropes, and stylized architectural ribs with ZERO segmented seams!
 */
export function buildTaperedCurve(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as TaperedCurveParams;
  const group = new THREE.Group();
  group.name = element.name || 'tapered_curve';

  if (!p.points || p.points.length < 2) {
    return group;
  }

  const ctrlPts = p.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(ctrlPts, false, 'centripetal', 0.45);

  const tubularSegs = Math.max(4, Math.min(64, p.tubularSegments ?? 20));
  const radialSegs = Math.max(3, Math.min(32, p.radialSegments ?? 12));
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  const effectiveSlot = element.materialSlot ?? 'trim';
  const hasUserColorOverride =
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.[effectiveSlot]);
  const hasColorGradient = Boolean(p.baseColor && p.tipColor);
  let cBase: THREE.Color | null = null;
  let cTip: THREE.Color | null = null;
  if (hasColorGradient) {
    const rawBase = new THREE.Color(p.baseColor!);
    const rawTip = new THREE.Color(p.tipColor!);
    if (hasUserColorOverride) {
      // Preserve sculpted root-to-tip shading using neutral grayscale luminance
      // so ANY user-selected color (Palette or Element) renders 100% faithfully!
      const lumBase = 0.299 * rawBase.r + 0.587 * rawBase.g + 0.114 * rawBase.b;
      const lumTip = 0.299 * rawTip.r + 0.587 * rawTip.g + 0.114 * rawTip.b;
      const maxLum = Math.max(0.25, lumBase, lumTip);
      const sBase = Math.max(0.68, Math.min(1.0, (lumBase / maxLum) * 0.96));
      const sTip = Math.max(0.68, Math.min(1.0, lumTip / maxLum));
      cBase = new THREE.Color(sBase, sBase, sBase);
      cTip = new THREE.Color(sTip, sTip, sTip);
    } else {
      cBase = rawBase;
      cTip = rawTip;
    }
  }
  const cTmp = new THREE.Color();

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const ringStride = radialSegs + 1;
  const pt = new THREE.Vector3();
  const v = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const radius = Math.max(0.0008, sampleRadiusProfile(p, t));

    if (cBase && cTip) {
      cTmp.copy(cBase).lerp(cTip, Math.pow(t, 0.72));
    }

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const sin = Math.sin(theta);
      const cos = Math.cos(theta);

      v.copy(pt)
        .addScaledVector(N, cos * radius)
        .addScaledVector(B, sin * radius);

      positions.push(v.x, v.y, v.z);
      uvs.push(u, t);
      if (hasColorGradient) {
        colors.push(cTmp.r, cTmp.g, cTmp.b);
      }
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * ringStride + j;
      const b = (i + 1) * ringStride + j;
      const c = (i + 1) * ringStride + (j + 1);
      const d = i * ringStride + (j + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  // Optional start cap
  if (p.capStart !== false && sampleRadiusProfile(p, 0) > 0.002) {
    const startCenterIdx = positions.length / 3;
    curve.getPointAt(0, pt);
    positions.push(pt.x, pt.y, pt.z);
    uvs.push(0.5, 0);
    if (cBase) colors.push(cBase.r, cBase.g, cBase.b);

    for (let j = 0; j < radialSegs; j++) {
      indices.push(startCenterIdx, j, j + 1);
    }
  }

  // Optional end cap (or clean sharp tip cone apex)
  if (p.capEnd !== false) {
    const endCenterIdx = positions.length / 3;
    curve.getPointAt(1, pt);
    positions.push(pt.x, pt.y, pt.z);
    uvs.push(0.5, 1);
    if (cTip) colors.push(cTip.r, cTip.g, cTip.b);

    const lastRingStart = tubularSegs * ringStride;
    for (let j = 0; j < radialSegs; j++) {
      indices.push(endCenterIdx, lastRingStart + j + 1, lastRingStart + j);
    }
  }

  let geo: THREE.BufferGeometry = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (hasColorGradient) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  geo.setIndex(indices);

  if (p.flatShaded) {
    const nonIdx = geo.toNonIndexed();
    geo.dispose();
    geo = nonIdx;
  }
  geo.computeVertexNormals();
  sanitizeGeometry(geo);

  const mat = resolveElementMaterial(element, ctx, 'trim', {
    isPrimary: true,
    vertexColors: hasColorGradient,
    // When using the default base->tip vertex color gradient, keep base tint white
    // (yields cleanly to both Palette slot overrides and per-element color overrides).
    ...(hasColorGradient && !hasUserColorOverride && !element.colorOverride
      ? { colorOverride: '#ffffff' }
      : {}),
  });

  group.add(createStyledMesh(geo, mat, 'tapered_curve_mesh'));
  return group;
}
