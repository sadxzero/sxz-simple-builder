import * as THREE from 'three';
import type {
  MaterialSlotName,
  PolygonMeshParams,
  Vec2,
  Vec3,
} from '../../types/blueprint';
import {
  applyWorldBoxUVs,
  createStyledMesh,
  sanitizeGeometry,
} from './bevelUtils';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

function roundCoord(n: number): number {
  const r = Math.round(n * 1e5) / 1e5;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Splits or merges vertex normals across shared spatial edges according to `creaseAngleDeg`:
 * - Faces meeting at an angle <= `creaseAngleDeg` share smooth area-weighted normals.
 * - Faces meeting at an angle > `creaseAngleDeg` get split sharp normals (crisp Kernelbay facets!).
 * Always outputs a compact, indexed `BufferGeometry` while preserving UVs and optional attributes.
 */
export function splitNormalsByCreaseAngle(
  source: THREE.BufferGeometry,
  creaseAngleDeg = 35,
): THREE.BufferGeometry {
  const posAttr = source.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    return sanitizeGeometry(source.clone());
  }

  const uvAttr = source.getAttribute('uv');
  const colAttr = source.getAttribute('color');
  const seedAttr = source.getAttribute('aLeafSeed');

  const srcIdx = source.index;
  const triCount = srcIdx ? Math.floor(srcIdx.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount === 0) {
    return sanitizeGeometry(source.clone());
  }

  // 1. Spatial vertex welding so shared geometric edges smooth across any pre-split seams
  const spatialKeyToId = new Map<string, number>();
  const vertToSpatial = new Int32Array(posAttr.count);
  const spatialPos: number[] = [];

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let sid = spatialKeyToId.get(key);
    if (sid === undefined) {
      sid = spatialPos.length / 3;
      spatialKeyToId.set(key, sid);
      spatialPos.push(x, y, z);
    }
    vertToSpatial[i] = sid;
  }

  const spatialCount = spatialPos.length / 3;
  const triVerts = new Int32Array(triCount * 3);
  const triSpatial = new Int32Array(triCount * 3);
  const triNormals = new Float32Array(triCount * 3);
  const triAreas = new Float32Array(triCount);
  const validTris: number[] = [];
  const spatialToTris: number[][] = Array.from({ length: spatialCount }, () => []);

  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const pC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = srcIdx ? srcIdx.getX(t * 3) : t * 3;
    const i1 = srcIdx ? srcIdx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = srcIdx ? srcIdx.getX(t * 3 + 2) : t * 3 + 2;

    const s0 = vertToSpatial[i0];
    const s1 = vertToSpatial[i1];
    const s2 = vertToSpatial[i2];
    if (s0 === s1 || s1 === s2 || s0 === s2) continue;

    pA.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0));
    pB.set(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1));
    pC.set(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2));
    e1.subVectors(pB, pA);
    e2.subVectors(pC, pA);
    nTmp.crossVectors(e1, e2);
    const len = nTmp.length();
    if (len < 1e-10) continue;

    nTmp.divideScalar(len);
    triVerts[t * 3] = i0;
    triVerts[t * 3 + 1] = i1;
    triVerts[t * 3 + 2] = i2;
    triSpatial[t * 3] = s0;
    triSpatial[t * 3 + 1] = s1;
    triSpatial[t * 3 + 2] = s2;
    triNormals[t * 3] = nTmp.x;
    triNormals[t * 3 + 1] = nTmp.y;
    triNormals[t * 3 + 2] = nTmp.z;
    triAreas[t] = len * 0.5;

    validTris.push(t);
    spatialToTris[s0].push(t);
    spatialToTris[s1].push(t);
    spatialToTris[s2].push(t);
  }

  const clampedAngle = Math.max(0, Math.min(180, creaseAngleDeg));
  const cosThreshold = Math.cos((clampedAngle * Math.PI) / 180) - 1e-5;
  const fullFlat = clampedAngle <= 0.01;
  const fullSmooth = clampedAngle >= 179.99;

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  const outCol: number[] = [];
  const outSeed: number[] = [];
  const outIndices: number[] = [];
  const vertDedup = new Map<string, number>();

  for (let vi = 0; vi < validTris.length; vi++) {
    const t = validTris[vi];
    const tnx = triNormals[t * 3];
    const tny = triNormals[t * 3 + 1];
    const tnz = triNormals[t * 3 + 2];

    for (let k = 0; k < 3; k++) {
      const origIdx = triVerts[t * 3 + k];
      const sid = triSpatial[t * 3 + k];

      let nx = tnx;
      let ny = tny;
      let nz = tnz;

      if (!fullFlat) {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        const adj = spatialToTris[sid];
        for (let a = 0; a < adj.length; a++) {
          const ot = adj[a];
          const onx = triNormals[ot * 3];
          const ony = triNormals[ot * 3 + 1];
          const onz = triNormals[ot * 3 + 2];
          if (fullSmooth || ot === t || tnx * onx + tny * ony + tnz * onz >= cosThreshold) {
            const w = triAreas[ot];
            sx += onx * w;
            sy += ony * w;
            sz += onz * w;
          }
        }
        const slen = Math.hypot(sx, sy, sz);
        if (slen > 1e-10) {
          nx = sx / slen;
          ny = sy / slen;
          nz = sz / slen;
        }
      }

      const u = uvAttr ? uvAttr.getX(origIdx) : 0;
      const v = uvAttr ? uvAttr.getY(origIdx) : 0;
      const dKey = uvAttr
        ? `${sid}|${Math.round(nx * 1e3)},${Math.round(ny * 1e3)},${Math.round(nz * 1e3)}|${Math.round(u * 1e4)},${Math.round(v * 1e4)}`
        : `${sid}|${Math.round(nx * 1e3)},${Math.round(ny * 1e3)},${Math.round(nz * 1e3)}`;

      let emitted = vertDedup.get(dKey);
      if (emitted === undefined) {
        emitted = outPos.length / 3;
        vertDedup.set(dKey, emitted);
        outPos.push(
          posAttr.getX(origIdx),
          posAttr.getY(origIdx),
          posAttr.getZ(origIdx),
        );
        outNorm.push(nx, ny, nz);
        if (uvAttr) outUv.push(u, v);
        if (colAttr) {
          outCol.push(colAttr.getX(origIdx), colAttr.getY(origIdx), colAttr.getZ(origIdx));
        }
        if (seedAttr && seedAttr.itemSize === 3) {
          outSeed.push(seedAttr.getX(origIdx), seedAttr.getY(origIdx), seedAttr.getZ(origIdx));
        }
      }
      outIndices.push(emitted);
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  if (uvAttr && outUv.length === (outPos.length / 3) * 2) {
    out.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  }
  if (colAttr && outCol.length === outPos.length) {
    out.setAttribute('color', new THREE.Float32BufferAttribute(outCol, 3));
  }
  if (seedAttr && outSeed.length === outPos.length) {
    out.setAttribute('aLeafSeed', new THREE.Float32BufferAttribute(outSeed, 3));
  }
  out.setIndex(outIndices);
  return sanitizeGeometry(out);
}

/**
 * Newell best-fit normal for an arbitrary 3D polygon face (works on triangles, quads, and concave N-gons).
 */
function computeNewellNormal(verts: readonly THREE.Vector3[], face: readonly number[]): THREE.Vector3 {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const n = face.length;
  for (let i = 0; i < n; i++) {
    const curr = verts[face[i]];
    const next = verts[face[(i + 1) % n]];
    nx += (curr.y - next.y) * (curr.z + next.z);
    ny += (curr.z - next.z) * (curr.x + next.x);
    nz += (curr.x - next.x) * (curr.y + next.y);
  }
  const vec = new THREE.Vector3(nx, ny, nz);
  if (vec.lengthSq() < 1e-12) return new THREE.Vector3(0, 1, 0);
  return vec.normalize();
}

/**
 * Triangulates an arbitrary 3D polygon face (triangle, quad, convex OR concave N-gon)
 * by projecting onto its Newell best-fit plane and calling `THREE.ShapeUtils.triangulateShape`,
 * enforcing consistent winding aligned with the face's Newell normal.
 */
function triangulatePolygonFace(
  verts: readonly THREE.Vector3[],
  face: readonly number[],
): Array<[number, number, number]> {
  const k = face.length;
  if (k < 3) return [];
  if (k === 3) {
    return [[face[0], face[1], face[2]]];
  }

  const normal = computeNewellNormal(verts, face);
  const centroid = new THREE.Vector3();
  for (let i = 0; i < k; i++) centroid.add(verts[face[i]]);
  centroid.divideScalar(k);

  // Orthonormal 2D basis (U, V) with cross(U, V) === normal
  const helper = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const uAxis = new THREE.Vector3().crossVectors(helper, normal).normalize();
  const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize();

  const rel = new THREE.Vector3();
  const contour2D: THREE.Vector2[] = [];
  for (let i = 0; i < k; i++) {
    rel.subVectors(verts[face[i]], centroid);
    contour2D.push(new THREE.Vector2(rel.dot(uAxis), rel.dot(vAxis)));
  }

  const rawTris = THREE.ShapeUtils.triangulateShape(contour2D, []);
  const out: Array<[number, number, number]> = [];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const c = new THREE.Vector3();

  if (rawTris.length > 0) {
    for (let i = 0; i < rawTris.length; i++) {
      const [la, lb, lc] = rawTris[i];
      const ia = face[la];
      const ib = face[lb];
      const ic = face[lc];
      if (ia === undefined || ib === undefined || ic === undefined) continue;
      if (ia === ib || ib === ic || ia === ic) continue;
      e1.subVectors(verts[ib], verts[ia]);
      e2.subVectors(verts[ic], verts[ia]);
      c.crossVectors(e1, e2);
      if (c.dot(normal) < 0) {
        out.push([ia, ic, ib]);
      } else {
        out.push([ia, ib, ic]);
      }
    }
  }

  if (out.length === 0) {
    // Safe fallback fan triangulation
    for (let i = 1; i < k - 1; i++) {
      out.push([face[0], face[i], face[i + 1]]);
    }
  }
  return out;
}

interface BeveledPolyTopology {
  vertices: THREE.Vector3[];
  faces: number[][];
  faceSlots: Array<MaterialSlotName | undefined>;
  uvs?: Vec2[];
}

/**
 * Applies clean face-inset chamfer beveling across a polygon mesh, generating:
 * - Inset original faces
 * - Chamfer bevel quads across shared edges (and open boundary edges)
 * - Corner chamfer facets around vertices shared by 3+ faces
 */
function applyPolygonEdgeBevel(
  srcVerts: readonly THREE.Vector3[],
  srcFaces: readonly number[][],
  srcSlots: ReadonlyArray<MaterialSlotName | undefined>,
  bevelAmount: number,
  srcUvs?: readonly Vec2[],
): BeveledPolyTopology {
  const outVerts: THREE.Vector3[] = srcVerts.map((v) => v.clone());
  const outUvs: Vec2[] | undefined = srcUvs ? srcUvs.map(([u, v]) => [u, v]) : undefined;
  const outFaces: number[][] = [];
  const outSlots: Array<MaterialSlotName | undefined> = [];

  // Map (faceIdx, cornerIdx) -> new inset vertex index
  const insetIndexByFaceCorner: number[][] = [];
  // Half-edge map: "a->b" => { faceIdx, cornerA, cornerB }
  const halfEdgeMap = new Map<string, { faceIdx: number; insetA: number; insetB: number }>();
  // Vertex incidence list for corner caps
  const vertIncidentFaces: Array<Array<{ faceIdx: number; insetIdx: number; prevVert: number; nextVert: number }>> =
    Array.from({ length: srcVerts.length }, () => []);

  const ePrev = new THREE.Vector3();
  const eNext = new THREE.Vector3();
  const crossTmp = new THREE.Vector3();

  for (let fIdx = 0; fIdx < srcFaces.length; fIdx++) {
    const face = srcFaces[fIdx];
    const k = face.length;
    const normal = computeNewellNormal(srcVerts, face);
    const centroid = new THREE.Vector3();
    let centU = 0;
    let centV = 0;
    for (let i = 0; i < k; i++) {
      centroid.add(srcVerts[face[i]]);
      if (srcUvs) {
        centU += srcUvs[face[i]][0];
        centV += srcUvs[face[i]][1];
      }
    }
    centroid.divideScalar(k);
    if (srcUvs) {
      centU /= k;
      centV /= k;
    }

    const insetLoop: number[] = [];
    for (let i = 0; i < k; i++) {
      const vi = face[i];
      const vPrev = face[(i - 1 + k) % k];
      const vNext = face[(i + 1) % k];
      const pCurr = srcVerts[vi];
      ePrev.subVectors(srcVerts[vPrev], pCurr);
      eNext.subVectors(srcVerts[vNext], pCurr);
      const lenPrev = ePrev.length();
      const lenNext = eNext.length();

      const step = Math.min(bevelAmount, 0.32 * Math.min(lenPrev, lenNext));
      let insetPt: THREE.Vector3;
      let insetUv: Vec2 | undefined = srcUvs ? [srcUvs[vi][0], srcUvs[vi][1]] : undefined;
      if (lenPrev > 1e-6 && lenNext > 1e-6 && step > 1e-5) {
        ePrev.divideScalar(lenPrev);
        eNext.divideScalar(lenNext);
        // Check if corner is convex relative to face Newell normal: cross(eNext, ePrev) · normal > 0
        crossTmp.crossVectors(eNext, ePrev);
        if (crossTmp.dot(normal) >= -1e-4) {
          insetPt = pCurr
            .clone()
            .addScaledVector(ePrev, step)
            .addScaledVector(eNext, step);
          if (srcUvs) {
            const wPrev = step / lenPrev;
            const wNext = step / lenNext;
            const uCurr = srcUvs[vi][0];
            const vCurr = srcUvs[vi][1];
            insetUv = [
              uCurr + (srcUvs[vPrev][0] - uCurr) * wPrev + (srcUvs[vNext][0] - uCurr) * wNext,
              vCurr + (srcUvs[vPrev][1] - vCurr) * wPrev + (srcUvs[vNext][1] - vCurr) * wNext,
            ];
          }
        } else {
          // Reflex corner on concave N-gon: pull modestly toward centroid to avoid flipping
          const toC = centroid.clone().sub(pCurr);
          const cLen = toC.length();
          const tC = cLen > 1e-6 ? Math.min(0.22, step / cLen) : 0;
          insetPt = tC > 0 ? pCurr.clone().addScaledVector(toC, tC) : pCurr.clone();
          if (srcUvs && tC > 0) {
            insetUv = [
              srcUvs[vi][0] + (centU - srcUvs[vi][0]) * tC,
              srcUvs[vi][1] + (centV - srcUvs[vi][1]) * tC,
            ];
          }
        }
      } else {
        insetPt = pCurr.clone();
      }

      const newIdx = outVerts.length;
      outVerts.push(insetPt);
      if (outUvs && insetUv) outUvs.push(insetUv);
      insetLoop.push(newIdx);
      vertIncidentFaces[vi].push({
        faceIdx: fIdx,
        insetIdx: newIdx,
        prevVert: vPrev,
        nextVert: vNext,
      });
    }

    insetIndexByFaceCorner.push(insetLoop);
    outFaces.push(insetLoop);
    outSlots.push(srcSlots[fIdx]);

    for (let i = 0; i < k; i++) {
      const a = face[i];
      const b = face[(i + 1) % k];
      halfEdgeMap.set(`${a}->${b}`, {
        faceIdx: fIdx,
        insetA: insetLoop[i],
        insetB: insetLoop[(i + 1) % k],
      });
    }
  }

  // Emit edge bevel quads
  const visitedEdges = new Set<string>();
  for (let fIdx = 0; fIdx < srcFaces.length; fIdx++) {
    const face = srcFaces[fIdx];
    const insetLoop = insetIndexByFaceCorner[fIdx];
    const k = face.length;
    for (let i = 0; i < k; i++) {
      const a = face[i];
      const b = face[(i + 1) % k];
      const undirKey = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (visitedEdges.has(undirKey)) continue;
      visitedEdges.add(undirKey);

      const insetA = insetLoop[i];
      const insetB = insetLoop[(i + 1) % k];
      const twin = halfEdgeMap.get(`${b}->${a}`);
      if (twin) {
        // Twin walks b -> a, so twin.insetA corresponds to b and twin.insetB corresponds to a
        outFaces.push([insetA, twin.insetB, twin.insetA, insetB]);
        outSlots.push(srcSlots[fIdx]);
      } else {
        // Open boundary edge bevel strip
        outFaces.push([a, b, insetB, insetA]);
        outSlots.push(srcSlots[fIdx]);
      }
    }
  }

  // Emit corner chamfer facets for closed vertices shared by >= 3 faces
  for (let vi = 0; vi < srcVerts.length; vi++) {
    const inc = vertIncidentFaces[vi];
    if (inc.length < 3) continue;

    // Walk around vertex via shared edges: if face f has (prevVert -> vi -> nextVert),
    // the adjacent face across edge (vi -> nextVert) has (nextVert -> vi), i.e., its prevVert === nextVert!
    const ordered: number[] = [];
    const used = new Set<number>();
    let curr = inc[0];
    while (curr && !used.has(curr.faceIdx)) {
      used.add(curr.faceIdx);
      ordered.push(curr.insetIdx);
      // Find next incident face sharing edge (vi -> curr.nextVert)
      const next = inc.find((item) => !used.has(item.faceIdx) && item.prevVert === curr.nextVert);
      if (!next) break;
      curr = next;
    }

    if (ordered.length >= 3) {
      // Ensure corner facet faces outward (aligned with average normal of incident faces)
      const avgNormal = new THREE.Vector3();
      for (const item of inc) {
        avgNormal.add(computeNewellNormal(srcVerts, srcFaces[item.faceIdx]));
      }
      if (avgNormal.lengthSq() > 1e-8) {
        avgNormal.normalize();
        const cornerNormal = computeNewellNormal(outVerts, ordered);
        if (cornerNormal.dot(avgNormal) < 0) {
          ordered.reverse();
        }
      }
      outFaces.push(ordered);
      outSlots.push(srcSlots[inc[0].faceIdx]);
    }
  }

  return {
    vertices: outVerts,
    faces: outFaces,
    faceSlots: outSlots,
    ...(outUvs ? { uvs: outUvs } : {}),
  };
}

/**
 * Builds an editable polygon mesh (`polygon_mesh`) supporting triangles, quads, and
 * convex/concave N-gons, automatic crease-angle normal splitting, optional edge beveling,
 * and per-face multi-material slot grouping.
 */
export function buildPolygonMesh(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as PolygonMeshParams;
  const group = new THREE.Group();
  group.name = element.name || 'polygon_mesh';

  if (!p.vertices || p.vertices.length < 3 || !p.faces || p.faces.length < 1) {
    return group;
  }

  const baseVerts = p.vertices.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const cleanFaces: number[][] = [];
  const cleanSlots: Array<MaterialSlotName | undefined> = [];

  for (let f = 0; f < p.faces.length; f++) {
    const raw = p.faces[f];
    if (!Array.isArray(raw) || raw.length < 3) continue;
    const loop: number[] = [];
    for (let i = 0; i < raw.length; i++) {
      const idx = raw[i];
      if (!Number.isInteger(idx) || idx < 0 || idx >= baseVerts.length) continue;
      if (loop.length === 0 || loop[loop.length - 1] !== idx) {
        loop.push(idx);
      }
    }
    if (loop.length >= 2 && loop[0] === loop[loop.length - 1]) {
      loop.pop();
    }
    if (loop.length >= 3) {
      cleanFaces.push(loop);
      cleanSlots.push(p.faceSlots?.[f]);
    }
  }

  if (cleanFaces.length === 0) return group;

  const uvMode = p.uvMode ?? 'box';
  const validExplicitUvs: Vec2[] | undefined =
    uvMode === 'explicit' && Array.isArray(p.uvs) && p.uvs.length === baseVerts.length
      ? p.uvs
      : undefined;

  const edgeBevel = Math.max(0, Math.min(0.2, p.edgeBevel ?? 0));
  // Guard expensive topology beveling on very dense meshes (> 2500 faces) so UI never stalls
  const topo: BeveledPolyTopology =
    edgeBevel > 1e-4 && cleanFaces.length <= 2500
      ? applyPolygonEdgeBevel(baseVerts, cleanFaces, cleanSlots, edgeBevel, validExplicitUvs)
      : {
          vertices: baseVerts,
          faces: cleanFaces,
          faceSlots: cleanSlots,
          ...(validExplicitUvs ? { uvs: validExplicitUvs } : {}),
        };

  const primarySlot: MaterialSlotName = element.materialSlot ?? 'wall';
  const creaseAngle = Math.max(0, Math.min(180, p.creaseAngle ?? 35));
  const useExplicitUvs = Boolean(topo.uvs && topo.uvs.length === topo.vertices.length);

  // Partition triangulated faces by material slot
  const trisBySlot = new Map<MaterialSlotName, Array<[number, number, number]>>();
  for (let f = 0; f < topo.faces.length; f++) {
    const slot = topo.faceSlots[f] ?? primarySlot;
    const tris = triangulatePolygonFace(topo.vertices, topo.faces[f]);
    if (tris.length === 0) continue;
    let bucket = trisBySlot.get(slot);
    if (!bucket) {
      bucket = [];
      trisBySlot.set(slot, bucket);
    }
    for (let t = 0; t < tris.length; t++) bucket.push(tris[t]);
  }

  const slotEntries = Array.from(trisBySlot.entries());
  const posAll = new Float32Array(topo.vertices.length * 3);
  for (let i = 0; i < topo.vertices.length; i++) {
    posAll[i * 3] = topo.vertices[i].x;
    posAll[i * 3 + 1] = topo.vertices[i].y;
    posAll[i * 3 + 2] = topo.vertices[i].z;
  }
  let uvAll: Float32Array | null = null;
  if (useExplicitUvs && topo.uvs) {
    uvAll = new Float32Array(topo.vertices.length * 2);
    for (let i = 0; i < topo.vertices.length; i++) {
      uvAll[i * 2] = topo.uvs[i][0];
      uvAll[i * 2 + 1] = topo.uvs[i][1];
    }
  }

  for (let sIdx = 0; sIdx < slotEntries.length; sIdx++) {
    const [slot, tris] = slotEntries[sIdx];
    const indices: number[] = [];
    for (let t = 0; t < tris.length; t++) {
      indices.push(tris[t][0], tris[t][1], tris[t][2]);
    }

    const rawGeo = new THREE.BufferGeometry();
    rawGeo.setAttribute('position', new THREE.BufferAttribute(posAll.slice(), 3));
    if (uvAll) {
      rawGeo.setAttribute('uv', new THREE.BufferAttribute(uvAll.slice(), 2));
    }
    rawGeo.setIndex(indices);

    const creasedGeo = splitNormalsByCreaseAngle(rawGeo, creaseAngle);
    rawGeo.dispose();

    const creasedPos = creasedGeo.getAttribute('position');
    if (!creasedPos || creasedPos.count === 0) {
      creasedGeo.dispose();
      continue;
    }

    if (useExplicitUvs && creasedGeo.getAttribute('uv')) {
      // Preserve explicit curved-surface UVs computed by author/generator
    } else if (uvMode === 'planar') {
      const pos = creasedGeo.getAttribute('position');
      const uvs = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uvs[i * 2] = pos.getX(i);
        uvs[i * 2 + 1] = pos.getZ(i);
      }
      creasedGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    } else {
      applyWorldBoxUVs(creasedGeo, 1.0);
    }
    sanitizeGeometry(creasedGeo);

    const isPrimaryMesh = slotEntries.length === 1 || slot === primarySlot;
    const mat = resolveElementMaterial(element, ctx, slot, {
      isPrimary: isPrimaryMesh,
    });
    group.add(
      createStyledMesh(
        creasedGeo,
        mat,
        slotEntries.length === 1 ? 'polygon_mesh' : `polygon_mesh_${slot}`,
      ),
    );
  }

  return group;
}

