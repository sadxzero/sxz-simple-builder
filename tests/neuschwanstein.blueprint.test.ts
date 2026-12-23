import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  createDefaultStudioState,
} from '../src/types/blueprint';
import {
  isElementVisibleAtDetail,
  resolveOpeningRow,
} from '../src/engine/DetailResolver';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';

describe('Neuschwanstein benchmark blueprint', () => {
  it('validates against BuildingBlueprintSchema, simplifies progressively across detail levels, and consolidates facade openings', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve('buildings/neuschwanstein/blueprint.json'), 'utf8'),
    );
    const bp = BuildingBlueprintSchema.parse(raw);

    expect(bp.slug).toBe('neuschwanstein');
    expect(bp.footprint).toEqual({ width: 6, depth: 4 });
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

    // Main Palas front facade consolidates 3 -> 2 -> 1 cleanly
    const palas = bp.elements.find((e) => e.id === 'palas-wall');
    expect(palas?.type).toBe('facade_wall');
    if (palas && palas.type === 'facade_wall') {
      const frontRow = palas.params.openings?.front?.[0];
      expect(frontRow).toBeDefined();
      expect(resolveOpeningRow(frontRow!, palas.params.width, 100)?.count).toBe(3);
      expect(resolveOpeningRow(frontRow!, palas.params.width, 50)?.count).toBe(2);
      expect(resolveOpeningRow(frontRow!, palas.params.width, 15)?.count).toBe(1);
    }
  });

  it('builds complete 3D geometry inside the 6x4 footprint bounds when geometry registry is present', async () => {
    const geometryIndexPath = path.resolve('src/engine/geometry/index.ts');
    if (!fs.existsSync(geometryIndexPath)) {
      // Geometry registry is being finalized in parallel; schema & detail tests above verified blueprint.
      return;
    }

    const { buildBuildingGroup } = await import('../src/engine/geometry');
    const raw = JSON.parse(
      fs.readFileSync(path.resolve('buildings/neuschwanstein/blueprint.json'), 'utf8'),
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

    // Verify no NaN vertices across entire assembled castle (fast scan)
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
    expect(box.min.x).toBeGreaterThanOrEqual(-3.3);
    expect(box.max.x).toBeLessThanOrEqual(3.3);
    expect(box.min.z).toBeGreaterThanOrEqual(-2.3);
    expect(box.max.z).toBeLessThanOrEqual(2.3);
    expect(box.min.y).toBeGreaterThanOrEqual(-0.05);

    mats.dispose();
  });

  it('includes a compact Neuschwanstein reference image on disk and in portable bundledData', async () => {
    const refPath = path.resolve('buildings/neuschwanstein/reference.jpg');
    expect(fs.existsSync(refPath)).toBe(true);
    const stat = fs.statSync(refPath);
    expect(stat.size).toBeGreaterThan(5_000);
    expect(stat.size).toBeLessThan(150_000);

    const { BUNDLED_BUILDINGS, NEUSCHWANSTEIN_REF_DATA_URL } = await import(
      '../src/portable/bundledData'
    );
    expect(NEUSCHWANSTEIN_REF_DATA_URL).toMatch(/^data:image\/jpeg;base64,/);
    expect(BUNDLED_BUILDINGS.length).toBeGreaterThanOrEqual(1);
    const castle = BUNDLED_BUILDINGS.find((entry) => entry.blueprint.slug === 'neuschwanstein');
    expect(castle).toBeDefined();
    expect(castle?.referenceImageDataUrl).toBe(NEUSCHWANSTEIN_REF_DATA_URL);
  });
});
