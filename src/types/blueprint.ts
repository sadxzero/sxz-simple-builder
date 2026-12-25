import { z } from 'zod';

// ============================================================================
// Primitive Vectors, Categories, Material Slots & Generator Enum
// ============================================================================

export const Vec2Schema = z.tuple([z.number().finite(), z.number().finite()]);
export type Vec2 = z.infer<typeof Vec2Schema>;

export const Vec3Schema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);
export type Vec3 = z.infer<typeof Vec3Schema>;

export const ELEMENT_CATEGORIES = [
  'structure',
  'opening',
  'trim',
  'support',
  'foliage',
  'prop',
] as const;

export const ElementCategorySchema = z.enum(ELEMENT_CATEGORIES);
export type ElementCategory = z.infer<typeof ElementCategorySchema>;

export const CATEGORY_DEFAULT_MIN_DETAIL: Record<ElementCategory, number> = {
  structure: 0,
  opening: 0,
  foliage: 25,
  support: 45,
  trim: 55,
  prop: 65,
};

export const MATERIAL_SLOT_NAMES = [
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
] as const;

export const MaterialSlotNameSchema = z.enum(MATERIAL_SLOT_NAMES);
export type MaterialSlotName = z.infer<typeof MaterialSlotNameSchema>;

export const DEFAULT_PALETTE: Record<MaterialSlotName, string> = {
  wall: '#f3e6cf',
  roof: '#2c72c4',
  trim: '#efe1c8',
  stone: '#cfc0aa',
  wood: '#8f5a38',
  glass: '#f6b84c',
  crystal: '#f464e8',
  gold: '#f5b82e',
  foliage: '#e64539',
  grass: '#8ac926',
  accent: '#d9534f',
};

export const GENERATOR_TYPES = [
  'masonry_base',
  'stone_stairs',
  'facade_wall',
  'pitched_roof',
  'hip_roof',
  'dormer',
  'round_tower',
  'bartizan',
  'gatehouse',
  'oriel_bay',
  'balcony',
  'buttress',
  'glass_vault',
  'dome',
  'floating_rock_island',
  'curved_arcade_ring',
  'ornate_crown',
  'stylized_tree',
  'stylized_bush',
  'flower_bed',
  'prop',
  'custom_extrude',
  'custom_lathe',
  'glb_mesh',
  'energy_vfx',
  'tapered_curve',
  'water_surface',
  'organic_timber',
  'layered_rock',
] as const;

export const GeneratorTypeSchema = z.enum(GENERATOR_TYPES);
export type GeneratorType = z.infer<typeof GeneratorTypeSchema>;

export const SlugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens');

// ============================================================================
// Openings (Windows & Doors)
// ============================================================================

export const WindowStyleSchema = z.enum(['arched', 'pointed', 'rect']);
export type WindowStyle = z.infer<typeof WindowStyleSchema>;

export const WindowDetailVariantSchema = z.object({
  minDetail: z.number().min(0).max(100),
  count: z.number().int().min(0),
  widthScale: z.number().positive().default(1),
  heightScale: z.number().positive().default(1),
  mullions: z.boolean().optional(),
});
export type WindowDetailVariant = z.infer<typeof WindowDetailVariantSchema>;

export const WindowSpecSchema = z.object({
  rowY: z.number(),
  count: z.number().int().min(1).default(1),
  width: z.number().positive().default(0.36),
  height: z.number().positive().default(0.56),
  style: WindowStyleSchema.default('arched'),
  mullions: z.boolean().default(true),
  hasSill: z.boolean().default(true),
  frameDepth: z.number().positive().default(0.08),
  secondary: z.boolean().default(false),
  spacing: z.number().positive().optional(),
  offsetX: z.number().default(0),
  glowing: z.boolean().default(true),
  glassColor: z.string().optional(),
  frameMaterial: MaterialSlotNameSchema.default('trim'),
  detailVariants: z.array(WindowDetailVariantSchema).optional(),
});
export type WindowSpec = z.infer<typeof WindowSpecSchema>;
export type WindowSpecInput = z.input<typeof WindowSpecSchema>;

export const DoorSpecSchema = z.object({
  offsetX: z.number().default(0),
  width: z.number().positive().default(0.55),
  height: z.number().positive().default(0.95),
  style: WindowStyleSchema.default('arched'),
  doubleDoor: z.boolean().default(true),
  hasKeystone: z.boolean().default(true),
  frameDepth: z.number().positive().default(0.1),
  material: MaterialSlotNameSchema.default('wood'),
  frameMaterial: MaterialSlotNameSchema.default('stone'),
  secondary: z.boolean().default(false),
});
export type DoorSpec = z.infer<typeof DoorSpecSchema>;
export type DoorSpecInput = z.input<typeof DoorSpecSchema>;

// ============================================================================
// 21 Parametric Generator Parameter Schemas
// ============================================================================

export const GrassPadSchema = z.object({
  x: z.number(),
  z: z.number(),
  width: z.number().positive(),
  depth: z.number().positive(),
  height: z.number().positive().default(0.07),
});
export type GrassPad = z.infer<typeof GrassPadSchema>;

export const MasonryBaseParamsSchema = z.object({
  width: z.number().positive().default(4),
  depth: z.number().positive().default(4),
  height: z.number().positive().default(0.45),
  grassInset: z.boolean().default(false),
  grassMargin: z.number().min(0).default(0.18),
  grassHeight: z.number().min(0).default(0.06),
  grassPads: z.array(GrassPadSchema).optional(),
  grassTufts: z.boolean().optional(),
  grassTuftDensity: z.number().min(0.2).max(2.5).optional(),
  blockSize: z.number().positive().default(0.38),
  courses: z.number().int().min(1).max(12).optional(),
  coping: z.boolean().default(true),
  colorVariation: z.number().min(0).max(0.5).default(0.08),
  mortarColor: z.string().optional(),
  seed: z.number().int().default(1),
});
export type MasonryBaseParams = z.infer<typeof MasonryBaseParamsSchema>;