// ============================================================================
// Interactive Polygon Builder & Direct Mesh Editing Helpers
// ============================================================================

export interface NearestEdgeInsertionResult {
  points: Vec2[];
  insertedIndex: number;
  edgeIndex: number;
}

/**
 * Inserts a new 2D vertex into a closed polygon contour by splitting whichever
 * edge segment `points[i] -> points[(i + 1) % n]` is closest to `newPt`.
 * When fewer than 3 vertices exist, appends `newPt` sequentially at the end.
 */
export function insertVertexOnNearestEdge(
  points: readonly Vec2[],
  newPt: Vec2,
): NearestEdgeInsertionResult {
  const next: Vec2[] = points.map(([x, z]) => [x, z]);
  const pt: Vec2 = [newPt[0], newPt[1]];

  if (next.length < 3) {
    next.push(pt);
    const insertedIndex = next.length - 1;
    const edgeIndex = Math.max(0, insertedIndex - 1);
    return { points: next, insertedIndex, edgeIndex };
  }

  const n = next.length;
  const [px, pz] = pt;
  let bestEdge = 0;
  let bestDistSq = Infinity;

  for (let i = 0; i < n; i++) {
    const [ax, az] = next[i];
    const [bx, bz] = next[(i + 1) % n];
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const t =
      lenSq > 1e-12
        ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq))
        : 0;
    const projX = ax + t * dx;
    const projZ = az + t * dz;
    const dSq = (px - projX) * (px - projX) + (pz - projZ) * (pz - projZ);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestEdge = i;
    }
  }

  const insertedIndex = bestEdge + 1;
  next.splice(insertedIndex, 0, pt);
  return { points: next, insertedIndex, edgeIndex: bestEdge };
}

