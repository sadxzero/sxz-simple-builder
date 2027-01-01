import { describe, it, expect, vi } from 'vitest';
import {
  BuildingBlueprintSchema,
  createDefaultStudioState,
  DEFAULT_CUSTOM_TEXTURE_CONFIG,
  DEFAULT_LIGHTING,
  type BuildingBlueprint,
} from '../src/types/blueprint';
import {
  createStudioStore,
  countManualEdits,
  normalizeAngleDeg,
  DEFAULT_EXPORT_OPTIONS,
} from '../src/store/studioStore';
import {
  composeGroupChainElementTransform,
  getGroupAncestorChain,
} from '../src/engine/groupTransform';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { isParamModified } from '../src/ui/ParamResetButton';

function makeSampleBlueprint(): BuildingBlueprint {
  return BuildingBlueprintSchema.parse({
    slug: 'sample-keep',
    name: 'Sample Keep',
    footprint: { width: 4, depth: 4 },
    palette: {
      wall: '#f3e6cf',
      roof: '#2c72c4',
      stone: '#cfc0aa',
    },
    elements: [
      {
        id: 'e1',
        name: 'Tower',
        type: 'round_tower',
        category: 'structure',
        position: [1, 0, -1],
        rotation: [0, 0.25, 0],
        scale: [1, 1, 1],
        params: { radius: 0.5, height: 2 },
      },
      {
        id: 'e2',
        name: 'Autumn Tree',
        type: 'stylized_tree',
        category: 'foliage',
        minDetail: 35,
        position: [-1.5, 0, 1.2],
        params: { height: 1.5, canopyColor: '#e64539' },
      },
    ],
  });
}