export const StoneStairsParamsSchema = z.object({
  width: z.number().positive().default(1.0),
  height: z.number().positive().default(0.45),
  depth: z.number().positive().default(0.7),
  steps: z.number().int().min(2).max(24).default(4),
  cheekWalls: z.boolean().default(true),
  cheekWidth: z.number().positive().default(0.12),
  topLandingDepth: z.number().min(0).default(0.18),
});
export type StoneStairsParams = z.infer<typeof StoneStairsParamsSchema>;

export const WallOpeningsMapSchema = z.object({
  front: z.array(WindowSpecSchema).optional(),
  right: z.array(WindowSpecSchema).optional(),
  back: z.array(WindowSpecSchema).optional(),
  left: z.array(WindowSpecSchema).optional(),
});
export type WallOpeningsMap = z.infer<typeof WallOpeningsMapSchema>;

export const WallDoorsMapSchema = z.object({
  front: z.array(DoorSpecSchema).optional(),
  right: z.array(DoorSpecSchema).optional(),
  back: z.array(DoorSpecSchema).optional(),
  left: z.array(DoorSpecSchema).optional(),
});
export type WallDoorsMap = z.infer<typeof WallDoorsMapSchema>;

export const FacadeWallParamsSchema = z.object({
  width: z.number().positive().default(2.4),
  height: z.number().positive().default(2.0),
  depth: z.number().positive().default(1.8),
  wallThickness: z.number().positive().default(0.22),
  openings: WallOpeningsMapSchema.optional(),
  doors: WallDoorsMapSchema.optional(),
  quoins: z.boolean().default(true),
  plinthHeight: z.number().min(0).default(0.14),
  cornice: z.boolean().default(true),
  corniceHeight: z.number().min(0).default(0.12),
  stringCourseY: z.array(z.number()).optional(),
  bevelSize: z.number().min(0).default(0.035),
});
export type FacadeWallParams = z.infer<typeof FacadeWallParamsSchema>;

export const PitchedRoofParamsSchema = z.object({
  width: z.number().positive().default(3.0),
  depth: z.number().positive().default(2.0),
  height: z.number().positive().default(1.3),
  overhang: z.number().min(0).default(0.16),
  ridgeAxis: z.enum(['x', 'z']).default('x'),
  steppedGable: z.boolean().default(false),
  gableSteps: z.number().int().min(3).max(11).default(5),
  shingles: z.boolean().default(true),
  shingleRows: z.number().int().min(2).max(16).default(6),
  ridgeCap: z.boolean().default(true),
  endFinials: z.boolean().default(false),
  gableMaterial: MaterialSlotNameSchema.default('wall'),
});
export type PitchedRoofParams = z.infer<typeof PitchedRoofParamsSchema>;

export const HipRoofParamsSchema = z.object({
  width: z.number().positive().default(2.6),
  depth: z.number().positive().default(2.0),
  height: z.number().positive().default(1.1),
  overhang: z.number().min(0).default(0.16),
  ridgeLength: z.number().min(0).optional(),
  shingles: z.boolean().default(true),
  shingleRows: z.number().int().min(2).max(16).default(5),
  ridgeCap: z.boolean().default(true),
  endFinials: z.boolean().default(false),
});
export type HipRoofParams = z.infer<typeof HipRoofParamsSchema>;

export const DormerParamsSchema = z.object({
  width: z.number().positive().default(0.55),
  height: z.number().positive().default(0.65),
  depth: z.number().positive().default(0.55),
  roofPitch: z.number().positive().default(0.35),
  windowStyle: WindowStyleSchema.default('arched'),
  finial: z.boolean().default(false),
  glowing: z.boolean().default(true),
});
export type DormerParams = z.infer<typeof DormerParamsSchema>;

export const TowerWindowRowSchema = z.object({
  rowY: z.number(),
  count: z.number().int().min(1).default(4),
  width: z.number().positive().default(0.2),
  height: z.number().positive().default(0.4),
  style: WindowStyleSchema.default('arched'),
  glowing: z.boolean().default(true),
  secondary: z.boolean().default(false),
});
export type TowerWindowRow = z.infer<typeof TowerWindowRowSchema>;

export const RoundTowerParamsSchema = z.object({
  radius: z.number().positive().default(0.55),
  height: z.number().positive().default(2.6),
  topRadius: z.number().positive().optional(),
  spireHeight: z.number().min(0).default(1.2),
  spireOverhang: z.number().min(0).default(0.1),
  crenellations: z.boolean().default(true),
  merlonCount: z.number().int().min(4).max(24).default(10),
  corbelRing: z.boolean().default(true),
  galleryRing: z.boolean().default(false),
  galleryRadiusMult: z.number().positive().default(1.16),
  finial: z.boolean().default(true),
  windowRows: z.array(TowerWindowRowSchema).optional(),
  shingleTiers: z.number().int().min(2).max(12).default(5),
  basePlinthHeight: z.number().min(0).default(0.22),
  radialSegments: z.number().int().min(12).max(64).default(28),
});
export type RoundTowerParams = z.infer<typeof RoundTowerParamsSchema>;