export type PolyhedronPreset =
  | 'rock'
  | 'crystal'
  | 'pyramid'
  | 'icosahedron'
  | 'octahedron'
  | 'chamfer_cube';

export interface PolyhedronOptions {
  preset: PolyhedronPreset;
  subdivisions?: number;
  cragginess?: number;
  seed?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  flatBase?: boolean;
  edgeBevel?: number;
  creaseAngle?: number;
}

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

function compactIndexedMesh(
  verts: readonly THREE.Vector3[],
  faces: readonly number[][],
): { verts: THREE.Vector3[]; faces: number[][] } {
  const remap = new Int32Array(verts.length).fill(-1);
  const outVerts: THREE.Vector3[] = [];
  const outFaces: number[][] = [];

  for (let f = 0; f < faces.length; f++) {
    const loop = faces[f];
    if (loop.length < 3) continue;
    const mapped: number[] = [];
    for (let i = 0; i < loop.length; i++) {
      const oldIdx = loop[i];
      let newIdx = remap[oldIdx];
      if (newIdx === -1) {
        newIdx = outVerts.length;
        remap[oldIdx] = newIdx;
        outVerts.push(verts[oldIdx].clone());
      }
      mapped.push(newIdx);
    }
    outFaces.push(mapped);
  }
  return { verts: outVerts, faces: outFaces };
}

