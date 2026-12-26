import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  ARCH_DETAIL_VARIANTS,
  BlueprintElementSchema,
  BuildingBlueprintSchema,
  DEFAULT_PALETTE,
  PROFILE_SWEEP_PRESETS,
  type MaterialSlotName,
} from '../src/types/blueprint';
import {
  buildElementObject,
  createExtrudedPolygonMeshData,
  createPolyhedronPolygonMeshData,
  disposeObject3D,
  extractPolygonMeshDataFromObject,
  extrudePolygonTopFace,
  insertVertexOnNearestEdge,
  type GeometryBuildContext,
  type MaterialOptions,
  type PolyhedronPreset,
} from '../src/engine/geometry';
import { getSharedLeafDabAlphaMap } from '../src/engine/geometry/foliage';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import {
  composeGroupChainElementTransform,
  getGroupAncestorChain,
} from '../src/engine/groupTransform';
import { createStudioStore } from '../src/store/studioStore';
import { createDefaultStudioState } from '../src/types/blueprint';

function makeTestContext(detailLevel = 100): {
  ctx: GeometryBuildContext;
  requestedSlots: Array<{ slot: MaterialSlotName; options?: MaterialOptions }>;
} {
  const requestedSlots: Array<{ slot: MaterialSlotName; options?: MaterialOptions }> = [];
  const ctx: GeometryBuildContext = {
    detailLevel,
    palette: { ...DEFAULT_PALETTE },
    materials: {
      getMaterial: (slot, options) => {
        requestedSlots.push({ slot, options });
        const mat = new THREE.MeshStandardMaterial({
          color: options?.colorOverride ?? DEFAULT_PALETTE[slot] ?? '#ffffff',
          vertexColors: Boolean(options?.vertexColors),
          alphaMap: options?.alphaMap ?? null,
          alphaTest: options?.alphaTest ?? 0,
          emissive: new THREE.Color(options?.emissive ?? '#000000'),
          emissiveIntensity: options?.emissiveIntensity ?? 0,
        });
        mat.userData.slot = slot;
        mat.userData.disposeWithObject = true;
        return mat;
      },
    },
  };
  return { ctx, requestedSlots };
}

function buildTestElement(
  raw: Record<string, unknown>,
  detailLevel = 100,
) {
  const parsed = BlueprintElementSchema.parse(raw);
  const { ctx, requestedSlots } = makeTestContext(detailLevel);
  const obj = buildElementObject(
    {
      ...parsed,
      effectivePosition: parsed.position,
      effectiveRotation: parsed.rotation,
      effectiveScale: parsed.scale,
      isDeleted: false,
      isHidden: false,
      isUserAdded: false,
    },
    ctx,
  );
  return { obj, requestedSlots };
}

function assertValidMeshes(root: THREE.Object3D): {
  meshes: THREE.Mesh[];
  totalVerts: number;
  totalTris: number;
  bbox: THREE.Box3;
} {
  const meshes: THREE.Mesh[] = [];
  let totalVerts = 0;
  let totalTris = 0;

  root.updateMatrixWorld(true);
  const bbox = new THREE.Box3();

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    meshes.push(child);
    expect(child.castShadow).toBe(true);
    expect(child.receiveShadow).toBe(true);

    const geo = child.geometry;
    const pos = geo.getAttribute('position');
    const norm = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    expect(pos).toBeDefined();
    expect(pos.count).toBeGreaterThan(0);
    expect(norm).toBeDefined();
    expect(norm.count).toBe(pos.count);
    expect(uv).toBeDefined();
    expect(uv.count).toBe(pos.count);

    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(pos.getZ(i))).toBe(true);
      expect(Number.isFinite(norm.getX(i))).toBe(true);
      expect(Number.isFinite(norm.getY(i))).toBe(true);
      expect(Number.isFinite(norm.getZ(i))).toBe(true);
      expect(Number.isFinite(uv.getX(i))).toBe(true);
      expect(Number.isFinite(uv.getY(i))).toBe(true);
    }

    totalVerts += pos.count;
    totalTris += geo.index ? Math.floor(geo.index.count / 3) : Math.floor(pos.count / 3);
    geo.computeBoundingBox();
    if (geo.boundingBox) {
      bbox.union(geo.boundingBox.clone().applyMatrix4(child.matrixWorld));
    }
  });

  expect(meshes.length).toBeGreaterThan(0);
  expect(totalTris).toBeGreaterThan(0);
  return { meshes, totalVerts, totalTris, bbox };
}