export const BartizanParamsSchema = z.object({
  radius: z.number().positive().default(0.24),
  height: z.number().positive().default(0.85),
  spireHeight: z.number().min(0).default(0.65),
  corbelHeight: z.number().positive().default(0.32),
  windowCount: z.number().int().min(0).max(8).default(3),
  finial: z.boolean().default(true),
});
export type BartizanParams = z.infer<typeof BartizanParamsSchema>;

export const GatehouseParamsSchema = z.object({
  width: z.number().positive().default(1.3),
  height: z.number().positive().default(1.7),
  depth: z.number().positive().default(0.8),
  archWidth: z.number().positive().optional(),
  archHeight: z.number().positive().optional(),
  topStyle: z.enum(['stepped_gable', 'crenellated', 'pitched']).default('stepped_gable'),
  hasDoor: z.boolean().default(true),
  doorRecess: z.number().positive().default(0.22),
  hasKeystone: z.boolean().default(true),
  upperWindow: z.boolean().default(true),
});
export type GatehouseParams = z.infer<typeof GatehouseParamsSchema>;

export const OrielBayParamsSchema = z.object({
  width: z.number().positive().default(0.7),
  height: z.number().positive().default(0.75),
  depth: z.number().positive().default(0.42),
  roofHeight: z.number().min(0).default(0.36),
  corbels: z.boolean().default(true),
  windowCount: z.number().int().min(1).max(5).default(3),
  windowStyle: WindowStyleSchema.default('arched'),
  finial: z.boolean().default(false),
});
export type OrielBayParams = z.infer<typeof OrielBayParamsSchema>;

export const BalconyParamsSchema = z.object({
  width: z.number().positive().default(1.2),
  depth: z.number().positive().default(0.45),
  railingHeight: z.number().positive().default(0.32),
  pillars: z.number().int().min(0).max(12).default(4),
  arched: z.boolean().default(true),
  corbels: z.boolean().default(true),
  canopyHeight: z.number().min(0).default(0),
});
export type BalconyParams = z.infer<typeof BalconyParamsSchema>;

export const ButtressParamsSchema = z.object({
  width: z.number().positive().default(0.25),
  height: z.number().positive().default(1.3),
  depth: z.number().positive().default(0.35),
  tiers: z.number().int().min(1).max(4).default(2),
  style: z.enum(['sloped', 'stepped', 'corbel']).default('sloped'),
});
export type ButtressParams = z.infer<typeof ButtressParamsSchema>;

export const GlassVaultParamsSchema = z.object({
  width: z.number().positive().default(2.4),
  height: z.number().positive().default(1.6),
  depth: z.number().positive().default(1.8),
  ribs: z.number().int().min(2).max(16).default(5),
  baseWallHeight: z.number().min(0).default(0.35),
  ribMaterial: MaterialSlotNameSchema.default('trim'),
});
export type GlassVaultParams = z.infer<typeof GlassVaultParamsSchema>;

export const DomeParamsSchema = z.object({
  radius: z.number().positive().default(0.9),
  height: z.number().positive().default(0.95),
  drumHeight: z.number().min(0).default(0.3),
  ribs: z.number().int().min(0).max(24).default(8),
  lantern: z.boolean().default(true),
  finial: z.boolean().default(true),
  segments: z.number().int().min(12).max(48).default(24),
});
export type DomeParams = z.infer<typeof DomeParamsSchema>;

export const FloatingRockIslandParamsSchema = z.object({
  radius: z.number().positive().default(2.3),
  height: z.number().positive().default(1.25),
  rimOverhang: z.number().min(0).max(0.45).default(0.16),
  radialSegments: z.number().int().min(10).max(32).default(18),
  verticalRings: z.number().int().min(4).max(14).default(7),
  cragCount: z.number().int().min(0).max(16).default(9),
  fractureDepth: z.number().min(0).max(0.6).default(0.28),
  rockColor: z.string().optional(),
  creviceColor: z.string().optional(),
  grassCap: z.boolean().default(true),
  grassInset: z.number().min(0).max(0.6).default(0.14),
  grassHeight: z.number().positive().default(0.14),
  grassColor: z.string().optional(),
  grassTufts: z.boolean().default(true),
  grassTuftDensity: z.number().min(0.2).max(2.5).default(1.0),
  seed: z.number().int().default(1),
});
export type FloatingRockIslandParams = z.infer<typeof FloatingRockIslandParamsSchema>;

export const CurvedArcadeRingParamsSchema = z.object({
  radius: z.number().positive().default(2.0),
  height: z.number().positive().default(0.48),
  thickness: z.number().positive().default(0.20),
  archCount: z.number().int().min(3).max(40).default(18),
  arcStart: z.number().finite().default(0),
  arcAngle: z.number().positive().max(Math.PI * 2 + 0.001).default(Math.PI * 2),
  archStyle: WindowStyleSchema.default('arched'),
  archWidthRatio: z.number().min(0.25).max(0.82).default(0.56),
  archHeightRatio: z.number().min(0.35).max(0.88).default(0.66),
  recessDepth: z.number().positive().default(0.11),
  openThrough: z.boolean().default(false),
  backingColor: z.string().optional(),
  glowingBacking: z.boolean().default(false),
  backingSlot: MaterialSlotNameSchema.optional(),
  archTrimSlot: MaterialSlotNameSchema.optional(),
  archTrimColor: z.string().optional(),
  pilasters: z.boolean().default(true),
  plinthHeight: z.number().min(0).default(0.065),
  corniceHeight: z.number().min(0).default(0.06),
  crenellations: z.boolean().default(false),
  merlonHeight: z.number().positive().default(0.14),
  merlonCount: z.number().int().min(4).max(40).optional(),
});
export type CurvedArcadeRingParams = z.infer<typeof CurvedArcadeRingParamsSchema>;