function subdivideTriMesh(
  srcVerts: THREE.Vector3[],
  srcFaces: number[][],
  iterations: number,
  projectSphereRadius?: number,
): { verts: THREE.Vector3[]; faces: number[][] } {
  if (iterations <= 0) return { verts: srcVerts, faces: srcFaces };

  // First fan-triangulate any quads/N-gons cleanly before midpoint subdivision
  let verts = srcVerts.map((v) => v.clone());
  let tris: number[][] = [];
  for (let f = 0; f < srcFaces.length; f++) {
    const face = srcFaces[f];
    if (face.length === 3) {
      tris.push([face[0], face[1], face[2]]);
    } else if (face.length > 3) {
      const split = triangulatePolygonFace(verts, face);
      for (let t = 0; t < split.length; t++) {
        tris.push([split[t][0], split[t][1], split[t][2]]);
      }
    }
  }

  for (let iter = 0; iter < iterations; iter++) {
    const edgeMid = new Map<string, number>();
    const getMid = (a: number, b: number): number => {
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      const existing = edgeMid.get(key);
      if (existing !== undefined) return existing;
      const mid = verts[a].clone().add(verts[b]).multiplyScalar(0.5);
      if (projectSphereRadius !== undefined) {
        const len = mid.length();
        if (len > 1e-6) {
          mid.multiplyScalar(projectSphereRadius / len);
        }
      }
      const idx = verts.length;
      verts.push(mid);
      edgeMid.set(key, idx);
      return idx;
    };

    const nextTris: number[][] = [];
    for (let t = 0; t < tris.length; t++) {
      const [a, b, c] = tris[t];
      const ab = getMid(a, b);
      const bc = getMid(b, c);
      const ca = getMid(c, a);
      nextTris.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    tris = nextTris;
  }

  return { verts, faces: tris };
}

function buildBasePolyhedron(
  preset: PolyhedronPreset,
  flatBase: boolean,
): { verts: THREE.Vector3[]; faces: number[][]; sphereRadius?: number } {
  if (preset === 'rock' || preset === 'icosahedron') {
    const r = 0.68;
    const phi = (1 + Math.sqrt(5)) / 2;
    const raw: Vec3[] = [
      [-1, phi, 0],
      [1, phi, 0],
      [-1, -phi, 0],
      [1, -phi, 0],
      [0, -1, phi],
      [0, 1, phi],
      [0, -1, -phi],
      [0, 1, -phi],
      [phi, 0, -1],
      [phi, 0, 1],
      [-phi, 0, -1],
      [-phi, 0, 1],
    ];
    const verts = raw.map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize().multiplyScalar(r));
    const faces: number[][] = [
      [0, 11, 5],
      [0, 5, 1],
      [0, 1, 7],
      [0, 7, 10],
      [0, 10, 11],
      [1, 5, 9],
      [5, 11, 4],
      [11, 10, 2],
      [10, 7, 6],
      [7, 1, 8],
      [3, 9, 4],
      [3, 4, 2],
      [3, 2, 6],
      [3, 6, 8],
      [3, 8, 9],
      [4, 9, 5],
      [2, 4, 11],
      [6, 2, 10],
      [8, 6, 7],
      [9, 8, 1],
    ];
    return { verts, faces, sphereRadius: r };
  }

  if (preset === 'octahedron') {
    const r = 0.68;
    if (flatBase) {
      const rb = r * 0.58;
      const yb = -r * 0.45;
      const verts = [
        new THREE.Vector3(0, r * 1.12, 0),
        new THREE.Vector3(r, 0, 0),
        new THREE.Vector3(0, 0, r),
        new THREE.Vector3(-r, 0, 0),
        new THREE.Vector3(0, 0, -r),
        new THREE.Vector3(rb, yb, 0),
        new THREE.Vector3(0, yb, rb),
        new THREE.Vector3(-rb, yb, 0),
        new THREE.Vector3(0, yb, -rb),
      ];
      const faces: number[][] = [
        [0, 2, 1],
        [0, 3, 2],
        [0, 4, 3],
        [0, 1, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 4, 8, 7],
        [4, 1, 5, 8],
        [5, 6, 7, 8],
      ];
      return { verts, faces };
    }
    const verts = [
      new THREE.Vector3(0, r * 1.12, 0),
      new THREE.Vector3(r, 0, 0),
      new THREE.Vector3(0, 0, r),
      new THREE.Vector3(-r, 0, 0),
      new THREE.Vector3(0, 0, -r),
      new THREE.Vector3(0, -r * 1.12, 0),
    ];
    const faces: number[][] = [
      [0, 2, 1],
      [0, 3, 2],
      [0, 4, 3],
      [0, 1, 4],
      [5, 1, 2],
      [5, 2, 3],
      [5, 3, 4],
      [5, 4, 1],
    ];
    return { verts, faces, sphereRadius: r };
  }

  if (preset === 'pyramid') {
    const h = 0.62;
    const verts = [
      new THREE.Vector3(-h, -0.52, -h),
      new THREE.Vector3(-h, -0.52, h),
      new THREE.Vector3(h, -0.52, h),
      new THREE.Vector3(h, -0.52, -h),
      new THREE.Vector3(0, 0.68, 0),
    ];
    const faces: number[][] = [
      [0, 3, 2, 1], // -Y bottom
      [0, 1, 4],
      [1, 2, 4],
      [2, 3, 4],
      [3, 0, 4],
    ];
    return { verts, faces };
  }

  if (preset === 'crystal') {
    const sides = 6;
    const rBot = 0.44;
    const rTop = 0.37;
    const verts: THREE.Vector3[] = [];
    const faces: number[][] = [];

    // Ring angles wind CCW when viewed from +Y: (cos(a), -sin(a))
    const lowerY = -0.42;
    const upperY = 0.44;
    const tipY = 0.88;

    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      verts.push(new THREE.Vector3(Math.cos(a) * rBot, lowerY, -Math.sin(a) * rBot));
    }
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      verts.push(new THREE.Vector3(Math.cos(a) * rTop, upperY, -Math.sin(a) * rTop));
    }
    const topApex = verts.length;
    verts.push(new THREE.Vector3(0, tipY, 0));

    // Side quads (outward normals) + top spire triangles
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      faces.push([i, j, sides + j, sides + i]);
      faces.push([sides + i, sides + j, topApex]);
    }

    if (flatBase) {
      const botFace: number[] = [];
      for (let i = sides - 1; i >= 0; i--) botFace.push(i);
      faces.push(botFace);
    } else {
      const botApex = verts.length;
      verts.push(new THREE.Vector3(0, -0.86, 0));
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        faces.push([j, i, botApex]);
      }
    }

    return { verts, faces };
  }

  // 'chamfer_cube': beveled 24-vertex cube (6 square faces + 12 bevel quads + 8 corner tris)
  const s = 0.56;
  const cubeVerts = [
    new THREE.Vector3(-s, -s, -s), // 0
    new THREE.Vector3(s, -s, -s),  // 1
    new THREE.Vector3(s, -s, s),   // 2
    new THREE.Vector3(-s, -s, s),  // 3
    new THREE.Vector3(-s, s, -s),  // 4
    new THREE.Vector3(s, s, -s),   // 5
    new THREE.Vector3(s, s, s),    // 6
    new THREE.Vector3(-s, s, s),   // 7
  ];
  const cubeFaces: number[][] = [
    [0, 1, 2, 3], // -Y
    [4, 7, 6, 5], // +Y
    [3, 2, 6, 7], // +Z
    [1, 0, 4, 5], // -Z
    [2, 1, 5, 6], // +X
    [0, 3, 7, 4], // -X
  ];
  const beveled = applyPolygonEdgeBevel(
    cubeVerts,
    cubeFaces,
    cubeFaces.map(() => undefined),
    0.15,
  );
  return compactIndexedMesh(beveled.vertices, beveled.faces);
}

