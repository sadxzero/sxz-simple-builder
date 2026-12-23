import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildElementObject, disposeObject3D } from '../src/engine/geometry';
import { BlueprintElementSchema, DEFAULT_STUDIO_STATE, StudioStateSchema } from '../src/types/blueprint';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { createStudioStore } from '../src/store/studioStore';

describe('energy_vfx procedural lightning generator', () => {
  it('builds non-shadow-casting multi-layer lightning bolts, plasma aura, sparks, and dynamic PointLight', () => {
    const raw = BlueprintElementSchema.parse({
      id: 'vfx-1',
      name: 'Arcane Lightning',
      type: 'energy_vfx',
      category: 'trim',
      position: [0, 2.4, 0],
      params: {
        style: 'lightning_ring',
        radius: 0.9,
        outerRadius: 1.5,
        height: 0.8,
        boltCount: 8,
        branches: 2,
        sparkCount: 12,
        lightIntensity: 4.0,
        animate: true,
        seed: 7,
      },
    });

    const merged = mergeBlueprintWithStudioState(
      {
        schemaVersion: 1,
        slug: 'vfx-test',
        name: 'VFX Test',
        footprint: { width: 4, depth: 4 },
        defaultDetailLevel: 100,
        palette: {},
        elements: [raw],
      },
      DEFAULT_STUDIO_STATE,
    );

    const group = buildElementObject(merged.elements[0], {
      detailLevel: 100,
      palette: {},
      materials: {
        getMaterial: () => new THREE.MeshStandardMaterial(),
      },
    });

    let meshCount = 0;
    let pointLightCount = 0;
    let pointsCount = 0;
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        meshCount++;
        expect(child.userData.isVfx).toBe(true);
        expect(child.castShadow).toBe(false);
        expect(child.receiveShadow).toBe(false);
      } else if (child instanceof THREE.PointLight) {
        pointLightCount++;
      } else if (child instanceof THREE.Points) {
        pointsCount++;
      }
    });

    expect(group.userData.isVfx).toBe(true);
    expect(meshCount).toBeGreaterThan(20);
    expect(pointLightCount).toBe(1);
    expect(pointsCount).toBe(1);
    expect(typeof group.userData.vfxUpdate).toBe('function');

    // Animation tick must execute cleanly across several seconds
    expect(() => {
      group.userData.vfxUpdate(0);
      group.userData.vfxUpdate(0.5);
      group.userData.vfxUpdate(1.25);
    }).not.toThrow();

    disposeObject3D(group);
  });

  it('supports 24 FPS VFX pause toggle and exact render frame selection (0-47) in studio store and schema', () => {
    const parsed = StudioStateSchema.parse({ vfxPaused: true, vfxFrame: 17 });
    expect(parsed.vfxPaused).toBe(true);
    expect(parsed.vfxFrame).toBe(17);

    const store = createStudioStore();
    store.getState().loadBuildingLocal({
      schemaVersion: 1,
      slug: 'vfx-frame-test',
      name: 'VFX Frame Test',
      footprint: { width: 4, depth: 4 },
      defaultDetailLevel: 100,
      palette: {},
      elements: [],
    });

    expect(store.getState().studioState?.vfxPaused).toBe(false);
    expect(store.getState().studioState?.vfxFrame).toBe(0);

    // Choosing a specific render frame pauses playback automatically and clamps to 0..47
    store.getState().setVfxFrame(23);
    expect(store.getState().studioState?.vfxPaused).toBe(true);
    expect(store.getState().studioState?.vfxFrame).toBe(23);

    store.getState().setVfxFrame(999);
    expect(store.getState().studioState?.vfxFrame).toBe(47);

    store.getState().setVfxPaused(false);
    expect(store.getState().studioState?.vfxPaused).toBe(false);
  });
});
