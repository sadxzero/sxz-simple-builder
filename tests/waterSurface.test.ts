import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  createDefaultStudioState,
} from '../src/types/blueprint';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import {
  buildElementObject,
  GENERATOR_REGISTRY,
} from '../src/engine/geometry';

function buildWaterElement(params: Record<string, unknown>) {
  const bp = BuildingBlueprintSchema.parse({
    slug: 'water-test',
    name: 'Water Test',
    footprint: { width: 4, depth: 4 },
    elements: [
      {
        id: 'w1',
        name: 'Test Water',
        type: 'water_surface',
        category: 'prop',
        position: [0, 0.2, 0],
        params,
      },
    ],
  });
  const merged = mergeBlueprintWithStudioState(bp, createDefaultStudioState(bp));
  const lib = new StylizedMaterialLibrary(merged.palette);
  const group = buildElementObject(merged.elements[0], {
    detailLevel: 100,
    palette: merged.palette,
    materials: lib,
    materialOverrides: merged.materialOverrides,
  });
  return { group, lib };
}

describe('Stylized Water Shader & water_surface generator', () => {
  it('registers water_surface in GENERATOR_REGISTRY', () => {
    expect(GENERATOR_REGISTRY.water_surface).toBeTypeOf('function');
  });

  it('builds pond, pool, and waterfall shapes with aEdgeMask attribute and ShaderMaterial', () => {
    for (const shape of ['pond', 'pool', 'waterfall'] as const) {
      const { group, lib } = buildWaterElement({
        shape,
        width: 2.0,
        depth: 1.5,
        height: 1.6,
        radius: 1.0,
      });

      const shaderMeshes: THREE.Mesh[] = [];
      group.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material instanceof THREE.ShaderMaterial) {
          shaderMeshes.push(child);
        }
      });

      expect(shaderMeshes.length).toBeGreaterThanOrEqual(1);
      const primary = shaderMeshes[0];
      const geo = primary.geometry as THREE.BufferGeometry;
      const pos = geo.getAttribute('position');
      const edgeMask = geo.getAttribute('aEdgeMask');
      expect(pos.count).toBeGreaterThan(12);
      expect(edgeMask).toBeDefined();
      expect(edgeMask.count).toBe(pos.count);

      // Verify zero NaN coordinates
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }

      // Water meshes should not cast hard dark shadows
      expect(primary.castShadow).toBe(false);
      lib.dispose();
    }
  });

  it('exposes deterministic 24fps vfxUpdate hook updating uTime uniform and batched InstancedMesh splash puffs', () => {
    const { group, lib } = buildWaterElement({
      shape: 'waterfall',
      width: 0.9,
      height: 1.8,
      depth: 0.9,
      waveSpeed: 1.5,
    });

    expect(typeof group.userData.vfxUpdate).toBe('function');
    const updater = group.userData.vfxUpdate as (t: number) => void;

    let waterMat: THREE.ShaderMaterial | null = null;
    let meshCount = 0;
    const instancedMeshes: THREE.InstancedMesh[] = [];
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        meshCount++;
        if (child instanceof THREE.InstancedMesh) {
          instancedMeshes.push(child);
        }
        if (child.material instanceof THREE.ShaderMaterial && !waterMat) {
          waterMat = child.material;
        }
      }
    });

    expect(waterMat).not.toBeNull();
    // Waterfall uses exactly 2 draw calls: main water ribbon + 1 batched InstancedMesh for splash puffs
    expect(meshCount).toBe(2);
    expect(instancedMeshes).toHaveLength(1);
    expect(instancedMeshes[0].count).toBeGreaterThanOrEqual(5);
    expect(instancedMeshes[0].count).toBeLessThanOrEqual(11);
    expect(instancedMeshes[0].castShadow).toBe(false);

    const beforeMat = new Float32Array(instancedMeshes[0].instanceMatrix.array);
    updater(1.25);
    expect(waterMat!.uniforms.uTime.value).toBeCloseTo(1.25, 5);
    const afterMat = new Float32Array(instancedMeshes[0].instanceMatrix.array);
    expect(Array.from(afterMat)).not.toEqual(Array.from(beforeMat));

    updater(2.5);
    expect(waterMat!.uniforms.uTime.value).toBeCloseTo(2.5, 5);

    // Every water ShaderMaterial and waterfall puff material must opt in to disposeWithObject (Important #2)
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const mat = child.material as THREE.Material;
        expect(mat.userData.disposeWithObject).toBe(true);
      }
    });
    lib.dispose();
  });

  it('scrolls waterfall vertex wave, flowUv, streaks, and sparkles top-to-bottom (+ t *, not - t *)', () => {
    const { group, lib } = buildWaterElement({
      shape: 'waterfall',
      width: 1.0,
      height: 2.0,
      depth: 0.8,
    });
    let waterMat: THREE.ShaderMaterial | null = null;
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.ShaderMaterial) {
        waterMat = child.material;
      }
    });
    expect(waterMat).not.toBeNull();
    const vert = waterMat!.vertexShader;
    const frag = waterMat!.fragmentShader;

    expect(vert).toContain('uv.y * 14.0 + t * 5.2');
    expect(vert).not.toContain('uv.y * 14.0 - t * 5.2');

    expect(frag).toContain('vUv.y * 4.5 + t * 2.1');
    expect(frag).toContain('vUv.y * 3.6 + t * 3.2');
    expect(frag).toContain('vUv.y * 5.2 + t * 4.1');
    expect(frag).toContain('vUv.y * 8.0 + t * 2.4');
    expect(frag).not.toContain('vUv.y * 4.5 - t * 2.1');
    expect(frag).not.toContain('vUv.y * 3.6 - t * 3.2');
    expect(frag).not.toContain('vUv.y * 5.2 - t * 4.1');
    expect(frag).not.toContain('vUv.y * 8.0 - t * 2.4');
    lib.dispose();
  });

  it('uses painterly stepped Voronoi depth patches, glowing caustic veins, concentric ripple rings, and NaN-safe pow guards (Task 5)', () => {
    const { group, lib } = buildWaterElement({
      shape: 'pond',
      width: 2.2,
      depth: 1.6,
    });
    let waterMat: THREE.ShaderMaterial | null = null;
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.ShaderMaterial) {
        waterMat = child.material;
      }
    });
    expect(waterMat).not.toBeNull();
    const frag = waterMat!.fragmentShader;
    expect(frag).toContain('voronoiCellPatch');
    expect(frag).toContain('concentricRipples');
    expect(frag).toContain('causticHalo');
    expect(frag).not.toMatch(/pow\(\s*1\.0\s*-\s*max\(/);
    lib.dispose();
  });
});