/**
 * Computes signed volume of an indexed polygon mesh (`> 0` means outward CCW winding).
 */
function computeIndexedSignedVolume(
  verts: readonly THREE.Vector3[],
  faces: readonly number[][],
): number {
  let vol6 = 0;
  const cross = new THREE.Vector3();
  for (let f = 0; f < faces.length; f++) {
    const face = faces[f];
    if (face.length < 3) continue;
    const tris = triangulatePolygonFace(verts, face);
    for (let t = 0; t < tris.length; t++) {
      const [ia, ib, ic] = tris[t];
      const a = verts[ia];
      const b = verts[ib];
      const c = verts[ic];
      cross.crossVectors(b, c);
      vol6 += a.dot(cross);
    }
  }
  return vol6 / 6;
}

/**
 * Generates a watertight, grounded (`minY === 0`), outward-CCW 3D faceted polyhedron
 * (`PolygonMeshParams`) for rocks, crystals, pyramids, icosahedra, octahedra, and chamfer cubes.
 */
export function createPolyhedronPolygonMeshData(
  options: PolyhedronOptions,
): PolygonMeshParams {
  const preset = options.preset;
  const isRock = preset === 'rock';

  const subdivisions = Math.max(
    0,
    Math.min(2, Math.round(options.subdivisions ?? (isRock ? 1 : 0))),
  );
  const cragginess = Math.max(
    0,
    Math.min(0.65, options.cragginess ?? (isRock ? 0.26 : 0)),
  );
  const seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 42;
  const scaleX = Math.max(0.15, Math.min(4.0, options.scaleX ?? (isRock ? 1.1 : 1.0)));
  const scaleY = Math.max(0.15, Math.min(4.0, options.scaleY ?? (isRock ? 0.85 : 1.0)));
  const scaleZ = Math.max(0.15, Math.min(4.0, options.scaleZ ?? 1.0));
  const flatBase = options.flatBase ?? true;
  const edgeBevel = Math.max(0, Math.min(0.15, options.edgeBevel ?? 0.02));
  const creaseAngle = Math.max(0, Math.min(180, options.creaseAngle ?? 18));

  const base = buildBasePolyhedron(preset, flatBase);
  const { verts, faces } = subdivideTriMesh(
    base.verts,
    base.faces,
    subdivisions,
    base.sphereRadius,
  );

  // Deterministic seeded radial displacement with quantized directional noise
  // so shared spatial directions displace identically with zero cracks.
  if (cragginess > 1e-4) {
    const rand = mulberry32(seed);
    const waveCount = 7;
    const waves: Array<{
      dx: number;
      dy: number;
      dz: number;
      freq: number;
      phase: number;
      amp: number;
    }> = [];
    for (let w = 0; w < waveCount; w++) {
      const theta = rand() * Math.PI * 2;
      const u = rand() * 2 - 1;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      waves.push({
        dx: Math.cos(theta) * s,
        dy: u,
        dz: Math.sin(theta) * s,
        freq: 1.6 + rand() * 2.6,
        phase: rand() * Math.PI * 2,
        amp: (w < 3 ? 0.55 : 0.28) * (0.7 + rand() * 0.6),
      });
    }

    const dirJitterCache = new Map<string, number>();
    const dir = new THREE.Vector3();

    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      const len = v.length();
      if (len < 1e-6) continue;
      dir.copy(v).divideScalar(len);

      const qKey = `${Math.round(dir.x * 1e4)},${Math.round(dir.y * 1e4)},${Math.round(dir.z * 1e4)}`;
      let jitter = dirJitterCache.get(qKey);
      if (jitter === undefined) {
        // Deterministic hash from quantized direction + seed
        let h = (seed ^ 0x9e3779b9) >>> 0;
        for (let c = 0; c < qKey.length; c++) {
          h = Math.imul(h ^ qKey.charCodeAt(c), 0x01000193) >>> 0;
        }
        const localRand = mulberry32(h);
        jitter = localRand() * 2 - 1;
        dirJitterCache.set(qKey, jitter);
      }

      let waveSum = 0;
      let weightSum = 0;
      for (let w = 0; w < waves.length; w++) {
        const wv = waves[w];
        const dot = dir.x * wv.dx + dir.y * wv.dy + dir.z * wv.dz;
        waveSum += Math.sin(dot * wv.freq + wv.phase) * wv.amp;
        weightSum += wv.amp;
      }
      const normalizedWave = weightSum > 1e-6 ? waveSum / weightSum : 0;
      const noiseVal = normalizedWave * 0.68 + jitter * 0.32;
      const radialFactor = Math.max(0.38, Math.min(1.75, 1 + cragginess * noiseVal * 1.35));
      v.multiplyScalar(radialFactor);
    }
  }

  // Apply non-uniform scale
  for (let i = 0; i < verts.length; i++) {
    verts[i].set(verts[i].x * scaleX, verts[i].y * scaleY, verts[i].z * scaleZ);
  }

  // Flatten base smoothly onto cut plane so rocks & polyhedra sit flush on the ground
  if (flatBase && (preset === 'rock' || preset === 'icosahedron')) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < verts.length; i++) {
      if (verts[i].y < minY) minY = verts[i].y;
      if (verts[i].y > maxY) maxY = verts[i].y;
    }
    const spanY = maxY - minY;
    if (spanY > 1e-4) {
      const cutY = minY + spanY * 0.25;
      for (let i = 0; i < verts.length; i++) {
        if (verts[i].y < cutY) {
          verts[i].y = cutY;
        }
      }
    }
  } else if (
    flatBase &&
    cragginess > 1e-4 &&
    (preset === 'pyramid' || preset === 'chamfer_cube' || preset === 'octahedron')
  ) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < verts.length; i++) {
      if (verts[i].y < minY) minY = verts[i].y;
      if (verts[i].y > maxY) maxY = verts[i].y;
    }
    const spanY = maxY - minY;
    if (spanY > 1e-4) {
      const cutY = minY + spanY * 0.16;
      for (let i = 0; i < verts.length; i++) {
        if (verts[i].y < cutY) {
          verts[i].y = cutY;
        }
      }
    }
  }

  // Ground all vertices so minY === 0 strictly
  let finalMinY = Infinity;
  for (let i = 0; i < verts.length; i++) {
    if (verts[i].y < finalMinY) finalMinY = verts[i].y;
  }
  if (Number.isFinite(finalMinY)) {
    for (let i = 0; i < verts.length; i++) {
      verts[i].y -= finalMinY;
      if (Math.abs(verts[i].y) < 1e-6) verts[i].y = 0;
    }
  }

  // Ensure outward CCW face winding (positive signed volume)
  const signedVol = computeIndexedSignedVolume(verts, faces);
  if (signedVol < 0) {
    for (let f = 0; f < faces.length; f++) {
      faces[f].reverse();
    }
  }

  const outVertices: Vec3[] = verts.map((v) => [
    roundCoord(v.x),
    roundCoord(Math.max(0, v.y)),
    roundCoord(v.z),
  ]);

  return {
    vertices: outVertices,
    faces,
    creaseAngle,
    edgeBevel,
    uvMode: 'box',
  };
}

