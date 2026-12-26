import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  DEFAULT_PALETTE,
  StudioStateSchema,
} from '../src/types/blueprint';
import { mergeGeometriesSafe } from '../src/engine/geometry/bevelUtils';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { buildElementObject, disposeObject3D } from '../src/engine/geometry';
import {
  StylizedMaterialLibrary,
  getSharedHandPaintAtlas,
  getSharedNoiseLUT,
} from '../src/engine/StylizedMaterials';
import {
  didElementStructureChange,
  pickHoveredElementTwoPhase,
} from '../src/engine/SceneManager';
import { PainterlyPostPass } from '../src/engine/PainterlyPostPass';
import {
  applyBuildingHandPaintAO,
  HAND_PAINT_AO_ATTRIBUTE,
} from '../src/engine/HandPaintAO';
import { computeBasePBRAsync } from '../src/engine/TexturePBRGenerator';
import { BuildingStorage } from '../server/storage';
import { createBridgeServer } from '../server/index';

describe('Phase 1 Performance Architecture', () => {
  it('preserves indexed geometry in mergeGeometriesSafe with fewer vertices than index count and identical triangles', () => {
    const box = new THREE.BoxGeometry();
    const sphere = new THREE.SphereGeometry(1, 12, 8);
    const expectedTriIndices = box.index!.count + sphere.index!.count;
    const expectedVerts =
      box.getAttribute('position').count + sphere.getAttribute('position').count;

    const merged = mergeGeometriesSafe([box, sphere]);
    expect(merged.index).not.toBeNull();
    expect(merged.index!.count).toBe(expectedTriIndices);
    expect(merged.getAttribute('position').count).toBe(expectedVerts);
    expect(merged.getAttribute('position').count).toBeLessThan(merged.index!.count);
    expect(merged.getAttribute('normal')).toBeDefined();
    expect(merged.getAttribute('uv')).toBeDefined();
    merged.dispose();

    // Mixed indexed + non-indexed + vertex color attribute safety
    const indexedBox = new THREE.BoxGeometry();
    const nonIndexedBox = new THREE.BoxGeometry().toNonIndexed();
    const colors = new Float32Array(nonIndexedBox.getAttribute('position').count * 3).fill(0.5);
    nonIndexedBox.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const expectedMixedIndices =
      indexedBox.index!.count + nonIndexedBox.getAttribute('position').count;

    const mixed = mergeGeometriesSafe([indexedBox, nonIndexedBox]);
    expect(mixed.index).not.toBeNull();
    expect(mixed.index!.count).toBe(expectedMixedIndices);
    expect(mixed.getAttribute('color')).toBeDefined();
    const posArr = mixed.getAttribute('position').array;
    for (let i = 0; i < posArr.length; i++) {
      expect(Number.isFinite(posArr[i])).toBe(true);
    }
    mixed.dispose();
  });

  it('detects customMaterial-only changes as non-structural via didElementStructureChange', () => {
    const prevOv = {
      w1: { positionDelta: [0.5, 0, 0] as [number, number, number] },
    };
    const nextOvColorOnly = {
      w1: {
        positionDelta: [0.5, 0, 0] as [number, number, number],
        customMaterial: { color: '#ff3355', roughness: 0.4 },
      },
    };
    const nextOvAddedColorOnly = {
      ...nextOvColorOnly,
      w2: { customMaterial: { color: '#33aa55' } },
    };
    expect(didElementStructureChange(prevOv, nextOvColorOnly, {}, {})).toBe(false);
    expect(didElementStructureChange(prevOv, nextOvAddedColorOnly, {}, {})).toBe(false);
    expect(didElementStructureChange(nextOvAddedColorOnly, prevOv, {}, {})).toBe(false);

    // Structural change on positionDelta or hidden must return true
    expect(
      didElementStructureChange(
        prevOv,
        { w1: { positionDelta: [1.0, 0, 0] as [number, number, number] } },
        {},
        {},
      ),
    ).toBe(true);
    expect(
      didElementStructureChange(prevOv, { w1: { hidden: true } }, {}, {}),
    ).toBe(true);

    // Sparse auto-category group carrying only customMaterial is non-structural
    const catGrp = {
      'cat:grp:towers': {
        id: 'cat:grp:towers',
        name: 'towers',
        source: 'category' as const,
        categoryKey: 'towers',
        memberIds: ['t1', 't2'],
        pivot: [0, 0, 0] as [number, number, number],
        customMaterial: { color: '#2244aa' },
      },
    };
    expect(didElementStructureChange(prevOv, prevOv, {}, catGrp)).toBe(false);
    expect(
      didElementStructureChange(
        prevOv,
        prevOv,
        catGrp,
        {
          'cat:grp:towers': {
            ...catGrp['cat:grp:towers'],
            hidden: true,
          },
        },
      ),
    ).toBe(true);
  });

  it('shares a single MeshStandardMaterial instance across group members inheriting group customMaterial', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'group-mat-share',
      name: 'Group Mat Share',
      footprint: { width: 6, depth: 4 },
      elements: [
        { id: 'w1', name: 'W1', type: 'facade_wall', materialSlot: 'wall', groupId: 'wing', position: [-1, 0, 0] },
        { id: 'w2', name: 'W2', type: 'facade_wall', materialSlot: 'wall', groupId: 'wing', position: [1, 0, 0] },
        { id: 'w3', name: 'W3', type: 'facade_wall', materialSlot: 'wall', groupId: 'wing', position: [3, 0, 0] },
      ],
    });
    const st = StudioStateSchema.parse({
      groups: {
        'cat:grp:wing': {
          id: 'cat:grp:wing',
          name: 'wing',
          source: 'category',
          categoryKey: 'wing',
          memberIds: ['w1', 'w2', 'w3'],
          pivot: [1, 0, 0],
          customMaterial: { color: '#3366cc', roughness: 0.45 },
        },
      },
      elementOverrides: {
        w3: { customMaterial: { color: '#cc3344' } },
      },
    });

    const merged = mergeBlueprintWithStudioState(bp, st);
    const e1 = merged.elements.find((e) => e.id === 'w1')!;
    const e2 = merged.elements.find((e) => e.id === 'w2')!;
    const e3 = merged.elements.find((e) => e.id === 'w3')!;

    expect(e1.materialOwnerKey).toBe('group:cat:grp:wing');
    expect(e2.materialOwnerKey).toBe('group:cat:grp:wing');
    expect(e3.materialOwnerKey).toBeUndefined();

    const lib = new StylizedMaterialLibrary(merged.palette);
    const g1 = buildElementObject(e1, {
      detailLevel: 100,
      palette: merged.palette,
      materials: lib,
      materialOverrides: merged.materialOverrides,
    });
    const g2 = buildElementObject(e2, {
      detailLevel: 100,
      palette: merged.palette,
      materials: lib,
      materialOverrides: merged.materialOverrides,
    });
    const g3 = buildElementObject(e3, {
      detailLevel: 100,
      palette: merged.palette,
      materials: lib,
      materialOverrides: merged.materialOverrides,
    });

    const findPrimaryMat = (g: THREE.Group): THREE.Material => {
      const bindings = g.userData.primaryMaterialBindings as Array<{ mesh: THREE.Mesh }>;
      expect(bindings.length).toBeGreaterThan(0);
      return bindings[0].mesh.material as THREE.Material;
    };

    const m1 = findPrimaryMat(g1);
    const m2 = findPrimaryMat(g2);
    const m3 = findPrimaryMat(g3);
    expect(m1).toBe(m2);
    expect(m3).not.toBe(m1);
    expect('#' + (m1 as THREE.MeshStandardMaterial).color.getHexString()).toBe('#3366cc');
    expect('#' + (m3 as THREE.MeshStandardMaterial).color.getHexString()).toBe('#cc3344');

    disposeObject3D(g1);
    disposeObject3D(g2);
    disposeObject3D(g3);
    lib.dispose();
  });

  it('picks hovered elements via two-phase AABB culling and early-exits farther boxes', () => {
    const makeBoxEntry = (id: string, x: number, y: number, z: number) => {
      const group = new THREE.Group();
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
      mesh.position.set(x, y, z);
      mesh.userData.elementId = id;
      group.add(mesh);
      group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(group);
      return { elementId: id, box, object: group };
    };

    const near = makeBoxEntry('near', 0, 0, 0);
    const far = makeBoxEntry('far', 0, 0, -5);
    const side = makeBoxEntry('side', 10, 0, -2);

    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0, 0, 5),
      new THREE.Vector3(0, 0, -1),
    );
    const spy = vi.spyOn(raycaster, 'intersectObject');

    const picked = pickHoveredElementTwoPhase(raycaster, [side, far, near]);
    expect(picked).toBe('near');
    // Only the closest hit box should be triangle-tested (early exit skips `far` and `side`!)
    expect(spy).toHaveBeenCalledTimes(1);

    // Ray missing every AABB performs zero triangle raycasts
    spy.mockClear();
    const missRay = new THREE.Raycaster(
      new THREE.Vector3(0, 20, 5),
      new THREE.Vector3(0, 0, -1),
    );
    const missSpy = vi.spyOn(missRay, 'intersectObject');
    expect(pickHoveredElementTwoPhase(missRay, [side, far, near])).toBeNull();
    expect(missSpy).toHaveBeenCalledTimes(0);

    disposeObject3D(near.object);
    disposeObject3D(far.object);
    disposeObject3D(side.object);
  });

  it('caches shared 128x128 Noise LUT, 256x256 hand-paint atlas, and uses half-res stepped Kuwahara window', () => {
    const lut1 = getSharedNoiseLUT();
    const lut2 = getSharedNoiseLUT();
    expect(lut1).toBe(lut2);
    expect(lut1.image.width).toBe(128);
    expect(lut1.image.height).toBe(128);

    const atlas = getSharedHandPaintAtlas();
    expect(atlas.image.width).toBe(256);
    expect(atlas.image.height).toBe(256);

    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const mat = lib.getMaterial('wall');
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    mat.onBeforeCompile(mockShader as never, {} as never);
    expect(mockShader.uniforms.uNoiseLUT).toBeDefined();
    expect(mockShader.fragmentShader).toContain('uNoiseLUT');
    lib.dispose();

    const pass = new PainterlyPostPass(640, 480);
    expect(pass.fragmentShader).toContain('tapScale');
    expect(pass.fragmentShader).toContain('for ( int iy = -3; iy <= 3; iy++ )');
    pass.dispose();
  });

  it('updates HandPaintAO incrementally for dirty elements + nearby neighbors while leaving distant elements untouched', () => {
    const root = new THREE.Group();
    const makeEl = (id: string, x: number) => {
      const g = new THREE.Group();
      g.userData.elementId = id;
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1, 2, 2, 2));
      m.position.set(x, 1, 0);
      g.add(m);
      return { g, m };
    };

    const a = makeEl('a', 0);
    const b = makeEl('b', 1.0); // touches a
    const far = makeEl('far', 20.0);
    root.add(a.g, b.g, far.g);

    applyBuildingHandPaintAO(root);
    const farAttrBefore = far.m.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE) as THREE.BufferAttribute;
    const farVerBefore = farAttrBefore.version;
    const bAttrBefore = Float32Array.from(
      (b.m.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE) as THREE.BufferAttribute).array as Float32Array,
    );

    // Move `a` away from `b` and recompute incrementally with dirtyElementIds = { 'a' }
    a.m.position.set(-5, 1, 0);
    applyBuildingHandPaintAO(root, false, new Set(['a']));

    const farAttrAfter = far.m.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE) as THREE.BufferAttribute;
    const bAttrAfter = Float32Array.from(
      (b.m.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE) as THREE.BufferAttribute).array as Float32Array,
    );
    // Distant element `far` was skipped completely (attribute version unchanged)
    expect(farAttrAfter.version).toBe(farVerBefore);
    // Neighbor `b` (previously touching `a`) was refreshed so its seam brightens
    expect(Array.from(bAttrAfter)).not.toEqual(Array.from(bAttrBefore));
    const avg = (arr: Float32Array) => {
      let s = 0;
      for (let i = 0; i < arr.length; i += 2) s += arr[i];
      return s / (arr.length / 2);
    };
    expect(avg(bAttrAfter)).toBeGreaterThan(avg(bAttrBefore));

    disposeObject3D(root);
  });

  it('clones shared BufferGeometry when a dirty mesh precedes a clean mesh during incremental HandPaintAO', () => {
    const root = new THREE.Group();
    const sharedGeo = new THREE.BoxGeometry(1, 2, 1, 2, 2, 2);

    // Dirty mesh B is intentionally placed BEFORE clean mesh A in traversal order
    const dirtyB = new THREE.Group();
    dirtyB.userData.elementId = 'dirty-b';
    const meshB = new THREE.Mesh(sharedGeo);
    meshB.position.set(0, 1, 0);
    dirtyB.add(meshB);

    const cleanA = new THREE.Group();
    cleanA.userData.elementId = 'clean-a';
    const meshA = new THREE.Mesh(sharedGeo);
    meshA.position.set(20, 1, 0);
    cleanA.add(meshA);

    root.add(dirtyB, cleanA);
    // Initial pass isolates sharedGeo across meshB and meshA; re-share deliberately to simulate
    // a newly mounted dirty mesh referencing a clean mesh's existing geometry with valid aHandPaintAO
    applyBuildingHandPaintAO(root);
    const cleanAttrInitial = meshA.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE) as THREE.BufferAttribute;
    const cleanSnapshot = Float32Array.from(cleanAttrInitial.array as Float32Array);

    const prevBGeo = meshB.geometry;
    meshB.geometry = meshA.geometry;
    prevBGeo.dispose();
    meshB.position.set(0.5, 1, 0); // move dirty-b

    // Neighbor cube placed right next to dirty-b so dirty-b's new AO differs sharply from clean-a
    const seamWall = new THREE.Group();
    seamWall.userData.elementId = 'seam-wall';
    const meshSeam = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1));
    meshSeam.position.set(1.5, 1, 0);
    seamWall.add(meshSeam);
    root.add(seamWall);

    applyBuildingHandPaintAO(root, false, new Set(['dirty-b', 'seam-wall']));

    // dirty-b MUST have cloned away from clean-a's geometry so clean-a's AO stays 100% untouched
    expect(meshB.geometry).not.toBe(meshA.geometry);
    const cleanAttrAfter = meshA.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE) as THREE.BufferAttribute;
    expect(Array.from(cleanAttrAfter.array as Float32Array)).toEqual(Array.from(cleanSnapshot));

    disposeObject3D(root);
  });

  it('runs computeBasePBRAsync cleanly with synchronous fallback in Node', async () => {
    const w = 16;
    const h = 16;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 160;
      data[i + 1] = 160;
      data[i + 2] = 160;
      data[i + 3] = 255;
    }
    const res = await computeBasePBRAsync({ width: w, height: h, data }, 64);
    expect(res.width).toBe(w);
    expect(res.height).toBe(h);
    expect(res.baseNormalData.length).toBe(w * h * 4);
    expect(res.baseAoData.length).toBe(w * h * 4);
  });

  it('caches BuildingStorage.listBuildings summaries and serves GET /api/bootstrap in one round-trip', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bldg-p1-'));
    try {
      const storage = new BuildingStorage(tmpDir);
      await storage.saveBlueprint({
        slug: 'tower-keep',
        name: 'Tower Keep',
        footprint: { width: 4, depth: 4 },
        elements: [
          { id: 'e1', name: 'Base', type: 'masonry_base', category: 'structure', position: [0, 0, 0] },
        ],
      });

      const readSpy = vi.spyOn(fs, 'readFile');
      const first = await storage.listBuildings();
      expect(first).toHaveLength(1);
      expect(first[0].elementCount).toBe(1);
      const readsOnMiss = readSpy.mock.calls.length;
      expect(readsOnMiss).toBeGreaterThan(0);

      readSpy.mockClear();
      const second = await storage.listBuildings();
      expect(second).toEqual(first);
      // Cache hit avoids re-reading blueprint.json
      expect(readSpy.mock.calls.length).toBe(0);
      readSpy.mockRestore();

      const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
      const port = await bridge.start();
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/bootstrap`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          status: { ok: boolean };
          buildings: Array<{ slug: string }>;
          activeBuilding: { blueprint: { slug: string } } | null;
        };
        expect(body.status.ok).toBe(true);
        expect(body.buildings).toHaveLength(1);
        expect(body.activeBuilding?.blueprint.slug).toBe('tower-keep');
      } finally {
        await bridge.close();
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
