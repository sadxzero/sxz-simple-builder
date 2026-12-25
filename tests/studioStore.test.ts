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
});