export interface ExtrudedPolygonOptions {
  points: Vec2[];
  height?: number;
  taperTop?: number;
  slopeTopX?: number;
  slopeTopZ?: number;
  edgeBevel?: number;
  creaseAngle?: number;
}

/**
 * Builds a clean, outward-facing `PolygonMeshParams` prism/frustum/wedge from a 2D XZ footprint
 * polygon (`points`), supporting height extrusion, top tapering, top X/Z sloping, edge beveling,
 * and crease angle smoothing. Used by the Interactive Polygon Builder UI (`PolygonEditorPanel`).
 */
export function createExtrudedPolygonMeshData(
  options: ExtrudedPolygonOptions,
): PolygonMeshParams {
  const rawPts = options.points.filter(
    (pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]),
  );
  // Deduplicate consecutive near-identical points
  const pts: Vec2[] = [];
  for (let i = 0; i < rawPts.length; i++) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(rawPts[i][0] - prev[0], rawPts[i][1] - prev[1]) > 1e-4) {
      pts.push([rawPts[i][0], rawPts[i][1]]);
    }
  }
  if (pts.length >= 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 1e-4) {
    pts.pop();
  }
  if (pts.length < 3) {
    pts.splice(0, pts.length, [-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0.5, -0.5]);
  }

  // Ensure negative signed area in (x, z) so top face loop winds CCW when viewed from +Y (+Y normal!)
  let area2 = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    area2 += x0 * z1 - x1 * z0;
  }
  if (area2 > 0) {
    pts.reverse();
  }

  const n = pts.length;
  const h = Math.max(0.05, options.height ?? 1.0);
  const taper = Math.max(0.05, Math.min(2.5, options.taperTop ?? 1.0));
  const sx = Math.max(-1, Math.min(1, options.slopeTopX ?? 0));
  const sz = Math.max(-1, Math.min(1, options.slopeTopZ ?? 0));

  let cx = 0;
  let cz = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    cx += pts[i][0];
    cz += pts[i][1];
    if (pts[i][0] < minX) minX = pts[i][0];
    if (pts[i][0] > maxX) maxX = pts[i][0];
    if (pts[i][1] < minZ) minZ = pts[i][1];
    if (pts[i][1] > maxZ) maxZ = pts[i][1];
  }
  cx /= n;
  cz /= n;
  const halfSpanX = Math.max(1e-4, (maxX - minX) * 0.5);
  const halfSpanZ = Math.max(1e-4, (maxZ - minZ) * 0.5);
  const midX = (minX + maxX) * 0.5;
  const midZ = (minZ + maxZ) * 0.5;

  const vertices: Vec3[] = [];
  // Bottom ring: 0 .. n-1 at y = 0
  for (let i = 0; i < n; i++) {
    vertices.push([roundCoord(pts[i][0]), 0, roundCoord(pts[i][1])]);
  }
  // Top ring: n .. 2n-1 with taper + slope
  for (let i = 0; i < n; i++) {
    const [px, pz] = pts[i];
    const tx = cx + (px - cx) * taper;
    const tz = cz + (pz - cz) * taper;
    const u = Math.max(-1, Math.min(1, (px - midX) / halfSpanX));
    const v = Math.max(-1, Math.min(1, (pz - midZ) / halfSpanZ));
    const topFactor = Math.max(
      0.04,
      1 - 0.5 * (Math.abs(sx) - sx * u + Math.abs(sz) - sz * v),
    );
    vertices.push([roundCoord(tx), roundCoord(h * topFactor), roundCoord(tz)]);
  }

  const faces: number[][] = [];
  // Bottom face (reversed loop -> -Y normal)
  const bottomFace: number[] = [];
  for (let i = n - 1; i >= 0; i--) bottomFace.push(i);
  faces.push(bottomFace);

  // Top face (forward loop -> +Y normal)
  const topFace: number[] = [];
  for (let i = 0; i < n; i++) topFace.push(n + i);
  faces.push(topFace);

  // Side quads (outward normals)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([i, j, n + j, n + i]);
  }

  return {
    vertices,
    faces,
    creaseAngle: Math.max(0, Math.min(180, options.creaseAngle ?? 35)),
    edgeBevel: Math.max(0, Math.min(0.2, options.edgeBevel ?? 0)),
    uvMode: 'box',
  };
}

