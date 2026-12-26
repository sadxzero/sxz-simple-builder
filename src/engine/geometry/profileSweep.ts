import * as THREE from 'three';
import type { ProfileSweepParams, ProfileSweepPreset, Vec2 } from '../../types/blueprint';
import { createStyledMesh, sanitizeGeometry } from './bevelUtils';
import { splitNormalsByCreaseAngle } from './polygonMesh';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Returns a clean CCW 2D cross-section polygon in local (x = right, y = up) profile coordinates.
 */
function buildProfileContour(
  preset: ProfileSweepPreset,
  width: number,
  height: number,
  customProfile?: Vec2[],
): THREE.Vector2[] {
  const hw = Math.max(0.005, width * 0.5);
  const hh = Math.max(0.005, height * 0.5);

  let pts: Array<[number, number]>;
  if (preset === 'custom' && customProfile && customProfile.length >= 3) {
    pts = customProfile.map(([x, y]) => [x, y]);
  } else if (preset === 'cornice') {
    // Classic stepped architectural cornice profile
    pts = [
      [-hw, -hh],
      [-hw * 0.15, -hh],
      [hw * 0.05, -hh * 0.62],
      [hw * 0.45, -hh * 0.35],
      [hw * 0.45, hh * 0.15],
      [hw * 0.92, hh * 0.55],
      [hw, hh * 0.85],
      [hw * 0.85, hh],
      [-hw, hh],
    ];
  } else if (preset === 'arch_rib') {
    // Gothic chamfered arch rib (broad base tapering to bold beveled nose)
    pts = [
      [-hw, -hh],
      [hw, -hh],
      [hw, -hh * 0.35],
      [hw * 0.62, hh * 0.15],
      [hw * 0.38, hh * 0.78],
      [0, hh],
      [-hw * 0.38, hh * 0.78],
      [-hw * 0.62, hh * 0.15],
      [-hw, -hh * 0.35],
    ];
  } else if (preset === 'molding') {
    // Ogee / curved decorative trim molding
    pts = [
      [-hw, -hh],
      [hw * 0.35, -hh],
      [hw * 0.68, -hh * 0.78],
      [hw * 0.82, -hh * 0.35],
      [hw * 0.52, hh * 0.02],
      [hw * 0.78, hh * 0.38],
      [hw, hh * 0.78],
      [hw * 0.78, hh],
      [-hw, hh],
    ];
  } else if (preset === 'octagon') {
    pts = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      pts.push([Math.cos(a) * hw, Math.sin(a) * hh]);
    }
  } else {
    // 'bevel_rect' (default): crisp 8-point chamfered rectangle
    const cx = hw * 0.32;
    const cy = hh * 0.32;
    pts = [
      [-hw + cx, -hh],
      [hw - cx, -hh],
      [hw, -hh + cy],
      [hw, hh - cy],
      [hw - cx, hh],
      [-hw + cx, hh],
      [-hw, hh - cy],
      [-hw, -hh + cy],
    ];
  }

  const vecs = pts.map(([x, y]) => new THREE.Vector2(x, y));
  // Ensure CCW winding in 2D profile plane so tube normals face outward
  if (THREE.ShapeUtils.isClockWise(vecs)) {
    vecs.reverse();
  }
  return vecs;
}

function sampleScale(p: ProfileSweepParams, t: number): number {
  const s0 = Math.max(0.01, p.scaleStart ?? 1.0);
  const s1 = Math.max(0.01, p.scaleEnd ?? 1.0);
  if (p.scaleMid !== undefined) {
    const sm = Math.max(0.01, p.scaleMid);
    const u = 1 - t;
    return u * u * s0 + 2 * u * t * sm + t * t * s1;
  }
  return s0 + (s1 - s0) * t;
}

/**
 * Sweeps an arbitrary 2D architectural profile (`bevel_rect`, `cornice`, `arch_rib`,
 * `molding`, `octagon`, or `custom`) along a 3D Catmull-Rom curve using twist-free
 * parallel transport frames, triangulated start/end caps, and clean UVs.
 */