export const ORNATE_CROWN_STYLES = [
  'gothic_portal',
  'flared_rotunda',
  'gothic_chalice',
  'filigree_band',
  'faceted_crystal',
] as const;

export const OrnateCrownParamsSchema = z.object({
  style: z.enum(ORNATE_CROWN_STYLES).default('faceted_crystal'),
  radius: z.number().positive().default(0.45),
  topRadius: z.number().positive().optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().default(0.9),
  depth: z.number().positive().optional(),
  segments: z.number().int().min(4).max(48).default(8),
  tiers: z.number().int().min(1).max(4).default(2),
  ribCount: z.number().int().min(3).max(32).default(8),
  dentilCount: z.number().int().min(0).max(32).default(12),
  crystalShape: z.enum(['diamond_crown', 'teardrop_flame', 'obelisk_cluster']).default('diamond_crown'),
  hasProngs: z.boolean().default(true),
  hasOculus: z.boolean().default(true),
  trimSlot: MaterialSlotNameSchema.default('gold'),
  trimColor: z.string().optional(),
  accentSlot: MaterialSlotNameSchema.default('crystal'),
  accentColor: z.string().optional(),
  seed: z.number().int().default(1),
});
export type OrnateCrownParams = z.infer<typeof OrnateCrownParamsSchema>;

export const StylizedTreeParamsSchema = z.object({
  height: z.number().positive().default(1.5),
  canopyRadius: z.number().positive().optional(),
  trunkRadius: z.number().positive().optional(),
  canopyColor: z.string().optional(),
  canopyTipColor: z.string().optional(),
  canopyShadowColor: z.string().optional(),
  trunkColor: z.string().optional(),
  lobes: z.number().int().min(3).max(14).default(7),
  shape: z.enum(['round', 'layered', 'cypress', 'branching']).default('round'),
  branchCount: z.number().int().min(2).max(8).optional(),
  branchSpread: z.number().min(0.25).max(1.2).optional(),
  rootCount: z.number().int().min(0).max(8).optional(),
  hangingVines: z.boolean().optional(),
  leafParticles: z.boolean().optional(),
  leafDensity: z.number().min(0.2).max(2.5).optional(),
  grassTufts: z.boolean().optional(),
  seed: z.number().int().default(1),
});
export type StylizedTreeParams = z.infer<typeof StylizedTreeParamsSchema>;

export const StylizedBushParamsSchema = z.object({
  radius: z.number().positive().default(0.35),
  heightScale: z.number().positive().default(0.75),
  color: z.string().optional(),
  lobes: z.number().int().min(2).max(10).default(5),
  flowers: z.boolean().default(false),
  flowerColor: z.string().optional(),
  leafParticles: z.boolean().optional(),
  leafDensity: z.number().min(0.2).max(2.5).optional(),
  grassTufts: z.boolean().optional(),
  seed: z.number().int().default(1),
});
export type StylizedBushParams = z.infer<typeof StylizedBushParamsSchema>;

export const FlowerBedParamsSchema = z.object({
  width: z.number().positive().default(0.9),
  depth: z.number().positive().default(0.45),
  height: z.number().positive().default(0.22),
  borderMaterial: MaterialSlotNameSchema.default('stone'),
  flowerColors: z.array(z.string()).default(() => ['#ff6b81', '#ffd166', '#ffffff']),
  density: z.number().int().min(3).max(30).default(10),
  grassTufts: z.boolean().optional(),
  seed: z.number().int().default(1),
});
export type FlowerBedParams = z.infer<typeof FlowerBedParamsSchema>;

export const PROP_VARIANTS = [
  'chimney',
  'finial_cross',
  'finial_spire',
  'lamp',
  'planter',
  'banner',
  'fence',
  'crate',
  'barrel',
  'bench',
] as const;

export const PropParamsSchema = z.object({
  variant: z.enum(PROP_VARIANTS).default('chimney'),
  scale: z.number().positive().default(1),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  depth: z.number().positive().optional(),
  color: z.string().optional(),
});
export type PropParams = z.infer<typeof PropParamsSchema>;

export const CustomExtrudeParamsSchema = z.object({
  points: z.array(Vec2Schema).min(3),
  depth: z.number().positive().default(0.5),
  bevelSize: z.number().min(0).default(0.03),
  bevelThickness: z.number().min(0).default(0.03),
  bevelSegments: z.number().int().min(1).max(6).default(2),
  centerZ: z.boolean().default(true),
});
export type CustomExtrudeParams = z.infer<typeof CustomExtrudeParamsSchema>;

export const CustomLatheParamsSchema = z.object({
  profile: z.array(Vec2Schema).min(2),
  segments: z.number().int().min(3).max(64).default(24),
  flatShaded: z.boolean().default(false),
  uvMode: z.enum(['box', 'lathe']).default('box'),
});
export type CustomLatheParams = z.infer<typeof CustomLatheParamsSchema>;

export const GlbMeshParamsSchema = z.object({
  url: z.string().min(1),
  targetHeight: z.number().positive().optional(),
  centerBottom: z.boolean().default(true),
});
export type GlbMeshParams = z.infer<typeof GlbMeshParamsSchema>;

