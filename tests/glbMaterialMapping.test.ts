import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BuildingBlueprintSchema,
  GlbMeshParamsSchema,
  createDefaultStudioState,
} from '../src/types/blueprint';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import {
  applyGlbMaterialSlotMapping,
  applyRoofContinuousUVs,
  resolveGlbMaterialSlot,
} from '../src/engine/geometry';
import {
  getDistinctDetailBucketSamples,
  getElementDetailBucket,
  resolveGlbLodUrl,
} from '../src/engine/DetailResolver';
import { deriveUsedMaterialSlotsFromData } from '../src/store/studioStore';

describe('Hybrid Sculta GLB -> sxz 3-Layer Material Pipeline', () => {
  it('validates GlbMeshParamsSchema defaults and explicit materialSlotMap', () => {
    const def = GlbMeshParamsSchema.parse({ url: '/api/buildings/demo/assets/model.glb' });
    expect(def.centerBottom).toBe(true);
    expect(def.materialMappingMode).toBe('auto');
    expect(def.autoBoxUV).toBe(true);
    expect(def.uvScale).toBe(1.0);

    const explicit = GlbMeshParamsSchema.parse({
      url: '/api/buildings/demo/assets/model.glb',
      materialMappingMode: 'explicit',
      materialSlotMap: { 'roof_*': 'roof', brick_red: 'accent', window_glow: 'glass' },
      uvScale: 1.25,
    });
    expect(explicit.materialSlotMap).toEqual({
      'roof_*': 'roof',
      brick_red: 'accent',
      window_glow: 'glass',
    });
    expect(explicit.uvScale).toBe(1.25);
  });

  it('resolves GLB material & mesh names across auto, explicit, and preserve modes', () => {
    // Auto mode: exact slot names, semantic keywords, and explicit overrides
    expect(resolveGlbMaterialSlot('roof', 'mesh1')).toBe('roof');
    expect(resolveGlbMaterialSlot('roof_blue_mid', 'roof_main_shell')).toBe('roof');
    expect(resolveGlbMaterialSlot('plaster', 'wall_lower')).toBe('wall');
    expect(resolveGlbMaterialSlot('timber_mid', 'belt_front')).toBe('wood');
    expect(resolveGlbMaterialSlot('pillar_oak', 'pillar_fl')).toBe('wood');
    expect(resolveGlbMaterialSlot('stone_base', 'plinth_core')).toBe('stone');
    expect(resolveGlbMaterialSlot('brick_red', 'chimney_hearth')).toBe('accent');
    expect(resolveGlbMaterialSlot('window_glow', 'win_arch_f_glass')).toBe('glass');
    expect(resolveGlbMaterialSlot('iron_dark', 'door_handle')).toBe('gold');
    expect(resolveGlbMaterialSlot('unknown_custom_shader', 'mystery_obj')).toBeNull();

    // Explicit overrides take priority even in auto mode
    expect(
      resolveGlbMaterialSlot('pillar_oak', 'pillar_fl', {
        materialMappingMode: 'auto',
        materialSlotMap: { pillar_oak: 'trim', 'roof_*': 'roof' },
      }),
    ).toBe('trim');

    // Explicit mode ignores heuristics for unmapped names
    expect(
      resolveGlbMaterialSlot('plaster', 'wall_lower', {
        materialMappingMode: 'explicit',
        materialSlotMap: { 'roof_*': 'roof' },
      }),
    ).toBeNull();
    expect(
      resolveGlbMaterialSlot('roof_shingles', 'roof_main', {
        materialMappingMode: 'explicit',
        materialSlotMap: { 'roof_*': 'roof' },
      }),
    ).toBe('roof');

    // Preserve mode maps nothing
    expect(
      resolveGlbMaterialSlot('roof', 'roof_main', { materialMappingMode: 'preserve' }),
    ).toBeNull();
  });

  it('generates seam-free monotonic curved-roof UVs across 0°..90° pitch', () => {
    // Build a curved arch roof strip along X (ridge at z=0, eaves at z=±2)
    const positions: number[] = [];
    const indices: number[] = [];
    const nx = 4;
    const nz = 12;
    for (let ix = 0; ix <= nx; ix++) {
      const x = -2 + (4 * ix) / nx;
      for (let iz = 0; iz <= nz; iz++) {
        const s = -1 + (2 * iz) / nz;
        const z = s * 2.0;
        const y = 2.0 + 1.8 * (1 - Math.pow(Math.abs(s), 1.5));
        positions.push(x, y, z);
      }
    }
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        const a = ix * (nz + 1) + iz;
        const b = (ix + 1) * (nz + 1) + iz;
        const c = (ix + 1) * (nz + 1) + (iz + 1);
        const d = ix * (nz + 1) + (iz + 1);
        indices.push(a, b, c, a, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    applyRoofContinuousUVs(geo, 1.0);
    const uv = geo.getAttribute('uv');
    expect(uv).toBeTruthy();
    expect(uv.count).toBe((nx + 1) * (nz + 1));

    // Along the +Z slope (iz from ridge nz/2 down to eave nz), V must decrease monotonically
    const ridgeIdx = nz / 2;
    let prevV = uv.getY(ridgeIdx);
    for (let iz = ridgeIdx + 1; iz <= nz; iz++) {
      const curV = uv.getY(iz);
      expect(Number.isFinite(curV)).toBe(true);
      expect(curV).toBeLessThan(prevV);
      prevV = curV;
    }
  });

  it('binds GLB sub-meshes to StylizedMaterialLibrary 3-layer slots, synthesizes UVs, and protects shared materials', () => {
    const root = new THREE.Group();

    const makeSubMesh = (name: string, matName: string) => {
      const geo = new THREE.BoxGeometry(2, 1, 2);
      // Strip UVs to mimic Sculta GLB export without TEXCOORD_0
      geo.deleteAttribute('uv');
      const mat = new THREE.MeshStandardMaterial({ name: matName, color: 0x888888 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = name;
      return mesh;
    };

    const roofMesh = makeSubMesh('roof_main_shell', 'roof_blue_mid');
    const wallMesh = makeSubMesh('wall_lower', 'plaster');
    const woodMesh = makeSubMesh('belt_front', 'timber_mid');
    const brickMesh = makeSubMesh('chimney_hearth', 'brick_red');
    const glassMesh = makeSubMesh('win_arch_f_glass', 'window_glow');
    const customMesh = makeSubMesh('special_sign', 'unmapped_custom_badge');
    root.add(roofMesh, wallMesh, woodMesh, brickMesh, glassMesh, customMesh);

    const matLib = new StylizedMaterialLibrary({});
    const element = {
      id: 'sculta_inn',
      name: 'Sculta Inn',
      type: 'glb_mesh' as const,
      category: 'structure' as const,
      materialSlot: 'wall' as const,
      minDetail: 0,
      position: [0, 0, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      params: {
        url: '/api/buildings/test/assets/inn.glb',
        centerBottom: true,
        materialMappingMode: 'auto' as const,
        autoBoxUV: true,
        uvScale: 1.0,
      },
    };

    const res = applyGlbMaterialSlotMapping(
      root,
      element,
      {
        detailLevel: 100,
        palette: {},
        materials: matLib,
      },
      element.params,
    );

    expect(res.mappedMeshCount).toBe(5);
    expect(res.mappedSlots.sort()).toEqual(['accent', 'glass', 'roof', 'wall', 'wood']);
    expect(res.bindings).toHaveLength(5);

    // Mapped meshes receive UVs & shared library materials tagged with materialSlot (NOT disposeWithObject)
    expect(roofMesh.geometry.getAttribute('uv')).toBeTruthy();
    expect(wallMesh.geometry.getAttribute('uv')).toBeTruthy();
    expect((roofMesh.material as THREE.MeshStandardMaterial).userData.materialSlot).toBe('roof');
    expect((glassMesh.material as THREE.MeshStandardMaterial).userData.materialSlot).toBe('glass');
    expect((roofMesh.material as THREE.MeshStandardMaterial).userData.disposeWithObject).toBeUndefined();

    // Unmapped mesh preserves its original material and marks it for safe disposal
    expect((customMesh.material as THREE.MeshStandardMaterial).name).toBe('unmapped_custom_badge');
    expect((customMesh.material as THREE.MeshStandardMaterial).userData.disposeWithObject).toBe(true);

    matLib.dispose();
  });

  it('derives reactive usedMaterialSlots from glb_mesh materialSlotMap', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'sculta-test',
      name: 'Sculta Test',
      footprint: { width: 6, depth: 4 },
      elements: [
        {
          id: 'sculta_glb',
          name: 'Sculta GLB',
          type: 'glb_mesh',
          category: 'structure',
          materialSlot: 'wall',
          params: {
            url: '/api/buildings/sculta-test/assets/model.glb',
            materialSlotMap: {
              'roof_*': 'roof',
              plaster: 'wall',
              'timber_*': 'wood',
              'stone_*': 'stone',
              'brick_*': 'accent',
              window_glow: 'glass',
            },
          },
        },
      ],
    });
    const st = createDefaultStudioState(bp);
    const derived = deriveUsedMaterialSlotsFromData(bp, st);
    expect(derived.slots).toEqual(['wall', 'roof', 'stone', 'wood', 'glass', 'accent']);
  });

  it('selects optional Crater-generated glb_mesh LOD URLs across detailLevel without affecting static GLBs', () => {
    const staticEl = BuildingBlueprintSchema.parse({
      slug: 'lod-test',
      name: 'LOD Test',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'static_part',
          name: 'Static Part',
          type: 'glb_mesh',
          params: { url: '/api/buildings/lod-test/assets/part.glb' },
        },
        {
          id: 'lod_part',
          name: 'LOD Part',
          type: 'glb_mesh',
          params: {
            url: '/api/buildings/lod-test/assets/part.glb',
            lods: [
              { maxDetail: 65, url: '/api/buildings/lod-test/assets/part_lod1.glb' },
              { maxDetail: 30, url: '/api/buildings/lod-test/assets/part_lod2.glb' },
            ],
          },
        },
      ],
    }).elements;

    const [noLod, withLod] = staticEl;
    expect(getElementDetailBucket(noLod, 100)).toBe('static');
    expect(getElementDetailBucket(noLod, 20)).toBe('static');
    expect(getDistinctDetailBucketSamples(noLod)).toEqual([]);

    if (withLod.type !== 'glb_mesh') throw new Error('Expected glb_mesh');
    expect(resolveGlbLodUrl(withLod.params, 100)).toEqual({
      url: '/api/buildings/lod-test/assets/part.glb',
      bucket: 'glb_full',
    });
    expect(resolveGlbLodUrl(withLod.params, 65)).toEqual({
      url: '/api/buildings/lod-test/assets/part_lod1.glb',
      bucket: 'glb_lod_65',
    });
    expect(resolveGlbLodUrl(withLod.params, 50)).toEqual({
      url: '/api/buildings/lod-test/assets/part_lod1.glb',
      bucket: 'glb_lod_65',
    });
    expect(resolveGlbLodUrl(withLod.params, 30)).toEqual({
      url: '/api/buildings/lod-test/assets/part_lod2.glb',
      bucket: 'glb_lod_30',
    });
    expect(resolveGlbLodUrl(withLod.params, 10)).toEqual({
      url: '/api/buildings/lod-test/assets/part_lod2.glb',
      bucket: 'glb_lod_30',
    });
    expect(getElementDetailBucket(withLod, 100)).toBe('glb_full');
    expect(getElementDetailBucket(withLod, 50)).toBe('glb_lod_65');
    expect(getElementDetailBucket(withLod, 15)).toBe('glb_lod_30');
    expect(getDistinctDetailBucketSamples(withLod).map((s) => s.bucket)).toEqual([
      'glb_full',
      'glb_lod_65',
      'glb_lod_30',
    ]);
  });
});
