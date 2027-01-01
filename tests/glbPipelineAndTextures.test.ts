import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { BuildingBlueprintSchema } from '../src/types/blueprint';

const ROOT = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sxz-node-pipeline-'));

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/**
 * Builds a minimal valid binary GLB v2 containing a closed subdivided box
 * (2 materials split across 2 child nodes) so glb-pipeline.mjs can be tested
 * hermetically with zero external fixtures or Python dependencies.
 */
function buildSyntheticBoxGlb(outPath: string) {
  function makeSubdividedBox(ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, segs = 4) {
    const positions: number[] = [];
    const indices: number[] = [];
    const addFace = (
      uAxis: [number, number, number],
      vAxis: [number, number, number],
      normal: [number, number, number],
      halfN: number,
      halfU: number,
      halfV: number,
    ) => {
      const base = positions.length / 3;
      for (let iv = 0; iv <= segs; iv++) {
        const tv = (iv / segs) * 2 - 1;
        for (let iu = 0; iu <= segs; iu++) {
          const tu = (iu / segs) * 2 - 1;
          positions.push(
            ox + normal[0] * halfN + uAxis[0] * (tu * halfU) + vAxis[0] * (tv * halfV),
            oy + normal[1] * halfN + uAxis[1] * (tu * halfU) + vAxis[1] * (tv * halfV),
            oz + normal[2] * halfN + uAxis[2] * (tu * halfU) + vAxis[2] * (tv * halfV),
          );
        }
      }
      const row = segs + 1;
      for (let iv = 0; iv < segs; iv++) {
        for (let iu = 0; iu < segs; iu++) {
          const a = base + iv * row + iu;
          const b = a + 1;
          const c = a + row;
          const d = c + 1;
          indices.push(a, b, d, a, d, c);
        }
      }
    };
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    addFace([1, 0, 0], [0, 1, 0], [0, 0, 1], hz, hx, hy);
    addFace([-1, 0, 0], [0, 1, 0], [0, 0, -1], hz, hx, hy);
    addFace([0, 0, -1], [0, 1, 0], [1, 0, 0], hx, hz, hy);
    addFace([0, 0, 1], [0, 1, 0], [-1, 0, 0], hx, hz, hy);
    addFace([1, 0, 0], [0, 0, -1], [0, 1, 0], hy, hx, hz);
    addFace([1, 0, 0], [0, 0, 1], [0, -1, 0], hy, hx, hz);
    return { positions: new Float32Array(positions), indices: new Uint16Array(indices) };
  }

  const boxA = makeSubdividedBox(0, 1.0, 0, 2.0, 2.0, 2.0, 5); // 300 tris, grounded Y=0..2
  const boxB = makeSubdividedBox(0, 2.5, 0, 1.6, 1.0, 1.6, 4); // 192 tris, seated on boxA Y=2..3
  const boxC = makeSubdividedBox(0.8, 1.0, 0, 0.4, 2.0, 0.4, 4); // 192 tris, same material as boxA

  const chunks: Buffer[] = [];
  let binLen = 0;
  const bufferViews: any[] = [];
  const accessors: any[] = [];
  const pushBuf = (buf: Buffer, target: number) => {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) {
      chunks.push(Buffer.alloc(pad));
      binLen += pad;
    }
    const off = binLen;
    chunks.push(buf);
    binLen += buf.length;
    bufferViews.push({ buffer: 0, byteOffset: off, byteLength: buf.length, target });
    return bufferViews.length - 1;
  };

  const addMesh = (pos: Float32Array, idx: Uint16Array, matIdx: number, name: string) => {
    const pBv = pushBuf(Buffer.from(pos.buffer, pos.byteOffset, pos.byteLength), 34962);
    const pAcc = accessors.length;
    accessors.push({ bufferView: pBv, componentType: 5126, count: pos.length / 3, type: 'VEC3' });
    const iBv = pushBuf(Buffer.from(idx.buffer, idx.byteOffset, idx.byteLength), 34963);
    const iAcc = accessors.length;
    accessors.push({ bufferView: iBv, componentType: 5123, count: idx.length, type: 'SCALAR' });
    return { name, primitives: [{ attributes: { POSITION: pAcc }, indices: iAcc, material: matIdx }] };
  };

  const meshes = [
    addMesh(boxA.positions, boxA.indices, 0, 'wall_a'),
    addMesh(boxC.positions, boxC.indices, 0, 'wall_c'),
    addMesh(boxB.positions, boxB.indices, 1, 'decal_cap'),
  ];

  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 3] }],
    nodes: [
      { name: 'keep', children: [1, 2] },
      { name: 'wall_main', mesh: 0 },
      { name: 'wall_buttress', mesh: 1 },
      { name: 'roof', children: [4] },
      { name: 'sign_cap', mesh: 2 },
    ],
    meshes,
    materials: [{ name: 'wall_stone' }, { name: 'trim_decal_logo' }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLen }],
  };

  const rawJson = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (rawJson.length % 4)) % 4;
  const jsonChunk = jsonPad ? Buffer.concat([rawJson, Buffer.alloc(jsonPad, 0x20)]) : rawJson;
  const rawBin = Buffer.concat(chunks);
  const binPad = (4 - (rawBin.length % 4)) % 4;
  const binChunk = binPad ? Buffer.concat([rawBin, Buffer.alloc(binPad, 0)]) : rawBin;
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;

  const hdr = Buffer.alloc(12);
  hdr.writeUInt32LE(0x46546c67, 0);
  hdr.writeUInt32LE(2, 4);
  hdr.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(jsonChunk.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(binChunk.length, 0);
  bh.writeUInt32LE(0x004e4942, 4);

  fs.writeFileSync(outPath, Buffer.concat([hdr, jh, jsonChunk, bh, binChunk]));
}