export const ENERGY_VFX_STYLES = ['lightning_ring', 'lightning_arcs', 'plasma_aura'] as const;
export const EnergyVfxParamsSchema = z.object({
  style: z.enum(ENERGY_VFX_STYLES).default('lightning_ring'),
  radius: z.number().positive().default(0.85),
  outerRadius: z.number().positive().optional(),
  height: z.number().positive().default(0.75),
  boltCount: z.number().int().min(1).max(24).default(10),
  branches: z.number().int().min(0).max(4).default(2),
  thickness: z.number().positive().default(0.032),
  color: z.string().default('#3dbbff'),
  coreColor: z.string().default('#eefcff'),
  glowOpacity: z.number().min(0).max(1).default(0.78),
  lightIntensity: z.number().min(0).max(8).default(3.2),
  lightDistance: z.number().min(0.5).max(12).default(4.2),
  sparkCount: z.number().int().min(0).max(60).default(18),
  animate: z.boolean().default(true),
  seed: z.number().int().default(1),
});
export type EnergyVfxParams = z.infer<typeof EnergyVfxParamsSchema>;

export const TaperedCurveParamsSchema = z.object({
  points: z.array(Vec3Schema).min(2),
  radiusStart: z.number().positive().default(0.24),
  radiusEnd: z.number().min(0).default(0.004),
  radiusMid: z.number().positive().optional(),
  profile: z.array(z.number().min(0)).min(2).optional(),
  tubularSegments: z.number().int().min(4).max(64).default(20),
  radialSegments: z.number().int().min(3).max(32).default(12),
  capStart: z.boolean().default(true),
  capEnd: z.boolean().default(true),
  flatShaded: z.boolean().default(false),
  baseColor: z.string().optional(),
  tipColor: z.string().optional(),
});
export type TaperedCurveParams = z.infer<typeof TaperedCurveParamsSchema>;

export const WaterSurfaceParamsSchema = z.object({
  shape: z.enum(['pond', 'pool', 'waterfall']).default('pond'),
  width: z.number().positive().default(1.8),
  depth: z.number().positive().default(1.4),
  height: z.number().positive().default(1.4),
  radius: z.number().positive().default(0.9),
  shallowColor: z.string().default('#72f2ff'),
  deepColor: z.string().default('#1aa7ec'),
  foamColor: z.string().default('#f4feff'),
  opacity: z.number().min(0.15).max(1).default(0.88),
  foamWidth: z.number().min(0).max(0.5).default(0.18),
  waveScale: z.number().min(0.3).max(6).default(1.8),
  waveSpeed: z.number().min(0).max(4).default(1.0),
  causticsStrength: z.number().min(0).max(1.5).default(0.45),
  sparkleStrength: z.number().min(0).max(1.5).default(0.55),
  segments: z.number().int().min(8).max(64).default(28),
  seed: z.number().int().default(7),
});
export type WaterSurfaceParams = z.infer<typeof WaterSurfaceParamsSchema>;

export const ORGANIC_TIMBER_VARIANTS = [
  'beam',
  'truss',
  'plank_deck',
  'bridge_stairs',
] as const;

export const OrganicTimberParamsSchema = z.object({
  variant: z.enum(ORGANIC_TIMBER_VARIANTS).default('beam'),
  length: z.number().positive().default(2.4),
  width: z.number().positive().default(2.4),
  depth: z.number().positive().default(1.6),
  thickness: z.number().positive().default(0.14),
  height: z.number().positive().default(1.3),
  archHeight: z.number().min(-0.8).max(1.2).default(0.08),
  warp: z.number().min(0).max(0.5).default(0.08),
  plankCount: z.number().int().min(2).max(24).default(8),
  stepCount: z.number().int().min(2).max(24).default(7),
  handrails: z.boolean().default(true),
  seed: z.number().int().default(1),
});
export type OrganicTimberParams = z.infer<typeof OrganicTimberParamsSchema>;

export const LAYERED_ROCK_VARIANTS = ['boulder', 'cluster', 'cliff_ledge'] as const;

export const LayeredRockParamsSchema = z.object({
  variant: z.enum(LAYERED_ROCK_VARIANTS).default('boulder'),
  width: z.number().positive().default(1.6),
  depth: z.number().positive().default(1.3),
  height: z.number().positive().default(1.0),
  layers: z.number().int().min(2).max(8).default(4),
  rockCount: z.number().int().min(2).max(10).default(5),
  cragginess: z.number().min(0).max(0.8).default(0.32),
  mossCap: z.boolean().default(true),
  mossColor: z.string().optional(),
  grassTufts: z.boolean().default(true),
  rockColor: z.string().optional(),
  creviceColor: z.string().optional(),
  seed: z.number().int().default(1),
});
export type LayeredRockParams = z.infer<typeof LayeredRockParamsSchema>;

export interface ParamsByType {
  masonry_base: MasonryBaseParams;
  stone_stairs: StoneStairsParams;
  facade_wall: FacadeWallParams;
  pitched_roof: PitchedRoofParams;
  hip_roof: HipRoofParams;
  dormer: DormerParams;
  round_tower: RoundTowerParams;
  bartizan: BartizanParams;
  gatehouse: GatehouseParams;
  oriel_bay: OrielBayParams;
  balcony: BalconyParams;
  buttress: ButtressParams;
  glass_vault: GlassVaultParams;
  dome: DomeParams;
  floating_rock_island: FloatingRockIslandParams;
  curved_arcade_ring: CurvedArcadeRingParams;
  ornate_crown: OrnateCrownParams;
  stylized_tree: StylizedTreeParams;
  stylized_bush: StylizedBushParams;
  flower_bed: FlowerBedParams;
  prop: PropParams;
  custom_extrude: CustomExtrudeParams;
  custom_lathe: CustomLatheParams;
  glb_mesh: GlbMeshParams;
  energy_vfx: EnergyVfxParams;
  tapered_curve: TaperedCurveParams;
  water_surface: WaterSurfaceParams;
  organic_timber: OrganicTimberParams;
  layered_rock: LayeredRockParams;
}

export type ElementParams = {
  [K in GeneratorType]: { type: K; params: ParamsByType[K] };
}[GeneratorType];

