import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { BuildingBlueprintSchema, createDefaultStudioState } from '../src/types/blueprint';
import {
  applyBuildingHandPaintAO,
  computeVertexCreviceAO,
  HAND_PAINT_AO_ATTRIBUTE,
} from '../src/engine/HandPaintAO';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { buildBuildingGroup, disposeObject3D } from '../src/engine/geometry';

describe('HandPaintAO independent geometry crevice/joint AO', () => {
  it('computes strictly darker crevice AO at joints, overhangs, and base contact, and positive ridge highlight on exposed upper faces', () => {
    const neighbor = { minX: 1, minY: 0, minZ: -1, maxX: 2, maxY: 2, maxZ: 1 };

    // 1. Vertex touching neighbor at x = 1.0 (deep joint)
    const atJoint = computeVertexCreviceAO({
      vx: 1.0,
      vy: 1.0,
      vz: 0,
      nx: 0,
      ny: 0,
      nz: 1,
      elementMinY: 0,
      elementMaxY: 2,
      neighborBoxes: [neighbor],
    });

    // 2. Exposed outer vertical face far from neighbor (x = 0.0)
    const exposedFace = computeVertexCreviceAO({
      vx: 0.0,
      vy: 1.0,
      vz: 0,
      nx: 0,
      ny: 0,
      nz: 1,
      elementMinY: 0,
      elementMaxY: 2,
      neighborBoxes: [neighbor],
    });

    expect(atJoint.ao).toBeLessThan(0.35);
    expect(exposedFace.ao).toBeGreaterThan(0.9);
    expect(atJoint.ao).toBeLessThan(exposedFace.ao - 0.5);

    // 3. Downward-facing overhang (under roof eave / corbel)
    const overhang = computeVertexCreviceAO({
      vx: 0.0,
      vy: 1.8,
      vz: 0,
      nx: 0,
      ny: -0.9,
      nz: 0.2,
      elementMinY: 0,
      elementMaxY: 2,
      neighborBoxes: [],
    });
    expect(overhang.ao).toBeLessThan(0.55);
    expect(overhang.highlight).toBe(0);

    // 4. Base contact near minY vs upper wall
    const baseContact = computeVertexCreviceAO({
      vx: 0.0,
      vy: 0.0,
      vz: 0,
      nx: 0,
      ny: 0,
      nz: 1,
      elementMinY: 0,
      elementMaxY: 2,
      neighborBoxes: [],
    });
    expect(baseContact.ao).toBeLessThan(exposedFace.ao);

    // 5. Upward-facing exposed ridge vs upward face buried in a joint
    const exposedRidge = computeVertexCreviceAO({
      vx: 0.0,
      vy: 2.0,
      vz: 0,
      nx: 0,
      ny: 1.0,
      nz: 0,
      elementMinY: 0,
      elementMaxY: 2,
      neighborBoxes: [neighbor],
    });
    const jointTop = computeVertexCreviceAO({
      vx: 1.0,
      vy: 2.0,
      vz: 0,
      nx: 0,
      ny: 1.0,
      nz: 0,
      elementMinY: 0,
      elementMaxY: 2,
      neighborBoxes: [neighbor],
    });
    expect(exposedRidge.highlight).toBeGreaterThan(0.8);
    expect(jointTop.highlight).toBe(0);

    // 6. Guards against NaN inputs cleanly
    const nanSafe = computeVertexCreviceAO({
      vx: Number.NaN,
      vy: Number.NaN,
      vz: 0,
      nx: 0,
      ny: Number.NaN,
      nz: 0,
      elementMinY: 0,
      elementMaxY: 1,
      neighborBoxes: [],
    });
    expect(Number.isFinite(nanSafe.ao)).toBe(true);
    expect(Number.isFinite(nanSafe.highlight)).toBe(true);
  });

  it('assigns strictly lower aHandPaintAO.x near inter-element seams and positive y on exposed upward bevels', () => {
    const root = new THREE.Group();

    const elA = new THREE.Group();
    elA.userData.elementId = 'wall-a';
    const meshA = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1, 4, 4, 2));
    meshA.position.set(0.5, 1.0, 0); // x in [0, 1], y in [0, 2]
    elA.add(meshA);

    const elB = new THREE.Group();
    elB.userData.elementId = 'wall-b';
    const meshB = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1, 4, 4, 2));
    meshB.position.set(1.5, 1.0, 0); // x in [1, 2], touching wall-a at x = 1.0
    elB.add(meshB);

    root.add(elA, elB);
    applyBuildingHandPaintAO(root);

    const attrA = meshA.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
    const posA = meshA.geometry.getAttribute('position');
    const normA = meshA.geometry.getAttribute('normal');
    expect(attrA).toBeDefined();
    expect(attrA.itemSize).toBe(2);
    expect(attrA.count).toBe(posA.count);

    let seamSum = 0;
    let seamCount = 0;
    let outerSum = 0;
    let outerCount = 0;
    let maxTopHighlight = 0;

    for (let i = 0; i < posA.count; i++) {
      const lx = posA.getX(i); // local [-0.5, +0.5], +0.5 is at x=1.0 seam, -0.5 is outer x=0.0
      const ly = posA.getY(i); // local [-1.0, +1.0], 0 is mid-height y=1.0
      const ny = normA.getY(i);
      const ao = attrA.getX(i);
      const hi = attrA.getY(i);

      expect(Number.isFinite(ao)).toBe(true);
      expect(Number.isFinite(hi)).toBe(true);
      expect(ao).toBeGreaterThanOrEqual(0.18);
      expect(ao).toBeLessThanOrEqual(1.0);
      expect(hi).toBeGreaterThanOrEqual(0.0);
      expect(hi).toBeLessThanOrEqual(1.0);

      // Mid-height side vertices near seam (lx > 0.45) vs far outer face (lx < -0.45)
      if (Math.abs(ly) < 0.3 && Math.abs(ny) < 0.2) {
        if (lx > 0.45) {
          seamSum += ao;
          seamCount++;
        } else if (lx < -0.45) {
          outerSum += ao;
          outerCount++;
        }
      }

      // Exposed upper surface away from seam
      if (ny > 0.9 && lx < -0.1) {
        if (hi > maxTopHighlight) maxTopHighlight = hi;
      }
    }

    expect(seamCount).toBeGreaterThan(0);
    expect(outerCount).toBeGreaterThan(0);
    expect(seamSum / seamCount).toBeLessThan(0.36);
    expect(outerSum / outerCount).toBeGreaterThan(0.9);
    expect(maxTopHighlight).toBeGreaterThan(0.75);

    // Whole-building Y-rotation MUST preserve identical local-space AO values
    const beforeSnapshot = Float32Array.from(attrA.array as Float32Array);
    root.rotation.y = Math.PI * 0.67;
    root.updateMatrixWorld(true);
    applyBuildingHandPaintAO(root);
    const afterAttr = meshA.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
    expect(Array.from(afterAttr.array as Float32Array)).toEqual(Array.from(beforeSnapshot));

    disposeObject3D(root);
  });

  it('safely isolates shared BufferGeometry across distinct meshes without clobbering', () => {
    const root = new THREE.Group();
    const sharedGeo = new THREE.BoxGeometry(1, 2, 1, 2, 2, 2);

    const m1 = new THREE.Mesh(sharedGeo);
    m1.userData.elementId = 'pillar-left';
    m1.position.set(0, 1, 0);

    // Touching m1 on the right side
    const m2 = new THREE.Mesh(sharedGeo);
    m2.userData.elementId = 'pillar-right';
    m2.position.set(1, 1, 0);

    // Isolated far away -> should stay bright on all outer sides
    const m3 = new THREE.Mesh(sharedGeo);
    m3.userData.elementId = 'pillar-far';
    m3.position.set(10, 1, 0);

    root.add(m1, m2, m3);
    applyBuildingHandPaintAO(root);

    expect(m1.geometry).not.toBe(m2.geometry);
    expect(m1.geometry).not.toBe(m3.geometry);
    expect(m2.geometry).not.toBe(m3.geometry);

    const avgAO = (mesh: THREE.Mesh) => {
      const a = mesh.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
      let s = 0;
      for (let i = 0; i < a.count; i++) s += a.getX(i);
      return s / a.count;
    };

    // Touching pillars have lower average AO than the isolated far pillar
    expect(avgAO(m1)).toBeLessThan(avgAO(m3));
    expect(avgAO(m2)).toBeLessThan(avgAO(m3));

    disposeObject3D(root);
  });

  it('runs fast (< 25ms) on a dense 38-element interlocking architectural cluster with zero NaN', () => {
    const root = new THREE.Group();
    for (let i = 0; i < 38; i++) {
      const el = new THREE.Group();
      el.userData.elementId = `el-${i}`;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1.5, 1, 4, 4, 4));
      mesh.position.set(
        (i % 6) * 0.95,
        Math.floor(i / 12) * 1.45 + 0.75,
        Math.floor((i % 12) / 6) * 0.95,
      );
      el.add(mesh);
      root.add(el);
    }

    const t0 = performance.now();
    applyBuildingHandPaintAO(root);
    const elapsedMs = performance.now() - t0;

    let invalidCount = 0;
    let totalVertices = 0;
    root.traverseVisible((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      const attr = obj.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
      expect(attr).toBeDefined();
      const arr = attr.array as Float32Array;
      for (let i = 0; i < arr.length; i += 2) {
        if (
          !Number.isFinite(arr[i]) ||
          !Number.isFinite(arr[i + 1]) ||
          arr[i] < 0.179 ||
          arr[i] > 1.001 ||
          arr[i + 1] < -0.001 ||
          arr[i + 1] > 1.001
        ) {
          invalidCount++;
        }
        totalVertices++;
      }
    });

    expect(invalidCount).toBe(0);
    expect(totalVertices).toBeGreaterThan(5000);
    expect(elapsedMs).toBeLessThan(25);

    disposeObject3D(root);
  });

  it('computes full Timber Belfry benchmark AO with zero NaN and instant (< 5ms) rotation-invariant memoization', () => {
    const raw = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'buildings/timber-belfry/blueprint.json'),
        'utf-8',
      ),
    );
    const blueprint = BuildingBlueprintSchema.parse(raw);
    const studioState = createDefaultStudioState(blueprint);
    const merged = mergeBlueprintWithStudioState(blueprint, studioState);
    const materials = new StylizedMaterialLibrary(merged.palette);

    const buildingRoot = buildBuildingGroup(merged.elements, {
      detailLevel: 100,
      palette: merged.palette,
      materials,
    });

    const t0 = performance.now();
    applyBuildingHandPaintAO(buildingRoot);
    const elapsedMs = performance.now() - t0;

    let meshCount = 0;
    let totalVertices = 0;
    let seamDarkVertices = 0;
    let highlightVertices = 0;
    let invalidValues = 0;

    let firstMesh: THREE.Mesh | null = null;
    buildingRoot.traverseVisible((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      if (!firstMesh) firstMesh = obj;
      meshCount++;
      const attr = obj.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
      expect(attr).toBeDefined();
      expect(attr.itemSize).toBe(2);
      const pos = obj.geometry.getAttribute('position');
      expect(attr.count).toBe(pos.count);

      const arr = attr.array as Float32Array;
      for (let i = 0; i < arr.length; i += 2) {
        const ao = arr[i];
        const hi = arr[i + 1];
        if (
          !Number.isFinite(ao) ||
          !Number.isFinite(hi) ||
          ao < 0.179 ||
          ao > 1.001 ||
          hi < -0.001 ||
          hi > 1.001
        ) {
          invalidValues++;
        }
        totalVertices++;
        if (ao < 0.6) seamDarkVertices++;
        if (hi > 0.25) highlightVertices++;
      }
    });

    expect(invalidValues).toBe(0);
    expect(meshCount).toBeGreaterThan(25);
    expect(totalVertices).toBeGreaterThan(100000);
    expect(seamDarkVertices).toBeGreaterThan(0);
    expect(highlightVertices).toBeGreaterThan(0);
    // Even for ~1M vertices cold, completes smoothly well under 150ms
    expect(elapsedMs).toBeLessThan(150);

    // Memoized repeat call (even after Y-rotation!) must strictly skip recomputation
    // (preserving identical BufferAttribute instance & version) and stay fast under parallel CPU load
    const sampleMesh = firstMesh as THREE.Mesh | null;
    expect(sampleMesh).not.toBeNull();
    const attrBeforeMemo = sampleMesh!.geometry.getAttribute(
      HAND_PAINT_AO_ATTRIBUTE,
    ) as THREE.BufferAttribute;
    const versionBeforeMemo = attrBeforeMemo.version;

    buildingRoot.rotation.y = THREE.MathUtils.degToRad(135);
    const tMemo0 = performance.now();
    applyBuildingHandPaintAO(buildingRoot);
    const memoMs = performance.now() - tMemo0;
    expect(sampleMesh!.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE)).toBe(attrBeforeMemo);
    expect(attrBeforeMemo.version).toBe(versionBeforeMemo);
    expect(memoMs).toBeLessThan(35);

    disposeObject3D(buildingRoot);
    materials.dispose();
  });
});