export function buildProfileSweep(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as ProfileSweepParams;
  const group = new THREE.Group();
  group.name = element.name || 'profile_sweep';

  if (!p.points || p.points.length < 2) {
    return group;
  }

  const ctrlPts = p.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const closed = Boolean(p.closed && ctrlPts.length >= 3);
  const curve = new THREE.CatmullRomCurve3(ctrlPts, closed, 'centripetal', 0.45);
  const rawLength = curve.getLength();
  if (!Number.isFinite(rawLength) || rawLength < 1e-5) {
    return group;
  }
  const curveLength = Math.max(0.05, rawLength);

  const detailScale = ctx.detailLevel < 35 ? 0.55 : 1.0;
  const tubularSegs = Math.max(
    4,
    Math.min(80, Math.round((p.tubularSegments ?? 24) * detailScale)),
  );

  const profile = buildProfileContour(
    p.profilePreset ?? 'bevel_rect',
    p.profileWidth ?? 0.18,
    p.profileHeight ?? 0.22,
    p.customProfile,
  );
  const profCount = profile.length;
  if (profCount < 3) return group;

  // Perimeter parameter u in [0..1] along profile for clean tiling UVs
  const profU: number[] = [0];
  let totalPerim = 0;
  for (let j = 0; j < profCount; j++) {
    const a = profile[j];
    const b = profile[(j + 1) % profCount];
    totalPerim += a.distanceTo(b);
    profU.push(totalPerim);
  }
  const safePerim = Math.max(1e-5, totalPerim);
  for (let j = 0; j < profU.length; j++) profU[j] /= safePerim;

  // Sample centers & unit tangents along spine
  const centers: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    centers.push(curve.getPointAt(t));
    const tan = curve.getTangentAt(t);
    if (tan.lengthSq() > 1e-10) tan.normalize();
    else tan.set(0, 1, 0);
    tangents.push(tan);
  }

  // Twist-free parallel transport frames (right, up, tangent) with cross(right, up) = +tangent
  const worldUp =
    Math.abs(tangents[0].y) < 0.92
      ? new THREE.Vector3(0, 1, 0)
      : new THREE.Vector3(0, 0, 1);
  const right0 = new THREE.Vector3().crossVectors(worldUp, tangents[0]).normalize();
  const up0 = new THREE.Vector3().crossVectors(tangents[0], right0).normalize();

  const frameRight: THREE.Vector3[] = [right0];
  const frameUp: THREE.Vector3[] = [up0];
  const rotQ = new THREE.Quaternion();

  for (let i = 1; i <= tubularSegs; i++) {
    rotQ.setFromUnitVectors(tangents[i - 1], tangents[i]);
    const nextR = frameRight[i - 1].clone().applyQuaternion(rotQ);
    nextR.addScaledVector(tangents[i], -nextR.dot(tangents[i]));
    if (nextR.lengthSq() > 1e-10) nextR.normalize();
    else nextR.copy(frameRight[i - 1]);
    const nextU = new THREE.Vector3().crossVectors(tangents[i], nextR).normalize();
    frameRight.push(nextR);
    frameUp.push(nextU);
  }

  // For closed loops, remove holonomy twist mismatch smoothly across rings
  let loopCorrectionTwist = 0;
  if (closed) {
    const dotR = Math.max(-1, Math.min(1, frameRight[0].dot(frameRight[tubularSegs])));
    const sinR = frameUp[0].dot(frameRight[tubularSegs]);
    loopCorrectionTwist = -Math.atan2(sinR, dotR);
  }

  const twist = p.twist ?? 0;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const ringStride = profCount + 1;
  const tmpPt = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const c = centers[i];
    const rAxis = frameRight[i];
    const uAxis = frameUp[i];
    const scl = sampleScale(p, t);
    const angle = twist * t + loopCorrectionTwist * t;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    for (let j = 0; j <= profCount; j++) {
      const pt2 = profile[j % profCount];
      const rx = (pt2.x * cosA - pt2.y * sinA) * scl;
      const ry = (pt2.x * sinA + pt2.y * cosA) * scl;
      tmpPt.copy(c).addScaledVector(rAxis, rx).addScaledVector(uAxis, ry);
      positions.push(tmpPt.x, tmpPt.y, tmpPt.z);
      uvs.push(profU[j], t * curveLength);
    }
  }

  // Side surface quads (verified outward CCW winding for cross(right, up) = +T)
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < profCount; j++) {
      const a = i * ringStride + j;
      const b = i * ringStride + (j + 1);
      const c = (i + 1) * ringStride + j;
      const d = (i + 1) * ringStride + (j + 1);
      indices.push(a, b, c, b, d, c);
    }
  }

  // Triangulated start/end caps (using THREE.ShapeUtils.triangulateShape)
  if (!closed && (p.capStart !== false || p.capEnd !== false)) {
    const capTris = THREE.ShapeUtils.triangulateShape(profile, []);
    if (p.capStart !== false && capTris.length > 0) {
      const capBase = positions.length / 3;
      const scl = sampleScale(p, 0);
      const c0 = centers[0];
      const r0 = frameRight[0];
      const u0 = frameUp[0];
      for (let j = 0; j < profCount; j++) {
        const pt2 = profile[j];
        tmpPt.copy(c0).addScaledVector(r0, pt2.x * scl).addScaledVector(u0, pt2.y * scl);
        positions.push(tmpPt.x, tmpPt.y, tmpPt.z);
        uvs.push(pt2.x * scl + 0.5, pt2.y * scl + 0.5);
      }
      for (let t = 0; t < capTris.length; t++) {
        const [a, b, c] = capTris[t];
        // Reverse cap winding so start cap normal faces -T0 (outward!)
        indices.push(capBase + a, capBase + c, capBase + b);
      }
    }

    if (p.capEnd !== false && capTris.length > 0) {
      const capBase = positions.length / 3;
      const scl = sampleScale(p, 1);
      const c1 = centers[tubularSegs];
      const r1 = frameRight[tubularSegs];
      const u1 = frameUp[tubularSegs];
      const cosA = Math.cos(twist);
      const sinA = Math.sin(twist);
      for (let j = 0; j < profCount; j++) {
        const pt2 = profile[j];
        const rx = (pt2.x * cosA - pt2.y * sinA) * scl;
        const ry = (pt2.x * sinA + pt2.y * cosA) * scl;
        tmpPt.copy(c1).addScaledVector(r1, rx).addScaledVector(u1, ry);
        positions.push(tmpPt.x, tmpPt.y, tmpPt.z);
        uvs.push(pt2.x * scl + 0.5, pt2.y * scl + 0.5);
      }
      for (let t = 0; t < capTris.length; t++) {
        const [a, b, c] = capTris[t];
        // Forward winding so end cap normal faces +T_end (outward!)
        indices.push(capBase + a, capBase + b, capBase + c);
      }
    }
  }

  const rawGeo = new THREE.BufferGeometry();
  rawGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rawGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  rawGeo.setIndex(indices);

  const finalGeo = p.flatShaded
    ? splitNormalsByCreaseAngle(rawGeo, 0)
    : splitNormalsByCreaseAngle(rawGeo, 42);
  rawGeo.dispose();

  sanitizeGeometry(finalGeo);

  const mat = resolveElementMaterial(element, ctx, 'trim', {
    isPrimary: true,
  });
  group.add(createStyledMesh(finalGeo, mat, 'profile_sweep_mesh'));
  return group;
}