// ============================================================================
// Blueprint Element Discriminated Union
// ============================================================================

export const HAND_PAINT_STYLES = ['combo', 'brush', 'hatch', 'halftone'] as const;
export const HandPaintStyleSchema = z.enum(HAND_PAINT_STYLES);
export type HandPaintStyle = z.infer<typeof HandPaintStyleSchema>;

export const PROCEDURAL_SURFACE_TYPES = [
  'none',
  'wood_grain',
  'stone_moss',
  'plaster_stucco',
  'bark',
  'shingle_grain',
] as const;
export const ProceduralSurfaceTypeSchema = z.enum(PROCEDURAL_SURFACE_TYPES);
export type ProceduralSurfaceType = z.infer<typeof ProceduralSurfaceTypeSchema>;

export const CustomTextureConfigSchema = z.object({
  url: z.string().min(1),
  repeat: Vec2Schema.default(() => [1, 1] as Vec2),
  offset: Vec2Schema.default(() => [0, 0] as Vec2),
  rotation: z.number().finite().default(0),
  normalStrength: z.number().min(0).max(6).default(1.6),
  normalInvertY: z.boolean().default(false),
  roughnessLevel: z.number().min(0).max(1).default(0.84),
  roughnessContrast: z.number().min(0).max(3).default(1.0),
  aoStrength: z.number().min(0).max(3).default(1.1),
  bumpScale: z.number().min(0).max(0.2).default(0.025),
  tint: z.string().default('#ffffff'),
  handPaintBlend: z.number().min(0).max(1).default(0.45),
});
export type CustomTextureConfig = z.infer<typeof CustomTextureConfigSchema>;
export type CustomTextureConfigInput = z.input<typeof CustomTextureConfigSchema>;

export const DEFAULT_CUSTOM_TEXTURE_CONFIG: Omit<CustomTextureConfig, 'url'> = {
  repeat: [1, 1],
  offset: [0, 0],
  rotation: 0,
  normalStrength: 1.6,
  normalInvertY: false,
  roughnessLevel: 0.84,
  roughnessContrast: 1.0,
  aoStrength: 1.1,
  bumpScale: 0.025,
  tint: '#ffffff',
  handPaintBlend: 0.45,
};

export const CustomMaterialOverrideSchema = z.object({
  color: z.string().optional(),
  roughness: z.number().min(0).max(1).optional(),
  metalness: z.number().min(0).max(1).optional(),
  emissive: z.string().optional(),
  emissiveIntensity: z.number().min(0).max(5).optional(),
  handPaintBlend: z.number().min(0).max(1).optional(),
  handPaintStyle: HandPaintStyleSchema.optional(),
  proceduralSurface: ProceduralSurfaceTypeSchema.optional(),
  surfaceScale: z.number().min(0.25).max(6).optional(),
  surfaceStrength: z.number().min(0).max(1).optional(),
  edgeWear: z.number().min(0).max(1).optional(),
  topCover: z.number().min(0).max(1).optional(),
  topCoverColor: z.string().optional(),
  heightGradient: z.number().min(0).max(1).optional(),
  brushNormalStrength: z.number().min(0).max(1).optional(),
  brushNormalScale: z.number().min(0.25).max(8).optional(),
  brushFacets: z.number().min(0).max(1).optional(),
  translucency: z.number().min(0).max(1).optional(),
  texture: CustomTextureConfigSchema.optional(),
});
export type CustomMaterialOverride = z.infer<typeof CustomMaterialOverrideSchema>;

export const DeformConfigSchema = z.object({
  taper: z.number().min(-0.6).max(0.8).default(0),
  flare: z.number().min(-0.5).max(0.6).default(0),
  bulge: z.number().min(-0.5).max(0.6).default(0),
  bendX: z.number().min(-0.6).max(0.6).default(0),
  bendZ: z.number().min(-0.6).max(0.6).default(0),
  leanX: z.number().min(-0.45).max(0.45).default(0),
  leanZ: z.number().min(-0.45).max(0.45).default(0),
  sag: z.number().min(-0.5).max(0.6).default(0),
  twist: z.number().min(-1.5).max(1.5).default(0),
  jitter: z.number().min(0).max(0.15).default(0),
  yStart: z.number().min(0).max(2.0).default(0.08),
  seed: z.number().int().default(1),
});
export type DeformConfig = z.infer<typeof DeformConfigSchema>;
export type DeformConfigInput = z.input<typeof DeformConfigSchema>;
export const DEFAULT_DEFORM: DeformConfig = DeformConfigSchema.parse({});

const BlueprintElementBaseFields = {
  id: z.string().min(1),
  name: z.string().min(1),
  category: ElementCategorySchema.default('structure'),
  minDetail: z.number().min(0).max(100).optional(),
  maxDetail: z.number().min(0).max(100).optional(),
  groupId: z.string().optional(),
  position: Vec3Schema.default(() => [0, 0, 0] as Vec3),
  rotation: Vec3Schema.default(() => [0, 0, 0] as Vec3),
  scale: Vec3Schema.default(() => [1, 1, 1] as Vec3),
  materialSlot: MaterialSlotNameSchema.optional(),
  colorOverride: z.string().optional(),
  customMaterial: CustomMaterialOverrideSchema.optional(),
  deform: DeformConfigSchema.partial().optional(),
};

