import { describe, it, expect } from 'vitest';
import {
  CameraPresetSchema,
  BuildingBlueprintSchema,
  BlueprintElementSchema,
  StudioStateSchema,
  ExportOptionsSchema,
  CustomTextureConfigSchema,
  DEFAULT_LIGHTING,
  DEFAULT_STUDIO_STATE,
  GENERATOR_TYPES,
  MATERIAL_SLOT_NAMES,
  createDefaultStudioState,
} from '../src/types/blueprint';

describe('Blueprint & StudioState schemas', () => {
  it('validates a multi-element stylized building blueprint with defaults', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'test-cottage',
      name: 'Test Cottage',
      footprint: { width: 4, depth: 3 },
      palette: { wall: '#f3e6cf', roof: '#2c72c4', stone: '#cfc0aa' },
      elements: [
        {
          id: 'base-1',
          name: 'Stone Plinth',
          type: 'masonry_base',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 4, depth: 3, height: 0.45, grassInset: true },
        },
        {
          id: 'wall-1',
          name: 'Main Facade',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0.45, 0],
          params: {
            width: 3.2,
            height: 2.2,
            depth: 2.0,
            openings: {
              front: [{ rowY: 0.65, count: 3, width: 0.36, height: 0.56, style: 'arched' }],
            },
          },
        },
      ],
    });
    expect(bp.defaultDetailLevel).toBe(100);
    expect(bp.elements[0].minDetail).toBe(0);
    expect(bp.elements[0].scale).toEqual([1, 1, 1]);
    expect(bp.elements[0].rotation).toEqual([0, 0, 0]);
  });

  it('rejects non-integer or non-positive grid footprints and invalid slugs', () => {
    expect(() =>
      BuildingBlueprintSchema.parse({
        slug: 'Bad Slug!',
        name: 'Bad',
        footprint: { width: 2.5, depth: 0 },
        elements: [],
      }),
    ).toThrow();
  });

  it('creates default studio state inheriting blueprint defaultDetailLevel and lighting', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'demo',
      name: 'Demo',
      footprint: { width: 3, depth: 3 },
      defaultDetailLevel: 80,
      elements: [],
    });
    const state = StudioStateSchema.parse(createDefaultStudioState(bp));
    expect(state.detailLevel).toBe(80);
    expect(state.lighting.shadowTint).toBe(DEFAULT_LIGHTING.shadowTint);
    expect(state.elementOverrides).toEqual({});
    expect(DEFAULT_STUDIO_STATE.detailLevel).toBe(100);
  });

  it('supports all 38 generator types and assigns category default minDetail values', () => {
    expect(GENERATOR_TYPES).toHaveLength(38);
    expect(MATERIAL_SLOT_NAMES).toEqual([
      'wall',
      'roof',
      'trim',
      'stone',
      'wood',
      'glass',
      'crystal',
      'gold',
      'foliage',
      'grass',
      'accent',
    ]);

    const samples = [
      { id: 'e1', name: 'Base', type: 'masonry_base', category: 'structure', params: { width: 4, depth: 3, height: 0.45 } },
      { id: 'e2', name: 'Stairs', type: 'stone_stairs', category: 'structure', params: { width: 1.1, height: 0.45, depth: 0.7, steps: 4 } },
      { id: 'e3', name: 'Wall', type: 'facade_wall', category: 'structure', params: { width: 3, height: 2, depth: 2 } },
      { id: 'e4', name: 'Roof', type: 'pitched_roof', category: 'structure', params: { width: 3.2, depth: 2.0, height: 1.4, steppedGable: true } },
      { id: 'e5', name: 'Hip Roof', type: 'hip_roof', category: 'structure', params: { width: 2.6, depth: 2.0, height: 1.1 } },
      { id: 'e6', name: 'Dormer', type: 'dormer', category: 'trim', params: { width: 0.55, height: 0.65, depth: 0.55 } },
      { id: 'e7', name: 'Tower', type: 'round_tower', category: 'structure', params: { radius: 0.55, height: 2.6, spireHeight: 1.35 } },
      { id: 'e8', name: 'Bartizan', type: 'bartizan', category: 'trim', params: { radius: 0.24, height: 0.85, spireHeight: 0.65 } },
      { id: 'e9', name: 'Gate', type: 'gatehouse', category: 'structure', params: { width: 1.3, height: 1.7, depth: 0.8 } },
      { id: 'e10', name: 'Oriel', type: 'oriel_bay', category: 'trim', params: { width: 0.7, height: 0.75, depth: 0.42 } },
      { id: 'e11', name: 'Balcony', type: 'balcony', category: 'trim', params: { width: 1.2, depth: 0.45 } },
      { id: 'e12', name: 'Buttress', type: 'buttress', category: 'support', params: { width: 0.25, height: 1.2, depth: 0.35 } },
      { id: 'e13', name: 'Vault', type: 'glass_vault', category: 'structure', params: { width: 2.4, height: 1.6, depth: 1.8, ribs: 5 } },
      { id: 'e14', name: 'Dome', type: 'dome', category: 'structure', params: { radius: 0.9, height: 0.95 } },
      { id: 'e14b', name: 'Rock Island', type: 'floating_rock_island', category: 'structure', params: { radius: 2.2, height: 1.25 } },
      { id: 'e14c', name: 'Curved Arcade', type: 'curved_arcade_ring', category: 'structure', params: { radius: 1.9, height: 0.48, archCount: 16 } },
      { id: 'e14d', name: 'Ornate Crown', type: 'ornate_crown', category: 'trim', params: { style: 'faceted_crystal', radius: 0.35, height: 0.6 } },
      { id: 'e15', name: 'Tree', type: 'stylized_tree', category: 'foliage', params: { height: 1.5, canopyColor: '#e64539' } },
      { id: 'e16', name: 'Bush', type: 'stylized_bush', category: 'foliage', params: { radius: 0.35 } },
      { id: 'e17', name: 'Flowers', type: 'flower_bed', category: 'foliage', params: { width: 0.9, depth: 0.45 } },
      { id: 'e18', name: 'Prop', type: 'prop', category: 'prop', params: { variant: 'finial_cross', scale: 1 } },
      { id: 'e19', name: 'Extrude', type: 'custom_extrude', category: 'trim', params: { points: [[0, 0], [1, 0], [0.5, 1]], depth: 0.4 } },
      { id: 'e20', name: 'Lathe', type: 'custom_lathe', category: 'trim', params: { profile: [[0.1, 0], [0.3, 0.5], [0.05, 1]] } },
      { id: 'e21', name: 'GLB', type: 'glb_mesh', category: 'prop', params: { url: '/api/buildings/demo/textures/statue.glb' } },
      { id: 'e22', name: 'Lightning VFX', type: 'energy_vfx', category: 'trim', params: { style: 'lightning_ring', radius: 0.9, height: 0.7 } },
      { id: 'e23', name: 'Curved Horn', type: 'tapered_curve', category: 'trim', params: { points: [[0, 0, 0], [0.2, 0.6, 0], [0, 1.2, 0]], radiusStart: 0.2, radiusEnd: 0.01 } },
      { id: 'e24', name: 'Pond Water', type: 'water_surface', category: 'prop', params: { shape: 'pond', width: 1.8, depth: 1.4 } },
      { id: 'e25', name: 'Hewn Timber', type: 'organic_timber', category: 'structure', params: { variant: 'truss', width: 2.6, height: 1.3 } },
      { id: 'e26', name: 'Layered Rock', type: 'layered_rock', category: 'prop', params: { variant: 'cluster', width: 2.0, depth: 1.6, height: 1.1 } },
      { id: 'e27', name: 'Lantern Glow', type: 'light_glow', category: 'prop', params: { style: 'lantern_halo', radius: 0.45 } },
      { id: 'e28', name: 'Fireflies', type: 'particle_vfx', category: 'prop', params: { style: 'fireflies', count: 28 } },
      { id: 'e29', name: 'Chamfer Block', type: 'chamfer_block', category: 'structure', params: { width: 1.0, height: 0.6, depth: 0.8 } },
      { id: 'e30', name: 'Profile Sweep', type: 'profile_sweep', category: 'trim', params: { points: [[0, 0, 0], [1, 0.4, 0], [2, 0, 0]] } },
      { id: 'e31', name: 'Arch Detail', type: 'arch_detail', category: 'trim', params: { variant: 'corbel' } },
      { id: 'e32', name: 'Polygon Mesh', type: 'polygon_mesh', category: 'structure', params: { vertices: [[0, 0, 0], [1, 0, 0], [0.5, 1, 0]], faces: [[0, 1, 2]] } },
      { id: 'e33', name: 'Loft Mesh', type: 'loft_mesh', category: 'structure', params: { sections: [{ y: 0, points: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] }, { y: 1, points: [[-0.3, -0.3], [0.3, -0.3], [0.3, 0.3], [-0.3, 0.3]] }] } },
      { id: 'e34', name: 'Foliage Scatter', type: 'foliage_scatter', category: 'foliage', params: { seed: 42, density: 1.0 } },
      { id: 'e35', name: 'Ivy Scatter', type: 'ivy_scatter', category: 'foliage', params: { seed: 108, targetZones: ['walls'] } },
    ];

    const parsed = samples.map((s) => BlueprintElementSchema.parse(s));
    expect(parsed.map((p) => p.type)).toEqual([...GENERATOR_TYPES]);

    // Check category-based minDetail defaults
    expect(parsed.find((p) => p.id === 'e1')?.minDetail).toBe(0); // structure
    expect(parsed.find((p) => p.id === 'e6')?.minDetail).toBe(55); // trim
    expect(parsed.find((p) => p.id === 'e12')?.minDetail).toBe(45); // support
    expect(parsed.find((p) => p.id === 'e15')?.minDetail).toBe(25); // foliage
    expect(parsed.find((p) => p.id === 'e18')?.minDetail).toBe(65); // prop
  });

  it('validates custom texture PBR config and 1:1 export options strictly', () => {
    const tex = CustomTextureConfigSchema.parse({
      url: '/api/buildings/demo/textures/brick.png',
    });
    expect(tex.repeat).toEqual([1, 1]);
    expect(tex.offset).toEqual([0, 0]);
    expect(tex.normalStrength).toBeGreaterThan(0);
    expect(tex.roughnessLevel).toBeGreaterThanOrEqual(0.7);

    const exp = ExportOptionsSchema.parse({});
    expect(exp.resolution).toBe(1024);
    expect(exp.includeGroundShadow).toBe(true);
    expect(exp.framing).toBe('autofit');
    expect(exp.marginRatio).toBeCloseTo(0.08, 4);
    expect(exp.enforceLockedAngle).toBe(true);

    expect(() => ExportOptionsSchema.parse({ resolution: 777 })).toThrow();
  });

  it('validates CameraPreset, buildingRotationY, referenceImage, and ExportOptions.cameraPreset', () => {
    expect(CameraPresetSchema.parse('trimetric_25_50')).toBe('trimetric_25_50');
    expect(CameraPresetSchema.parse('isometric')).toBe('isometric');
    expect(() => CameraPresetSchema.parse('perspective')).toThrow();

    const bp = BuildingBlueprintSchema.parse({
      slug: 'ref-castle',
      name: 'Ref Castle',
      footprint: { width: 4, depth: 4 },
      referenceImage: '/api/buildings/ref-castle/reference',
      elements: [],
    });
    expect(bp.referenceImage).toBe('/api/buildings/ref-castle/reference');

    const state = createDefaultStudioState(bp);
    expect(state.camera.preset).toBe('trimetric_25_50');
    expect(state.buildingRotationY).toBe(0);

    const parsedState = StudioStateSchema.parse({
      buildingRotationY: 90,
      referenceImage: null,
      camera: { preset: 'isometric', locked: true },
    });
    expect(parsedState.buildingRotationY).toBe(90);
    expect(parsedState.referenceImage).toBeNull();
    expect(parsedState.camera.preset).toBe('isometric');

    const isoExport = ExportOptionsSchema.parse({ cameraPreset: 'isometric' });
    expect(isoExport.cameraPreset).toBe('isometric');
  });
});