describe('Zero-Python Node.js GLB Pipeline & Texture Generator', () => {
  it('splits GLB into pivot-centered modules, batches draw calls, verifies watertight QA, and builds QEM LODs', () => {
    const rawGlb = path.join(tmpDir, 'scene.glb');
    const specPath = path.join(tmpDir, 'modules.json');
    const outDir = path.join(tmpDir, 'assets');
    const manifestPath = path.join(tmpDir, 'manifest.json');
    const qaPath = path.join(tmpDir, 'qa.json');

    buildSyntheticBoxGlb(rawGlb);
    fs.writeFileSync(
      specPath,
      JSON.stringify([
        {
          id: 'keep_walls',
          name: 'Keep Walls',
          groupId: 'keep',
          category: 'structure',
          minDetail: 0,
          materialSlot: 'wall',
          prefixes: ['keep'],
        },
        {
          id: 'roof_sign',
          name: 'Roof Sign',
          groupId: 'roof',
          category: 'trim',
          minDetail: 10,
          materialSlot: 'trim',
          prefixes: ['roof'],
        },
      ]),
    );

    execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'scripts', 'glb-pipeline.mjs'),
        rawGlb,
        outDir,
        '--spec',
        specPath,
        '--url-prefix',
        '/api/buildings/test/assets',
        '--manifest',
        manifestPath,
        '--qa-out',
        qaPath,
        '--crease-angle',
        '45',
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const qa = JSON.parse(fs.readFileSync(qaPath, 'utf8'));

    expect(manifest).toHaveLength(2);
    // Keep module batched 2 same-material primitives into 1 draw call and generated LOD1 + LOD2
    const keep = manifest.find((m: any) => m.id === 'keep_walls');
    expect(keep.rawDrawCalls).toBe(2);
    expect(keep.batchedDrawCalls).toBe(1);
    expect(keep.lods).toHaveLength(2);
    expect(keep.lods[0].maxDetail).toBe(65);
    expect(keep.lods[1].maxDetail).toBe(30);
    expect(fs.existsSync(path.join(outDir, 'keep_walls.glb'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'keep_walls_lod1.glb'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'keep_walls_lod2.glb'))).toBe(true);

    // Decal/logo material is automatically protected from LOD decimation
    const sign = manifest.find((m: any) => m.id === 'roof_sign');
    expect(sign.lods).toHaveLength(0);

    // Watertight & zero-floating QA checks pass
    expect(qa.summary.watertight_modules).toBe(2);
    expect(qa.summary.floating_modules).toEqual([]);
    expect(qa.summary.lods.lod1.tri_reduction_pct).toBeGreaterThan(25);
    expect(qa.summary.lods.lod2.tri_reduction_pct).toBeGreaterThan(40);
  });

  it('supports --auto-spec grouping and --emit-blueprint validated against BuildingBlueprintSchema', () => {
    const rawGlb = path.join(tmpDir, 'auto_scene.glb');
    const outDir = path.join(tmpDir, 'auto_assets');
    const manifestPath = path.join(tmpDir, 'auto_manifest.json');
    const bpPath = path.join(tmpDir, 'auto_blueprint.json');

    buildSyntheticBoxGlb(rawGlb);

    execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'scripts', 'glb-pipeline.mjs'),
        rawGlb,
        outDir,
        '--auto-spec',
        '--url-prefix',
        '/api/buildings/auto-test/assets',
        '--manifest',
        manifestPath,
        '--emit-blueprint',
        bpPath,
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.map((m: any) => m.id).sort()).toEqual(['keep', 'roof']);
    expect(fs.existsSync(bpPath)).toBe(true);

    const rawBp = JSON.parse(fs.readFileSync(bpPath, 'utf8'));
    const parsedBp = BuildingBlueprintSchema.parse(rawBp);
    expect(parsedBp.slug).toBe('auto-test');
    expect(parsedBp.elements).toHaveLength(2);
    const keepEl = parsedBp.elements.find((e) => e.id === 'keep');
    expect(keepEl?.type).toBe('glb_mesh');
    if (keepEl && keepEl.type === 'glb_mesh') {
      expect(keepEl.params.url).toBe('/api/buildings/auto-test/assets/keep.glb');
      expect(keepEl.params.lods?.length).toBe(2);
    }
  });

  it('detects floating module inside concave AABB via surface-to-surface sampledVerts audit', () => {
    // Build an L-shaped base (two grounded bars forming an L) plus a floating cube inside its AABB cavity
    function makeBox(ox: number, oy: number, oz: number, sx: number, sy: number, sz: number) {
      const hx = sx / 2, hy = sy / 2, hz = sz / 2;
      const positions = new Float32Array([
        ox - hx, oy - hy, oz - hz,
        ox + hx, oy - hy, oz - hz,
        ox + hx, oy + hy, oz - hz,
        ox - hx, oy + hy, oz - hz,
        ox - hx, oy - hy, oz + hz,
        ox + hx, oy - hy, oz + hz,
        ox + hx, oy + hy, oz + hz,
        ox - hx, oy + hy, oz + hz,
      ]);
      const indices = new Uint16Array([
        0, 2, 1, 0, 3, 2,
        4, 5, 6, 4, 6, 7,
        0, 1, 5, 0, 5, 4,
        2, 3, 7, 2, 7, 6,
        1, 2, 6, 1, 6, 5,
        3, 0, 4, 3, 4, 7,
      ]);
      return { positions, indices };
    }

    const barX = makeBox(0, 1.0, -1.5, 4.0, 2.0, 1.0); // X:-2..2, Y:0..2, Z:-2..-1
    const barZ = makeBox(-1.5, 1.0, 0.5, 1.0, 2.0, 3.0); // X:-2..-1, Y:0..2, Z:-1..2
    // Floating cube in open courtyard (X:0.5..1.5, Y:0.5..1.5, Z:0.5..1.5) -> inside L AABB, > 1.5m from surface!
    const floater = makeBox(1.0, 1.0, 1.0, 0.6, 0.6, 0.6);

    const chunks: Buffer[] = [];
    let binLen = 0;
    const bufferViews: any[] = [];
    const accessors: any[] = [];
    const pushBuf = (buf: Buffer, target: number) => {
      const pad = (4 - (binLen % 4)) % 4;
      if (pad) { chunks.push(Buffer.alloc(pad)); binLen += pad; }
      const off = binLen;
      chunks.push(buf);
      binLen += buf.length;
      bufferViews.push({ buffer: 0, byteOffset: off, byteLength: buf.length, target });
      return bufferViews.length - 1;
    };
    const addMesh = (pos: Float32Array, idx: Uint16Array, name: string) => {
      const pBv = pushBuf(Buffer.from(pos.buffer, pos.byteOffset, pos.byteLength), 34962);
      const pAcc = accessors.length;
      accessors.push({ bufferView: pBv, componentType: 5126, count: pos.length / 3, type: 'VEC3' });
      const iBv = pushBuf(Buffer.from(idx.buffer, idx.byteOffset, idx.byteLength), 34963);
      const iAcc = accessors.length;
      accessors.push({ bufferView: iBv, componentType: 5123, count: idx.length, type: 'SCALAR' });
      return { name, primitives: [{ attributes: { POSITION: pAcc }, indices: iAcc, material: 0 }] };
    };

    const gltf = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0, 3] }],
      nodes: [
        { name: 'l_base', children: [1, 2] },
        { name: 'bar_x', mesh: 0 },
        { name: 'bar_z', mesh: 1 },
        { name: 'floating_orb', mesh: 2 },
      ],
      meshes: [
        addMesh(barX.positions, barX.indices, 'bar_x'),
        addMesh(barZ.positions, barZ.indices, 'bar_z'),
        addMesh(floater.positions, floater.indices, 'floater'),
      ],
      materials: [{ name: 'wall_stone' }],
      accessors,
      bufferViews,
      buffers: [{ byteLength: binLen }],
    };
    const rawJson = Buffer.from(JSON.stringify(gltf), 'utf8');
    const jsonPad = (4 - (rawJson.length % 4)) % 4;
    const jsonChunk = jsonPad ? Buffer.concat([rawJson, Buffer.alloc(jsonPad, 0x20)]) : rawJson;
    const rawBin = Buffer.concat(chunks);
    const binPad = (4 - (rawBin.length % 4)) % 4;
    const binChunk = binPad ? Buffer.concat([rawBin, Buffer.alloc(binPad, 0)]) : rawBin;
    const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
    const hdr = Buffer.alloc(12);
    hdr.writeUInt32LE(0x46546c67, 0);
    hdr.writeUInt32LE(2, 4);
    hdr.writeUInt32LE(total, 8);
    const jh = Buffer.alloc(8);
    jh.writeUInt32LE(jsonChunk.length, 0);
    jh.writeUInt32LE(0x4e4f534a, 4);
    const bh = Buffer.alloc(8);
    bh.writeUInt32LE(binChunk.length, 0);
    bh.writeUInt32LE(0x004e4942, 4);

    const concaveGlb = path.join(tmpDir, 'concave.glb');
    const concaveOut = path.join(tmpDir, 'concave_assets');
    const concaveQa = path.join(tmpDir, 'concave_qa.json');
    fs.writeFileSync(concaveGlb, Buffer.concat([hdr, jh, jsonChunk, bh, binChunk]));

    execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'scripts', 'glb-pipeline.mjs'),
        concaveGlb,
        concaveOut,
        '--auto-spec',
        '--no-lods',
        '--qa-out',
        concaveQa,
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );

    const qa = JSON.parse(fs.readFileSync(concaveQa, 'utf8'));
    expect(qa.summary.floating_modules).toContain('floating_orb');
    const orbContact = qa.contacts.find((c: any) => c.id === 'floating_orb');
    expect(orbContact.floating_warning).toBe(true);
    expect(orbContact.min_gap).toBeGreaterThan(1.0);
  });

  it('generates valid seamless Height-First Albedo + Normal + ORM PNG triplets with non-flat variance (zero Python)', () => {
    const decodeRgbPng = (filePath: string) => {
      const buf = fs.readFileSync(filePath);
      expect(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      expect(buf[24]).toBe(8); // 8-bit depth
      expect(buf[25]).toBe(2); // RGB color type

      const idatParts: Buffer[] = [];
      let off = 8;
      while (off < buf.length) {
        const len = buf.readUInt32BE(off);
        const type = buf.subarray(off + 4, off + 8).toString('ascii');
        if (type === 'IDAT') idatParts.push(buf.subarray(off + 8, off + 8 + len));
        off += 12 + len;
      }
      const raw = zlib.inflateSync(Buffer.concat(idatParts));
      const bpp = 3;
      const rowBytes = width * bpp;
      const stride = rowBytes + 1;
      expect(raw.length).toBe(stride * height);
      const pixels = new Uint8Array(width * height * bpp);
      const paeth = (a: number, b: number, c: number) => {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      };
      for (let y = 0; y < height; y++) {
        const ftype = raw[y * stride];
        expect(ftype).toBe(4); // PNG Paeth filter type 4
        const rowOff = y * stride + 1;
        const dstOff = y * rowBytes;
        const prevOff = (y - 1) * rowBytes;
        for (let x = 0; x < rowBytes; x++) {
          const a = x >= bpp ? pixels[dstOff + x - bpp] : 0;
          const b = y > 0 ? pixels[prevOff + x] : 0;
          const c = x >= bpp && y > 0 ? pixels[prevOff + x - bpp] : 0;
          pixels[dstOff + x] = (raw[rowOff + x] + paeth(a, b, c)) & 0xff;
        }
      }
      return { width, height, pixels };
    };

    const channelVariance = (pixels: Uint8Array, channel: number) => {
      const count = pixels.length / 3;
      let sum = 0;
      let sumSq = 0;
      let min = 255;
      let max = 0;
      for (let i = channel; i < pixels.length; i += 3) {
        const v = pixels[i];
        sum += v;
        sumSq += v * v;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const mean = sum / count;
      return { mean, variance: Math.max(0, sumSq / count - mean * mean), range: max - min };
    };

    const expectedMedieval = [
      'plaster_wall',
      'stone_wall',
      'carved_trim',
      'roof_shingles',
      'terracotta_tiles',
      'cliff_rock',
      'wood_planks',
      'meadow_turf',
      'amber_glass',
    ];
    const expectedArcane = [
      'arcane_plaster',
      'arcane_stone',
      'arcane_trim',
      'arcane_shingles',
      'arcane_wood',
      'arcane_metal',
      'arcane_rock',
      'arcane_turf',
      'arcane_glass',
    ];

    const verifyPreset = (preset: string, dirName: string, stems: string[]) => {
      const texDir = path.join(tmpDir, dirName);
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, 'scripts', 'generate-textures.mjs'),
          '--out',
          texDir,
          '--preset',
          preset,
          '--size',
          '64',
          '--seed',
          '42',
        ],
        { cwd: ROOT, encoding: 'utf8' },
      );

      const files = fs.readdirSync(texDir).filter((f) => f.endsWith('.png'));
      expect(files.length).toBe(stems.length * 3);

      for (const stem of stems) {
        const albedoFile = `${stem}.png`;
        const normalFile = `${stem}_normal.png`;
        const ormFile = `${stem}_orm.png`;
        expect(files).toContain(albedoFile);
        expect(files).toContain(normalFile);
        expect(files).toContain(ormFile);

        const albedo = decodeRgbPng(path.join(texDir, albedoFile));
        const normal = decodeRgbPng(path.join(texDir, normalFile));
        const orm = decodeRgbPng(path.join(texDir, ormFile));

        expect(albedo.width).toBe(64);
        expect(albedo.height).toBe(64);
        expect(normal.width).toBe(64);
        expect(normal.height).toBe(64);
        expect(orm.width).toBe(64);
        expect(orm.height).toBe(64);

        // Non-flat pixel variance on albedo (RGB), normal (X/Y slopes + positive Z hemisphere), and ORM (R=AO, G=Roughness, B=Height)
        const aR = channelVariance(albedo.pixels, 0);
        const aG = channelVariance(albedo.pixels, 1);
        const aB = channelVariance(albedo.pixels, 2);
        expect(aR.variance + aG.variance + aB.variance).toBeGreaterThan(25);

        const nX = channelVariance(normal.pixels, 0);
        const nY = channelVariance(normal.pixels, 1);
        const nZ = channelVariance(normal.pixels, 2);
        expect(nX.variance + nY.variance).toBeGreaterThan(20);
        expect(nZ.mean).toBeGreaterThan(180); // OpenGL tangent-space +Z hemisphere

        const oAo = channelVariance(orm.pixels, 0);
        const oRough = channelVariance(orm.pixels, 1);
        const oHeight = channelVariance(orm.pixels, 2);
        expect(oAo.range).toBeGreaterThan(10);
        expect(oRough.range).toBeGreaterThan(8);
        expect(oHeight.range).toBeGreaterThan(40);
      }
    };

    verifyPreset('medieval', 'textures_medieval', expectedMedieval);
    verifyPreset('arcane', 'textures_arcane', expectedArcane);
  });

  it('respects --seed on cliffside/goldshire presets and exits 1 on unknown --preset', () => {
    const gs1 = path.join(tmpDir, 'gs_seed_1');
    const gs2 = path.join(tmpDir, 'gs_seed_99');
    execFileSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'generate-textures.mjs'), '--out', gs1, '--preset', 'goldshire', '--size', '32', '--seed', '1'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    execFileSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'generate-textures.mjs'), '--out', gs2, '--preset', 'goldshire', '--size', '32', '--seed', '99'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    const b1 = fs.readFileSync(path.join(gs1, 'warm_plaster.png'));
    const b2 = fs.readFileSync(path.join(gs2, 'warm_plaster.png'));
    expect(b1.equals(b2)).toBe(false);

    const bad = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'generate-textures.mjs'), '--out', path.join(tmpDir, 'bad_preset'), '--preset', 'nonexistent_pack', '--size', '32'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/Unknown --preset/i);
  });
});