const RawBlueprintElementSchema = z.discriminatedUnion('type', [
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('masonry_base'),
    params: MasonryBaseParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('stone_stairs'),
    params: StoneStairsParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('facade_wall'),
    params: FacadeWallParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('pitched_roof'),
    params: PitchedRoofParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('hip_roof'),
    params: HipRoofParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('dormer'),
    params: DormerParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('round_tower'),
    params: RoundTowerParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('bartizan'),
    params: BartizanParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('gatehouse'),
    params: GatehouseParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('oriel_bay'),
    params: OrielBayParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('balcony'),
    params: BalconyParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('buttress'),
    params: ButtressParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('glass_vault'),
    params: GlassVaultParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('dome'),
    params: DomeParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('floating_rock_island'),
    params: FloatingRockIslandParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('curved_arcade_ring'),
    params: CurvedArcadeRingParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('ornate_crown'),
    params: OrnateCrownParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('stylized_tree'),
    params: StylizedTreeParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('stylized_bush'),
    params: StylizedBushParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('flower_bed'),
    params: FlowerBedParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('prop'),
    params: PropParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('custom_extrude'),
    params: CustomExtrudeParamsSchema,
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('custom_lathe'),
    params: CustomLatheParamsSchema,
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('glb_mesh'),
    params: GlbMeshParamsSchema,
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('energy_vfx'),
    params: EnergyVfxParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('tapered_curve'),
    params: TaperedCurveParamsSchema,
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('water_surface'),
    params: WaterSurfaceParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('organic_timber'),
    params: OrganicTimberParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('layered_rock'),
    params: LayeredRockParamsSchema.prefault({}),
  }),
]);

type RawBlueprintElement = z.output<typeof RawBlueprintElementSchema>;
export type BlueprintElementInput = z.input<typeof RawBlueprintElementSchema>;

export type BlueprintElement = RawBlueprintElement extends infer U
  ? U extends { minDetail?: number }
    ? Omit<U, 'minDetail'> & { minDetail: number }
    : never
  : never;

export type ElementOfType<T extends GeneratorType> = Extract<BlueprintElement, { type: T }>;

export const BlueprintElementSchema = RawBlueprintElementSchema.transform(
  (el): BlueprintElement =>
    ({
      ...el,
      minDetail: el.minDetail ?? CATEGORY_DEFAULT_MIN_DETAIL[el.category],
    }) as BlueprintElement,
);

// ============================================================================
// Material Slot Configs & Studio Lighting
// ============================================================================

export const MaterialSlotConfigSchema = z.object({
  slot: MaterialSlotNameSchema,
  color: z.string(),
  roughness: z.number().min(0).max(1).default(0.85),
  metalness: z.number().min(0).max(1).default(0),
  emissive: z.string().default('#000000'),
  emissiveIntensity: z.number().min(0).max(5).default(0),
  texture: CustomTextureConfigSchema.optional(),
});
export type MaterialSlotConfig = z.infer<typeof MaterialSlotConfigSchema>;

export const LightingConfigSchema = z.object({
  sunColor: z.string().default('#fff1d6'),
  sunIntensity: z.number().min(0).max(8).default(2.1),
  sunAzimuth: z.number().min(-180).max(180).default(-50),
  sunElevation: z.number().min(5).max(89).default(46),
  shadowSoftness: z.number().min(0).max(12).default(6),
  shadowOpacity: z.number().min(0).max(1).default(0.22),
  shadowTint: z.string().default('#8e7fa3'),
  hemiSkyColor: z.string().default('#d4e2ff'),
  hemiGroundColor: z.string().default('#d9bfa0'),
  hemiIntensity: z.number().min(0).max(4).default(0.58),
  fillColor: z.string().default('#a89bd4'),
  fillIntensity: z.number().min(0).max(4).default(0.24),
  aoEnabled: z.boolean().default(true),
  aoIntensity: z.number().min(0).max(8).default(3.4),
  aoRadius: z.number().min(0.05).max(5).default(0.55),
  aoDistanceFalloff: z.number().min(0.1).max(5).default(0.7),
  aoTint: z.string().default('#65517a'),
  exposure: z.number().min(0.2).max(2.5).default(1.04),
  handPaintStrength: z.number().min(0).max(1).default(0.65),
  handPaintStyle: HandPaintStyleSchema.default('combo'),
  envIntensity: z.number().min(0).max(3).default(0.28),
  painterlyLighting: z.number().min(0).max(1).default(0),
  painterlyBands: z.number().min(0).max(1).default(0),
  painterlyShadowColor: z.string().default('#3d6fa8'),
  kuwaharaStrength: z.number().min(0).max(1).default(0),
  kuwaharaRadius: z.number().int().min(2).max(6).default(3),
  foliageTranslucency: z.number().min(0).max(1).default(0),
});
export type LightingConfig = z.infer<typeof LightingConfigSchema>;

export const DEFAULT_LIGHTING: LightingConfig = LightingConfigSchema.parse({});

// ============================================================================
// BuildingBlueprint Schema (blueprint.json)
// ============================================================================

export const FootprintSchema = z.object({
  width: z.number().int().min(1).max(32),
  depth: z.number().int().min(1).max(32),
});
export type Footprint = z.infer<typeof FootprintSchema>;

export const BuildingBlueprintSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  slug: SlugSchema,
  name: z.string().min(1).max(120),
  description: z.string().optional(),
  footprint: FootprintSchema,
  palette: z
    .record(z.string(), z.string())
    .default(() => ({ ...DEFAULT_PALETTE }))
    .transform((pal): Record<string, string> => ({ ...DEFAULT_PALETTE, ...pal })),
  defaultDetailLevel: z.number().min(0).max(100).default(100),
  defaultLighting: LightingConfigSchema.partial().optional(),
  defaultDeform: DeformConfigSchema.partial().optional(),
  defaultMaterialOverrides: z
    .record(z.string(), CustomMaterialOverrideSchema)
    .optional(),
  defaultMaterialLabels: z.record(z.string(), z.string()).optional(),
  elements: z.array(BlueprintElementSchema).default(() => []),
  referenceImage: z.string().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export type BuildingBlueprint = z.output<typeof BuildingBlueprintSchema>;