describe('StudioStore undo/redo and non-destructive editing', () => {
  it('supports undo and redo across transform, detailLevel, delete, and lighting changes', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    store.getState().setDetailLevel(45);
    expect(store.getState().studioState!.detailLevel).toBe(45);

    store.getState().applyElementOverride('e1', { positionDelta: [1, 0, 0] });
    expect(store.getState().studioState!.elementOverrides['e1']?.positionDelta).toEqual([1, 0, 0]);

    store.getState().deleteElement('e1');
    expect(store.getState().studioState!.elementOverrides['e1']?.deleted).toBe(true);

    store.getState().updateLighting({ sunAzimuth: 20, shadowOpacity: 0.4 });
    expect(store.getState().studioState!.lighting.sunAzimuth).toBe(20);
    expect(store.getState().studioState!.lighting.shadowOpacity).toBe(0.4);

    // Undo lighting
    store.getState().undo();
    expect(store.getState().studioState!.lighting.sunAzimuth).toBe(
      bp.defaultLighting?.sunAzimuth ?? DEFAULT_LIGHTING.sunAzimuth,
    );

    // Undo delete
    store.getState().undo();
    expect(store.getState().studioState!.elementOverrides['e1']?.deleted).toBeFalsy();

    // Undo transform
    store.getState().undo();
    expect(store.getState().studioState!.elementOverrides['e1']).toBeUndefined();

    // Redo transform
    store.getState().redo();
    expect(store.getState().studioState!.elementOverrides['e1']?.positionDelta).toEqual([1, 0, 0]);
    expect(store.getState().canUndo).toBe(true);
    expect(store.getState().canRedo).toBe(true);
  });

  it('caps undo history at 60 steps cleanly', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    for (let i = 1; i <= 75; i++) {
      store.getState().setDetailLevel(i);
    }

    expect(store.getState().historyPast.length).toBe(60);
    expect(store.getState().studioState!.detailLevel).toBe(75);

    let undoCount = 0;
    while (store.getState().canUndo) {
      store.getState().undo();
      undoCount++;
    }
    expect(undoCount).toBe(60);
    expect(store.getState().studioState!.detailLevel).toBe(15);
  });

  it('batches continuous slider drags into a single undo entry', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    store.getState().beginHistoryBatch();
    store.getState().setDetailLevel(80);
    store.getState().setDetailLevel(65);
    store.getState().setDetailLevel(40);
    store.getState().endHistoryBatch();

    expect(store.getState().studioState!.detailLevel).toBe(40);
    expect(store.getState().historyPast.length).toBe(1);

    store.getState().undo();
    expect(store.getState().studioState!.detailLevel).toBe(100);
  });

  it('computes effective transform overrides relative to base element and resets transform without wiping materials', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    store.getState().setElementMaterialOverride('e1', { color: '#ffaa00', roughness: 0.65 });
    store.getState().setElementEffectiveTransform('e1', {
      position: [2.5, 0.5, -1],
      scale: [2, 1.5, 2],
    });

    const ov = store.getState().studioState!.elementOverrides['e1']!;
    expect(ov.positionDelta).toEqual([1.5, 0.5, 0]);
    expect(ov.scaleMult).toEqual([2, 1.5, 2]);
    expect(ov.customMaterial?.color).toBe('#ffaa00');

    store.getState().resetElementTransform('e1');
    const afterReset = store.getState().studioState!.elementOverrides['e1']!;
    expect(afterReset.positionDelta).toBeUndefined();
    expect(afterReset.scaleMult).toBeUndefined();
    expect(afterReset.customMaterial?.color).toBe('#ffaa00');
  });

  it('duplicates elements, toggles visibility, adds user elements, and updates shared material overrides with undo', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    store.getState().toggleElementVisibility('e2');
    expect(store.getState().studioState!.elementOverrides['e2']?.hidden).toBe(true);

    const dupId = store.getState().duplicateElement('e1');
    expect(dupId).toBeTruthy();
    expect(store.getState().studioState!.userAddedElements).toHaveLength(1);
    expect(store.getState().selectedElementId).toBe(dupId);

    store.getState().setMaterialOverride('roof', {
      color: '#1b5fa8',
      texture: {
        ...DEFAULT_CUSTOM_TEXTURE_CONFIG,
        url: '/api/buildings/sample-keep/textures/shingle.png',
      },
    });
    expect(store.getState().studioState!.materialOverrides['roof']?.texture?.url).toContain(
      'shingle.png',
    );

    store.getState().undo();
    expect(store.getState().studioState!.materialOverrides['roof']).toBeUndefined();

    store.getState().undo();
    expect(store.getState().studioState!.userAddedElements).toHaveLength(0);
  });

  it('supports setCameraPreset("isometric") and setBuildingRotationY(90) with undo/redo and scene controller sync', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    const mockController = {
      resetCameraToLocked: vi.fn(),
      fitCameraToBuilding: vi.fn(),
      setCameraPreset: vi.fn(),
      setBuildingRotationY: vi.fn(),
      exportPng: vi.fn(),
      capturePreview: vi.fn(),
    };
    store.getState().registerSceneController(mockController);

    expect(store.getState().studioState!.camera.preset).toBe('trimetric_25_50');
    expect(store.getState().studioState!.buildingRotationY).toBe(0);

    // Switch camera preset to isometric
    store.getState().setCameraPreset('isometric');
    expect(store.getState().studioState!.camera.preset).toBe('isometric');
    expect(store.getState().studioState!.camera.locked).toBe(true);
    expect(mockController.setCameraPreset).toHaveBeenCalledWith('isometric', false);

    // Rotate building around Y-axis to 90 degrees
    store.getState().setBuildingRotationY(90);
    expect(store.getState().studioState!.buildingRotationY).toBe(90);
    expect(mockController.setBuildingRotationY).toHaveBeenCalledWith(90);

    // Relative -90° / +90° helpers & angle normalization
    store.getState().rotateBuildingBy(-180);
    expect(store.getState().studioState!.buildingRotationY).toBe(270);
    expect(normalizeAngleDeg(-90)).toBe(270);
    expect(normalizeAngleDeg(360)).toBe(0);

    // Undo relative rotation -> back to 90
    store.getState().undo();
    expect(store.getState().studioState!.buildingRotationY).toBe(90);

    // Undo 90° rotation -> back to 0
    store.getState().undo();
    expect(store.getState().studioState!.buildingRotationY).toBe(0);
    expect(mockController.setBuildingRotationY).toHaveBeenLastCalledWith(0);

    // Undo camera preset -> back to trimetric_25_50
    store.getState().undo();
    expect(store.getState().studioState!.camera.preset).toBe('trimetric_25_50');
    expect(mockController.setCameraPreset).toHaveBeenLastCalledWith('trimetric_25_50', false);

    // Redo camera preset and 90° rotation
    store.getState().redo();
    expect(store.getState().studioState!.camera.preset).toBe('isometric');
    store.getState().redo();
    expect(store.getState().studioState!.buildingRotationY).toBe(90);
  });

  it('performs non-destructive bakeCopyToNewBuilding preserving original untouched while baking transforms + buildingRotationY', async () => {
    const bp = makeSampleBlueprint();
    const originalSnapshot = structuredClone(bp);
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Apply transform, deletion, detail level, and 90° whole-building Y-rotation
    store.getState().applyElementOverride('e1', { positionDelta: [0.5, 0, 0.5] });
    store.getState().deleteElement('e2');
    store.getState().setDetailLevel(60);
    store.getState().setBuildingRotationY(90);

    expect(countManualEdits(store.getState().blueprint, store.getState().studioState)).toBeGreaterThanOrEqual(4);

    // Verify resetManualEdits is undoable and also resets buildingRotationY
    store.getState().resetManualEdits();
    expect(store.getState().studioState!.detailLevel).toBe(100);
    expect(store.getState().studioState!.buildingRotationY).toBe(0);
    expect(store.getState().studioState!.elementOverrides).toEqual({});

    store.getState().undo();
    expect(store.getState().studioState!.detailLevel).toBe(60);
    expect(store.getState().studioState!.buildingRotationY).toBe(90);
    expect(store.getState().studioState!.elementOverrides['e2']?.deleted).toBe(true);

    // Non-destructive Bake-as-Copy (aligns with server `<slug>-baked-N` allocation)
    const res = await store.getState().bakeCopyToNewBuilding('Sample Keep Baked');
    expect(res.ok).toBe(true);
    expect(res.slug).toBe('sample-keep-baked-1');

    // Original object in memory is 100% untouched
    expect(bp).toEqual(originalSnapshot);

    // Active building is now the newly baked copy
    const bakedBp = store.getState().blueprint!;
    expect(bakedBp.slug).toBe('sample-keep-baked-1');
    expect(bakedBp.name).toBe('Sample Keep Baked');
    expect(bakedBp.elements).toHaveLength(1);
    expect(bakedBp.elements[0].id).toBe('e1');
    // Effective position before 90° Y rotation was [1.5, 0, -0.5]
    // Under Three.js +90° Y rotation: x' = x*cos(90) + z*sin(90) = -0.5, z' = -x*sin(90) + z*cos(90) = -1.5
    expect(bakedBp.elements[0].position[0]).toBeCloseTo(-0.5, 5);
    expect(bakedBp.elements[0].position[1]).toBeCloseTo(0, 5);
    expect(bakedBp.elements[0].position[2]).toBeCloseTo(-1.5, 5);
    expect(bakedBp.elements[0].rotation[1]).toBeCloseTo(0.25 + Math.PI / 2, 5);
    expect(bakedBp.defaultDetailLevel).toBe(60);
    expect(store.getState().studioState!.buildingRotationY).toBe(0);
    expect(store.getState().studioState!.elementOverrides).toEqual({});

    // Both original AND baked copy exist in the buildings list, and original reloads completely untouched
    expect(store.getState().buildings.map((b) => b.slug)).toEqual(
      expect.arrayContaining(['sample-keep', 'sample-keep-baked-1']),
    );
    const reloaded = await store.getState().loadBuilding('sample-keep');
    expect(reloaded).toBe(true);
    expect(store.getState().blueprint).toEqual(originalSnapshot);

    // A second bake allocates `-baked-2` cleanly
    const res2 = await store.getState().bakeCopyToNewBuilding();
    expect(res2.ok).toBe(true);
    expect(res2.slug).toBe('sample-keep-baked-2');
  });

  it('updates reference image state cleanly with clear and undo/redo support', async () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(
      bp,
      createDefaultStudioState(bp),
      'data:image/jpeg;base64,INITIAL_REF',
    );

    expect(store.getState().referenceUrl).toBe('data:image/jpeg;base64,INITIAL_REF');
    expect(store.getState().referencePreviewOpen).toBe(true);

    // Replace with custom reference image
    store.getState().setReferenceImage('data:image/png;base64,CUSTOM_REF');
    expect(store.getState().studioState!.referenceImage).toBe('data:image/png;base64,CUSTOM_REF');
    expect(store.getState().referenceUrl).toBe('data:image/png;base64,CUSTOM_REF');

    // Clear reference image explicitly (sets studioState.referenceImage = null)
    await store.getState().clearReferenceImage();
    expect(store.getState().studioState!.referenceImage).toBeNull();
    expect(store.getState().referenceUrl).toBeNull();

    // Undo clear -> restores custom reference
    store.getState().undo();
    expect(store.getState().studioState!.referenceImage).toBe('data:image/png;base64,CUSTOM_REF');
    expect(store.getState().referenceUrl).toBe('data:image/png;base64,CUSTOM_REF');

    // Redo clear -> removes reference again
    store.getState().redo();
    expect(store.getState().referenceUrl).toBeNull();
  });

  it('validates blueprint JSON updates and preserves valid overrides', async () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));
    store.getState().applyElementOverride('e1', { positionDelta: [0.25, 0, 0] });

    const bad = await store.getState().applyBlueprintJson('{ not valid json');
    expect(bad.ok).toBe(false);

    const updated = {
      ...bp,
      name: 'Updated Keep',
      elements: [bp.elements[0]],
    };
    const ok = await store.getState().applyBlueprintJson(JSON.stringify(updated));
    expect(ok.ok).toBe(true);
    expect(store.getState().blueprint!.name).toBe('Updated Keep');
    expect(store.getState().studioState!.elementOverrides['e1']?.positionDelta).toEqual([0.25, 0, 0]);
  });

  it('toggles 1:1 export viewfinder overlay and updates/resets persisted exportOptions', () => {
    const store = createStudioStore();

    expect(store.getState().showViewfinder).toBe(false);
    store.getState().toggleViewfinder();
    expect(store.getState().showViewfinder).toBe(true);
    store.getState().toggleViewfinder();
    expect(store.getState().showViewfinder).toBe(false);
    store.getState().setShowViewfinder(true);
    expect(store.getState().showViewfinder).toBe(true);

    // Default export options match schema defaults
    expect(store.getState().exportOptions).toEqual(DEFAULT_EXPORT_OPTIONS);

    // Update multiple export fields
    store.getState().updateExportOptions({
      resolution: 2048,
      framing: 'viewport',
      marginRatio: 0.15,
      includeGroundShadow: false,
      enforceLockedAngle: false,
    });
    expect(store.getState().exportOptions.resolution).toBe(2048);
    expect(store.getState().exportOptions.framing).toBe('viewport');
    expect(store.getState().exportOptions.marginRatio).toBeCloseTo(0.15, 5);
    expect(store.getState().exportOptions.includeGroundShadow).toBe(false);
    expect(store.getState().exportOptions.enforceLockedAngle).toBe(false);

    // Resetting a single export option leaves all other export overrides intact
    store.getState().resetExportOption('marginRatio');
    expect(store.getState().exportOptions.marginRatio).toBeCloseTo(0.08, 5);
    expect(store.getState().exportOptions.resolution).toBe(2048);
    expect(store.getState().exportOptions.framing).toBe('viewport');

    store.getState().resetExportOption('resolution');
    expect(store.getState().exportOptions.resolution).toBe(1024);
    expect(store.getState().exportOptions.includeGroundShadow).toBe(false);
  });

  it('resets a single lighting parameter back to blueprint baseline without disturbing other lighting edits', () => {
    const bp = BuildingBlueprintSchema.parse({
      ...makeSampleBlueprint(),
      defaultLighting: {
        sunAzimuth: -30,
        exposure: 1.15,
      },
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    expect(store.getState().studioState!.lighting.sunAzimuth).toBe(-30);
    expect(store.getState().studioState!.lighting.exposure).toBe(1.15);

    // Modify several lighting controls
    store.getState().updateLighting({
      sunAzimuth: 45,
      sunElevation: 22,
      exposure: 1.6,
      shadowOpacity: 0.5,
      aoEnabled: false,
    });

    // Reset only sunAzimuth -> reverts to blueprint baseline (-30), keeping other edits
    store.getState().resetLightingParam('sunAzimuth');
    expect(store.getState().studioState!.lighting.sunAzimuth).toBe(-30);
    expect(store.getState().studioState!.lighting.sunElevation).toBe(22);
    expect(store.getState().studioState!.lighting.exposure).toBe(1.6);
    expect(store.getState().studioState!.lighting.shadowOpacity).toBe(0.5);
    expect(store.getState().studioState!.lighting.aoEnabled).toBe(false);

    // Reset aoEnabled -> reverts to DEFAULT_LIGHTING.aoEnabled (true)
    store.getState().resetLightingParam('aoEnabled');
    expect(store.getState().studioState!.lighting.aoEnabled).toBe(true);
    expect(store.getState().studioState!.lighting.exposure).toBe(1.6);

    // Full undo/redo support on single-parameter reset
    store.getState().undo();
    expect(store.getState().studioState!.lighting.aoEnabled).toBe(false);
    store.getState().undo();
    expect(store.getState().studioState!.lighting.sunAzimuth).toBe(45);
    store.getState().redo();
    expect(store.getState().studioState!.lighting.sunAzimuth).toBe(-30);
  });

  it('resets a single element transform axis or override field without disturbing other axes or overrides', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    store.getState().applyElementOverride('e1', {
      positionDelta: [1.2, 0.4, -0.8],
      rotationDelta: [0.1, 0.5, 0],
      scaleMult: [1.5, 2.0, 1.0],
      category: 'prop',
      minDetail: 60,
    });

    // Reset only Position X -> leaves Y, Z, rotation, scale, category, minDetail untouched
    store.getState().resetElementTransformAxis('e1', 'positionDelta', 0);
    expect(store.getState().studioState!.elementOverrides['e1']?.positionDelta).toEqual([
      0, 0.4, -0.8,
    ]);
    expect(store.getState().studioState!.elementOverrides['e1']?.scaleMult).toEqual([1.5, 2.0, 1.0]);
    expect(store.getState().studioState!.elementOverrides['e1']?.category).toBe('prop');

    // Reset only Scale Y -> leaves Scale X untouched
    store.getState().resetElementTransformAxis('e1', 'scaleMult', 1);
    expect(store.getState().studioState!.elementOverrides['e1']?.scaleMult).toEqual([1.5, 1, 1.0]);

    // Reset remaining Scale X -> scaleMult becomes [1,1,1] and is stripped cleanly
    store.getState().resetElementTransformAxis('e1', 'scaleMult', 0);
    expect(store.getState().studioState!.elementOverrides['e1']?.scaleMult).toBeUndefined();

    // Reset only category -> minDetail and positionDelta stay intact
    store.getState().resetElementOverrideField('e1', 'category');
    expect(store.getState().studioState!.elementOverrides['e1']?.category).toBeUndefined();
    expect(store.getState().studioState!.elementOverrides['e1']?.minDetail).toBe(60);
    expect(store.getState().studioState!.elementOverrides['e1']?.positionDelta).toEqual([
      0, 0.4, -0.8,
    ]);

    // Undo restores category
    store.getState().undo();
    expect(store.getState().studioState!.elementOverrides['e1']?.category).toBe('prop');
  });

  it('resets a single material property on slot and element without disturbing other material edits', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Slot-level material override with multiple fields
    store.getState().setMaterialOverride('wall', {
      color: '#ff9900',
      roughness: 0.42,
      metalness: 0.3,
      handPaintBlend: 0.25,
    });

    // Reset only roughness -> color, metalness, handPaintBlend stay intact
    store.getState().resetMaterialProperty('wall', 'roughness');
    expect(store.getState().studioState!.materialOverrides['wall']).toEqual({
      color: '#ff9900',
      metalness: 0.3,
      handPaintBlend: 0.25,
    });

    // Undo brings roughness back
    store.getState().undo();
    expect(store.getState().studioState!.materialOverrides['wall']?.roughness).toBe(0.42);

    // Element-level material override with multiple fields
    store.getState().setElementMaterialOverride('e1', {
      color: '#3366ff',
      roughness: 0.2,
    });
    store.getState().resetElementMaterialProperty('e1', 'color');
    expect(store.getState().studioState!.elementOverrides['e1']?.customMaterial).toEqual({
      roughness: 0.2,
    });

    // Resetting the last remaining material property cleans up customMaterial & elementOverrides['e1']
    store.getState().resetElementMaterialProperty('e1', 'roughness');
    expect(store.getState().studioState!.elementOverrides['e1']).toBeUndefined();
  });

  it('evaluates isParamModified accurately for numbers, hex strings, and booleans', () => {
    expect(isParamModified(100, 100)).toBe(false);
    expect(isParamModified(0.0801, 0.08, 0.001)).toBe(false);
    expect(isParamModified(0.12, 0.08, 0.001)).toBe(true);
    expect(isParamModified('#FFFFFF', '#ffffff')).toBe(false);
    expect(isParamModified('#ff0000', '#ffffff')).toBe(true);
    expect(isParamModified(true, true)).toBe(false);
    expect(isParamModified(false, true)).toBe(true);
  });

  it('defaults snapEnabled to false and stores continuous fractional / 1-degree transforms without quantization', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    expect(store.getState().snapEnabled).toBe(false);
    expect(store.getState().aoDebugMode).toBe(false);

    const oneDegRad = Math.PI / 180;
    const negAngleRad = (-13.5 * Math.PI) / 180;
    store.getState().setElementEffectiveTransform('e1', {
      position: [1.017, 0.003, -0.988],
      rotation: [oneDegRad, 0.25 + negAngleRad, 0],
    });

    const ov = store.getState().studioState!.elementOverrides['e1']!;
    expect(ov.positionDelta![0]).toBeCloseTo(0.017, 4);
    expect(ov.positionDelta![1]).toBeCloseTo(0.003, 4);
    expect(ov.rotationDelta![0]).toBeCloseTo(oneDegRad, 4);
    expect(ov.rotationDelta![1]).toBeCloseTo(negAngleRad, 4);
  });

  it('supports Shift+Click multi-select, Ctrl+G named grouping, shared group materials/transforms, individual edits, pruning on delete, and ungroup', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Shift+Click multi-select
    store.getState().setSelectedElement('e1');
    store.getState().toggleSelectElement('e2');
    expect(store.getState().selectedElementIds).toEqual(['e1', 'e2']);
    expect(store.getState().selectedGroupId).toBeNull();

    // Create group from selection
    const groupId = store.getState().createGroupFromSelection();
    expect(groupId).toBeTruthy();
    const grp = store.getState().studioState!.groups[groupId!]!;
    expect(grp.name).toBe('Группа 1');
    expect(grp.memberIds).toEqual(['e1', 'e2']);
    expect(grp.pivot[0]).toBeCloseTo(-0.25, 4);
    expect(grp.pivot[2]).toBeCloseTo(0.1, 4);
    expect(store.getState().selectedGroupId).toBe(groupId);
    expect(store.getState().selectedElementId).toBeNull();

    // Rename group & edit shared group material
    store.getState().renameGroup(groupId!, 'Башня и дерево');
    expect(store.getState().studioState!.groups[groupId!]!.name).toBe('Башня и дерево');

    store.getState().setGroupMaterialOverride(groupId!, { color: '#ff5500', roughness: 0.4 });
    expect(store.getState().studioState!.groups[groupId!]!.customMaterial).toEqual({
      color: '#ff5500',
      roughness: 0.4,
    });

    // Individual member material override stays isolated to that element
    store.getState().setSelectedElement('e1');
    expect(store.getState().selectedGroupId).toBeNull();
    expect(store.getState().selectedElementId).toBe('e1');
    store.getState().setElementMaterialOverride('e1', { roughness: 0.9 });
    expect(store.getState().studioState!.elementOverrides['e1']?.customMaterial?.roughness).toBe(0.9);
    expect(store.getState().studioState!.elementOverrides['e2']).toBeUndefined();

    // Transform group and ungroup -> preserves transformed world positions on members
    store.getState().setSelectedGroup(groupId!);
    store.getState().applyGroupOverride(groupId!, { positionDelta: [1, 2, 0] });
    store.getState().ungroup(groupId!);
    expect(store.getState().studioState!.groups[groupId!]).toBeUndefined();
    expect(store.getState().selectedGroupId).toBeNull();
    expect(store.getState().studioState!.elementOverrides['e1']?.positionDelta).toEqual([1, 2, 0]);
    expect(store.getState().studioState!.elementOverrides['e2']?.positionDelta).toEqual([1, 2, 0]);

    // Undo ungroup -> restores group, then delete members one by one -> auto-prunes & dissolves empty group
    store.getState().undo();
    expect(store.getState().studioState!.groups[groupId!]?.memberIds).toEqual(['e1', 'e2']);
    store.getState().deleteElement('e1');
    expect(store.getState().studioState!.groups[groupId!]?.memberIds).toEqual(['e2']);
    store.getState().deleteElement('e2');
    expect(store.getState().studioState!.groups[groupId!]).toBeUndefined();
  });

  it('persists per-building material slot labels and toggles AO debug mode without dirtying studioState', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    const editsBefore = countManualEdits(store.getState().blueprint, store.getState().studioState);
    store.getState().setAoDebugMode(true);
    expect(store.getState().aoDebugMode).toBe(true);
    expect(countManualEdits(store.getState().blueprint, store.getState().studioState)).toBe(editsBefore);

    store.getState().setMaterialLabel('wall', 'Красный кирпич');
    expect(store.getState().studioState!.materialLabels['wall']).toBe('Красный кирпич');

    store.getState().undo();
    expect(store.getState().studioState!.materialLabels['wall']).toBeUndefined();

    store.getState().redo();
    expect(store.getState().studioState!.materialLabels['wall']).toBe('Красный кирпич');

    // Empty string resets custom label
    store.getState().setMaterialLabel('wall', '   ');
    expect(store.getState().studioState!.materialLabels['wall']).toBeUndefined();
  });

  it('sanitizes selectedGroupId/selectedElementIds on undo/redo, guards Ctrl+G on active group, and composes group transform when duplicating a member', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    store.getState().setSelectedElement('e1');
    store.getState().toggleSelectElement('e2');
    const gid = store.getState().createGroupFromSelection('Башня-группа')!;
    expect(store.getState().selectedGroupId).toBe(gid);

    // Calling createGroupFromSelection while a group is already selected must NOT destroy/recreate it (Important #1)
    expect(store.getState().createGroupFromSelection()).toBeNull();
    expect(store.getState().studioState!.groups[gid]?.name).toBe('Башня-группа');

    // Move group by [3, 1, 0], select member 'e1', duplicate -> clone spawns at transformed world pos + 0.5 X (Important #5)
    store.getState().applyGroupOverride(gid, { positionDelta: [3, 1, 0] });
    store.getState().setSelectedElement('e1');
    const dupId = store.getState().duplicateElement('e1')!;
    const dupEl = store.getState().studioState!.userAddedElements.find((e) => e.id === dupId)!;
    // e1 base pos = [1, 0, -1], group delta = [3, 1, 0] -> world [4, 1, -1] + [0.5, 0, 0] = [4.5, 1, -1]
    expect(dupEl.position[0]).toBeCloseTo(4.5, 4);
    expect(dupEl.position[1]).toBeCloseTo(1, 4);
    expect(dupEl.position[2]).toBeCloseTo(-1, 4);

    // Select group -> ungroup -> undo -> redo -> selectedGroupId MUST be cleared on redo! (Critical #1)
    store.getState().setSelectedGroup(gid);
    store.getState().ungroup(gid);
    store.getState().undo();
    store.getState().setSelectedGroup(gid);
    expect(store.getState().selectedGroupId).toBe(gid);
    store.getState().redo();
    expect(store.getState().studioState!.groups[gid]).toBeUndefined();
    expect(store.getState().selectedGroupId).toBeNull();
  });

  it('supports Shift+Click range selection, Ctrl+Click point toggle, auto-category groups, and nested custom subgroups', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'palace-categories',
      name: 'Palace Categories',
      footprint: { width: 8, depth: 4 },
      elements: [
        { id: 'w1', name: 'Wing Wall 1', type: 'facade_wall', groupId: 'wing_l', position: [-3, 0, 0] },
        { id: 'w2', name: 'Wing Win 1', type: 'prop', groupId: 'wing_l', position: [-2, 1, 0] },
        { id: 'w3', name: 'Wing Win 2', type: 'prop', groupId: 'wing_l', position: [-1, 1, 0] },
        { id: 'w4', name: 'Wing Parapet', type: 'prop', groupId: 'wing_l', position: [-2, 2, 0] },
        { id: 'r1', name: 'Right Wall', type: 'facade_wall', groupId: 'wing_r', position: [2, 0, 0] },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Fresh building has 0 manual edits even though wing_l / wing_r exist as auto-category groups
    expect(countManualEdits(store.getState().blueprint, store.getState().studioState)).toBe(0);

    // 1. Shift+Click range selection preserves anchor; Ctrl+Click toggles individually
    const visibleOrder = ['w1', 'w2', 'w3', 'w4', 'r1'];
    store.getState().setSelectedElement('w1');
    store.getState().selectElementRange('w3', visibleOrder);
    expect(store.getState().selectedElementIds).toEqual(['w1', 'w2', 'w3']);
    expect(store.getState().selectionAnchorId).toBe('w1');

    // Second Shift+Click adjusts range from preserved anchor w1 -> w4
    store.getState().selectElementRange('w4', visibleOrder);
    expect(store.getState().selectedElementIds).toEqual(['w1', 'w2', 'w3', 'w4']);

    // Ctrl+Click removes w2 individually and adds r1 individually
    store.getState().toggleSelectElement('w2');
    expect(store.getState().selectedElementIds).toEqual(['w1', 'w3', 'w4']);
    store.getState().toggleSelectElement('r1');
    expect(store.getState().selectedElementIds).toEqual(['w1', 'w3', 'w4', 'r1']);

    // 2. Selecting an auto-category group edits the whole category without breaking individual element transforms
    store.getState().setSelectedGroup('cat:grp:wing_l');
    expect(store.getState().selectedGroupId).toBe('cat:grp:wing_l');
    expect(store.getState().selectedElementIds).toEqual(['w1', 'w2', 'w3', 'w4']);

    store.getState().renameGroup('cat:grp:wing_l', 'Левое крыло');
    store.getState().applyGroupOverride('cat:grp:wing_l', { positionDelta: [0, 1, 0] });
    store.getState().setGroupMaterialOverride('cat:grp:wing_l', { color: '#3388dd' });
    expect(store.getState().studioState!.groups['cat:grp:wing_l']?.name).toBe('Левое крыло');
    expect(store.getState().studioState!.groups['cat:grp:wing_l']?.positionDelta).toEqual([0, 1, 0]);

    // 3. Selecting w2 & w3 inside wing_l and pressing Ctrl+G creates a NESTED custom subgroup inside wing_l!
    store.getState().setSelectedElement('w2');
    store.getState().selectElementRange('w3', visibleOrder);
    const subId = store.getState().createGroupFromSelection()!;
    expect(subId).toBeTruthy();
    const sub = store.getState().studioState!.groups[subId]!;
    expect(sub.parentGroupId).toBe('cat:grp:wing_l');
    expect(sub.name).toBe('Подгруппа 1');
    expect(sub.memberIds).toEqual(['w2', 'w3']);
    expect(store.getState().selectedGroupId).toBe(subId);

    // Individual element inside subgroup keeps its own isolated transform
    store.getState().setSelectedElement('w2');
    store.getState().applyElementOverride('w2', { positionDelta: [0.25, 0, 0] });
    expect(store.getState().studioState!.elementOverrides['w2']?.positionDelta).toEqual([0.25, 0, 0]);
    expect(store.getState().studioState!.elementOverrides['w3']).toBeUndefined();

    // Selecting parent category wing_l still encompasses all 4 descendants (including subgroup members)
    store.getState().setSelectedGroup('cat:grp:wing_l');
    expect(store.getState().selectedElementIds).toEqual(['w2', 'w3', 'w1', 'w4']);

    // Ungrouping the nested subgroup preserves its transform on members and returns them into wing_l
    store.getState().setSelectedGroup(subId);
    store.getState().applyGroupOverride(subId, { positionDelta: [0, 0.5, 0] });
    store.getState().ungroup(subId);
    expect(store.getState().studioState!.groups[subId]).toBeUndefined();
    expect(store.getState().studioState!.elementOverrides['w2']?.positionDelta).toEqual([0.25, 0.5, 0]);
    expect(store.getState().studioState!.elementOverrides['w3']?.positionDelta).toEqual([0, 0.5, 0]);

    // Resetting all overrides on category group cleans sparse entry cleanly
    store.getState().resetGroupTransform('cat:grp:wing_l');
    store.getState().setGroupMaterialOverride('cat:grp:wing_l', null);
    store.getState().renameGroup('cat:grp:wing_l', 'wing_l');
    expect(store.getState().studioState!.groups['cat:grp:wing_l']).toBeUndefined();
  });

  it('sets, inherits, undoes, and resets individual 3D procedural surface fields across Slot, Category Group, and Element scopes (Review Focus #5)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'proc-ui-store',
      name: 'Proc UI Store',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'w1', name: 'Wall', type: 'facade_wall', materialSlot: 'stone', groupId: 'tower', position: [0, 0, 0] },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));
    expect(countManualEdits(store.getState().blueprint, store.getState().studioState)).toBe(0);

    // 1. Slot scope set & single-field reset
    store.getState().setMaterialOverride('stone', {
      proceduralSurface: 'stone_moss',
      surfaceScale: 1.6,
      surfaceStrength: 0.75,
      edgeWear: 0.45,
      topCover: 0.55,
      topCoverColor: '#5e9c38',
      heightGradient: 0.35,
    });
    expect(store.getState().studioState!.materialOverrides.stone?.proceduralSurface).toBe('stone_moss');
    expect(store.getState().studioState!.materialOverrides.stone?.topCover).toBe(0.55);

    store.getState().resetMaterialProperty('stone', 'topCover');
    expect(store.getState().studioState!.materialOverrides.stone?.topCover).toBeUndefined();
    expect(store.getState().studioState!.materialOverrides.stone?.proceduralSurface).toBe('stone_moss');

    // Undo restores topCover cleanly
    store.getState().undo();
    expect(store.getState().studioState!.materialOverrides.stone?.topCover).toBe(0.55);

    // 2. Category group scope set & single-field reset
    store.getState().setGroupMaterialOverride('cat:grp:tower', {
      topCover: 0.85,
      topCoverColor: '#f2f7ff',
    });
    expect(store.getState().studioState!.groups['cat:grp:tower']?.customMaterial?.topCoverColor).toBe('#f2f7ff');
    store.getState().resetGroupMaterialProperty('cat:grp:tower', 'topCoverColor');
    expect(store.getState().studioState!.groups['cat:grp:tower']?.customMaterial?.topCoverColor).toBeUndefined();
    expect(store.getState().studioState!.groups['cat:grp:tower']?.customMaterial?.topCover).toBe(0.85);
    store.getState().resetGroupMaterialProperty('cat:grp:tower', 'topCover');
    expect(store.getState().studioState!.groups['cat:grp:tower']).toBeUndefined();

    // 3. Element scope set & single-field reset
    store.getState().setElementMaterialOverride('w1', {
      edgeWear: 0.8,
      heightGradient: 0.5,
    });
    store.getState().resetElementMaterialProperty('w1', 'edgeWear');
    expect(store.getState().studioState!.elementOverrides['w1']?.customMaterial?.edgeWear).toBeUndefined();
    expect(store.getState().studioState!.elementOverrides['w1']?.customMaterial?.heightGradient).toBe(0.5);
    store.getState().resetElementMaterialProperty('w1', 'heightGradient');
    expect(store.getState().studioState!.elementOverrides['w1']).toBeUndefined();

    // Resetting slot clears back to 0 manual edits
    store.getState().setMaterialOverride('stone', null);
    expect(countManualEdits(store.getState().blueprint, store.getState().studioState)).toBe(0);
  });

  it('updates, undoes, and resets Painterly Gouache lighting and Impasto painted-normal fields cleanly (Task 6)', () => {
    const bp = makeSampleBlueprint();
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));
    expect(countManualEdits(store.getState().blueprint, store.getState().studioState)).toBe(0);

    // Apply painterly gouache lighting preset values
    store.getState().updateLighting({
      painterlyLighting: 0.85,
      painterlyBands: 0.55,
      painterlyShadowColor: '#3f3a7a',
      kuwaharaStrength: 0.42,
      kuwaharaRadius: 4,
      foliageTranslucency: 0.65,
    });
    expect(store.getState().studioState!.lighting.painterlyLighting).toBe(0.85);
    expect(store.getState().studioState!.lighting.kuwaharaRadius).toBe(4);

    // Single-field reset restores only that parameter
    store.getState().resetLightingParam('kuwaharaStrength');
    expect(store.getState().studioState!.lighting.kuwaharaStrength).toBe(0);
    expect(store.getState().studioState!.lighting.painterlyLighting).toBe(0.85);

    // Per-material impasto normal fields set & single-field reset
    store.getState().setMaterialOverride('wall', {
      brushNormalStrength: 0.7,
      brushNormalScale: 2.8,
      brushFacets: 0.6,
      translucency: 0.25,
    });
    store.getState().resetMaterialProperty('wall', 'brushFacets');
    expect(store.getState().studioState!.materialOverrides.wall?.brushFacets).toBeUndefined();
    expect(store.getState().studioState!.materialOverrides.wall?.brushNormalStrength).toBe(0.7);

    store.getState().undo();
    expect(store.getState().studioState!.materialOverrides.wall?.brushFacets).toBe(0.6);
  });

  it('merges 2+ selected groups (including auto-categories + custom groups) into a super-group with zero world-transform drift and preserves nested hierarchy on duplicate', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'super-merge-test',
      name: 'Super Merge Test',
      footprint: { width: 10, depth: 6 },
      elements: [
        { id: 'wl-1', name: 'Left Wall', type: 'facade_wall', groupId: 'wing_l', position: [-3, 0, 0], materialSlot: 'wall' },
        { id: 'wr-1', name: 'Right Wall', type: 'facade_wall', groupId: 'wing_r', position: [3, 0, 0], materialSlot: 'wall' },
        { id: 'c-1', name: 'Custom 1', type: 'prop', position: [0, 0, 2], materialSlot: 'wood' },
        { id: 'c-2', name: 'Custom 2', type: 'prop', position: [1, 0, 2], materialSlot: 'wood' },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Create custom group for c-1 & c-2
    store.getState().setSelectedElement('c-1');
    store.getState().toggleSelectElement('c-2');
    const customGid = store.getState().createGroupFromSelection('Дворик')!;

    // Transform wing_l slightly to verify zero visual drift after merging into super-group
    store.getState().applyGroupOverride('cat:grp:wing_l', { positionDelta: [0, 1.5, 0] });

    // Select both auto-category wing_l AND custom group Дворик
    store.getState().setSelectedGroup('cat:grp:wing_l');
    store.getState().toggleSelectGroup(customGid);
    expect(store.getState().selectedGroupIds).toEqual(['cat:grp:wing_l', customGid]);
    expect(store.getState().selectedGroupId).toBeNull();

    // Merge into super-group!
    const superGid = store.getState().createGroupFromSelection('Фасад + Дворик')!;
    expect(superGid).toBeTruthy();
    expect(store.getState().selectedGroupId).toBe(superGid);
    expect(store.getState().selectedGroupIds).toEqual([superGid]);
    expect(store.getState().studioState!.groups[superGid]?.memberIds).toEqual([]);
    expect(store.getState().studioState!.groups['cat:grp:wing_l']?.parentGroupId).toBe(superGid);
    expect(store.getState().studioState!.groups[customGid]?.parentGroupId).toBe(superGid);
    // Child group transform preserved untouched (zero drift!)
    expect(store.getState().studioState!.groups['cat:grp:wing_l']?.positionDelta).toEqual([0, 1.5, 0]);
    expect(store.getState().studioState!.groups[customGid]?.memberIds).toEqual(['c-1', 'c-2']);

    // Duplicate super-group -> preserves nested child group hierarchy instead of flattening!
    const dupSuperGid = store.getState().duplicateGroup(superGid)!;
    expect(dupSuperGid).toBeTruthy();
    const groupsAfterDup = store.getState().studioState!.groups;
    const dupChildren = Object.values(groupsAfterDup).filter((g) => g.parentGroupId === dupSuperGid);
    expect(dupChildren).toHaveLength(2);
    expect(groupsAfterDup[dupSuperGid]?.memberIds).toEqual([]);

    // Multi-group duplicateSelection & deleteSelection
    store.getState().setSelectedGroup(superGid);
    store.getState().toggleSelectGroup(dupSuperGid);
    const groupCountBeforeMultiDup = Object.keys(store.getState().studioState!.groups).length;
    store.getState().duplicateSelection();
    expect(Object.keys(store.getState().studioState!.groups).length).toBeGreaterThan(groupCountBeforeMultiDup);
    expect(store.getState().selectedGroupIds).toHaveLength(2);
    store.getState().deleteSelection();
    expect(store.getState().selectedGroupIds).toEqual([]);
    expect(store.getState().selectedGroupId).toBeNull();
  });

  it('supports element & group materialSlot reassignment and multi-select batch material overrides in one undo step', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'mat-slot-batch',
      name: 'Mat Slot Batch',
      footprint: { width: 6, depth: 6 },
      elements: [
        { id: 'e1', name: 'Wall 1', type: 'facade_wall', materialSlot: 'wall', position: [0, 0, 0] },
        { id: 'e2', name: 'Wall 2', type: 'facade_wall', materialSlot: 'wall', position: [2, 0, 0] },
        { id: 'e3', name: 'Roof 1', type: 'pitched_roof', materialSlot: 'roof', position: [0, 2, 0] },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Reassign e1 materialSlot from wall -> stone (reactively updates usedMaterialSlots!)
    expect(store.getState().usedMaterialSlots).not.toContain('crystal');
    store.getState().setElementMaterialSlot('e1', 'crystal');
    expect(store.getState().studioState!.elementOverrides['e1']?.materialSlot).toBe('crystal');
    expect(store.getState().usedMaterialSlots).toContain('crystal');

    // Reset back to base slot clears sparse override field
    store.getState().setElementMaterialSlot('e1', 'wall');
    expect(store.getState().studioState!.elementOverrides['e1']).toBeUndefined();

    // Multi-select batch customMaterial override applies to ALL selected elements in ONE undo step
    store.getState().setElementsMaterialOverride(['e1', 'e2'], {
      colorLayer: { enabled: true, color: '#cc4422' },
    });
    expect(store.getState().studioState!.elementOverrides['e1']?.customMaterial?.colorLayer?.color).toBe('#cc4422');
    expect(store.getState().studioState!.elementOverrides['e2']?.customMaterial?.colorLayer?.color).toBe('#cc4422');
    expect(store.getState().studioState!.elementOverrides['e3']).toBeUndefined();

    store.getState().undo();
    expect(store.getState().studioState!.elementOverrides['e1']).toBeUndefined();
    expect(store.getState().studioState!.elementOverrides['e2']).toBeUndefined();

    // Group material slot reassignment updates all members in ONE undo step
    store.getState().setSelectedElement('e1');
    store.getState().toggleSelectElement('e2');
    const gid = store.getState().createGroupFromSelection('Walls')!;
    store.getState().setGroupMaterialSlot(gid, 'gold');
    expect(store.getState().studioState!.elementOverrides['e1']?.materialSlot).toBe('gold');
    expect(store.getState().studioState!.elementOverrides['e2']?.materialSlot).toBe('gold');
    store.getState().undo();
    expect(store.getState().studioState!.elementOverrides['e1']?.materialSlot).toBeUndefined();
    expect(store.getState().studioState!.elementOverrides['e2']?.materialSlot).toBeUndefined();
  });

  it('preserves sibling color overrides when batch-patching roughness/stylized and resetting a single field on a multi-selection (Phase 3 Fix #5)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'multi-patch-test',
      name: 'Multi Patch Test',
      footprint: { width: 6, depth: 6 },
      elements: [
        { id: 'e1', name: 'Wall A', type: 'facade_wall', materialSlot: 'wall', position: [0, 0, 0] },
        { id: 'e2', name: 'Wall B', type: 'facade_wall', materialSlot: 'wall', position: [2, 0, 0] },
        { id: 'e3', name: 'Wall C', type: 'facade_wall', materialSlot: 'wall', position: [4, 0, 0] },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Give e1 and e2 distinct custom colors (e3 has no override yet)
    store.getState().setElementMaterialOverride('e1', {
      colorLayer: { enabled: true, color: '#dd3322' },
    });
    store.getState().setElementMaterialOverride('e2', {
      colorLayer: { enabled: true, color: '#2266dd' },
    });

    // Patch roughness across all 3 elements in ONE undoable step — sibling colors MUST survive!
    store.getState().patchElementsMaterialOverride(['e1', 'e2', 'e3'], {
      colorLayer: { roughness: 0.28 },
    });
    expect(store.getState().studioState!.elementOverrides['e1']?.customMaterial?.colorLayer).toEqual({
      enabled: true,
      color: '#dd3322',
      roughness: 0.28,
    });
    expect(store.getState().studioState!.elementOverrides['e2']?.customMaterial?.colorLayer).toEqual({
      enabled: true,
      color: '#2266dd',
      roughness: 0.28,
    });
    expect(store.getState().studioState!.elementOverrides['e3']?.customMaterial?.colorLayer).toEqual({
      roughness: 0.28,
    });

    // Patch stylized layer across the same multi-selection — colorLayer stays intact on every sibling!
    store.getState().patchElementsMaterialOverride(['e1', 'e2', 'e3'], {
      stylizedLayer: { enabled: true, edgeWear: 0.55 },
    });
    expect(store.getState().studioState!.elementOverrides['e1']?.customMaterial?.colorLayer?.color).toBe('#dd3322');
    expect(store.getState().studioState!.elementOverrides['e2']?.customMaterial?.colorLayer?.color).toBe('#2266dd');
    expect(store.getState().studioState!.elementOverrides['e1']?.customMaterial?.stylizedLayer).toEqual({
      enabled: true,
      edgeWear: 0.55,
    });
    expect(store.getState().studioState!.elementOverrides['e2']?.customMaterial?.stylizedLayer).toEqual({
      enabled: true,
      edgeWear: 0.55,
    });

    // Resetting ONLY colorLayer.roughness across multi-selection keeps each sibling's color & stylizedLayer intact
    store.getState().resetElementsMaterialLayerField(['e1', 'e2', 'e3'], 'colorLayer', 'roughness');
    expect(store.getState().studioState!.elementOverrides['e1']?.customMaterial?.colorLayer).toEqual({
      enabled: true,
      color: '#dd3322',
    });
    expect(store.getState().studioState!.elementOverrides['e2']?.customMaterial?.colorLayer).toEqual({
      enabled: true,
      color: '#2266dd',
    });
    expect(store.getState().studioState!.elementOverrides['e3']?.customMaterial?.colorLayer).toBeUndefined();
    expect(store.getState().studioState!.elementOverrides['e3']?.customMaterial?.stylizedLayer?.edgeWear).toBe(0.55);

    // Undo restores roughness across all 3 in one step
    store.getState().undo();
    expect(store.getState().studioState!.elementOverrides['e1']?.customMaterial?.colorLayer?.roughness).toBe(0.28);
    expect(store.getState().studioState!.elementOverrides['e2']?.customMaterial?.colorLayer?.roughness).toBe(0.28);
    expect(store.getState().studioState!.elementOverrides['e3']?.customMaterial?.colorLayer?.roughness).toBe(0.28);
  });

  it('ungroups a transformed super-group while preserving nested child user groups and exact world coordinates (Phase 3 Fix #6)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'ungroup-super-transform',
      name: 'Ungroup Super Transform',
      footprint: { width: 10, depth: 10 },
      elements: [
        { id: 'wl-1', name: 'Wing Left 1', type: 'facade_wall', groupId: 'wing_l', position: [-2, 0, 1], materialSlot: 'wall' },
        { id: 'wl-2', name: 'Wing Left 2', type: 'prop', groupId: 'wing_l', position: [-1, 0.5, 1.5], materialSlot: 'wood' },
        { id: 'u-1', name: 'User 1', type: 'prop', groupId: 'wing_r', position: [1.5, 0, -1], materialSlot: 'stone' },
        { id: 'u-2', name: 'User 2', type: 'prop', groupId: 'wing_r', position: [2.5, 1, -0.5], materialSlot: 'stone' },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Create child user group containing u-1 and u-2, and give it its own local transform + color
    store.getState().setSelectedElement('u-1');
    store.getState().toggleSelectElement('u-2');
    const childUserGid = store.getState().createGroupFromSelection('Подгруппа двора')!;
    store.getState().applyGroupOverride(childUserGid, {
      positionDelta: [0.5, 0.25, -0.5],
      rotationDelta: [0, 0.35, 0],
    });
    store.getState().setGroupMaterialOverride(childUserGid, {
      colorLayer: { color: '#33aa66' },
    });

    // Give auto-category wing_l a non-identity transform too
    store.getState().applyGroupOverride('cat:grp:wing_l', {
      positionDelta: [0, 1.2, 0],
    });

    // Merge cat:grp:wing_l + childUserGid into a top-level super-group
    store.getState().setSelectedGroup('cat:grp:wing_l');
    store.getState().toggleSelectGroup(childUserGid);
    const superGid = store.getState().createGroupFromSelection('Супер-группа')!;

    // Also add a direct member wl-2 into superGid? Wait: wl-2 is in cat:grp:wing_l.
    // Transform superGid with translation + Y-rotation + uniform scale + material override!
    store.getState().applyGroupOverride(superGid, {
      positionDelta: [1.25, 0.75, -0.8],
      rotationDelta: [0, Math.PI / 5, 0],
      scaleMult: [1.2, 1.2, 1.2],
    });
    store.getState().setGroupMaterialOverride(superGid, {
      stylizedLayer: { enabled: true, edgeWear: 0.4 },
    });

    // Helper to compute exact world TRS of every element in current state
    const snapshotWorldTRS = () => {
      const merged = mergeBlueprintWithStudioState(
        store.getState().blueprint!,
        store.getState().studioState!,
      );
      const out: Record<string, { position: number[]; rotation: number[]; scale: number[] }> = {};
      for (const el of merged.elements) {
        const chain = el.userGroupId
          ? getGroupAncestorChain(el.userGroupId, merged.groups)
          : [];
        const world = composeGroupChainElementTransform(
          {
            position: el.effectivePosition,
            rotation: el.effectiveRotation,
            scale: el.effectiveScale,
          },
          chain,
        );
        out[el.id] = world;
      }
      return out;
    };

    const beforeWorld = snapshotWorldTRS();

    // Ungroup the transformed super-group!
    store.getState().ungroup(superGid);

    const groupsAfter = store.getState().studioState!.groups;
    // Super-group dissolved
    expect(groupsAfter[superGid]).toBeUndefined();
    // Nested child user group PRESERVED (not flattened/deleted!) with members intact
    expect(groupsAfter[childUserGid]).toBeDefined();
    expect(groupsAfter[childUserGid]!.parentGroupId).toBeUndefined();
    expect(groupsAfter[childUserGid]!.memberIds).toEqual(['u-1', 'u-2']);
    // Material inherited from superGid underneath child's own colorLayer
    expect(groupsAfter[childUserGid]!.customMaterial?.colorLayer?.color).toBe('#33aa66');
    expect(groupsAfter[childUserGid]!.customMaterial?.stylizedLayer?.edgeWear).toBe(0.4);
    // Child category group also preserved and reparented to top level
    expect(groupsAfter['cat:grp:wing_l']).toBeDefined();
    expect(groupsAfter['cat:grp:wing_l']!.parentGroupId).toBeUndefined();

    // Verify EVERY element's exact world position, rotation, and scale matches pre-ungroup!
    const afterWorld = snapshotWorldTRS();
    for (const id of ['wl-1', 'wl-2', 'u-1', 'u-2']) {
      for (let axis = 0; axis < 3; axis++) {
        expect(afterWorld[id].position[axis]).toBeCloseTo(beforeWorld[id].position[axis], 3);
        expect(afterWorld[id].rotation[axis]).toBeCloseTo(beforeWorld[id].rotation[axis], 3);
        expect(afterWorld[id].scale[axis]).toBeCloseTo(beforeWorld[id].scale[axis], 3);
      }
    }
  });

  it('does not double-apply fallback category transform when ungrouping a super-group with direct members + child category group (Phase 3 Fix #6)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'ungroup-fallback-cat',
      name: 'Ungroup Fallback Cat',
      footprint: { width: 8, depth: 8 },
      elements: [
        { id: 'a1', name: 'A1', type: 'facade_wall', groupId: 'wing_l', position: [-2, 0, 0] },
        { id: 'a2', name: 'A2', type: 'prop', groupId: 'wing_l', position: [0, 0, 0] },
        { id: 'b1', name: 'B1', type: 'prop', groupId: 'wing_r', position: [2, 0, 0] },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // Give wing_l an initial offset, then create a top-level custom group holding a2 & b1,
    // then manually attach cat:grp:wing_l under that same top-level group so it has BOTH
    // direct member a2 (whose fallback category is cat:grp:wing_l) AND child cat:grp:wing_l!
    store.getState().setSelectedElement('a2');
    store.getState().toggleSelectElement('b1');
    const topGid = store.getState().createGroupFromSelection('Mixed')!;
    store.getState().applyGroupOverride('cat:grp:wing_l', { positionDelta: [0, 1, 0] });
    // Reparent cat:grp:wing_l under topGid via state update, then translate topGid by [3, 2, 0]
    store.setState((s) => ({
      studioState: s.studioState
        ? {
            ...s.studioState,
            groups: {
              ...s.studioState.groups,
              'cat:grp:wing_l': {
                ...s.studioState.groups['cat:grp:wing_l']!,
                parentGroupId: topGid,
              },
            },
          }
        : null,
    }));
    store.getState().applyGroupOverride(topGid, { positionDelta: [3, 2, 0] });

    const getWorldPos = (id: string) => {
      const merged = mergeBlueprintWithStudioState(
        store.getState().blueprint!,
        store.getState().studioState!,
      );
      const el = merged.elements.find((e) => e.id === id)!;
      const chain = el.userGroupId
        ? getGroupAncestorChain(el.userGroupId, merged.groups)
        : [];
      return composeGroupChainElementTransform(
        {
          position: el.effectivePosition,
          rotation: el.effectiveRotation,
          scale: el.effectiveScale,
        },
        chain,
      ).position;
    };

    const beforeA1 = getWorldPos('a1');
    const beforeA2 = getWorldPos('a2');
    const beforeB1 = getWorldPos('b1');

    store.getState().ungroup(topGid);

    const afterA1 = getWorldPos('a1');
    const afterA2 = getWorldPos('a2');
    const afterB1 = getWorldPos('b1');

    for (let axis = 0; axis < 3; axis++) {
      expect(afterA1[axis]).toBeCloseTo(beforeA1[axis], 3);
      expect(afterA2[axis]).toBeCloseTo(beforeA2[axis], 3);
      expect(afterB1[axis]).toBeCloseTo(beforeB1[axis], 3);
    }
  });

  it('clears hoveredElementId in deleteElement, deleteGroup, and deleteSelection when a hovered element is removed (Phase 3 Fix #1)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'hover-delete-clear',
      name: 'Hover Delete Clear',
      footprint: { width: 6, depth: 6 },
      elements: [
        { id: 'e1', name: 'E1', type: 'facade_wall', position: [0, 0, 0] },
        { id: 'e2', name: 'E2', type: 'prop', position: [1, 0, 0] },
        { id: 'e3', name: 'E3', type: 'prop', position: [2, 0, 0] },
        { id: 'e4', name: 'E4', type: 'prop', position: [3, 0, 0] },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    // 1. deleteElement clears hoveredElementId when it matches
    store.getState().setHoveredElement('e1');
    store.getState().deleteElement('e1');
    expect(store.getState().hoveredElementId).toBeNull();

    // 2. deleteGroup clears hoveredElementId when a member is hovered
    store.getState().setSelectedElement('e2');
    store.getState().toggleSelectElement('e3');
    const gid = store.getState().createGroupFromSelection('G')!;
    store.getState().setHoveredElement('e2');
    store.getState().deleteGroup(gid);
    expect(store.getState().hoveredElementId).toBeNull();

    // 3. deleteSelection clears hoveredElementId on multi-element delete
    store.getState().undo(); // restore e2, e3
    store.getState().setSelectedElement('e2');
    store.getState().toggleSelectElement('e4');
    store.getState().setHoveredElement('e4');
    store.getState().deleteSelection();
    expect(store.getState().hoveredElementId).toBeNull();
  });

  it('prevents stale uncached loadBuilding fetches from clobbering rapid A -> B -> A switches (R4 race fix)', async () => {
    const bpA = BuildingBlueprintSchema.parse({
      slug: 'alpha-a',
      name: 'Alpha A',
      footprint: { width: 4, depth: 4 },
      elements: [{ id: 'a1', name: 'A1', type: 'facade_wall', position: [0, 0, 0] }],
    });
    const bpB = BuildingBlueprintSchema.parse({
      slug: 'beta-b',
      name: 'Beta B',
      footprint: { width: 6, depth: 6 },
      elements: [{ id: 'b1', name: 'B1', type: 'facade_wall', position: [0, 0, 0] }],
    });
    const bpC = BuildingBlueprintSchema.parse({
      slug: 'gamma-c',
      name: 'Gamma C',
      footprint: { width: 5, depth: 5 },
      elements: [{ id: 'c1', name: 'C1', type: 'facade_wall', position: [0, 0, 0] }],
    });

    const origFetch = globalThis.fetch;
    const origWebSocket = globalThis.WebSocket;
    const origWindow = (globalThis as Record<string, unknown>).window;

    const sentWsMessages: Array<Record<string, unknown>> = [];
    const fetchedUrls: string[] = [];

    class MockWebSocket {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send(raw: string) {
        try {
          sentWsMessages.push(JSON.parse(raw) as Record<string, unknown>);
        } catch {
          // ignore
        }
      }
      close() {}
      constructor(_url: string) {
        queueMicrotask(() => this.onopen?.());
      }
    }

    interface DeferredFetch {
      signal?: AbortSignal | null;
      resolve: (res: Response) => void;
      reject: (err: unknown) => void;
    }
    const pendingBetaFetches: DeferredFetch[] = [];
    const pendingGammaFetches: DeferredFetch[] = [];

    (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = MockWebSocket;
    (globalThis as Record<string, unknown>).window = {
      location: { protocol: 'http:', host: '127.0.0.1:4174' },
      localStorage: { getItem: () => null, setItem: () => {} },
    };
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url === '/api/bootstrap') {
        return new Response(
          JSON.stringify({
            status: { ok: true, connectedClients: 1, activeSlug: 'alpha-a', bridgeUrl: '', mcpCommand: '' },
            buildings: [
              { slug: 'alpha-a', name: bpA.name, footprint: bpA.footprint, elementCount: 1 },
              { slug: 'beta-b', name: bpB.name, footprint: bpB.footprint, elementCount: 1 },
              { slug: 'gamma-c', name: bpC.name, footprint: bpC.footprint, elementCount: 1 },
            ],
            activeBuilding: { blueprint: bpA, studioState: null, textures: [], assets: [], referenceUrl: null },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/buildings/alpha-a') {
        return new Response(
          JSON.stringify({ blueprint: bpA, studioState: null, textures: [], assets: [], referenceUrl: null }),
          { status: 200 },
        );
      }
      if (url === '/api/buildings/beta-b') {
        return new Promise<Response>((resolve, reject) => {
          pendingBetaFetches.push({ signal: init?.signal, resolve, reject });
        });
      }
      if (url === '/api/buildings/gamma-c') {
        return new Promise<Response>((resolve, reject) => {
          pendingGammaFetches.push({ signal: init?.signal, resolve, reject });
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const store = createStudioStore();
    try {
      await store.getState().initBridge();
      // Wait for MockWebSocket onopen microtask so sendWs is live
      await Promise.resolve();
      expect(store.getState().activeSlug).toBe('alpha-a');
      expect(store.getState().blueprint?.slug).toBe('alpha-a');

      sentWsMessages.length = 0;
      fetchedUrls.length = 0;

      // 1. Start uncached B load (hangs on deferred fetch)
      const loadBPromise = store.getState().loadBuilding('beta-b');
      expect(pendingBetaFetches).toHaveLength(1);
      expect(pendingBetaFetches[0].signal?.aborted).toBe(false);
      expect(store.getState().isLoading).toBe(true);

      // 2. Rapidly switch back to cached A before B resolves
      const okA = await store.getState().loadBuilding('alpha-a');
      expect(okA).toBe(true);
      expect(fetchedUrls).not.toContain('/api/buildings/alpha-a');
      expect(pendingBetaFetches[0].signal?.aborted).toBe(true);
      expect(store.getState().activeSlug).toBe('alpha-a');
      expect(store.getState().blueprint?.slug).toBe('alpha-a');
      expect(store.getState().isLoading).toBe(false);
      expect(store.getState().errorMessage).toBeNull();

      // 3. Stale B fetch finally resolves with valid 200 payload — must NOT clobber A
      pendingBetaFetches[0].resolve(
        new Response(
          JSON.stringify({ blueprint: bpB, studioState: null, textures: [], assets: [], referenceUrl: null }),
          { status: 200 },
        ),
      );
      const okB = await loadBPromise;
      expect(okB).toBe(false);
      expect(store.getState().activeSlug).toBe('alpha-a');
      expect(store.getState().blueprint?.slug).toBe('alpha-a');
      expect(store.getState().isLoading).toBe(false);
      expect(store.getState().errorMessage).toBeNull();
      expect(store.getState().toasts.filter((t) => t.kind === 'error')).toHaveLength(0);
      expect(
        sentWsMessages.filter((m) => m.type === 'active_building').map((m) => m.slug),
      ).toEqual(['alpha-a']);

      // 4. Rapid A -> B -> A where delayed B rejects with AbortError after abort
      sentWsMessages.length = 0;
      const loadBAbortPromise = store.getState().loadBuilding('beta-b');
      expect(pendingBetaFetches).toHaveLength(2);
      const okA2 = await store.getState().loadBuilding('alpha-a');
      expect(okA2).toBe(true);
      expect(pendingBetaFetches[1].signal?.aborted).toBe(true);

      const abortErr = Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
      pendingBetaFetches[1].reject(abortErr);
      const okB2 = await loadBAbortPromise;
      expect(okB2).toBe(false);
      expect(store.getState().activeSlug).toBe('alpha-a');
      expect(store.getState().blueprint?.slug).toBe('alpha-a');
      expect(store.getState().isLoading).toBe(false);
      expect(store.getState().errorMessage).toBeNull();
      expect(store.getState().toasts.filter((t) => t.kind === 'error')).toHaveLength(0);
      expect(
        sentWsMessages.filter((m) => m.type === 'active_building').map((m) => m.slug),
      ).toEqual(['alpha-a']);

      // 5. Superseded fetch rejecting with a non-AbortError also returns false quietly without error toast
      sentWsMessages.length = 0;
      const loadCPromise = store.getState().loadBuilding('gamma-c');
      expect(pendingGammaFetches).toHaveLength(1);
      await store.getState().loadBuilding('alpha-a');
      pendingGammaFetches[0].reject(new Error('Network failure after switch'));
      const okC = await loadCPromise;
      expect(okC).toBe(false);
      expect(store.getState().activeSlug).toBe('alpha-a');
      expect(store.getState().blueprint?.slug).toBe('alpha-a');
      expect(store.getState().isLoading).toBe(false);
      expect(store.getState().errorMessage).toBeNull();
      expect(store.getState().toasts.filter((t) => t.kind === 'error')).toHaveLength(0);
      expect(
        sentWsMessages.filter((m) => m.type === 'active_building').map((m) => m.slug),
      ).toEqual(['alpha-a']);
    } finally {
      store.getState().disposeBridge();
      globalThis.fetch = origFetch;
      (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket = origWebSocket;
      (globalThis as Record<string, unknown>).window = origWindow;
    }
  });
});