describe('Phase 5: Fine-Detail / Curve / Polygon Generators', () => {
  describe('chamfer_block', () => {
    it('builds grounded chamfer vs smooth beveled blocks with taper, slopes, and arc bend', () => {
      const { obj: chamferObj } = buildTestElement({
        id: 'cb-1',
        name: 'Chamfer Wedge',
        type: 'chamfer_block',
        category: 'structure',
        params: {
          width: 1.2,
          height: 0.8,
          depth: 0.9,
          taperTopX: 0.65,
          taperTopZ: 0.8,
          slopeTopX: 0.75,
          slopeTopZ: -0.2,
          bevelSize: 0.08,
          bevelStyle: 'chamfer',
          subdivisions: 6,
        },
      });
      const chamferStats = assertValidMeshes(chamferObj);
      expect(chamferStats.bbox.min.y).toBeCloseTo(0, 3);
      expect(chamferStats.bbox.max.y).toBeLessThanOrEqual(0.82);
      expect(chamferStats.bbox.max.y).toBeGreaterThan(0.65);

      const { obj: smoothObj } = buildTestElement({
        id: 'cb-2',
        name: 'Smooth Arch Block',
        type: 'chamfer_block',
        category: 'structure',
        params: {
          width: 1.4,
          height: 0.5,
          depth: 0.6,
          bevelSize: 0.07,
          bevelStyle: 'smooth',
          bendAngle: Math.PI * 0.45,
          bendAxis: 'x',
          subdivisions: 8,
        },
      });
      const smoothStats = assertValidMeshes(smoothObj);
      expect(smoothStats.bbox.min.y).toBeCloseTo(0, 3);
      // Curved arch block rises above its unbent height
      expect(smoothStats.bbox.max.y).toBeGreaterThan(0.5);

      for (const axis of ['y', 'z'] as const) {
        const { obj: bent } = buildTestElement({
          id: `cb-bend-${axis}`,
          name: `Bend ${axis}`,
          type: 'chamfer_block',
          category: 'structure',
          params: { bendAngle: 0.9, bendAxis: axis },
        });
        const stats = assertValidMeshes(bent);
        expect(stats.bbox.min.y).toBeCloseTo(0, 3);
        disposeObject3D(bent);
      }

      disposeObject3D(chamferObj);
      disposeObject3D(smoothObj);
    });

    it('never folds inside-out or flips outward normals even at extreme bendAngle = ±Math.PI on x, y, z', () => {
      const computeSignedVolume = (root: THREE.Object3D): number => {
        let vol6 = 0;
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        const c = new THREE.Vector3();
        const cross = new THREE.Vector3();
        root.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return;
          const pos = child.geometry.getAttribute('position');
          const idx = child.geometry.index;
          const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
          for (let t = 0; t < triCount; t++) {
            const i0 = idx ? idx.getX(t * 3) : t * 3;
            const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
            const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
            a.fromBufferAttribute(pos, i0);
            b.fromBufferAttribute(pos, i1);
            c.fromBufferAttribute(pos, i2);
            cross.crossVectors(b, c);
            vol6 += a.dot(cross);
          }
        });
        return vol6 / 6;
      };

      for (const axis of ['x', 'y', 'z'] as const) {
        for (const angle of [Math.PI, -Math.PI]) {
          const { obj } = buildTestElement({
            id: `cb-extreme-${axis}-${angle > 0 ? 'pos' : 'neg'}`,
            name: 'Extreme Bend',
            type: 'chamfer_block',
            category: 'structure',
            params: {
              width: 1.0,
              height: 0.9,
              depth: 0.8,
              taperTopX: 1.4,
              bevelSize: 0.05,
              bevelStyle: 'chamfer',
              bendAngle: angle,
              bendAxis: axis,
              subdivisions: 8,
            },
          });
          const stats = assertValidMeshes(obj);
          expect(stats.bbox.min.y).toBeCloseTo(0, 3);
          // Positive signed volume proves watertight outward-pointing normals (no inside-out folding!)
          expect(computeSignedVolume(obj)).toBeGreaterThan(0.05);
          disposeObject3D(obj);
        }
      }
    });
  });

  describe('profile_sweep', () => {
    it('builds all 6 presets including custom 2D profile, twist, scale, closed loop, and caps', () => {
      for (const preset of PROFILE_SWEEP_PRESETS) {
        const { obj } = buildTestElement({
          id: `ps-${preset}`,
          name: `Sweep ${preset}`,
          type: 'profile_sweep',
          category: 'trim',
          params: {
            points: [
              [-1, 0, 0],
              [-0.4, 0.7, 0.2],
              [0.4, 0.7, -0.2],
              [1, 0, 0],
            ],
            profilePreset: preset,
            ...(preset === 'custom'
              ? {
                  customProfile: [
                    [-0.1, -0.1],
                    [0.12, -0.1],
                    [0.08, 0.14],
                    [-0.1, 0.08],
                  ],
                }
              : {}),
            profileWidth: 0.2,
            profileHeight: 0.24,
            scaleStart: 0.85,
            scaleMid: 1.25,
            scaleEnd: 0.7,
            twist: 0.6,
            tubularSegments: 16,
            capStart: true,
            capEnd: true,
          },
        });
        const stats = assertValidMeshes(obj);
        expect(stats.totalTris).toBeGreaterThan(20);
        disposeObject3D(obj);
      }

      // Compare capped vs uncapped triangle count
      const { obj: capped } = buildTestElement({
        id: 'ps-cap',
        name: 'Capped',
        type: 'profile_sweep',
        category: 'trim',
        params: {
          points: [[0, 0, 0], [0, 1, 0]],
          profilePreset: 'octagon',
          capStart: true,
          capEnd: true,
          tubularSegments: 8,
        },
      });
      const { obj: uncapped } = buildTestElement({
        id: 'ps-nocap',
        name: 'Uncapped',
        type: 'profile_sweep',
        category: 'trim',
        params: {
          points: [[0, 0, 0], [0, 1, 0]],
          profilePreset: 'octagon',
          capStart: false,
          capEnd: false,
          tubularSegments: 8,
        },
      });
      const capTris = assertValidMeshes(capped).totalTris;
      const noCapTris = assertValidMeshes(uncapped).totalTris;
      expect(capTris).toBeGreaterThan(noCapTris);

      // Closed loop sweep
      const { obj: closedObj } = buildTestElement({
        id: 'ps-closed',
        name: 'Closed Ring',
        type: 'profile_sweep',
        category: 'trim',
        params: {
          points: [
            [1, 0, 0],
            [0, 0, 1],
            [-1, 0, 0],
            [0, 0, -1],
          ],
          closed: true,
          profilePreset: 'cornice',
          flatShaded: true,
        },
      });
      assertValidMeshes(closedObj);

      disposeObject3D(capped);
      disposeObject3D(uncapped);
      disposeObject3D(closedObj);

      // Zero-length degenerate spine returns safely without NaNs
      const { obj: degen } = buildTestElement({
        id: 'ps-degen',
        name: 'Degenerate',
        type: 'profile_sweep',
        category: 'trim',
        params: {
          points: [[1, 2, 3], [1, 2, 3]],
        },
      });
      expect(degen.children).toHaveLength(0);
      disposeObject3D(degen);
    });
  });

  describe('arch_detail', () => {
    it('builds all 8 architectural variants with ivy aLeafSeed and wall_lantern glass slot', () => {
      for (const variant of ARCH_DETAIL_VARIANTS) {
        const { obj, requestedSlots } = buildTestElement({
          id: `ad-${variant}`,
          name: `Detail ${variant}`,
          type: 'arch_detail',
          category: 'trim',
          params: {
            variant,
            width: 0.9,
            height: 1.1,
            depth: 0.4,
            count: 6,
            sag: 0.35,
            glowing: true,
            seed: 7,
          },
        });

        const stats = assertValidMeshes(obj);
        expect(stats.totalTris).toBeGreaterThan(8);

        if (variant === 'ivy_vine') {
          const leafMesh = stats.meshes.find((m) => m.name === 'arch_ivy_leaves');
          expect(leafMesh).toBeDefined();
          const leafSeedAttr = leafMesh!.geometry.getAttribute('aLeafSeed');
          expect(leafSeedAttr).toBeDefined();
          expect(leafSeedAttr.itemSize).toBe(3);
          const mat = leafMesh!.material as THREE.MeshStandardMaterial;
          expect(mat.alphaMap).toBe(getSharedLeafDabAlphaMap());
        }

        if (variant === 'wall_lantern') {
          const glassReq = requestedSlots.find((r) => r.slot === 'glass');
          expect(glassReq).toBeDefined();
          expect(glassReq!.options?.emissiveIntensity).toBeGreaterThan(1.0);
        }

        disposeObject3D(obj);
      }
    });
  });

  describe('polygon_mesh', () => {
    it('triangulates triangles, quads, and concave N-gons safely and supports creaseAngle, edgeBevel, and multi-slot faceSlots', () => {
      // Concave L-shape polygon extruded with createExtrudedPolygonMeshData
      const lShapeParams = createExtrudedPolygonMeshData({
        points: [
          [-1, -1],
          [-1, 1],
          [1, 1],
          [1, 0],
          [0, 0],
          [0, -1],
        ],
        height: 1.2,
        taperTop: 0.9,
        slopeTopX: 0.2,
        edgeBevel: 0,
        creaseAngle: 35,
      });

      const { obj: sharpObj } = buildTestElement({
        id: 'poly-sharp',
        name: 'Sharp L-Poly',
        type: 'polygon_mesh',
        category: 'structure',
        params: lShapeParams,
      });
      const sharpStats = assertValidMeshes(sharpObj);
      expect(sharpStats.bbox.min.y).toBeCloseTo(0, 3);
      expect(sharpStats.bbox.max.y).toBeCloseTo(1.2, 2);

      // Smooth creaseAngle (180°) merges vertices compared to crisp 35° creaseAngle
      const { obj: smoothObj } = buildTestElement({
        id: 'poly-smooth',
        name: 'Smooth L-Poly',
        type: 'polygon_mesh',
        category: 'structure',
        params: { ...lShapeParams, creaseAngle: 180 },
      });
      const smoothStats = assertValidMeshes(smoothObj);
      expect(sharpStats.totalVerts).toBeGreaterThan(smoothStats.totalVerts);

      // Edge bevel adds chamfer quads & corner facets
      const { obj: beveledObj } = buildTestElement({
        id: 'poly-bevel',
        name: 'Beveled L-Poly',
        type: 'polygon_mesh',
        category: 'structure',
        params: { ...lShapeParams, edgeBevel: 0.06, uvMode: 'planar' },
      });
      const beveledStats = assertValidMeshes(beveledObj);
      expect(beveledStats.totalTris).toBeGreaterThan(sharpStats.totalTris);

      // Multi-material faceSlots creates distinct meshes grouped by slot
      const faceSlots: MaterialSlotName[] = lShapeParams.faces.map((_, idx) =>
        idx === 1 ? 'roof' : idx === 0 ? 'stone' : 'wall',
      );
      const { obj: multiSlotObj, requestedSlots } = buildTestElement({
        id: 'poly-multi',
        name: 'Multi-Slot Poly',
        type: 'polygon_mesh',
        category: 'structure',
        params: { ...lShapeParams, faceSlots },
      });
      const multiStats = assertValidMeshes(multiSlotObj);
      expect(multiStats.meshes.length).toBe(3);
      const slotNames = new Set(requestedSlots.map((r) => r.slot));
      expect(slotNames.has('wall')).toBe(true);
      expect(slotNames.has('roof')).toBe(true);
      expect(slotNames.has('stone')).toBe(true);

      disposeObject3D(sharpObj);
      disposeObject3D(smoothObj);
      disposeObject3D(beveledObj);
      disposeObject3D(multiSlotObj);
    });

    it('extrudePolygonTopFace lifts the top face and creates watertight side quads', () => {
      const base = createExtrudedPolygonMeshData({
        points: [
          [-0.5, -0.5],
          [-0.5, 0.5],
          [0.5, 0.5],
          [0.5, -0.5],
        ],
        height: 1.0,
      });
      const extruded = extrudePolygonTopFace(base, 0.5, 0.8);
      expect(extruded.vertices.length).toBe(base.vertices.length + 4);
      expect(extruded.faces.length).toBe(base.faces.length + 4);

      const { obj } = buildTestElement({
        id: 'poly-extruded',
        name: 'Extruded Poly',
        type: 'polygon_mesh',
        category: 'structure',
        params: extruded,
      });
      const stats = assertValidMeshes(obj);
      expect(stats.bbox.max.y).toBeCloseTo(1.5, 3);
      disposeObject3D(obj);
    });

    it('extractPolygonMeshDataFromObject and store convertElementToPolygonMesh preserve geometry and transform', () => {
      const { obj: blockObj } = buildTestElement({
        id: 'cb-src',
        name: 'Source Block',
        type: 'chamfer_block',
        category: 'structure',
        params: { width: 1.0, height: 0.7, depth: 0.8, bevelSize: 0.05 },
      });
      const extracted = extractPolygonMeshDataFromObject(blockObj, 'stone');
      expect(extracted).not.toBeNull();
      expect(extracted!.vertices.length).toBeGreaterThanOrEqual(8);
      expect(extracted!.faces.length).toBeGreaterThanOrEqual(12);
      disposeObject3D(blockObj);

      // Preserves faceSlots alignment on extrudePolygonTopFace
      const slottedBase = {
        ...createExtrudedPolygonMeshData({
          points: [
            [-0.5, -0.5],
            [-0.5, 0.5],
            [0.5, 0.5],
            [0.5, -0.5],
          ],
          height: 1.0,
        }),
        faceSlots: ['stone', 'roof', 'wall', 'wall', 'wall', 'wall'] as MaterialSlotName[],
      };
      const extrudedSlotted = extrudePolygonTopFace(slottedBase, 0.4, 0.9);
      expect(extrudedSlotted.faceSlots).toHaveLength(extrudedSlotted.faces.length);
      expect(extrudedSlotted.faceSlots![1]).toBe('roof');

      // End-to-end store conversion test inside a transformed user group with group material
      const bp = BuildingBlueprintSchema.parse({
        slug: 'poly-convert-test',
        name: 'Convert Test',
        footprint: { width: 3, depth: 3 },
        elements: [
          {
            id: 'block-1',
            name: 'Corner Block',
            type: 'chamfer_block',
            category: 'structure',
            groupId: 'main-wing',
            position: [0.5, 0.2, -0.3],
            materialSlot: 'stone',
            params: { width: 1.0, height: 0.6, depth: 0.8 },
          },
          {
            id: 'block-2',
            name: 'Sibling Block',
            type: 'chamfer_block',
            category: 'structure',
            groupId: 'main-wing',
            position: [-0.5, 0.2, -0.3],
            materialSlot: 'stone',
            params: { width: 0.8, height: 0.6, depth: 0.8 },
          },
          {
            id: 'vfx-1',
            name: 'Glow',
            type: 'light_glow',
            category: 'prop',
            position: [0, 1, 0],
            params: { style: 'orb' },
          },
        ],
      });
      const store = createStudioStore();
      store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

      // Group block-1 + block-2, move the group, and assign a group material
      store.getState().setSelectedElement('block-1');
      store.getState().toggleSelectElement('block-2');
      const grpId = store.getState().createGroupFromSelection('Wing Group');
      expect(grpId).toBeTruthy();
      store.getState().setGroupEffectiveTransform(grpId!, { position: [2.0, 1.0, 0.5] });
      store.getState().setGroupMaterialOverride(grpId!, { color: '#aabbcc' });

      const beforeMerged = mergeBlueprintWithStudioState(
        store.getState().blueprint!,
        store.getState().studioState!,
      );
      const beforeSrc = beforeMerged.elements.find((e) => e.id === 'block-1')!;
      const beforeWorld = composeGroupChainElementTransform(
        {
          position: beforeSrc.effectivePosition,
          rotation: beforeSrc.effectiveRotation,
          scale: beforeSrc.effectiveScale,
        },
        getGroupAncestorChain(beforeSrc.userGroupId!, beforeMerged.groups),
      );

      // Convert block-1 -> polygon_mesh
      const newId = store.getState().convertElementToPolygonMesh('block-1');
      expect(newId).toBeTruthy();

      const afterState = store.getState().studioState!;
      const afterMerged = mergeBlueprintWithStudioState(
        store.getState().blueprint!,
        afterState,
      );
      const orig = afterMerged.elements.find((e) => e.id === 'block-1');
      const poly = afterMerged.elements.find((e) => e.id === newId);
      expect(orig?.isDeleted).toBe(true);
      expect(poly?.type).toBe('polygon_mesh');
      expect(poly?.groupId).toBe('main-wing');
      expect(poly?.materialSlot).toBe('stone');
      // Group membership preserved in place (no double transform!)
      expect(afterState.groups[grpId!].memberIds).toEqual([newId, 'block-2']);
      // Element-own override should NOT duplicate group-inherited material
      expect(afterState.elementOverrides[newId!]?.customMaterial).toBeUndefined();
      // Exact world coordinates preserved!
      const afterWorld = composeGroupChainElementTransform(
        {
          position: poly!.effectivePosition,
          rotation: poly!.effectiveRotation,
          scale: poly!.effectiveScale,
        },
        getGroupAncestorChain(poly!.userGroupId!, afterMerged.groups),
      );
      expect(afterWorld.position[0]).toBeCloseTo(beforeWorld.position[0], 4);
      expect(afterWorld.position[1]).toBeCloseTo(beforeWorld.position[1], 4);
      expect(afterWorld.position[2]).toBeCloseTo(beforeWorld.position[2], 4);

      // Non-convertible VFX element returns null and emits a warning toast
      const vfxRes = store.getState().convertElementToPolygonMesh('vfx-1');
      expect(vfxRes).toBeNull();
      expect(store.getState().toasts.some((t) => t.kind === 'warning')).toBe(true);
    });

    it('guards against InstancedMesh, maxFaces budget overflow, and dense-mesh bevel stalls', () => {
      // InstancedMesh-only group yields null cleanly
      const instGroup = new THREE.Group();
      const instGeo = new THREE.BoxGeometry(1, 1, 1);
      const instMat = new THREE.MeshStandardMaterial();
      const instMesh = new THREE.InstancedMesh(instGeo, instMat, 4);
      instGroup.add(instMesh);
      expect(extractPolygonMeshDataFromObject(instGroup)).toBeNull();
      instGeo.dispose();
      instMat.dispose();

      // Exceeding maxFaces budget yields null
      const denseGroup = new THREE.Group();
      const sphereGeo = new THREE.SphereGeometry(1, 16, 16); // ~512 tris
      const sphereMat = new THREE.MeshStandardMaterial();
      denseGroup.add(new THREE.Mesh(sphereGeo, sphereMat));
      expect(extractPolygonMeshDataFromObject(denseGroup, 'stone', 100)).toBeNull();
      expect(extractPolygonMeshDataFromObject(denseGroup, 'stone', 2000)).not.toBeNull();
      sphereGeo.dispose();
      sphereMat.dispose();
    });

    it('insertVertexOnNearestEdge appends when < 3 points and splits the closest closed edge otherwise', () => {
      // Sequential appends for < 3 points
      const r0 = insertVertexOnNearestEdge([], [0, 0]);
      expect(r0).toEqual({ points: [[0, 0]], insertedIndex: 0, edgeIndex: 0 });
      const r1 = insertVertexOnNearestEdge(r0.points, [1, 0]);
      expect(r1).toEqual({ points: [[0, 0], [1, 0]], insertedIndex: 1, edgeIndex: 0 });
      const r2 = insertVertexOnNearestEdge(r1.points, [1, 1]);
      expect(r2).toEqual({ points: [[0, 0], [1, 0], [1, 1]], insertedIndex: 2, edgeIndex: 1 });

      // Closed square: edge 0 (left), edge 1 (front), edge 2 (right), edge 3 (wrap-around back)
      const square: Array<[number, number]> = [
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1, -1],
      ];
      const snapshot = JSON.stringify(square);

      // Click near right edge (edge 2: [1,1] -> [1,-1])
      const rightRes = insertVertexOnNearestEdge(square, [1.25, 0.1]);
      expect(rightRes.edgeIndex).toBe(2);
      expect(rightRes.insertedIndex).toBe(3);
      expect(rightRes.points).toEqual([
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1.25, 0.1],
        [1, -1],
      ]);

      // Click near left edge (edge 0: [-1,-1] -> [-1,1])
      const leftRes = insertVertexOnNearestEdge(square, [-1.3, 0]);
      expect(leftRes.edgeIndex).toBe(0);
      expect(leftRes.insertedIndex).toBe(1);
      expect(leftRes.points[1]).toEqual([-1.3, 0]);

      // Click near wrap-around back edge (edge 3: [1,-1] -> [-1,-1])
      const backRes = insertVertexOnNearestEdge(square, [0.05, -1.2]);
      expect(backRes.edgeIndex).toBe(3);
      expect(backRes.insertedIndex).toBe(4);
      expect(backRes.points[4]).toEqual([0.05, -1.2]);

      // Does not mutate caller's input array
      expect(JSON.stringify(square)).toBe(snapshot);
    });

    it('createPolyhedronPolygonMeshData builds all 6 watertight, grounded, outward-CCW presets with zero NaNs', () => {
      const computeMeshSignedVolume = (root: THREE.Object3D): number => {
        let vol6 = 0;
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        const c = new THREE.Vector3();
        const cross = new THREE.Vector3();
        root.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return;
          const pos = child.geometry.getAttribute('position');
          const idx = child.geometry.index;
          const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
          for (let t = 0; t < triCount; t++) {
            const i0 = idx ? idx.getX(t * 3) : t * 3;
            const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
            const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
            a.fromBufferAttribute(pos, i0);
            b.fromBufferAttribute(pos, i1);
            c.fromBufferAttribute(pos, i2);
            cross.crossVectors(b, c);
            vol6 += a.dot(cross);
          }
        });
        return vol6 / 6;
      };

      const presets: PolyhedronPreset[] = [
        'rock',
        'crystal',
        'pyramid',
        'icosahedron',
        'octahedron',
        'chamfer_cube',
      ];

      for (const preset of presets) {
        const params = createPolyhedronPolygonMeshData({ preset });
        expect(params.vertices.length).toBeGreaterThanOrEqual(5);
        expect(params.faces.length).toBeGreaterThanOrEqual(5);

        let minY = Infinity;
        for (const [x, y, z] of params.vertices) {
          expect(Number.isFinite(x)).toBe(true);
          expect(Number.isFinite(y)).toBe(true);
          expect(Number.isFinite(z)).toBe(true);
          if (y < minY) minY = y;
        }
        expect(minY).toBe(0);

        const { obj } = buildTestElement({
          id: `poly3d-${preset}`,
          name: `Poly ${preset}`,
          type: 'polygon_mesh',
          category: 'structure',
          materialSlot: preset === 'crystal' ? 'crystal' : 'stone',
          params,
        });
        const stats = assertValidMeshes(obj);
        expect(stats.bbox.min.y).toBeCloseTo(0, 3);
        expect(computeMeshSignedVolume(obj)).toBeGreaterThan(0.05);
        disposeObject3D(obj);
      }

      // Rock with flatBase=true sits flush on the ground with >= 3 vertices at exact y = 0
      const rockA = createPolyhedronPolygonMeshData({
        preset: 'rock',
        subdivisions: 1,
        cragginess: 0.35,
        seed: 77,
        flatBase: true,
      });
      const rockB = createPolyhedronPolygonMeshData({
        preset: 'rock',
        subdivisions: 1,
        cragginess: 0.35,
        seed: 77,
        flatBase: true,
      });
      const rockDiffSeed = createPolyhedronPolygonMeshData({
        preset: 'rock',
        subdivisions: 1,
        cragginess: 0.35,
        seed: 99,
        flatBase: true,
      });
      expect(rockA.vertices).toEqual(rockB.vertices);
      expect(rockA.vertices).not.toEqual(rockDiffSeed.vertices);
      const groundedCount = rockA.vertices.filter((v) => v[1] === 0).length;
      expect(groundedCount).toBeGreaterThanOrEqual(3);

      // Extreme rock (subdivisions=2, max cragginess=0.65) stays watertight with positive volume
      const ruggedRock = createPolyhedronPolygonMeshData({
        preset: 'rock',
        subdivisions: 2,
        cragginess: 0.65,
        seed: 123,
        flatBase: true,
        edgeBevel: 0.03,
      });
      const { obj: ruggedObj } = buildTestElement({
        id: 'poly3d-rock-rugged',
        name: 'Rugged Rock',
        type: 'polygon_mesh',
        category: 'structure',
        materialSlot: 'stone',
        params: ruggedRock,
      });
      const ruggedStats = assertValidMeshes(ruggedObj);
      expect(ruggedStats.bbox.min.y).toBeCloseTo(0, 3);
      expect(computeMeshSignedVolume(ruggedObj)).toBeGreaterThan(0.05);
      disposeObject3D(ruggedObj);

      // Double-terminated floating crystal (flatBase=false)
      const floatingCrystal = createPolyhedronPolygonMeshData({
        preset: 'crystal',
        flatBase: false,
        cragginess: 0.1,
        edgeBevel: 0,
      });
      const { obj: crystalObj } = buildTestElement({
        id: 'poly3d-crystal-double',
        name: 'Floating Crystal',
        type: 'polygon_mesh',
        category: 'structure',
        materialSlot: 'crystal',
        params: floatingCrystal,
      });
      const crystalStats = assertValidMeshes(crystalObj);
      expect(crystalStats.bbox.min.y).toBeCloseTo(0, 3);
      expect(computeMeshSignedVolume(crystalObj)).toBeGreaterThan(0.05);
      disposeObject3D(crystalObj);
    });

    it('preserves explicit curved-surface UVs in explicit mode with and without edgeBevel, and falls back safely when omitted', () => {
      const vertices: [number, number, number][] = [
        [0, 0, 0],
        [2, 0, 0],
        [2, 1.4, -1],
        [0, 1.4, -1],
      ];
      const uvs: [number, number][] = [
        [0, 0],
        [3.5, 0],
        [3.5, 2.25],
        [0, 2.25],
      ];
      const faces = [[0, 1, 2, 3]];

      const { obj } = buildTestElement({
        id: 'poly-explicit-uv',
        name: 'Curved Roof Patch',
        type: 'polygon_mesh',
        category: 'structure',
        materialSlot: 'roof',
        params: {
          vertices,
          faces,
          uvs,
          uvMode: 'explicit',
          creaseAngle: 55,
          edgeBevel: 0,
        },
      });
      const stats = assertValidMeshes(obj);
      const uvAttr = stats.meshes[0].geometry.getAttribute('uv');
      expect(uvAttr).toBeDefined();
      let maxU = -Infinity;
      let maxV = -Infinity;
      for (let i = 0; i < uvAttr.count; i++) {
        maxU = Math.max(maxU, uvAttr.getX(i));
        maxV = Math.max(maxV, uvAttr.getY(i));
      }
      expect(maxU).toBeCloseTo(3.5, 4);
      expect(maxV).toBeCloseTo(2.25, 4);
      disposeObject3D(obj);

      // With edgeBevel > 0, explicit UVs interpolate cleanly with finite coordinates
      const { obj: beveledObj } = buildTestElement({
        id: 'poly-explicit-uv-bevel',
        name: 'Beveled Roof Patch',
        type: 'polygon_mesh',
        category: 'structure',
        materialSlot: 'roof',
        params: {
          vertices,
          faces,
          uvs,
          uvMode: 'explicit',
          creaseAngle: 55,
          edgeBevel: 0.04,
        },
      });
      const beveledStats = assertValidMeshes(beveledObj);
      const bevUv = beveledStats.meshes[0].geometry.getAttribute('uv');
      expect(bevUv.count).toBeGreaterThan(4);
      for (let i = 0; i < bevUv.count; i++) {
        expect(Number.isFinite(bevUv.getX(i))).toBe(true);
        expect(Number.isFinite(bevUv.getY(i))).toBe(true);
      }
      disposeObject3D(beveledObj);

      // Missing uvs in explicit mode falls back cleanly to box UVs
      const { obj: fallbackObj } = buildTestElement({
        id: 'poly-explicit-uv-fallback',
        name: 'Fallback Box UV',
        type: 'polygon_mesh',
        category: 'structure',
        materialSlot: 'roof',
        params: {
          vertices,
          faces,
          uvMode: 'explicit',
        },
      });
      assertValidMeshes(fallbackObj);
      disposeObject3D(fallbackObj);
    });
  });

  describe('loft_mesh', () => {
    it('lofts smoothly across sections with varying point counts, scale, rotationY, offsets, and caps', () => {
      const oct = Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return [Math.cos(a) * 0.6, Math.sin(a) * 0.6] as [number, number];
      });
      const hex = Array.from({ length: 6 }, (_, i) => {
        const a = (i / 6) * Math.PI * 2;
        return [Math.cos(a) * 0.45, Math.sin(a) * 0.45] as [number, number];
      });
      const { obj } = buildTestElement({
        id: 'loft-1',
        name: 'Flared Tower Loft',
        type: 'loft_mesh',
        category: 'structure',
        params: {
          sections: [
            {
              y: 0,
              points: [
                [-0.7, -0.7],
                [0.7, -0.7],
                [0.7, 0.7],
                [-0.7, 0.7],
              ],
              scale: 1.0,
            },
            {
              y: 0.9,
              points: oct,
              scale: 0.85,
              rotationY: 0.35,
              offsetX: 0.1,
              offsetZ: -0.05,
            },
            {
              y: 1.8,
              points: hex,
              scale: 1.25,
              rotationY: -0.2,
              offsetX: 0.15,
              offsetZ: 0.05,
            },
          ],
          capBottom: true,
          capTop: true,
          flatShaded: false,
        },
      });

      const stats = assertValidMeshes(obj);
      expect(stats.bbox.min.y).toBeCloseTo(0, 3);
      expect(stats.bbox.max.y).toBeCloseTo(1.8, 3);
      expect(stats.totalTris).toBeGreaterThan(40);
      disposeObject3D(obj);
    });
  });
});