export type BuildingBlueprintInput = z.input<typeof BuildingBlueprintSchema>;

// ============================================================================
// StudioState Schema (studio-state.json) & ExportOptions
// ============================================================================

export const BackdropModeSchema = z.enum(['white', 'cream', 'checkerboard', 'dark']);
export type BackdropMode = z.infer<typeof BackdropModeSchema>;

export const CameraPresetSchema = z.enum(['trimetric_25_50', 'isometric']);
export type CameraPreset = z.infer<typeof CameraPresetSchema>;

export const CameraStateSchema = z.object({
  locked: z.boolean().default(true),
  preset: CameraPresetSchema.default('trimetric_25_50'),
  target: Vec3Schema.default(() => [0, 1, 0] as Vec3),
  zoom: z.number().positive().default(1),
  position: Vec3Schema.optional(),
});
export type CameraState = z.infer<typeof CameraStateSchema>;

export const ElementOverrideSchema = z.object({
  positionDelta: Vec3Schema.optional(),
  rotationDelta: Vec3Schema.optional(),
  scaleMult: Vec3Schema.optional(),
  deleted: z.boolean().optional(),
  hidden: z.boolean().optional(),
  name: z.string().min(1).optional(),
  category: ElementCategorySchema.optional(),
  minDetail: z.number().min(0).max(100).optional(),
  maxDetail: z.number().min(0).max(100).nullable().optional(),
  customMaterial: CustomMaterialOverrideSchema.optional(),
  deform: DeformConfigSchema.partial().optional(),
  paramsPatch: z.record(z.string(), z.unknown()).optional(),
});
export type ElementOverride = z.infer<typeof ElementOverrideSchema>;

export const ElementGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  memberIds: z.array(z.string().min(1)),
  parentGroupId: z.string().min(1).optional(),
  source: z.enum(['user', 'category']).optional(),
  categoryKey: z.string().min(1).optional(),
  pivot: Vec3Schema.default(() => [0, 0, 0] as Vec3),
  positionDelta: Vec3Schema.optional(),
  rotationDelta: Vec3Schema.optional(),
  scaleMult: Vec3Schema.optional(),
  hidden: z.boolean().optional(),
  customMaterial: CustomMaterialOverrideSchema.optional(),
});
export type ElementGroup = z.infer<typeof ElementGroupSchema>;

export const StudioStateSchema = z.object({
  detailLevel: z.number().min(0).max(100).default(100),
  buildingRotationY: z.number().finite().default(0),
  buildingDeform: DeformConfigSchema.partial().optional(),
  vfxPaused: z.boolean().default(false),
  vfxFrame: z.number().int().min(0).max(47).default(0),
  referenceImage: z.string().nullable().optional(),
  lighting: LightingConfigSchema.prefault({}),
  camera: CameraStateSchema.prefault({}),
  backdrop: BackdropModeSchema.default('white'),
  showGrid: z.boolean().default(true),
  materialOverrides: z
    .record(z.string(), CustomMaterialOverrideSchema)
    .default(() => ({})),
  materialLabels: z.record(z.string(), z.string()).default(() => ({})),
  elementOverrides: z
    .record(z.string(), ElementOverrideSchema)
    .default(() => ({})),
  groups: z.record(z.string(), ElementGroupSchema).default(() => ({})),
  userAddedElements: z.array(BlueprintElementSchema).default(() => []),
  updatedAt: z.string().optional(),
});
export type StudioState = z.output<typeof StudioStateSchema>;
export type StudioStateInput = z.input<typeof StudioStateSchema>;

export const DEFAULT_STUDIO_STATE: StudioState = StudioStateSchema.parse({});

export function createDefaultStudioState(blueprint: BuildingBlueprint): StudioState {
  const lighting: LightingConfig = LightingConfigSchema.parse({
    ...DEFAULT_LIGHTING,
    ...(blueprint.defaultLighting ?? {}),
  });
  return StudioStateSchema.parse({
    detailLevel: blueprint.defaultDetailLevel,
    buildingRotationY: 0,
    lighting,
    camera: {
      locked: true,
      preset: 'trimetric_25_50',
      target: [0, 1, 0],
      zoom: 1,
    },
    backdrop: 'white',
    showGrid: true,
    materialOverrides: {},
    materialLabels: {},
    elementOverrides: {},
    groups: {},
    userAddedElements: [],
  });
}

export const ExportResolutionSchema = z.union([
  z.literal(512),
  z.literal(1024),
  z.literal(2048),
]);
export type ExportResolution = z.infer<typeof ExportResolutionSchema>;

export const CaptureViewSchema = z.enum([
  'trimetric_25_50',
  'isometric',
  'front',
  'rear',
  'left',
  'right',
  'top',
]);
export type CaptureView = z.infer<typeof CaptureViewSchema>;

export const ExportOptionsSchema = z.object({
  resolution: ExportResolutionSchema.default(1024),
  includeGroundShadow: z.boolean().default(true),
  framing: z.enum(['autofit', 'viewport']).default('autofit'),
  marginRatio: z.number().min(0).max(0.4).default(0.08),
  enforceLockedAngle: z.boolean().default(true),
  cameraPreset: CameraPresetSchema.optional(),
  view: CaptureViewSchema.optional(),
});
export type ExportOptions = z.infer<typeof ExportOptionsSchema>;
export type ExportOptionsInput = z.input<typeof ExportOptionsSchema>;
