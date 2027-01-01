import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  CustomTextureConfigSchema,
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
  StudioStateSchema,
} from '../src/types/blueprint';
import { LocalLightsRig, MAX_LOCAL_LIGHTS } from '../src/engine/LocalLightsRig';
import { LightingRig } from '../src/engine/LightingRig';
import { mergeGeometriesSafe } from '../src/engine/geometry/bevelUtils';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { buildElementObject, disposeObject3D } from '../src/engine/geometry';
import {
  StylizedMaterialLibrary,
  getSharedHandPaintAtlas,
  getSharedNoiseLUT,
} from '../src/engine/StylizedMaterials';
import {
  MAX_VFX_POINT_LIGHTS,
  didElementStructureChange,
  pickHoveredElementTwoPhase,
  syncVfxPointLightPaddingPool,
} from '../src/engine/SceneManager';
import { PainterlyPostPass } from '../src/engine/PainterlyPostPass';
import {
  applyBuildingHandPaintAO,
  HAND_PAINT_AO_ATTRIBUTE,
} from '../src/engine/HandPaintAO';
import {
  buildPBRTexturesFromSiblingMaps,
  computeBasePBRAsync,
} from '../src/engine/TexturePBRGenerator';
import { createStudioStore } from '../src/store/studioStore';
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
    expect(pass.fragmentShader).toContain('for ( int iy = 0; iy <= 5; iy++ )');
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

