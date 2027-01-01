#!/usr/bin/env node
/**
 * Sculta -> Node.js GLB Pipeline -> sxz (Zero Dependencies, 0 Python, 100% Portable)
 *
 * Takes a multi-group Sculta `--scene` GLB (or any GLB), splits it into bottom-center
 * pivot-centered modular GLBs for sxz Outliner editability, and performs:
 *   1. Per-material draw-call batching inside each module (preserves all sxz MaterialSlot names)
 *   2. Exact vertex welding + watertight topology audit (open / non-manifold edge check)
 *   3. Crisp crease-angle normal reconstruction (smooth curved surfaces, sharp architecture)
 *   4. Automatic Garland-Heckbert QEM Auto-LOD1 (50%) & Auto-LOD2 (28%) with manifold link
 *      guard, normal-flip guard, and automatic protection for decals/text/fine props
 *   5. Inter-module grounded/contact floating audit + manifest.json & qa.json output
 *
 * Runs anywhere with Node.js (including portable `runtime/node.exe app/glb-pipeline.cjs`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

// ============================================================================
// 1. CLI Argument Parser
// ============================================================================

function printHelp() {
  console.log(`Usage:
  node scripts/glb-pipeline.mjs <input.glb> <out_dir> [--spec <modules.json> | --auto-spec] [options]

Options:
  --spec <path>           Module split spec JSON (if omitted, --auto-spec is used)
  --auto-spec             Automatically group GLB leaf nodes by top-level group prefix
  --emit-blueprint <path> Write a valid starter sxz blueprint.json with glb_mesh + lods
  --url-prefix <prefix>   URL prefix for manifest/blueprint assets (e.g. /api/buildings/<slug>/assets)
  --manifest <path>       Output manifest JSON path
  --qa-out <path>         Output 3D QA report JSON path
  --crease-angle <deg>    Crease angle threshold in degrees (default: 45)
  --lod1-ratio <0..1>     Target triangle ratio for LOD1 (default: 0.50)
  --lod2-ratio <0..1>     Target triangle ratio for LOD2 (default: 0.28)
  --no-lods               Skip generating _lod1.glb and _lod2.glb
  -h, --help              Show this help
`);
}

function parseArgs(argv) {
  const args = {
    inputGlb: '',
    outDir: '',
    spec: '',
    autoSpec: false,
    emitBlueprint: '',
    urlPrefix: '',
    manifest: '',
    qaOut: '',
    creaseAngle: 45,
    lod1Ratio: 0.50,
    lod2Ratio: 0.28,
    noLods: false,
    help: false,
  };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      args.help = true;
    } else if (a === '--spec') {
      args.spec = argv[++i] ?? '';
    } else if (a === '--auto-spec') {
      args.autoSpec = true;
    } else if (a === '--emit-blueprint') {
      args.emitBlueprint = argv[++i] ?? '';
    } else if (a === '--url-prefix') {
      args.urlPrefix = argv[++i] ?? '';
    } else if (a === '--manifest') {
      args.manifest = argv[++i] ?? '';
    } else if (a === '--qa-out') {
      args.qaOut = argv[++i] ?? '';
    } else if (a === '--crease-angle') {
      args.creaseAngle = Number(argv[++i] ?? 45);
    } else if (a === '--lod1-ratio') {
      args.lod1Ratio = Number(argv[++i] ?? 0.50);
    } else if (a === '--lod2-ratio') {
      args.lod2Ratio = Number(argv[++i] ?? 0.28);
    } else if (a === '--no-lods') {
      args.noLods = true;
    } else if (!a.startsWith('-')) {
      pos.push(a);
    }
  }
  args.inputGlb = pos[0] ?? '';
  args.outDir = pos[1] ?? '';
  return args;
}

// ============================================================================
// 2. GLB v2 Reader / Writer (Pure Node.js Buffer)
// ============================================================================

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const TYPE_NUM_COMPS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16,
};

const COMP_BYTE_SIZE = {
  5120: 1, // INT8
  5121: 1, // UINT8
  5122: 2, // INT16
  5123: 2, // UINT16
  5125: 4, // UINT32
  5126: 4, // FLOAT32
};

function readGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.readUInt32LE(0);
  if (magic !== GLB_MAGIC) {
    throw new Error(`Not a valid GLB file: ${filePath}`);
  }
  const totalLen = buf.readUInt32LE(8);
  let offset = 12;
  let gltf = null;
  let bin = Buffer.alloc(0);
  while (offset < totalLen) {
    const chunkLen = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + chunkLen;
    if (chunkType === CHUNK_JSON) {
      gltf = JSON.parse(buf.subarray(start, end).toString('utf8'));
    } else if (chunkType === CHUNK_BIN) {
      bin = buf.subarray(start, end);
    }
    offset = end;
  }
  if (!gltf) throw new Error(`Missing JSON chunk in GLB: ${filePath}`);
  return { gltf, bin };
}

function writeGlb(filePath, gltfJson, binBuf) {
  const rawJson = Buffer.from(JSON.stringify(gltfJson), 'utf8');
  const jsonPad = (4 - (rawJson.length % 4)) % 4;
  const jsonChunk = jsonPad > 0 ? Buffer.concat([rawJson, Buffer.alloc(jsonPad, 0x20)]) : rawJson;

  const binPad = (4 - (binBuf.length % 4)) % 4;
  const binChunk = binPad > 0 ? Buffer.concat([binBuf, Buffer.alloc(binPad, 0)]) : binBuf;

  const totalLen = 12 + 8 + jsonChunk.length + (binChunk.length > 0 ? 8 + binChunk.length : 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonChunk.length, 0);
  jsonHdr.writeUInt32LE(CHUNK_JSON, 4);

  const parts = [header, jsonHdr, jsonChunk];
  if (binChunk.length > 0) {
    const binHdr = Buffer.alloc(8);
    binHdr.writeUInt32LE(binChunk.length, 0);
    binHdr.writeUInt32LE(CHUNK_BIN, 4);
    parts.push(binHdr, binChunk);
  }

  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  const out = Buffer.concat(parts);
  fs.writeFileSync(filePath, out);
  return out.length;
}

function readAccessor(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const baseOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const count = acc.count;
  const compType = acc.componentType;
  const ncomp = TYPE_NUM_COMPS[acc.type];
  const compBytes = COMP_BYTE_SIZE[compType];
  const elemBytes = compBytes * ncomp;
  const stride = bv.byteStride ?? elemBytes;

  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const isFloat = compType === 5126;
  const out = isFloat ? new Float64Array(count * ncomp) : new Uint32Array(count * ncomp);

  for (let i = 0; i < count; i++) {
    const elemOff = baseOffset + i * stride;
    for (let c = 0; c < ncomp; c++) {
      const off = elemOff + c * compBytes;
      let v = 0;
      if (compType === 5126) v = dv.getFloat32(off, true);
      else if (compType === 5123) v = dv.getUint16(off, true);
      else if (compType === 5125) v = dv.getUint32(off, true);
      else if (compType === 5121) v = dv.getUint8(off);
      else if (compType === 5122) v = dv.getInt16(off, true);
      else if (compType === 5120) v = dv.getInt8(off);
      out[i * ncomp + c] = v;
    }
  }
  return out;
}

// ============================================================================
// 3. 4x4 Column-Major Matrix Helpers & Scene Traversal
// ============================================================================

function mat4Identity() {
  return new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

function mat4Mul(a, b) {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[row] * b0 +
        a[4 + row] * b1 +
        a[8 + row] * b2 +
        a[12 + row] * b3;
    }
  }
  return out;
}

function nodeLocalMatrix(node) {
  if (node.matrix && node.matrix.length === 16) {
    return Float64Array.from(node.matrix);
  }
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];

  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;

  const m = new Float64Array(16);
  m[0] = (1 - (yy + zz)) * sx;
  m[1] = (xy + wz) * sx;
  m[2] = (xz - wy) * sx;
  m[3] = 0;

  m[4] = (xy - wz) * sy;
  m[5] = (1 - (xx + zz)) * sy;
  m[6] = (yz + wx) * sy;
  m[7] = 0;

  m[8] = (xz + wy) * sz;
  m[9] = (yz - wx) * sz;
  m[10] = (1 - (xx + yy)) * sz;
  m[11] = 0;

  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  m[15] = 1;
  return m;
}

function mat3Det(m) {
  return (
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[4] * (m[1] * m[10] - m[2] * m[9]) +
    m[8] * (m[1] * m[6] - m[2] * m[5])
  );
}

function collectMeshLeaves(gltf, bin) {
  const nodes = gltf.nodes ?? [];
  const scene = (gltf.scenes ?? [])[gltf.scene ?? 0];
  const materials = gltf.materials ?? [];
  const leaves = [];

  function walk(nodeIdx, parentPath, parentMat) {
    const node = nodes[nodeIdx];
    const name = node.name ?? `node_${nodeIdx}`;
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    const worldMat = mat4Mul(parentMat, nodeLocalMatrix(node));

    if (node.mesh !== undefined) {
      const mesh = gltf.meshes[node.mesh];
      const bMin = [Infinity, Infinity, Infinity];
      const bMax = [-Infinity, -Infinity, -Infinity];
      const primsData = [];
      const detNeg = mat3Det(worldMat) < 0;

      for (const prim of mesh.primitives ?? []) {
        const posAcc = prim.attributes?.POSITION;
        if (posAcc === undefined) continue;
        const pts = readAccessor(gltf, bin, posAcc);
        const vCount = pts.length / 3;
        if (vCount === 0) continue;

        const wpts = new Float64Array(vCount * 3);
        const m0 = worldMat[0], m1 = worldMat[1], m2 = worldMat[2];
        const m4 = worldMat[4], m5 = worldMat[5], m6 = worldMat[6];
        const m8 = worldMat[8], m9 = worldMat[9], m10 = worldMat[10];
        const m12 = worldMat[12], m13 = worldMat[13], m14 = worldMat[14];

        for (let i = 0; i < vCount; i++) {
          const px = pts[i * 3];
          const py = pts[i * 3 + 1];
          const pz = pts[i * 3 + 2];
          const wx = m0 * px + m4 * py + m8 * pz + m12;
          const wy = m1 * px + m5 * py + m9 * pz + m13;
          const wz = m2 * px + m6 * py + m10 * pz + m14;
          wpts[i * 3] = wx;
          wpts[i * 3 + 1] = wy;
          wpts[i * 3 + 2] = wz;
          if (wx < bMin[0]) bMin[0] = wx;
          if (wy < bMin[1]) bMin[1] = wy;
          if (wz < bMin[2]) bMin[2] = wz;
          if (wx > bMax[0]) bMax[0] = wx;
          if (wy > bMax[1]) bMax[1] = wy;
          if (wz > bMax[2]) bMax[2] = wz;
        }

        let idx;
        if (prim.indices !== undefined) {
          idx = readAccessor(gltf, bin, prim.indices);
        } else {
          idx = new Uint32Array(vCount);
          for (let i = 0; i < vCount; i++) idx[i] = i;
        }
        const tCount = Math.floor(idx.length / 3);
        if (tCount === 0) continue;

        const tris = new Uint32Array(tCount * 3);
        for (let t = 0; t < tCount; t++) {
          const i0 = idx[t * 3];
          const i1 = idx[t * 3 + 1];
          const i2 = idx[t * 3 + 2];
          tris[t * 3] = i0;
          tris[t * 3 + 1] = detNeg ? i2 : i1;
          tris[t * 3 + 2] = detNeg ? i1 : i2;
        }

        const matIdx = prim.material;
        const matObj =
          matIdx !== undefined && matIdx < materials.length
            ? structuredClone(materials[matIdx])
            : { name: 'default' };
        const matName = matObj.name ?? `mat_${matIdx ?? 0}`;

        primsData.push({
          positions: wpts,
          indices: tris,
          materialName: matName,
          materialDict: matObj,
        });
      }

      if (primsData.length > 0) {
        leaves.push({
          nodeIdx,
          name,
          path: fullPath,
          bboxMin: bMin,
          bboxMax: bMax,
          primitives: primsData,
        });
      }
    }

    for (const childIdx of node.children ?? []) {
      walk(childIdx, fullPath, worldMat);
    }
  }

  for (const rootIdx of scene?.nodes ?? []) {
    walk(rootIdx, '', mat4Identity());
  }
  return leaves;
}

// ============================================================================
// 4. Exact Vertex Welding & Watertight Topology Inspection
// ============================================================================

function weldMesh(positions, indices, quant = 1e5) {
  const vCount = positions.length / 3;
  const remap = new Uint32Array(vCount);
  const map = new Map();
  const outPos = [];

  for (let i = 0; i < vCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const key = `${Math.round(x * quant)},${Math.round(y * quant)},${Math.round(z * quant)}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = outPos.length / 3;
      map.set(key, idx);
      outPos.push(x, y, z);
    }
    remap[i] = idx;
  }

  const outTris = [];
  for (let t = 0; t < indices.length; t += 3) {
    const a = remap[indices[t]];
    const b = remap[indices[t + 1]];
    const c = remap[indices[t + 2]];
    if (a === b || b === c || c === a) continue;
    outTris.push(a, b, c);
  }

  return {
    positions: Float64Array.from(outPos),
    indices: Uint32Array.from(outTris),
  };
}

function inspectTopology(positions, indices) {
  const edgeCounts = new Map();
  const vCount = positions.length / 3;
  let area = 0;
  let volume6 = 0;

  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];

    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    area += 0.5 * Math.hypot(nx, ny, nz);

    volume6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx);

    const edges = [
      a < b ? a * vCount + b : b * vCount + a,
      b < c ? b * vCount + c : c * vCount + b,
      c < a ? c * vCount + a : a * vCount + c,
    ];
    for (let k = 0; k < 3; k++) {
      const ek = edges[k];
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const cnt of edgeCounts.values()) {
    if (cnt === 1) openEdges++;
    else if (cnt > 2) nonManifoldEdges++;
  }

  return {
    closed: openEdges === 0 && nonManifoldEdges === 0,
    openEdges,
    nonManifoldEdges,
    area,
    volume: Math.abs(volume6) / 6.0,
  };
}

// ============================================================================
// 5. Garland-Heckbert QEM Edge-Collapse Simplifier (Pure JS, Manifold-Safe)
// ============================================================================

class MinHeap {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  push(item) {
    const arr = this.items;
    arr.push(item);
    let i = arr.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (arr[p].cost <= arr[i].cost) break;
      const tmp = arr[p];
      arr[p] = arr[i];
      arr[i] = tmp;
      i = p;
    }
  }
  pop() {
    const arr = this.items;
    if (arr.length === 0) return null;
    const top = arr[0];
    const last = arr.pop();
    if (arr.length > 0) {
      arr[0] = last;
      let i = 0;
      const n = arr.length;
      while (true) {
        let smallest = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && arr[l].cost < arr[smallest].cost) smallest = l;
        if (r < n && arr[r].cost < arr[smallest].cost) smallest = r;
        if (smallest === i) break;
        const tmp = arr[i];
        arr[i] = arr[smallest];
        arr[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

function addPlaneQuadric(Q, vi, a, b, c, d, weight) {
  const o = vi * 10;
  Q[o + 0] += a * a * weight;
  Q[o + 1] += a * b * weight;
  Q[o + 2] += a * c * weight;
  Q[o + 3] += a * d * weight;
  Q[o + 4] += b * b * weight;
  Q[o + 5] += b * c * weight;
  Q[o + 6] += b * d * weight;
  Q[o + 7] += c * c * weight;
  Q[o + 8] += c * d * weight;
  Q[o + 9] += d * d * weight;
}

function evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, x, y, z) {
  return (
    q0 * x * x +
    2 * q1 * x * y +
    2 * q2 * x * z +
    2 * q3 * x +
    q4 * y * y +
    2 * q5 * y * z +
    2 * q6 * y +
    q7 * z * z +
    2 * q8 * z +
    q9
  );
}

function computeCollapseCandidate(u, v, pos, Q, isBorder) {
  const ou = u * 10;
  const ov = v * 10;
  const q0 = Q[ou + 0] + Q[ov + 0];
  const q1 = Q[ou + 1] + Q[ov + 1];
  const q2 = Q[ou + 2] + Q[ov + 2];
  const q3 = Q[ou + 3] + Q[ov + 3];
  const q4 = Q[ou + 4] + Q[ov + 4];
  const q5 = Q[ou + 5] + Q[ov + 5];
  const q6 = Q[ou + 6] + Q[ov + 6];
  const q7 = Q[ou + 7] + Q[ov + 7];
  const q8 = Q[ou + 8] + Q[ov + 8];
  const q9 = Q[ou + 9] + Q[ov + 9];

  const ux = pos[u * 3], uy = pos[u * 3 + 1], uz = pos[u * 3 + 2];
  const vx = pos[v * 3], vy = pos[v * 3 + 1], vz = pos[v * 3 + 2];

  // Try exact linear solve if non-singular and neither vertex is pinned border
  if (!isBorder[u] && !isBorder[v]) {
    const det =
      q0 * (q4 * q7 - q5 * q5) -
      q1 * (q1 * q7 - q5 * q2) +
      q2 * (q1 * q5 - q4 * q2);
    if (Math.abs(det) > 1e-10) {
      const inv = -1.0 / det;
      const rx =
        (q3 * (q4 * q7 - q5 * q5) -
          q1 * (q6 * q7 - q5 * q8) +
          q2 * (q6 * q5 - q4 * q8)) *
        inv;
      const ry =
        (q0 * (q6 * q7 - q5 * q8) -
          q3 * (q1 * q7 - q5 * q2) +
          q2 * (q1 * q8 - q6 * q2)) *
        inv;
      const rz =
        (q0 * (q4 * q8 - q5 * q6) -
          q1 * (q1 * q8 - q6 * q2) +
          q3 * (q1 * q5 - q4 * q2)) *
        inv;
      const edgeLen = Math.hypot(vx - ux, vy - uy, vz - uz);
      const midX = 0.5 * (ux + vx), midY = 0.5 * (uy + vy), midZ = 0.5 * (uz + vz);
      if (Math.hypot(rx - midX, ry - midY, rz - midZ) <= edgeLen * 1.15) {
        const c = Math.max(0, evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, rx, ry, rz));
        return { x: rx, y: ry, z: rz, cost: c };
      }
    }
  }

  // Fallback: best of u, v, midpoint (prefer pinned border vertex if only one is border)
  const cu = Math.max(0, evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, ux, uy, uz));
  const cv = Math.max(0, evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, vx, vy, vz));
  if (isBorder[u] && !isBorder[v]) return { x: ux, y: uy, z: uz, cost: cu };
  if (isBorder[v] && !isBorder[u]) return { x: vx, y: vy, z: vz, cost: cv };

  const mx = 0.5 * (ux + vx), my = 0.5 * (uy + vy), mz = 0.5 * (uz + vz);
  const cm = Math.max(0, evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, mx, my, mz));
  if (cu <= cv && cu <= cm) return { x: ux, y: uy, z: uz, cost: cu };
  if (cv <= cm) return { x: vx, y: vy, z: vz, cost: cv };
  return { x: mx, y: my, z: mz, cost: cm };
}

function simplifyMeshQem(positions, indices, targetTris, creaseDeg = 45) {
  const nVerts = positions.length / 3;
  const nTris = indices.length / 3;
  if (nTris <= targetTris || nTris <= 16) {
    return { positions, indices };
  }

  const pos = Float64Array.from(positions);
  const tris = Int32Array.from(indices);
  const triAlive = new Uint8Array(nTris).fill(1);
  const vertAlive = new Uint8Array(nVerts).fill(1);
  const vertVer = new Int32Array(nVerts);
  const isBorder = new Uint8Array(nVerts);
  const Q = new Float64Array(nVerts * 10);

  // Per-vertex incident triangle lists
  const vTris = Array.from({ length: nVerts }, () => []);
  const fNorms = new Float64Array(nTris * 3);
  const edgeTris = new Map();

  for (let t = 0; t < nTris; t++) {
    const a = tris[t * 3];
    const b = tris[t * 3 + 1];
    const c = tris[t * 3 + 2];
    vTris[a].push(t);
    vTris[b].push(t);
    vTris[c].push(t);

    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
    const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      const inv = 1.0 / len;
      const ux = nx * inv, uy = ny * inv, uz = nz * inv;
      fNorms[t * 3] = ux;
      fNorms[t * 3 + 1] = uy;
      fNorms[t * 3 + 2] = uz;
      const d = -(ux * ax + uy * ay + uz * az);
      const w = len * 0.5;
      addPlaneQuadric(Q, a, ux, uy, uz, d, w);
      addPlaneQuadric(Q, b, ux, uy, uz, d, w);
      addPlaneQuadric(Q, c, ux, uy, uz, d, w);
    }

    const pairs = [[a, b], [b, c], [c, a]];
    for (let k = 0; k < 3; k++) {
      const u = pairs[k][0] < pairs[k][1] ? pairs[k][0] : pairs[k][1];
      const v = pairs[k][0] < pairs[k][1] ? pairs[k][1] : pairs[k][0];
      const key = u * nVerts + v;
      let list = edgeTris.get(key);
      if (!list) {
        list = [];
        edgeTris.set(key, list);
      }
      list.push(t);
    }
  }

  // Add penalty quadrics along boundary edges and sharp architectural creases
  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180);
  const heap = new MinHeap();

  for (const [key, list] of edgeTris.entries()) {
    const u = Math.floor(key / nVerts);
    const v = key - u * nVerts;
    const ux = pos[u * 3], uy = pos[u * 3 + 1], uz = pos[u * 3 + 2];
    const vx = pos[v * 3], vy = pos[v * 3 + 1], vz = pos[v * 3 + 2];
    const ex = vx - ux, ey = vy - uy, ez = vz - uz;
    const elen = Math.hypot(ex, ey, ez);

    if (list.length === 1) {
      isBorder[u] = 1;
      isBorder[v] = 1;
      const t0 = list[0];
      const fnx = fNorms[t0 * 3], fny = fNorms[t0 * 3 + 1], fnz = fNorms[t0 * 3 + 2];
      const px = ey * fnz - ez * fny;
      const py = ez * fnx - ex * fnz;
      const pz = ex * fny - ey * fnx;
      const plen = Math.hypot(px, py, pz);
      if (plen > 1e-12) {
        const ax = px / plen, ay = py / plen, az = pz / plen;
        const d = -(ax * ux + ay * uy + az * uz);
        const w = elen * elen * 100.0;
        addPlaneQuadric(Q, u, ax, ay, az, d, w);
        addPlaneQuadric(Q, v, ax, ay, az, d, w);
      }
    } else if (list.length === 2) {
      const t0 = list[0], t1 = list[1];
      const dot =
        fNorms[t0 * 3] * fNorms[t1 * 3] +
        fNorms[t0 * 3 + 1] * fNorms[t1 * 3 + 1] +
        fNorms[t0 * 3 + 2] * fNorms[t1 * 3 + 2];
      if (dot < cosCrease && elen > 1e-10) {
        // Sharp architectural ridge: preserve silhouette sharpness during decimation
        const avgNx = fNorms[t0 * 3] + fNorms[t1 * 3];
        const avgNy = fNorms[t0 * 3 + 1] + fNorms[t1 * 3 + 1];
        const avgNz = fNorms[t0 * 3 + 2] + fNorms[t1 * 3 + 2];
        const px = ey * avgNz - ez * avgNy;
        const py = ez * avgNx - ex * avgNz;
        const pz = ex * avgNy - ey * avgNx;
        const plen = Math.hypot(px, py, pz);
        if (plen > 1e-12) {
          const ax = px / plen, ay = py / plen, az = pz / plen;
          const d = -(ax * ux + ay * uy + az * uz);
          const w = elen * elen * 3.0;
          addPlaneQuadric(Q, u, ax, ay, az, d, w);
          addPlaneQuadric(Q, v, ax, ay, az, d, w);
        }
      }
    }
  }

  // Push all initial edges into min-heap
  for (const key of edgeTris.keys()) {
    const u = Math.floor(key / nVerts);
    const v = key - u * nVerts;
    const cand = computeCollapseCandidate(u, v, pos, Q, isBorder);
    heap.push({ u, v, vu: 0, vv: 0, x: cand.x, y: cand.y, z: cand.z, cost: cand.cost });
  }

  let aliveTris = nTris;
  const neighU = new Set();
  const neighV = new Set();

  while (aliveTris > targetTris && heap.size > 0) {
    const item = heap.pop();
    const { u, v, vu, vv, x, y, z } = item;
    if (!vertAlive[u] || !vertAlive[v]) continue;
    if (vertVer[u] !== vu || vertVer[v] !== vv) continue;

    // Collect live neighbors & shared triangles to verify manifold link condition
    neighU.clear();
    neighV.clear();
    let sharedTris = 0;

    const uList = vTris[u];
    for (let i = 0; i < uList.length; i++) {
      const t = uList[i];
      if (!triAlive[t]) continue;
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      if (a === v || b === v || c === v) {
        sharedTris++;
      } else {
        if (a !== u) neighU.add(a);
        if (b !== u) neighU.add(b);
        if (c !== u) neighU.add(c);
      }
    }
    if (sharedTris === 0 || sharedTris > 2) continue;

    const vList = vTris[v];
    for (let i = 0; i < vList.length; i++) {
      const t = vList[i];
      if (!triAlive[t]) continue;
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      if (a === u || b === u || c === u) continue;
      if (a !== v) neighV.add(a);
      if (b !== v) neighV.add(b);
      if (c !== v) neighV.add(c);
    }

    // Link condition: common neighbors of u and v MUST equal sharedTris (preserves watertight manifold!)
    let commonNeigh = 0;
    for (const w of neighU) {
      if (neighV.has(w)) commonNeigh++;
    }
    // Each shared triangle contributes 1 opposite vertex in BOTH neighU and neighV ONLY if we included shared tris,
    // since we skipped shared tris above, commonNeigh must be 0! Wait: the opposite vertex `w` of a shared triangle (u,v,w)
    // IS also neighbor of u through OTHER triangles around u (and of v through OTHER triangles around v).
    // Let's count common neighbors across ALL live triangles cleanly!
    neighU.clear();
    neighV.clear();
    for (let i = 0; i < uList.length; i++) {
      const t = uList[i];
      if (!triAlive[t]) continue;
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      if (a !== u && a !== v) neighU.add(a);
      if (b !== u && b !== v) neighU.add(b);
      if (c !== u && c !== v) neighU.add(c);
    }
    for (let i = 0; i < vList.length; i++) {
      const t = vList[i];
      if (!triAlive[t]) continue;
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      if (a !== u && a !== v) neighV.add(a);
      if (b !== u && b !== v) neighV.add(b);
      if (c !== u && c !== v) neighV.add(c);
    }
    commonNeigh = 0;
    for (const w of neighU) {
      if (neighV.has(w)) commonNeigh++;
    }
    if (commonNeigh !== sharedTris) continue;

    // Prevent collapsing two border vertices across an interior edge
    if (isBorder[u] && isBorder[v] && sharedTris > 1) continue;

    // Normal-flip guard on all surviving triangles incident to u or v
    let flipped = false;
    const checkLists = [uList, vList];
    for (let li = 0; li < 2 && !flipped; li++) {
      const list = checkLists[li];
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (!triAlive[t]) continue;
        const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
        const hasU = a === u || b === u || c === u;
        const hasV = a === v || b === v || c === v;
        if (hasU && hasV) continue; // will be removed

        const ax = a === u || a === v ? x : pos[a * 3];
        const ay = a === u || a === v ? y : pos[a * 3 + 1];
        const az = a === u || a === v ? z : pos[a * 3 + 2];
        const bx = b === u || b === v ? x : pos[b * 3];
        const by = b === u || b === v ? y : pos[b * 3 + 1];
        const bz = b === u || b === v ? z : pos[b * 3 + 2];
        const cx = c === u || c === v ? x : pos[c * 3];
        const cy = c === u || c === v ? y : pos[c * 3 + 1];
        const cz = c === u || c === v ? z : pos[c * 3 + 2];

        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        const nlen = Math.hypot(nx, ny, nz);
        if (nlen < 1e-12) {
          flipped = true;
          break;
        }
        const dot =
          (nx * fNorms[t * 3] + ny * fNorms[t * 3 + 1] + nz * fNorms[t * 3 + 2]) / nlen;
        if (dot < 0.25) {
          flipped = true;
          break;
        }
      }
    }
    if (flipped) continue;

    // Commit collapse: merge v into u
    pos[u * 3] = x;
    pos[u * 3 + 1] = y;
    pos[u * 3 + 2] = z;
    const ou = u * 10, ov = v * 10;
    for (let k = 0; k < 10; k++) Q[ou + k] += Q[ov + k];
    isBorder[u] = isBorder[u] || isBorder[v] ? 1 : 0;
    vertAlive[v] = 0;
    vertVer[u]++;

    // Remap triangles of v -> u and kill degenerate shared triangles
    const mergedU = [];
    for (let i = 0; i < uList.length; i++) {
      const t = uList[i];
      if (!triAlive[t]) continue;
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      if (a === v || b === v || c === v) {
        triAlive[t] = 0;
        aliveTris--;
      } else {
        mergedU.push(t);
      }
    }
    for (let i = 0; i < vList.length; i++) {
      const t = vList[i];
      if (!triAlive[t]) continue;
      if (tris[t * 3] === v) tris[t * 3] = u;
      if (tris[t * 3 + 1] === v) tris[t * 3 + 1] = u;
      if (tris[t * 3 + 2] === v) tris[t * 3 + 2] = u;
      mergedU.push(t);
    }
    vTris[u] = mergedU;
    vTris[v] = [];

    // Update face normals & push refreshed incident edges for u
    const updatedNeighbors = new Set();
    for (let i = 0; i < mergedU.length; i++) {
      const t = mergedU[i];
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
      const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        fNorms[t * 3] = nx / len;
        fNorms[t * 3 + 1] = ny / len;
        fNorms[t * 3 + 2] = nz / len;
      }
      if (a !== u) updatedNeighbors.add(a);
      if (b !== u) updatedNeighbors.add(b);
      if (c !== u) updatedNeighbors.add(c);
    }

    for (const nb of updatedNeighbors) {
      if (!vertAlive[nb]) continue;
      const cand = computeCollapseCandidate(u, nb, pos, Q, isBorder);
      heap.push({
        u,
        v: nb,
        vu: vertVer[u],
        vv: vertVer[nb],
        x: cand.x,
        y: cand.y,
        z: cand.z,
        cost: cand.cost,
      });
    }
  }

  // Compact surviving vertices and triangles
  const remap = new Int32Array(nVerts).fill(-1);
  const outPos = [];
  const outTris = [];

  for (let t = 0; t < nTris; t++) {
    if (!triAlive[t]) continue;
    const raw = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
    if (raw[0] === raw[1] || raw[1] === raw[2] || raw[2] === raw[0]) continue;
    for (let k = 0; k < 3; k++) {
      const vi = raw[k];
      let ni = remap[vi];
      if (ni === -1) {
        ni = outPos.length / 3;
        remap[vi] = ni;
        outPos.push(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]);
      }
      outTris.push(ni);
    }
  }

  return {
    positions: Float64Array.from(outPos),
    indices: Uint32Array.from(outTris),
  };
}

// ============================================================================
// 6. Crease-Angle Normal Builder & Compact GLB Packer
// ============================================================================

function computeCreaseMesh(positions, indices, creaseDeg = 45) {
  const nVerts = positions.length / 3;
  const nTris = indices.length / 3;
  if (nVerts === 0 || nTris === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      indices: new Uint32Array(0),
    };
  }

  const faceNormals = new Float64Array(nTris * 3);
  const faceAreas = new Float64Array(nTris);
  const vAcc = new Float64Array(nVerts * 3);

  for (let t = 0; t < nTris; t++) {
    const a = indices[t * 3];
    const b = indices[t * 3 + 1];
    const c = indices[t * 3 + 2];
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      const inv = 1.0 / len;
      faceNormals[t * 3] = nx * inv;
      faceNormals[t * 3 + 1] = ny * inv;
      faceNormals[t * 3 + 2] = nz * inv;
      const area = len * 0.5;
      faceAreas[t] = area;
      const wx = faceNormals[t * 3] * area;
      const wy = faceNormals[t * 3 + 1] * area;
      const wz = faceNormals[t * 3 + 2] * area;
      vAcc[a * 3] += wx; vAcc[a * 3 + 1] += wy; vAcc[a * 3 + 2] += wz;
      vAcc[b * 3] += wx; vAcc[b * 3 + 1] += wy; vAcc[b * 3 + 2] += wz;
      vAcc[c * 3] += wx; vAcc[c * 3 + 1] += wy; vAcc[c * 3 + 2] += wz;
    }
  }

  const vSmooth = new Float64Array(nVerts * 3);
  for (let i = 0; i < nVerts; i++) {
    const l = Math.hypot(vAcc[i * 3], vAcc[i * 3 + 1], vAcc[i * 3 + 2]);
    if (l > 1e-12) {
      vSmooth[i * 3] = vAcc[i * 3] / l;
      vSmooth[i * 3 + 1] = vAcc[i * 3 + 1] / l;
      vSmooth[i * 3 + 2] = vAcc[i * 3 + 2] / l;
    } else {
      vSmooth[i * 3 + 1] = 1;
    }
  }

  const cosHalf = Math.cos(((creaseDeg * 0.55) * Math.PI) / 180);
  const cosThresh = Math.cos((creaseDeg * Math.PI) / 180);
  const badVert = new Uint8Array(nVerts);
  let hasBad = false;

  for (let t = 0; t < nTris; t++) {
    if (faceAreas[t] <= 1e-12) continue;
    const fnx = faceNormals[t * 3], fny = faceNormals[t * 3 + 1], fnz = faceNormals[t * 3 + 2];
    for (let k = 0; k < 3; k++) {
      const vi = indices[t * 3 + k];
      const dot = fnx * vSmooth[vi * 3] + fny * vSmooth[vi * 3 + 1] + fnz * vSmooth[vi * 3 + 2];
      if (dot < cosHalf) {
        badVert[vi] = 1;
        hasBad = true;
      }
    }
  }

  if (!hasBad) {
    return {
      positions: Float32Array.from(positions),
      normals: Float32Array.from(vSmooth),
      indices: Uint32Array.from(indices),
    };
  }

  // Split only sharp-crease vertices
  const vertFaces = new Map();
  for (let t = 0; t < nTris; t++) {
    if (faceAreas[t] <= 1e-12) continue;
    for (let k = 0; k < 3; k++) {
      const vi = indices[t * 3 + k];
      if (!badVert[vi]) continue;
      let list = vertFaces.get(vi);
      if (!list) {
        list = [];
        vertFaces.set(vi, list);
      }
      list.push(t);
    }
  }

  const outPos = [];
  const outNorm = [];
  const outIdx = new Uint32Array(nTris * 3);
  const smoothMap = new Int32Array(nVerts).fill(-1);
  const cornerCache = new Map();

  for (let t = 0; t < nTris; t++) {
    const fnx = faceNormals[t * 3], fny = faceNormals[t * 3 + 1], fnz = faceNormals[t * 3 + 2];
    for (let k = 0; k < 3; k++) {
      const vi = indices[t * 3 + k];
      if (!badVert[vi]) {
        let ni = smoothMap[vi];
        if (ni === -1) {
          ni = outPos.length / 3;
          smoothMap[vi] = ni;
          outPos.push(positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]);
          outNorm.push(vSmooth[vi * 3], vSmooth[vi * 3 + 1], vSmooth[vi * 3 + 2]);
        }
        outIdx[t * 3 + k] = ni;
      } else {
        const inc = vertFaces.get(vi);
        let nx = fnx, ny = fny, nz = fnz;
        if (inc && inc.length > 1) {
          let sx = 0, sy = 0, sz = 0;
          for (let j = 0; j < inc.length; j++) {
            const ft = inc[j];
            const dot =
              faceNormals[ft * 3] * fnx +
              faceNormals[ft * 3 + 1] * fny +
              faceNormals[ft * 3 + 2] * fnz;
            if (dot >= cosThresh) {
              const w = faceAreas[ft];
              sx += faceNormals[ft * 3] * w;
              sy += faceNormals[ft * 3 + 1] * w;
              sz += faceNormals[ft * 3 + 2] * w;
            }
          }
          const sl = Math.hypot(sx, sy, sz);
          if (sl > 1e-12) {
            nx = sx / sl;
            ny = sy / sl;
            nz = sz / sl;
          }
        }
        const key = `${vi}|${Math.round(nx * 128)}|${Math.round(ny * 128)}|${Math.round(nz * 128)}`;
        let ni = cornerCache.get(key);
        if (ni === undefined) {
          ni = outPos.length / 3;
          cornerCache.set(key, ni);
          outPos.push(positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]);
          outNorm.push(nx, ny, nz);
        }
        outIdx[t * 3 + k] = ni;
      }
    }
  }

  return {
    positions: Float32Array.from(outPos),
    normals: Float32Array.from(outNorm),
    indices: outIdx,
  };
}

function packMeshesToGlb(moduleId, submeshes) {
  const binChunks = [];
  let binLen = 0;
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const matIndexByName = new Map();
  const meshes = [];
  const nodes = [];
  const childIndices = [];

  function appendBufferView(buf, target) {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad > 0) {
      binChunks.push(Buffer.alloc(pad, 0));
      binLen += pad;
    }
    const offset = binLen;
    binChunks.push(buf);
    binLen += buf.length;
    const bvIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: buf.length,
      target,
    });
    return bvIdx;
  }

  for (const sub of submeshes) {
    const { name, materialDict, positions, normals, indices } = sub;
    const vCount = positions.length / 3;
    const iCount = indices.length;
    if (vCount === 0 || iCount === 0) continue;

    const matName = materialDict.name ?? 'default';
    let matIdx = matIndexByName.get(matName);
    if (matIdx === undefined) {
      matIdx = materials.length;
      matIndexByName.set(matName, matIdx);
      materials.push(materialDict);
    }

    const posMin = [Infinity, Infinity, Infinity];
    const posMax = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vCount; i++) {
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      if (x < posMin[0]) posMin[0] = x;
      if (y < posMin[1]) posMin[1] = y;
      if (z < posMin[2]) posMin[2] = z;
      if (x > posMax[0]) posMax[0] = x;
      if (y > posMax[1]) posMax[1] = y;
      if (z > posMax[2]) posMax[2] = z;
    }

    const posBuf = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
    const posBv = appendBufferView(posBuf, 34962);
    const posAcc = accessors.length;
    accessors.push({
      bufferView: posBv,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
      min: posMin,
      max: posMax,
    });

    const normBuf = Buffer.from(normals.buffer, normals.byteOffset, normals.byteLength);
    const normBv = appendBufferView(normBuf, 34962);
    const normAcc = accessors.length;
    accessors.push({
      bufferView: normBv,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
    });

    const useU16 = vCount < 65535;
    let idxBuf;
    let idxCompType;
    if (useU16) {
      const u16 = Uint16Array.from(indices);
      idxBuf = Buffer.from(u16.buffer, u16.byteOffset, u16.byteLength);
      idxCompType = 5123;
    } else {
      idxBuf = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);
      idxCompType = 5125;
    }
    const idxBv = appendBufferView(idxBuf, 34963);
    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxBv,
      componentType: idxCompType,
      count: iCount,
      type: 'SCALAR',
    });

    const meshIdx = meshes.length;
    meshes.push({
      name,
      primitives: [
        {
          attributes: { POSITION: posAcc, NORMAL: normAcc },
          indices: idxAcc,
          material: matIdx,
          mode: 4,
        },
      ],
    });
    const nodeIdx = nodes.length;
    nodes.push({ name, mesh: meshIdx });
    childIndices.push(nodeIdx);
  }

  const rootIdx = nodes.length;
  nodes.push({ name: moduleId, children: childIndices });

  const gltf = {
    asset: { version: '2.0', generator: 'sxz-node-glb-pipeline' },
    scene: 0,
    scenes: [{ name: moduleId, nodes: [rootIdx] }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLen }],
  };

  return { gltf, bin: Buffer.concat(binChunks) };
}

// ============================================================================
// 7. Main Pipeline
// ============================================================================

const DECAL_PROTECT_RE = /(decal|text|logo|badge|emblem|sign)/i;

function matchLeafToPrefixes(leafPath, prefixes) {
  for (const p of prefixes) {
    if (leafPath === p || leafPath.startsWith(`${p}/`)) return true;
  }
  return false;
}

function aabbGap(minA, maxA, minB, maxB) {
  const dx = Math.max(0, minA[0] - maxB[0], minB[0] - maxA[0]);
  const dy = Math.max(0, minA[1] - maxB[1], minB[1] - maxA[1]);
  const dz = Math.max(0, minA[2] - maxB[2], minB[2] - maxA[2]);
  return Math.hypot(dx, dy, dz);
}

function sampleVerts(positions, maxSamples = 250) {
  const n = positions.length / 3;
  if (n <= maxSamples) return positions;

  // Always preserve bounding-box extremes so contact faces are represented even on large meshes
  const chosen = new Set();
  let minXi = 0, maxXi = 0, minYi = 0, maxYi = 0, minZi = 0, maxZi = 0;
  for (let i = 1; i < n; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x < positions[minXi * 3]) minXi = i;
    if (x > positions[maxXi * 3]) maxXi = i;
    if (y < positions[minYi * 3 + 1]) minYi = i;
    if (y > positions[maxYi * 3 + 1]) maxYi = i;
    if (z < positions[minZi * 3 + 2]) minZi = i;
    if (z > positions[maxZi * 3 + 2]) maxZi = i;
  }
  for (const idx of [minXi, maxXi, minYi, maxYi, minZi, maxZi]) chosen.add(idx);

  const stride = Math.max(1, Math.floor(n / Math.max(1, maxSamples - chosen.size)));
  for (let i = 0; i < n && chosen.size < maxSamples; i += stride) {
    chosen.add(i);
  }
  const out = new Float64Array(chosen.size * 3);
  let k = 0;
  for (const idx of chosen) {
    out[k++] = positions[idx * 3];
    out[k++] = positions[idx * 3 + 1];
    out[k++] = positions[idx * 3 + 2];
  }
  return out;
}

function buildTriangleAabbs(positions, indices) {
  const triCount = indices.length / 3;
  const aabbs = new Float64Array(triCount * 6);
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;
    const x0 = positions[i0], y0 = positions[i0 + 1], z0 = positions[i0 + 2];
    const x1 = positions[i1], y1 = positions[i1 + 1], z1 = positions[i1 + 2];
    const x2 = positions[i2], y2 = positions[i2 + 1], z2 = positions[i2 + 2];
    const o = t * 6;
    aabbs[o] = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
    aabbs[o + 1] = y0 < y1 ? (y0 < y2 ? y0 : y2) : (y1 < y2 ? y1 : y2);
    aabbs[o + 2] = z0 < z1 ? (z0 < z2 ? z0 : z2) : (z1 < z2 ? z1 : z2);
    aabbs[o + 3] = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
    aabbs[o + 4] = y0 > y1 ? (y0 > y2 ? y0 : y2) : (y1 > y2 ? y1 : y2);
    aabbs[o + 5] = z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2);
  }
  return aabbs;
}

// Exact point-to-triangle squared distance (Christer Ericson, Real-Time Collision Detection)
function pointToTriangleDistSq(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const dx = px - (ax + v * abx);
    const dy = py - (ay + v * aby);
    const dz = pz - (az + v * abz);
    return dx * dx + dy * dy + dz * dz;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const dx = px - (ax + w * acx);
    const dy = py - (ay + w * acy);
    const dz = pz - (az + w * acz);
    return dx * dx + dy * dy + dz * dz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const dx = px - (bx + w * (cx - bx));
    const dy = py - (by + w * (cy - by));
    const dz = pz - (bz + w * (cz - bz));
    return dx * dx + dy * dy + dz * dz;
  }

  const denom = 1.0 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const dx = px - (ax + abx * v + acx * w);
  const dy = py - (ay + aby * v + acy * w);
  const dz = pz - (az + abz * v + acz * w);
  return dx * dx + dy * dy + dz * dz;
}

function minVertsToMeshDist(sampledVerts, meshPos, meshIdx, triAabbs, earlyExitDist, maxSearchDist) {
  let bestSq = Number.isFinite(maxSearchDist) ? maxSearchDist * maxSearchDist : Infinity;
  const earlyExitSq = earlyExitDist * earlyExitDist;
  const vCount = sampledVerts.length / 3;
  const triCount = meshIdx.length / 3;

  for (let i = 0; i < vCount; i++) {
    const px = sampledVerts[i * 3];
    const py = sampledVerts[i * 3 + 1];
    const pz = sampledVerts[i * 3 + 2];

    for (let t = 0; t < triCount; t++) {
      const o = t * 6;
      const dx = px < triAabbs[o] ? triAabbs[o] - px : px > triAabbs[o + 3] ? px - triAabbs[o + 3] : 0;
      const dy = py < triAabbs[o + 1] ? triAabbs[o + 1] - py : py > triAabbs[o + 4] ? py - triAabbs[o + 4] : 0;
      const dz = pz < triAabbs[o + 2] ? triAabbs[o + 2] - pz : pz > triAabbs[o + 5] ? pz - triAabbs[o + 5] : 0;
      if (dx * dx + dy * dy + dz * dz >= bestSq) continue;

      const i0 = meshIdx[t * 3] * 3;
      const i1 = meshIdx[t * 3 + 1] * 3;
      const i2 = meshIdx[t * 3 + 2] * 3;
      const dSq = pointToTriangleDistSq(
        px, py, pz,
        meshPos[i0], meshPos[i0 + 1], meshPos[i0 + 2],
        meshPos[i1], meshPos[i1 + 1], meshPos[i1 + 2],
        meshPos[i2], meshPos[i2 + 1], meshPos[i2 + 2],
      );
      if (dSq < bestSq) {
        bestSq = dSq;
        if (bestSq <= earlyExitSq) return Math.sqrt(bestSq);
      }
    }
  }
  return Math.sqrt(bestSq);
}

function pointInsideMesh(px, py, pz, bMin, bMax, meshPos, meshIdx, triAabbs) {
  if (
    px < bMin[0] || px > bMax[0] ||
    py < bMin[1] || py > bMax[1] ||
    pz < bMin[2] || pz > bMax[2]
  ) {
    return false;
  }
  // Tiny deterministic offset avoids exact coplanar edge/vertex tie artifacts
  const oy = py + 1.37e-6;
  const oz = pz + 2.71e-6;
  const triCount = meshIdx.length / 3;
  let hits = 0;

  for (let t = 0; t < triCount; t++) {
    const o = t * 6;
    if (triAabbs[o + 3] < px || oy < triAabbs[o + 1] || oy > triAabbs[o + 4] || oz < triAabbs[o + 2] || oz > triAabbs[o + 5]) {
      continue;
    }
    const i0 = meshIdx[t * 3] * 3;
    const i1 = meshIdx[t * 3 + 1] * 3;
    const i2 = meshIdx[t * 3 + 2] * 3;
    const v0x = meshPos[i0], v0y = meshPos[i0 + 1], v0z = meshPos[i0 + 2];
    const e1x = meshPos[i1] - v0x, e1y = meshPos[i1 + 1] - v0y, e1z = meshPos[i1 + 2] - v0z;
    const e2x = meshPos[i2] - v0x, e2y = meshPos[i2 + 1] - v0y, e2z = meshPos[i2 + 2] - v0z;
    // Ray direction D = (1, 0, 0) => h = D x e2 = (0, -e2z, e2y)
    const det = -e1y * e2z + e1z * e2y;
    if (Math.abs(det) < 1e-12) continue;
    const invDet = 1.0 / det;
    const sx = px - v0x, sy = oy - v0y, sz = oz - v0z;
    const u = invDet * (-sy * e2z + sz * e2y);
    if (u < 0 || u > 1) continue;
    // q = s x e1
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = invDet * qx;
    if (v < 0 || u + v > 1) continue;
    const dist = invDet * (e2x * qx + e2y * qy + e2z * qz);
    if (dist > 0) hits++;
  }
  return (hits & 1) === 1;
}

function surfaceGapBetweenModules(a, b, bestSoFar) {
  const boxGap = aabbGap(a.bboxMin, a.bboxMax, b.bboxMin, b.bboxMax);
  if (boxGap >= bestSoFar) return boxGap;

  const dAB = minVertsToMeshDist(a.sampledVerts, b.worldPositions, b.worldIndices, b.triAabbs, 0.005, bestSoFar);
  if (dAB <= 0.005) return dAB;
  const limit = Math.min(bestSoFar, dAB);
  const dBA = minVertsToMeshDist(b.sampledVerts, a.worldPositions, a.worldIndices, a.triAabbs, 0.005, limit);
  const surfDist = Math.min(dAB, dBA);
  if (surfDist <= 0.03) return surfDist;

  // When AABBs overlap, also detect interpenetrating/embedded solids via ray parity
  if (boxGap <= 0.03) {
    for (let i = 0; i < a.sampledVerts.length; i += 3) {
      if (pointInsideMesh(a.sampledVerts[i], a.sampledVerts[i + 1], a.sampledVerts[i + 2], b.bboxMin, b.bboxMax, b.worldPositions, b.worldIndices, b.triAabbs)) {
        return 0;
      }
    }
    for (let i = 0; i < b.sampledVerts.length; i += 3) {
      if (pointInsideMesh(b.sampledVerts[i], b.sampledVerts[i + 1], b.sampledVerts[i + 2], a.bboxMin, a.bboxMax, a.worldPositions, a.worldIndices, a.triAabbs)) {
        return 0;
      }
    }
  }
  return Math.max(boxGap, surfDist);
}

function sanitizeId(raw, fallback) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function toTitleCase(raw) {
  return String(raw || '')
    .replace(/[_\-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase()) || 'Module';
}

const VALID_BLUEPRINT_CATEGORIES = new Set(['structure', 'opening', 'trim', 'support', 'foliage', 'prop']);

function inferCategoryAndDetail(name, matNames) {
  const haystack = `${name} ${matNames.join(' ')}`.toLowerCase();
  if (/(window|door|gate|archway|portal|shutter)/.test(haystack)) {
    return { category: 'opening', minDetail: 15 };
  }
  if (/(trim|cornice|molding|decal|sign|logo|badge|emblem|frame|railing)/.test(haystack)) {
    return { category: 'trim', minDetail: 15 };
  }
  if (/(buttress|pillar|column|plinth|foundation|pier|arch_support|bracket|corbel|ground|terrain|cliff|base_pad|island)/.test(haystack)) {
    return { category: 'support', minDetail: 0 };
  }
  if (/(foliage|tree|bush|ivy|hedge|vine|leaf)/.test(haystack)) {
    return { category: 'foliage', minDetail: 30 };
  }
  if (/(prop|lantern|lamp|barrel|crate|bench|banner|flag|chimney_pot)/.test(haystack)) {
    return { category: 'prop', minDetail: 35 };
  }
  return { category: 'structure', minDetail: 0 };
}

function inferMaterialSlot(name, matNames) {
  const haystack = `${matNames.join(' ')} ${name}`.toLowerCase();
  if (/(roof|shingle|tile|slate|terracotta)/.test(haystack)) return 'roof';
  if (/(stone|masonry|cobble|rock|cliff|plinth|ashlar|foundation)/.test(haystack)) return 'stone';
  if (/(wood|timber|plank|beam|oak|door|log)/.test(haystack)) return 'wood';
  if (/(trim|carved|molding|cornice|frame|decal|sign|logo)/.test(haystack)) return 'trim';
  if (/(glass|window|lancet|pane|lantern)/.test(haystack)) return 'glass';
  if (/(gold|brass|metal|iron|steel|copper)/.test(haystack)) return 'gold';
  if (/(crystal|gem|rune|magic|glow)/.test(haystack)) return 'crystal';
  if (/(foliage|leaf|ivy|tree|bush|hedge)/.test(haystack)) return 'foliage';
  if (/(grass|turf|lawn|meadow|moss)/.test(haystack)) return 'grass';
  if (/(accent|banner|flag|brick|chimney|cloth)/.test(haystack)) return 'accent';
  return 'wall';
}

function buildAutoSpec(leaves) {
  if (leaves.length === 0) return [];
  const segLists = leaves.map((lf) => lf.path.split('/').filter(Boolean));
  // If all leaves sit under one shared wrapper root node (e.g. "Scene/keep/..."), peel it once
  let peelDepth = 0;
  if (
    segLists.every((s) => s.length >= 2) &&
    new Set(segLists.map((s) => s[0])).size === 1
  ) {
    peelDepth = 1;
  }

  const groups = new Map();
  for (let i = 0; i < leaves.length; i++) {
    const segs = segLists[i];
    const prefixSegs = segs.slice(0, peelDepth + 1);
    const prefixPath = prefixSegs.join('/');
    const displayKey = prefixSegs[prefixSegs.length - 1] ?? `module_${i}`;
    let grp = groups.get(prefixPath);
    if (!grp) {
      grp = { prefixPath, displayKey, matNames: new Set() };
      groups.set(prefixPath, grp);
    }
    for (const p of leaves[i].primitives) {
      grp.matNames.add(p.materialName);
    }
  }

  const usedIds = new Set();
  const spec = [];
  let idx = 0;
  for (const grp of groups.values()) {
    idx++;
    let id = sanitizeId(grp.displayKey, `module_${idx}`);
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}_${suffix}`)) suffix++;
      id = `${id}_${suffix}`;
    }
    usedIds.add(id);
    const matList = [...grp.matNames];
    const { category, minDetail } = inferCategoryAndDetail(grp.displayKey, matList);
    const materialSlot = inferMaterialSlot(grp.displayKey, matList);
    spec.push({
      id,
      name: toTitleCase(grp.displayKey),
      groupId: id,
      category,
      minDetail,
      materialSlot,
      prefixes: [grp.prefixPath],
    });
  }
  return spec;
}

function deriveBlueprintSlug(args) {
  if (args.urlPrefix) {
    const m = args.urlPrefix.match(/\/api\/buildings\/([a-z0-9-]+)\b/i);
    if (m) return m[1].toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'generated-building';
  }
  const baseOut = path.basename(args.emitBlueprint).toLowerCase();
  const candidate =
    baseOut === 'blueprint.json'
      ? path.basename(path.dirname(path.resolve(args.emitBlueprint)))
      : path.basename(args.inputGlb, path.extname(args.inputGlb));
  return (
    candidate
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'generated-building'
  );
}

function buildStarterBlueprint(args, manifest, sceneBboxMin, sceneBboxMax) {
  const slug = deriveBlueprintSlug(args);
  const width = Math.max(1, Math.min(32, Math.ceil(Math.max(1, sceneBboxMax[0] - sceneBboxMin[0]))));
  const depth = Math.max(1, Math.min(32, Math.ceil(Math.max(1, sceneBboxMax[2] - sceneBboxMin[2]))));
  const prefix = args.urlPrefix ? args.urlPrefix.replace(/\/+$/, '') : '';

  const elements = manifest.map((entry) => {
    const url = prefix ? `${prefix}/${entry.filename}` : entry.filename;
    const params = {
      url,
      centerBottom: true,
      materialMappingMode: 'auto',
      autoBoxUV: true,
      uvScale: 1.0,
    };
    if (Array.isArray(entry.lods) && entry.lods.length > 0) {
      params.lods = entry.lods;
    }
    return {
      id: entry.id,
      name: entry.name,
      type: 'glb_mesh',
      category: VALID_BLUEPRINT_CATEGORIES.has(entry.category) ? entry.category : 'structure',
      groupId: entry.groupId,
      minDetail: entry.minDetail,
      position: entry.position,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      materialSlot: entry.materialSlot,
      params,
    };
  });

  return {
    schemaVersion: 1,
    slug,
    name: toTitleCase(slug),
    description: `Auto-generated modular GLB blueprint (${manifest.length} modules) from ${path.basename(args.inputGlb)}.`,
    footprint: { width, depth },
    defaultDetailLevel: 100,
    elements,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.inputGlb || !args.outDir) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  const tTotal0 = performance.now();
  const { gltf, bin } = readGlb(args.inputGlb);
  const leaves = collectMeshLeaves(gltf, bin);
  let spec;
  if (args.spec && !args.autoSpec) {
    spec = JSON.parse(fs.readFileSync(args.spec, 'utf8'));
  } else {
    spec = buildAutoSpec(leaves);
    console.log(`[glb-pipeline] --auto-spec grouped ${leaves.length} leaves into ${spec.length} modules`);
  }

  fs.mkdirSync(args.outDir, { recursive: true });

  const lodTiers = args.noLods
    ? []
    : [
        { suffix: 'lod1', maxDetail: 65, ratio: args.lod1Ratio },
        { suffix: 'lod2', maxDetail: 30, ratio: args.lod2Ratio },
      ];

  const assigned = new Set();
  const manifest = [];
  const moduleQa = [];
  const worldModules = [];

  let totalRawDrawCalls = 0;
  let totalBatchedDrawCalls = 0;
  let totalFullTris = 0;
  let totalFullBytes = 0;
  let totalSimplifyMs = 0;

  const totalLodTris = {};
  const totalLodBytes = {};
  for (const tier of lodTiers) {
    totalLodTris[tier.suffix] = 0;
    totalLodBytes[tier.suffix] = 0;
  }

  for (const mod of spec) {
    const modId = mod.id;
    const prefixes = mod.prefixes ?? [];
    const protectMod = Boolean(mod.protectLod);

    const matched = [];
    for (let i = 0; i < leaves.length; i++) {
      if (assigned.has(i)) continue;
      if (matchLeafToPrefixes(leaves[i].path, prefixes)) {
        assigned.add(i);
        matched.push(leaves[i]);
      }
    }
    if (matched.length === 0) {
      throw new Error(`Module '${modId}' matched 0 leaves for prefixes ${JSON.stringify(prefixes)}`);
    }

    const bboxMin = [Infinity, Infinity, Infinity];
    const bboxMax = [-Infinity, -Infinity, -Infinity];
    for (const lf of matched) {
      for (let k = 0; k < 3; k++) {
        if (lf.bboxMin[k] < bboxMin[k]) bboxMin[k] = lf.bboxMin[k];
        if (lf.bboxMax[k] > bboxMax[k]) bboxMax[k] = lf.bboxMax[k];
      }
    }
    const pivot = [(bboxMin[0] + bboxMax[0]) * 0.5, bboxMin[1], (bboxMin[2] + bboxMax[2]) * 0.5];

    // Group primitives by materialName (draw-call batching inside each module)
    const byMaterial = new Map();
    let rawPrimsCount = 0;
    const worldVertChunks = [];
    const worldIdxChunks = [];
    let worldVertTotal = 0;

    for (const lf of matched) {
      for (const prim of lf.primitives) {
        rawPrimsCount++;
        let bucket = byMaterial.get(prim.materialName);
        if (!bucket) {
          bucket = { materialDict: prim.materialDict, positions: [], indices: [], vertOffset: 0 };
          byMaterial.set(prim.materialName, bucket);
        }
        const pts = prim.positions;
        const idx = prim.indices;
        const vCount = pts.length / 3;
        worldVertChunks.push(pts);
        const shiftedWorldIdx = new Uint32Array(idx.length);
        for (let i = 0; i < idx.length; i++) {
          shiftedWorldIdx[i] = idx[i] + worldVertTotal;
        }
        worldIdxChunks.push(shiftedWorldIdx);
        worldVertTotal += vCount;

        for (let i = 0; i < vCount; i++) {
          bucket.positions.push(
            pts[i * 3] - pivot[0],
            pts[i * 3 + 1] - pivot[1],
            pts[i * 3 + 2] - pivot[2],
          );
        }
        const vOff = bucket.vertOffset;
        for (let i = 0; i < idx.length; i++) {
          bucket.indices.push(idx[i] + vOff);
        }
        bucket.vertOffset += vCount;
      }
    }

    totalRawDrawCalls += rawPrimsCount;
    totalBatchedDrawCalls += byMaterial.size;

    const fullSubmeshes = [];
    const lodSubmeshes = {};
    const lodStatsAcc = {};
    for (const tier of lodTiers) {
      lodSubmeshes[tier.suffix] = [];
      lodStatsAcc[tier.suffix] = { after: 0, ms: 0 };
    }

    const submeshStats = [];
    let modFullTris = 0;

    for (const [matName, bucket] of byMaterial.entries()) {
      const welded = weldMesh(Float64Array.from(bucket.positions), Uint32Array.from(bucket.indices));
      const topo = inspectTopology(welded.positions, welded.indices);
      const triCount = welded.indices.length / 3;
      modFullTris += triCount;
      submeshStats.push(topo);

      const crease = computeCreaseMesh(welded.positions, welded.indices, args.creaseAngle);
      fullSubmeshes.push({
        name: `${modId}_${matName}`,
        materialDict: bucket.materialDict,
        positions: crease.positions,
        normals: crease.normals,
        indices: crease.indices,
      });

      const isProtected = protectMod || DECAL_PROTECT_RE.test(matName) || triCount <= 120;

      for (const tier of lodTiers) {
        const suf = tier.suffix;
        const tS0 = performance.now();
        let simp = welded;
        if (!isProtected) {
          const target = Math.max(48, Math.round(triCount * tier.ratio));
          simp = simplifyMeshQem(welded.positions, welded.indices, target, args.creaseAngle);
        }
        const dt = performance.now() - tS0;
        totalSimplifyMs += dt;
        lodStatsAcc[suf].ms += dt;
        lodStatsAcc[suf].after += simp.indices.length / 3;

        const lodCrease = computeCreaseMesh(simp.positions, simp.indices, args.creaseAngle);
        lodSubmeshes[suf].push({
          name: `${modId}_${matName}`,
          materialDict: bucket.materialDict,
          positions: lodCrease.positions,
          normals: lodCrease.normals,
          indices: lodCrease.indices,
        });
      }
    }

    const { gltf: fullGltf, bin: fullBin } = packMeshesToGlb(modId, fullSubmeshes);
    const fullFname = `${modId}.glb`;
    const fullBytes = writeGlb(path.join(args.outDir, fullFname), fullGltf, fullBin);
    totalFullTris += modFullTris;
    totalFullBytes += fullBytes;

    const modLodsManifest = [];
    const modLodSummary = {};
    for (const tier of lodTiers) {
      const suf = tier.suffix;
      const acc = lodStatsAcc[suf];
      const lodTris = acc.after;
      if (lodTris < modFullTris * 0.92) {
        const { gltf: lg, bin: lb } = packMeshesToGlb(`${modId}_${suf}`, lodSubmeshes[suf]);
        const lfname = `${modId}_${suf}.glb`;
        const lbytes = writeGlb(path.join(args.outDir, lfname), lg, lb);
        const url = args.urlPrefix
          ? `${args.urlPrefix.replace(/\/+$/, '')}/${lfname}`
          : lfname;
        modLodsManifest.push({ maxDetail: tier.maxDetail, url });
        totalLodTris[suf] += lodTris;
        totalLodBytes[suf] += lbytes;
        modLodSummary[suf] = {
          emitted: true,
          tris: lodTris,
          reduction_pct: Number((100 * (1 - lodTris / Math.max(1, modFullTris))).toFixed(1)),
          bytes: lbytes,
          ms: Number(acc.ms.toFixed(2)),
        };
      } else {
        totalLodTris[suf] += modFullTris;
        totalLodBytes[suf] += fullBytes;
        modLodSummary[suf] = {
          emitted: false,
          tris: modFullTris,
          reduction_pct: 0,
          bytes: fullBytes,
          ms: Number(acc.ms.toFixed(2)),
        };
      }
    }

    // Flatten welded world geometry + sampled vertices for accurate surface-to-surface contact QA
    let totalW = 0;
    for (const c of worldVertChunks) totalW += c.length;
    const flatW = new Float64Array(totalW);
    let wOff = 0;
    for (const c of worldVertChunks) {
      flatW.set(c, wOff);
      wOff += c.length;
    }
    let totalIdxW = 0;
    for (const c of worldIdxChunks) totalIdxW += c.length;
    const flatIdxW = new Uint32Array(totalIdxW);
    let iOff = 0;
    for (const c of worldIdxChunks) {
      flatIdxW.set(c, iOff);
      iOff += c.length;
    }
    const weldedWorld = weldMesh(flatW, flatIdxW);
    worldModules.push({
      id: modId,
      bboxMin,
      bboxMax,
      worldPositions: weldedWorld.positions,
      worldIndices: weldedWorld.indices,
      triAabbs: buildTriangleAabbs(weldedWorld.positions, weldedWorld.indices),
      sampledVerts: sampleVerts(weldedWorld.positions, 240),
    });

    const entry = {
      id: modId,
      name: mod.name ?? modId,
      groupId: mod.groupId ?? 'architecture',
      category: mod.category ?? 'structure',
      minDetail: mod.minDetail ?? 0,
      materialSlot: mod.materialSlot ?? 'wall',
      filename: fullFname,
      lods: modLodsManifest,
      position: [
        Number(pivot[0].toFixed(4)),
        Number(pivot[1].toFixed(4)),
        Number(pivot[2].toFixed(4)),
      ],
      size: [
        Number((bboxMax[0] - bboxMin[0]).toFixed(3)),
        Number((bboxMax[1] - bboxMin[1]).toFixed(3)),
        Number((bboxMax[2] - bboxMin[2]).toFixed(3)),
      ],
      leafCount: matched.length,
      rawDrawCalls: rawPrimsCount,
      batchedDrawCalls: byMaterial.size,
      triangles: modFullTris,
      bytes: fullBytes,
    };
    manifest.push(entry);

    const allClosed = submeshStats.every((s) => s.closed);
    const openEdges = submeshStats.reduce((a, s) => a + s.openEdges, 0);
    const nmEdges = submeshStats.reduce((a, s) => a + s.nonManifoldEdges, 0);
    const area = submeshStats.reduce((a, s) => a + s.area, 0);
    const volume = submeshStats.reduce((a, s) => a + s.volume, 0);

    moduleQa.push({
      id: modId,
      rawDrawCalls: rawPrimsCount,
      batchedDrawCalls: byMaterial.size,
      triangles: modFullTris,
      bytes: fullBytes,
      watertight: allClosed,
      open_edges: openEdges,
      non_manifold_edges: nmEdges,
      volume: Number(volume.toFixed(4)),
      area: Number(area.toFixed(4)),
      lods: modLodSummary,
    });

    const lodNote = Object.entries(modLodSummary)
      .map(([k, v]) => `${k}=${v.tris}t(-${Math.round(v.reduction_pct)}%)`)
      .join(' ');
    console.log(
      `  [${modId.padEnd(22)}] dc:${String(rawPrimsCount).padStart(3)}->${String(byMaterial.size).padStart(2)} ` +
        `tris=${String(modFullTris).padStart(5)} wt=${allClosed ? 'OK  ' : 'OPEN'} ` +
        `${(fullBytes / 1024).toFixed(1).padStart(6)}KB  ${lodNote}`,
    );
  }

  const unassigned = [];
  for (let i = 0; i < leaves.length; i++) {
    if (!assigned.has(i)) unassigned.push(leaves[i].path);
  }
  if (unassigned.length > 0) {
    console.error(`ERROR: ${unassigned.length} unassigned leaves! First 10: ${JSON.stringify(unassigned.slice(0, 10))}`);
    process.exit(2);
  }

  // Inter-module spatial contact & floating audit (surface-to-surface via sampledVerts + triangles)
  const tContact0 = performance.now();
  const contactAudit = [];
  const floatingModules = [];

  for (let i = 0; i < worldModules.length; i++) {
    const a = worldModules[i];
    const grounded = a.bboxMin[1] <= 0.08;
    let minGap = Infinity;
    let nearestMod = null;
    let touchingCount = 0;

    for (let j = 0; j < worldModules.length; j++) {
      if (i === j) continue;
      const b = worldModules[j];
      const gap = surfaceGapBetweenModules(a, b, Math.max(minGap, 0.055));
      if (gap < minGap) {
        minGap = gap;
        nearestMod = b.id;
      }
      if (gap <= 0.03) {
        touchingCount++;
      }
    }

    const isFloating = !grounded && minGap > 0.05;
    if (isFloating) floatingModules.push(a.id);
    contactAudit.push({
      id: a.id,
      grounded,
      min_y: Number(a.bboxMin[1].toFixed(4)),
      nearest_module: nearestMod,
      min_gap: Number((Number.isFinite(minGap) ? minGap : 0).toFixed(4)),
      touching_count: touchingCount,
      floating_warning: isFloating,
    });
  }
  const contactMs = performance.now() - tContact0;
  const totalMs = performance.now() - tTotal0;

  const summary = {
    engine: 'sxz-node-glb-pipeline (zero-python)',
    input_glb: args.inputGlb,
    modules: manifest.length,
    leaves_covered: leaves.length,
    raw_draw_calls: totalRawDrawCalls,
    batched_draw_calls: totalBatchedDrawCalls,
    draw_call_reduction_pct: Number(
      (100 * (1 - totalBatchedDrawCalls / Math.max(1, totalRawDrawCalls))).toFixed(1),
    ),
    full_triangles: totalFullTris,
    full_bytes: totalFullBytes,
    lods: Object.fromEntries(
      lodTiers.map((tier) => {
        const suf = tier.suffix;
        return [
          suf,
          {
            triangles: totalLodTris[suf],
            tri_reduction_pct: Number(
              (100 * (1 - totalLodTris[suf] / Math.max(1, totalFullTris))).toFixed(1),
            ),
            bytes: totalLodBytes[suf],
            byte_reduction_pct: Number(
              (100 * (1 - totalLodBytes[suf] / Math.max(1, totalFullBytes))).toFixed(1),
            ),
          },
        ];
      }),
    ),
    watertight_modules: moduleQa.filter((m) => m.watertight).length,
    total_open_edges: moduleQa.reduce((a, m) => a + m.open_edges, 0),
    total_non_manifold_edges: moduleQa.reduce((a, m) => a + m.non_manifold_edges, 0),
    floating_modules: floatingModules,
    timings_ms: {
      simplify_qem: Number(totalSimplifyMs.toFixed(2)),
      inter_module_contact_qa: Number(contactMs.toFixed(2)),
      total_pipeline: Number(totalMs.toFixed(2)),
    },
  };

  console.log(
    `\nGLB pipeline complete in ${totalMs.toFixed(1)} ms | ` +
      `modules=${manifest.length} | draw_calls: ${totalRawDrawCalls} -> ${totalBatchedDrawCalls} (-${summary.draw_call_reduction_pct}%) | ` +
      `watertight=${summary.watertight_modules}/${manifest.length} | floating=${floatingModules.length}`,
  );
  for (const [suf, info] of Object.entries(summary.lods)) {
    console.log(
      `  ${suf}: ${totalFullTris} -> ${info.triangles} tris (-${info.tri_reduction_pct}%), ` +
        `${(totalFullBytes / 1024).toFixed(1)} -> ${(info.bytes / 1024).toFixed(1)} KB (-${info.byte_reduction_pct}%)`,
    );
  }

  if (args.manifest) {
    fs.mkdirSync(path.dirname(path.resolve(args.manifest)), { recursive: true });
    fs.writeFileSync(args.manifest, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }
  if (args.qaOut) {
    fs.mkdirSync(path.dirname(path.resolve(args.qaOut)), { recursive: true });
    fs.writeFileSync(
      args.qaOut,
      JSON.stringify({ summary, modules: moduleQa, contacts: contactAudit }, null, 2) + '\n',
      'utf8',
    );
  }
  if (args.emitBlueprint) {
    const sceneMin = [Infinity, Infinity, Infinity];
    const sceneMax = [-Infinity, -Infinity, -Infinity];
    for (const m of worldModules) {
      for (let k = 0; k < 3; k++) {
        if (m.bboxMin[k] < sceneMin[k]) sceneMin[k] = m.bboxMin[k];
        if (m.bboxMax[k] > sceneMax[k]) sceneMax[k] = m.bboxMax[k];
      }
    }
    const bp = buildStarterBlueprint(args, manifest, sceneMin, sceneMax);
    fs.mkdirSync(path.dirname(path.resolve(args.emitBlueprint)), { recursive: true });
    fs.writeFileSync(args.emitBlueprint, JSON.stringify(bp, null, 2) + '\n', 'utf8');
    console.log(`  emitted starter blueprint: ${args.emitBlueprint} (${bp.elements.length} glb_mesh elements)`);
  }
}

main();