/**
 * Extrudes the top-most face of a `PolygonMeshParams` upward by `extrudeHeight`
 * with optional scale around the face centroid, adding watertight side quads.
 */
export function extrudePolygonTopFace(
  params: PolygonMeshParams,
  extrudeHeight = 0.4,
  scale = 1.0,
): PolygonMeshParams {
  if (!params.vertices.length || !params.faces.length) return params;

  const verts = params.vertices.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  let bestIdx = -1;
  let bestScore = -Infinity;

  for (let f = 0; f < params.faces.length; f++) {
    const face = params.faces[f];
    if (face.length < 3) continue;
    let avgY = 0;
    for (let i = 0; i < face.length; i++) {
      avgY += verts[face[i]]?.y ?? 0;
    }
    avgY /= face.length;
    const normal = computeNewellNormal(verts, face);
    // Strongly prefer upward-facing top faces, breaking ties by highest Y
    const score = avgY + (normal.y > 0.25 ? 100 + normal.y : 0);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = f;
    }
  }

  if (bestIdx < 0) return params;

  const topFace = params.faces[bestIdx];
  const k = topFace.length;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < k; i++) {
    const v = params.vertices[topFace[i]];
    cx += v[0];
    cy += v[1];
    cz += v[2];
  }
  cx /= k;
  cy /= k;
  cz /= k;

  const nextVertices: Vec3[] = params.vertices.map((v) => [v[0], v[1], v[2]]);
  const newTopLoop: number[] = [];
  const safeScale = Math.max(0.05, Math.min(2.5, scale));

  for (let i = 0; i < k; i++) {
    const v = params.vertices[topFace[i]];
    const nx = roundCoord(cx + (v[0] - cx) * safeScale);
    const ny = roundCoord(v[1] + extrudeHeight);
    const nz = roundCoord(cz + (v[2] - cz) * safeScale);
    newTopLoop.push(nextVertices.length);
    nextVertices.push([nx, ny, nz]);
  }

  const nextFaces = params.faces.map((f) => [...f]);
  const nextFaceSlots = params.faceSlots ? [...params.faceSlots] : undefined;
  const topSlot = nextFaceSlots?.[bestIdx];

  // Replace old top face with lifted top face
  nextFaces[bestIdx] = newTopLoop;

  // Add side quads connecting old top loop to new lifted loop
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    nextFaces.push([topFace[i], topFace[j], newTopLoop[j], newTopLoop[i]]);
    if (nextFaceSlots) {
      nextFaceSlots.push(topSlot ?? 'wall');
    }
  }

  return {
    ...params,
    vertices: nextVertices,
    faces: nextFaces,
    ...(nextFaceSlots ? { faceSlots: nextFaceSlots } : {}),
  };
}