describe('R4 — Model-Loading & Switching Optimization', () => {
  it('caches BuildingStorage.getBuilding blueprint/state by mtime, returns fresh textures/assets/referenceUrl, and invalidates on write', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bldg-r4-storage-'));
    try {
      const storage = new BuildingStorage(tmpDir);
      await storage.saveBlueprint({
        slug: 'keep-alpha',
        name: 'Keep Alpha',
        footprint: { width: 4, depth: 4 },
        elements: [
          { id: 'e1', name: 'Base', type: 'masonry_base', category: 'structure', position: [0, 0, 0] },
        ],
      });

      const first = await storage.getBuilding('keep-alpha');
      expect(first.blueprint.name).toBe('Keep Alpha');
      expect(first.textures).toEqual([]);

      const readSpy = vi.spyOn(fs, 'readFile');
      const second = await storage.getBuilding('keep-alpha');
      expect(second.blueprint.name).toBe('Keep Alpha');
      // Cache hit avoids re-reading blueprint.json / studio-state.json
      expect(readSpy.mock.calls.length).toBe(0);

      // Write a new texture file directly to disk -> getBuilding must report fresh textures while keeping blueprint cached
      const texDir = storage.getTexturesDir('keep-alpha');
      await fs.mkdir(texDir, { recursive: true });
      await fs.writeFile(path.join(texDir, 'brick_wall.png'), Buffer.from([137, 80, 78, 71]));
      const third = await storage.getBuilding('keep-alpha');
      expect(third.textures).toEqual(['brick_wall.png']);
      expect(readSpy.mock.calls.length).toBe(0);
      readSpy.mockRestore();

      // saveStudioState invalidates cache immediately
      await storage.saveStudioState('keep-alpha', {
        ...first.studioState,
        detailLevel: 55,
      });
      const afterStateWrite = await storage.getBuilding('keep-alpha');
      expect(afterStateWrite.studioState.detailLevel).toBe(55);

      // patchElements invalidates cache immediately
      await storage.patchElements('keep-alpha', [
        { op: 'update', id: 'e1', patch: { name: 'Updated Base' } },
      ]);
      const afterPatch = await storage.getBuilding('keep-alpha');
      expect(afterPatch.blueprint.elements[0].name).toBe('Updated Base');

      // saveBlueprint invalidates cache immediately
      await storage.saveBlueprint({
        ...afterPatch.blueprint,
        name: 'Keep Alpha Renamed',
      });
      const afterBpSave = await storage.getBuilding('keep-alpha');
      expect(afterBpSave.blueprint.name).toBe('Keep Alpha Renamed');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('skips _normal/_orm probes ONLY when scoped to a building manifest lacking them (0 wasted 404s)', async () => {
    const requestedUrls: string[] = [];
    const origImage = globalThis.Image;
    const origDocument = globalThis.document;
    const origImageData = (globalThis as Record<string, unknown>).ImageData;
    const px = new Uint8ClampedArray(4 * 4 * 4).fill(180);

    class MockImageData {
      width: number;
      height: number;
      data: Uint8ClampedArray;
      constructor(dataOrW: Uint8ClampedArray | number, wOrH: number, hOpt?: number) {
        if (typeof dataOrW === 'number') {
          this.width = dataOrW;
          this.height = wOrH;
          this.data = new Uint8ClampedArray(dataOrW * wOrH * 4);
        } else {
          this.data = dataOrW;
          this.width = wOrH;
          this.height = hOpt ?? wOrH;
        }
      }
    }

    (globalThis as Record<string, unknown>).ImageData = MockImageData;
    (globalThis as unknown as { document: { createElement: () => unknown } }).document = {
      createElement: () => ({
        width: 4,
        height: 4,
        getContext: () => ({
          drawImage() {},
          getImageData: () => ({ width: 4, height: 4, data: px }),
          createImageData: (cw: number, ch: number) => new MockImageData(cw, ch),
          putImageData() {},
        }),
        toDataURL: () => 'data:image/png;base64,MOCK',
      }),
    };

    class MockImage {
      crossOrigin: string | null = null;
      naturalWidth = 4;
      naturalHeight = 4;
      width = 4;
      height = 4;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      set src(val: string) {
        this._src = val;
        requestedUrls.push(val);
        queueMicrotask(() => {
          if (val.includes('_normal.png') || val.includes('_orm.png')) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }
      get src() {
        return this._src;
      }
    }
    (globalThis as unknown as { Image: typeof MockImage }).Image = MockImage;

    try {
      const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
      lib.setAvailableTextures('sculta-keep', ['cobble.png']);

      // 1. Scoped manifest lacks cobble_normal.png / cobble_orm.png -> 0 sibling probes
      lib.getMaterial('stone', {
        elementKey: 'el-1',
        customMaterial: {
          pbrLayer: {
            enabled: true,
            texture: CustomTextureConfigSchema.parse({
              url: '/api/buildings/sculta-keep/textures/cobble.png',
            }),
          },
        },
      });
      await lib.waitForPendingTextures();
      expect(requestedUrls).toEqual(['/api/buildings/sculta-keep/textures/cobble.png']);

      // 2. Cross-building URL must still probe sibling maps normally
      requestedUrls.length = 0;
      lib.getMaterial('wall', {
        elementKey: 'el-2',
        customMaterial: {
          pbrLayer: {
            enabled: true,
            texture: CustomTextureConfigSchema.parse({
              url: '/api/buildings/other-keep/textures/brick.png',
            }),
          },
        },
      });
      await lib.waitForPendingTextures();
      expect(requestedUrls).toContain('/api/buildings/other-keep/textures/brick.png');
      expect(requestedUrls).toContain('/api/buildings/other-keep/textures/brick_normal.png');
      expect(requestedUrls).toContain('/api/buildings/other-keep/textures/brick_orm.png');

      // 3. Same building, file absent from manifest (e.g. newly dropped via Chokidar) -> probes normally
      requestedUrls.length = 0;
      lib.getMaterial('roof', {
        elementKey: 'el-3',
        customMaterial: {
          pbrLayer: {
            enabled: true,
            texture: CustomTextureConfigSchema.parse({
              url: '/api/buildings/sculta-keep/textures/slate.png',
            }),
          },
        },
      });
      await lib.waitForPendingTextures();
      expect(requestedUrls).toContain('/api/buildings/sculta-keep/textures/slate.png');
      expect(requestedUrls).toContain('/api/buildings/sculta-keep/textures/slate_normal.png');
      expect(requestedUrls).toContain('/api/buildings/sculta-keep/textures/slate_orm.png');

      lib.dispose();
    } finally {
      (globalThis as unknown as { Image: typeof Image }).Image = origImage;
      (globalThis as unknown as { document: Document }).document = origDocument;
      (globalThis as Record<string, unknown>).ImageData = origImageData;
    }
  });

  it('defers toDataURL preview generation when generatePreviews=false and preserves _orm B-channel -> bumpMap', () => {
    const origDocument = globalThis.document;
    const origImageData = (globalThis as Record<string, unknown>).ImageData;
    const toDataUrlCalls: string[] = [];
    const w = 4;
    const h = 4;
    const ormPixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      ormPixels[i * 4] = 200; // R = AO
      ormPixels[i * 4 + 1] = 140; // G = Roughness
      ormPixels[i * 4 + 2] = 90; // B = Height -> bumpMap
      ormPixels[i * 4 + 3] = 255;
    }

    class MockImageData {
      width: number;
      height: number;
      data: Uint8ClampedArray;
      constructor(dataOrW: Uint8ClampedArray | number, wOrH: number, hOpt?: number) {
        if (typeof dataOrW === 'number') {
          this.width = dataOrW;
          this.height = wOrH;
          this.data = new Uint8ClampedArray(dataOrW * wOrH * 4);
        } else {
          this.data = dataOrW;
          this.width = wOrH;
          this.height = hOpt ?? wOrH;
        }
      }
    }
    (globalThis as Record<string, unknown>).ImageData = MockImageData;

    const createMockCanvas = () => {
      let currentW = w;
      let currentH = h;
      const buf = new Uint8ClampedArray(w * h * 4);
      const canvasObj = {
        get width() {
          return currentW;
        },
        set width(v: number) {
          currentW = v;
        },
        get height() {
          return currentH;
        },
        set height(v: number) {
          currentH = v;
        },
        getContext() {
          return {
            drawImage() {},
            getImageData: () => ({ width: currentW, height: currentH, data: ormPixels }),
            createImageData: (cw: number, ch: number) => new MockImageData(cw, ch),
            putImageData(imgData: { data: Uint8ClampedArray }) {
              buf.set(imgData.data.subarray(0, buf.length));
            },
          };
        },
        toDataURL(mime: string) {
          toDataUrlCalls.push(mime);
          return 'data:image/png;base64,MOCK';
        },
        _buf: buf,
      };
      return canvasObj;
    };

    (globalThis as unknown as { document: { createElement: (tag: string) => unknown } }).document = {
      createElement: () => createMockCanvas(),
    };

    try {
      const normalImg = { width: w, height: h, naturalWidth: w, naturalHeight: h } as HTMLImageElement;
      const ormImg = { width: w, height: h, naturalWidth: w, naturalHeight: h } as HTMLImageElement;

      const bundle = buildPBRTexturesFromSiblingMaps(normalImg, ormImg, {
        normalStrength: 1.5,
        normalInvertY: false,
        roughnessLevel: 0.8,
        roughnessContrast: 1.0,
        aoStrength: 1.0,
        generatePreviews: false,
      });

      // Zero toDataURL calls during initial load!
      expect(toDataUrlCalls).toHaveLength(0);
      expect(bundle.previewDataUrls.normal).toBe('');
      expect(bundle.previewDataUrls.roughness).toBe('');
      expect(bundle.previewDataUrls.ao).toBe('');
      expect(bundle.previewDataUrls.height).toBe('');

      // Height channel from _orm.png B-channel preserved into bumpMap & cachedBase.baseHeightData
      expect(bundle.bumpMap).toBeDefined();
      expect(bundle.cachedBase.baseHeightData[0]).toBe(90);
      expect(bundle.cachedBase.baseHeightData[1]).toBe(90);
      expect(bundle.cachedBase.baseHeightData[2]).toBe(90);
      expect(bundle.cachedBase.baseAoData[0]).toBe(200);

      // Lazy ensurePreviewDataUrls populates all 4 preview URLs on demand
      const previews = bundle.ensurePreviewDataUrls();
      expect(toDataUrlCalls.length).toBe(4);
      expect(previews.normal).toBe('data:image/png;base64,MOCK');
      expect(previews.roughness).toBe('data:image/png;base64,MOCK');
      expect(previews.ao).toBe('data:image/png;base64,MOCK');
      expect(previews.height).toBe('data:image/png;base64,MOCK');

      bundle.normalMap.dispose();
      bundle.roughnessMap.dispose();
      bundle.aoMap.dispose();
      bundle.bumpMap.dispose();
    } finally {
      (globalThis as unknown as { document: Document }).document = origDocument;
      (globalThis as Record<string, unknown>).ImageData = origImageData;
    }
  });

  it('disposeObject3D preserves sharedCachedGeometry buffers while disposing non-shared geometries', () => {
    const group = new THREE.Group();
    const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
    sharedGeo.userData.sharedCachedGeometry = true;
    const ownedGeo = new THREE.BoxGeometry(1, 1, 1);

    const sharedSpy = vi.spyOn(sharedGeo, 'dispose');
    const ownedSpy = vi.spyOn(ownedGeo, 'dispose');

    group.add(new THREE.Mesh(sharedGeo), new THREE.Mesh(ownedGeo));
    disposeObject3D(group);

    expect(sharedSpy).toHaveBeenCalledTimes(0);
    expect(ownedSpy).toHaveBeenCalledTimes(1);
    sharedGeo.dispose();
  });

  it('preserves SceneManager LRU cache + waitUntilReady batching contracts and invalidates studioStore cache on inactive-slug WS updates', async () => {
    // Verify SceneManager LRU restore & coalesced GLB batch finalization source invariants
    const smSrc = fsSync.readFileSync(
      path.join(path.resolve(import.meta.dirname, '..'), 'src/engine/SceneManager.ts'),
      'utf8',
    );
    expect(smSrc).toContain('MAX_CACHED_BUILDINGS');
    expect(smSrc).toContain('buildingSceneCache');
    expect(smSrc).toContain('buildingLoadGeneration');
    expect(smSrc).toContain('finishAsyncAssetItem');

    // Verify studioStore caches buildings in memory and invalidates inactive slugs on WS blueprint_updated / studio_state_updated
    const origFetch = globalThis.fetch;
    const origWebSocket = globalThis.WebSocket;
    const origWindow = (globalThis as Record<string, unknown>).window;

    const makeBp = (slug: string, name: string) =>
      BuildingBlueprintSchema.parse({
        slug,
        name,
        footprint: { width: 4, depth: 4 },
        elements: [{ id: 'e1', name: 'Wall', type: 'facade_wall' }],
      });

    let bpA = makeBp('alpha-keep', 'Alpha Keep v1');
    const bpB = makeBp('beta-keep', 'Beta Keep');
    const fetchedUrls: string[] = [];

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send() {}
      close() {}
      constructor(_url: string) {
        MockWebSocket.latest = this;
        queueMicrotask(() => this.onopen?.());
      }
      static latest: MockWebSocket | null = null;
    }

    (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = MockWebSocket;
    (globalThis as Record<string, unknown>).window = {
      location: { protocol: 'http:', host: '127.0.0.1:4174' },
      localStorage: { getItem: () => null, setItem: () => {} },
    };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url === '/api/bootstrap') {
        return new Response(
          JSON.stringify({
            status: { ok: true, connectedClients: 1, activeSlug: 'alpha-keep', bridgeUrl: '', mcpCommand: '' },
            buildings: [
              { slug: 'alpha-keep', name: bpA.name, footprint: bpA.footprint, elementCount: 1 },
              { slug: 'beta-keep', name: bpB.name, footprint: bpB.footprint, elementCount: 1 },
            ],
            activeBuilding: { blueprint: bpA, studioState: null, textures: [], assets: [], referenceUrl: null },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/buildings') {
        return new Response(
          JSON.stringify({
            buildings: [
              { slug: 'alpha-keep', name: bpA.name, footprint: bpA.footprint, elementCount: 1 },
              { slug: 'beta-keep', name: bpB.name, footprint: bpB.footprint, elementCount: 1 },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === '/api/buildings/alpha-keep') {
        return new Response(
          JSON.stringify({ blueprint: bpA, studioState: null, textures: [], assets: [], referenceUrl: null }),
          { status: 200 },
        );
      }
      if (url === '/api/buildings/beta-keep') {
        return new Response(
          JSON.stringify({ blueprint: bpB, studioState: null, textures: [], assets: [], referenceUrl: null }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const store = createStudioStore();
    try {
      await store.getState().initBridge();
      expect(store.getState().activeSlug).toBe('alpha-keep');

      // Switch to beta-keep (populates cache for beta-keep), then back to alpha-keep (cache hit -> 0 fetch!)
      await store.getState().loadBuilding('beta-keep');
      expect(store.getState().activeSlug).toBe('beta-keep');

      fetchedUrls.length = 0;
      await store.getState().loadBuilding('alpha-keep');
      expect(store.getState().activeSlug).toBe('alpha-keep');
      expect(fetchedUrls).not.toContain('/api/buildings/alpha-keep');

      // Switch to beta-keep so alpha-keep is INACTIVE, then emit WS blueprint_updated for alpha-keep
      await store.getState().loadBuilding('beta-keep');
      bpA = makeBp('alpha-keep', 'Alpha Keep v2');
      MockWebSocket.latest?.onmessage?.({
        data: JSON.stringify({
          type: 'blueprint_updated',
          slug: 'alpha-keep',
          blueprint: bpA,
          studioState: null,
        }),
      });

      // Switching back to alpha-keep MUST re-fetch because inactive slug cache was invalidated
      fetchedUrls.length = 0;
      await store.getState().loadBuilding('alpha-keep');
      expect(fetchedUrls).toContain('/api/buildings/alpha-keep');
      expect(store.getState().blueprint?.name).toBe('Alpha Keep v2');
    } finally {
      store.getState().disposeBridge();
      globalThis.fetch = origFetch;
      (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket = origWebSocket;
      (globalThis as Record<string, unknown>).window = origWindow;
    }
  });

  it('keeps LocalLightsRig group/lights visible=true across 0, 2, 5 anchors and scale 0, and avoids ShadowMaterial.needsUpdate in LightingRig.applyConfig', () => {
    const rig = new LocalLightsRig();
    const lights = rig.group.children.filter(
      (c): c is THREE.PointLight => c instanceof THREE.PointLight,
    );
    expect(lights).toHaveLength(MAX_LOCAL_LIGHTS);

    const checkAllVisible = () => {
      expect(rig.group.visible).toBe(true);
      for (const l of lights) {
        expect(l.visible).toBe(true);
      }
    };

    // 0 anchors
    const root0 = new THREE.Group();
    root0.add(new THREE.Mesh(new THREE.BoxGeometry(4, 3, 4), new THREE.MeshStandardMaterial()));
    expect(rig.rebuildFromBuilding(root0)).toBe(0);
    checkAllVisible();
    for (const l of lights) expect(l.intensity).toBe(0);

    // 2 anchors
    const makeGlassScene = (count: number) => {
      const root = new THREE.Group();
      root.add(new THREE.Mesh(new THREE.BoxGeometry(8, 6, 8), new THREE.MeshStandardMaterial()));
      const mat = new THREE.MeshStandardMaterial({
        color: '#ffd257',
        emissive: '#ffd257',
        emissiveIntensity: 0.9,
      });
      mat.userData.materialSlot = 'glass';
      for (let i = 0; i < count; i++) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.8, 0.1), mat);
        win.position.set(-4 + i * 2.2, 2, 4);
        root.add(win);
      }
      return root;
    };

    const root2 = makeGlassScene(2);
    expect(rig.rebuildFromBuilding(root2)).toBe(2);
    checkAllVisible();
    expect(lights.filter((l) => l.intensity > 0)).toHaveLength(2);

    // Scale 0 keeps all lights visible=true with zero intensity
    rig.setIntensityScale(0);
    checkAllVisible();
    for (const l of lights) expect(l.intensity).toBe(0);

    // Restore scale 1 -> 5 anchors
    rig.setIntensityScale(1);
    const root5 = makeGlassScene(5);
    expect(rig.rebuildFromBuilding(root5)).toBe(5);
    checkAllVisible();
    expect(lights.filter((l) => l.intensity > 0)).toHaveLength(5);

    rig.dispose();
    disposeObject3D(root0);
    disposeObject3D(root2);
    disposeObject3D(root5);

    // LightingRig.applyConfig must not trigger ShadowMaterial.needsUpdate (version increment)
    const scene = new THREE.Scene();
    const lightingRig = new LightingRig(scene);
    const catcherMat = lightingRig.shadowCatcher.material as THREE.ShadowMaterial;
    const initialVersion = catcherMat.version;

    lightingRig.applyConfig({
      ...DEFAULT_LIGHTING,
      shadowTint: '#2b1e4a',
      shadowOpacity: 0.55,
      sunAzimuth: 42,
    });
    expect(catcherMat.version).toBe(initialVersion);
    expect(catcherMat.opacity).toBeCloseTo(0.55, 5);
    expect('#' + catcherMat.color.getHexString()).toBe('#2b1e4a');

    lightingRig.dispose();
  });

  it('keeps total visible PointLights constant (MAX_LOCAL_LIGHTS + MAX_VFX_POINT_LIGHTS = 10) via vfxPaddingLights across 0, 1, 2, and 5 VFX/lantern lights', () => {
    const scene = new THREE.Scene();
    const buildingRoot = new THREE.Group();
    scene.add(buildingRoot);

    const localRig = new LocalLightsRig();
    buildingRoot.add(localRig.group);

    const vfxPaddingLights: THREE.PointLight[] = [];
    for (let i = 0; i < MAX_VFX_POINT_LIGHTS; i++) {
      const pad = new THREE.PointLight(0x000000, 0, 0.001, 2);
      pad.position.set(0, -10000, 0);
      pad.castShadow = false;
      pad.userData.isPaddingLight = true;
      vfxPaddingLights.push(pad);
      scene.add(pad);
    }

    const countEffectiveScenePointLights = (): number => {
      let count = 0;
      const walk = (node: THREE.Object3D): void => {
        if (!node.visible) return;
        if (node instanceof THREE.PointLight) count++;
        for (let i = 0; i < node.children.length; i++) {
          walk(node.children[i]);
        }
      };
      walk(scene);
      return count;
    };

    const setVfxLights = (specs: Array<{ type: 'light_glow' | 'energy_vfx'; visible?: boolean }>) => {
      for (let i = buildingRoot.children.length - 1; i >= 0; i--) {
        const child = buildingRoot.children[i];
        if (child !== localRig.group) {
          buildingRoot.remove(child);
        }
      }
      for (let i = 0; i < specs.length; i++) {
        const g = new THREE.Group();
        g.userData.elementType = specs[i].type;
        g.visible = specs[i].visible ?? true;
        const pl = new THREE.PointLight(0x55ccff, 1.5, 4.0, 2);
        g.add(pl);
        buildingRoot.add(g);
      }
      localRig.rebuildFromBuilding(buildingRoot);
      syncVfxPointLightPaddingPool(buildingRoot, localRig.group, vfxPaddingLights);
    };

    // 0 VFX lights -> 5 local + 5 padding = 10
    setVfxLights([]);
    expect(countEffectiveScenePointLights()).toBe(MAX_LOCAL_LIGHTS + MAX_VFX_POINT_LIGHTS);
    expect(vfxPaddingLights.filter((p) => p.visible)).toHaveLength(5);

    // 1 VFX light -> 5 local + 1 VFX + 4 padding = 10
    setVfxLights([{ type: 'energy_vfx' }]);
    expect(countEffectiveScenePointLights()).toBe(MAX_LOCAL_LIGHTS + MAX_VFX_POINT_LIGHTS);
    expect(vfxPaddingLights.filter((p) => p.visible)).toHaveLength(4);

    // 2 VFX lights -> 5 local + 2 VFX + 3 padding = 10
    setVfxLights([{ type: 'light_glow' }, { type: 'energy_vfx' }]);
    expect(countEffectiveScenePointLights()).toBe(MAX_LOCAL_LIGHTS + MAX_VFX_POINT_LIGHTS);
    expect(vfxPaddingLights.filter((p) => p.visible)).toHaveLength(3);

    // 5 VFX lights -> 5 local + 5 VFX + 0 padding = 10
    setVfxLights([
      { type: 'light_glow' },
      { type: 'light_glow' },
      { type: 'light_glow' },
      { type: 'light_glow' },
      { type: 'energy_vfx' },
    ]);
    expect(countEffectiveScenePointLights()).toBe(MAX_LOCAL_LIGHTS + MAX_VFX_POINT_LIGHTS);
    expect(vfxPaddingLights.filter((p) => p.visible)).toHaveLength(0);

    // Hidden VFX subtree must not be counted, so padding restores to keep total = 10
    setVfxLights([
      { type: 'light_glow', visible: true },
      { type: 'energy_vfx', visible: false },
    ]);
    expect(countEffectiveScenePointLights()).toBe(MAX_LOCAL_LIGHTS + MAX_VFX_POINT_LIGHTS);
    expect(vfxPaddingLights.filter((p) => p.visible)).toHaveLength(4);

    localRig.dispose();
    for (const p of vfxPaddingLights) p.dispose();
  });
});

