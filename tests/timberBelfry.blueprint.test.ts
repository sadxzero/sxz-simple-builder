import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  createDefaultStudioState,
} from '../src/types/blueprint';
import { isElementVisibleAtDetail } from '../src/engine/DetailResolver';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';

describe('Timber Belfry benchmark blueprint', () => {
  it('validates against BuildingBlueprintSchema and simplifies progressively across detail levels', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve('buildings/timber-belfry/blueprint.json'), 'utf8'),
    );
    const bp = BuildingBlueprintSchema.parse(raw);

    expect(bp.slug).toBe('timber-belfry');
    expect(bp.footprint).toEqual({ width: 6, depth: 6 });
    expect(bp.elements.length).toBeGreaterThanOrEqual(20);

    // Ensure unique element IDs
    const ids = bp.elements.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);

    // Progressive visibility reduction across 100 -> 50 -> 15
    const vis100 = bp.elements.filter((e) => isElementVisibleAtDetail(e, 100)).length;
    const vis50 = bp.elements.filter((e) => isElementVisibleAtDetail(e, 50)).length;
    const vis15 = bp.elements.filter((e) => isElementVisibleAtDetail(e, 15)).length;
    expect(vis100).toBeGreaterThan(vis50);
    expect(vis50).toBeGreaterThan(vis15);
    expect(vis15).toBeGreaterThanOrEqual(8);
  });

  it('builds complete 3D geometry inside the 6x6 footprint bounds with zero NaN vertices', async () => {
    const { buildBuildingGroup } = await import('../src/engine/geometry');
    const raw = JSON.parse(
      fs.readFileSync(path.resolve('buildings/timber-belfry/blueprint.json'), 'utf8'),
    );
    const bp = BuildingBlueprintSchema.parse(raw);
    const state = createDefaultStudioState(bp);
    const merged = mergeBlueprintWithStudioState(bp, state);
    const mats = new StylizedMaterialLibrary(bp.palette);

    const g100 = buildBuildingGroup(merged.elements, {
      detailLevel: 100,
      palette: bp.palette,
      materials: mats,
    });
    const g50 = buildBuildingGroup(merged.elements, {
      detailLevel: 50,
      palette: bp.palette,
      materials: mats,
    });
    const g15 = buildBuildingGroup(merged.elements, {
      detailLevel: 15,
      palette: bp.palette,
      materials: mats,
    });

    expect(g100.children.length).toBeGreaterThan(g50.children.length);
    expect(g50.children.length).toBeGreaterThan(g15.children.length);

    let nanCount = 0;
    let totalVerts = 0;
    g100.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const pos = obj.geometry.getAttribute('position');
        expect(pos).toBeDefined();
        totalVerts += pos.count;
        const arr = pos.array;
        for (let i = 0; i < arr.length; i++) {
          if (!Number.isFinite(arr[i])) nanCount++;
        }
      }
    });
    expect(totalVerts).toBeGreaterThan(5000);
    expect(nanCount).toBe(0);

    const box = new THREE.Box3().setFromObject(g100);
    expect(box.min.x).toBeGreaterThanOrEqual(-3.8);
    expect(box.max.x).toBeLessThanOrEqual(3.8);
    expect(box.min.z).toBeGreaterThanOrEqual(-3.8);
    expect(box.max.z).toBeLessThanOrEqual(3.8);
    expect(box.min.y).toBeGreaterThanOrEqual(-0.08);

    mats.dispose();
  });

  it('includes a reference image on disk and in portable bundledData', async () => {
    const refPath = path.resolve('buildings/timber-belfry/reference.jpg');
    expect(fs.existsSync(refPath)).toBe(true);
    const stat = fs.statSync(refPath);
    expect(stat.size).toBeGreaterThan(5_000);

    const { BUNDLED_BUILDINGS, TIMBER_BELFRY_REF_DATA_URL } = await import(
      '../src/portable/bundledData'
    );
    expect(TIMBER_BELFRY_REF_DATA_URL).toMatch(/^data:image\/jpeg;base64,/);
    expect(BUNDLED_BUILDINGS.length).toBeGreaterThanOrEqual(1);
    const belfry = BUNDLED_BUILDINGS.find((entry) => entry.blueprint.slug === 'timber-belfry');
    expect(belfry).toBeDefined();
    expect(belfry?.referenceImageDataUrl).toBe(TIMBER_BELFRY_REF_DATA_URL);
  });
});