/**
 * Extracts a clean, welded `PolygonMeshParams` from any Three.js `Object3D` tree
 * (used by «Конвертировать в полигоны» in `ElementsTab`).
 * Skips VFX and `THREE.InstancedMesh` objects, and returns `null` when the face count
 * exceeds `maxFaces` or no valid polygonal triangles exist.
 */
export function extractPolygonMeshDataFromObject(
  root: THREE.Object3D,
  fallbackSlot?: MaterialSlotName,
  maxFaces = 5000,
): PolygonMeshParams | null {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const localMat = new THREE.Matrix4();
  const tmpV = new THREE.Vector3();

  const vertMap = new Map<string, number>();
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  const faceSlots: MaterialSlotName[] = [];
  const distinctSlots = new Set<MaterialSlotName>();
  let exceededBudget = false;

  const getOrAddVert = (x: number, y: number, z: number): number => {
    const rx = roundCoord(x);
    const ry = roundCoord(y);
    const rz = roundCoord(z);
    const key = `${Math.round(rx * 1e4)},${Math.round(ry * 1e4)},${Math.round(rz * 1e4)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = vertices.length;
      vertMap.set(key, idx);
      vertices.push([rx, ry, rz]);
    }
    return idx;
  };

  root.traverse((child) => {
    if (exceededBudget) return;
    if (!(child instanceof THREE.Mesh) || !child.visible) return;
    if (child instanceof THREE.InstancedMesh) return;
    if (child.userData?.isVfx) return;
    const geo = child.geometry;
    if (!geo) return;
    const pos = geo.getAttribute('position');
    if (!pos || pos.count < 3) return;

    localMat.multiplyMatrices(invRoot, child.matrixWorld);
    const slot =
      (child.material && !Array.isArray(child.material)
        ? (child.material.userData?.slot as MaterialSlotName | undefined)
        : undefined) ?? fallbackSlot;

    const index = geo.index;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      if (maxFaces > 0 && faces.length >= maxFaces) {
        exceededBudget = true;
        return;
      }
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      tmpV.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0)).applyMatrix4(localMat);
      const a = getOrAddVert(tmpV.x, tmpV.y, tmpV.z);
      tmpV.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1)).applyMatrix4(localMat);
      const b = getOrAddVert(tmpV.x, tmpV.y, tmpV.z);
      tmpV.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2)).applyMatrix4(localMat);
      const c = getOrAddVert(tmpV.x, tmpV.y, tmpV.z);

      if (a === b || b === c || a === c) continue;
      faces.push([a, b, c]);
      if (slot) {
        faceSlots.push(slot);
        distinctSlots.add(slot);
      }
    }
  });

  if (exceededBudget || vertices.length < 3 || faces.length === 0) {
    return null;
  }

  return {
    vertices,
    faces,
    creaseAngle: 35,
    edgeBevel: 0,
    ...(distinctSlots.size > 1 && faceSlots.length === faces.length
      ? { faceSlots }
      : {}),
    uvMode: 'box',
  };
}
