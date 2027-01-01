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

export const MATERIAL_SLOT_LABELS: Record<MaterialSlotName, string> = {
  wall: 'Стены',
  roof: 'Крыша',
  stone: 'Камень',
  trim: 'Отделка',
  wood: 'Дерево',
  glass: 'Стёкла',
  crystal: 'Кристалл',
  gold: 'Золото',
  foliage: 'Листва',
  grass: 'Трава',
  accent: 'Акцент',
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
  'light_glow',
  'particle_vfx',
  'chamfer_block',
  'profile_sweep',
  'arch_detail',
  'polygon_mesh',
  'loft_mesh',
  'foliage_scatter',
  'ivy_scatter',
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

export const FOLIAGE_SCATTER_TREE_SHAPES = [
  'round',
  'layered',
  'cypress',
  'branching',
] as const;
export type FoliageScatterTreeShape = (typeof FOLIAGE_SCATTER_TREE_SHAPES)[number];

export const FOLIAGE_EXCLUSION_SHAPES = ['circle', 'ellipse', 'box'] as const;
export type FoliageExclusionShape = (typeof FOLIAGE_EXCLUSION_SHAPES)[number];

export const FoliageScatterParamsSchema = z.object({
  seed: z.number().int().default(42),
  density: z.number().min(0).max(2).default(1.0),
  grassDensity: z.number().min(0).max(2).default(1.0),
  bushDensity: z.number().min(0).max(2).default(0.8),
  treeDensity: z.number().min(0).max(2).default(0.6),
  flowerDensity: z.number().min(0).max(2).default(0.7),
  exclusionShape: z.enum(FOLIAGE_EXCLUSION_SHAPES).default('circle'),
  innerRadius: z.number().min(0).max(12).optional(),
  innerMargin: z.number().min(-2.5).max(3.0).default(0.12),
  outerRadius: z.number().min(0.4).max(12).default(2.6),
  footprintWidth: z.number().positive().optional(),
  footprintDepth: z.number().positive().optional(),
  scaleMin: z.number().min(0.25).max(2.5).default(0.7),
  scaleMax: z.number().min(0.25).max(3.0).default(1.35),
  clustering: z.number().min(0).max(1).default(0.55),
  treeShapes: z
    .array(z.enum(FOLIAGE_SCATTER_TREE_SHAPES))
    .default(() => ['round', 'layered', 'cypress'] as FoliageScatterTreeShape[]),
  hugWalls: z.boolean().default(true),
  groundY: z.number().finite().default(0),
});
export type FoliageScatterParams = z.infer<typeof FoliageScatterParamsSchema>;

export const IVY_TARGET_ZONES = ['all', 'walls', 'roof', 'stone', 'wood'] as const;
export type IvyTargetZone = (typeof IVY_TARGET_ZONES)[number];

export const IVY_TARGET_SIDES = ['front', 'rear', 'left', 'right', 'top'] as const;
export type IvyTargetSide = (typeof IVY_TARGET_SIDES)[number];

export const IVY_GROWTH_DIRECTIONS = ['up', 'down', 'spread'] as const;
export type IvyGrowthDirection = (typeof IVY_GROWTH_DIRECTIONS)[number];

export const IvyScatterParamsSchema = z.object({
  seed: z.number().int().default(108),
  /** Architectural surface zones where ivy attaches & crawls (multi-select). */
  targetZones: z
    .array(z.enum(IVY_TARGET_ZONES))
    .default(() => ['walls'] as IvyTargetZone[]),
  /** Building faces/sides allowed for ivy growth (empty = all sides). */
  targetSides: z
    .array(z.enum(IVY_TARGET_SIDES))
    .default(() => ['front', 'rear', 'left', 'right', 'top'] as IvyTargetSide[]),
  /** Optional explicit MaterialSlot filter (overrides zone slot filter when non-empty). */
  targetSlots: z.array(MaterialSlotNameSchema).optional(),
  /** Optional explicit element IDs to cling to (empty/omitted = all solid building elements). */
  targetElementIds: z.array(z.string()).optional(),
  /** Optional explicit group IDs to cling to (empty/omitted = all groups). */
  targetGroupIds: z.array(z.string()).optional(),
  /** Primary crawl bias: 'up' (ground-up walls), 'down' (roof eaves & overhangs), 'spread' (organic patches). */
  growthDirection: z.enum(IVY_GROWTH_DIRECTIONS).default('up'),
  /** Number of primary vine root strands. */
  strandCount: z.number().int().min(2).max(100).default(24),
  /** Maximum crawl length per primary strand in world units. */
  climbLength: z.number().min(0.3).max(8.0).default(2.4),
  /** Probability of spawning lateral offshoot branches along each strand (0..1). */
  branchiness: z.number().min(0).max(1).default(0.48),
  /** Hanging gravity tendril length when a vine crawls off a roof eave or ledge (0..1.8). */
  droop: z.number().min(0).max(1.8).default(0.42),
  /** Leaf cluster density multiplier along vines (0.2..2.5). */
  leafDensity: z.number().min(0.2).max(2.5).default(1.15),
  /** Painterly leaf cluster card size in world units (0.05..0.35). */
  leafSize: z.number().min(0.05).max(0.35).default(0.15),
  /** Woody vine stem radius in world units (0.005..0.045). */
  stemThickness: z.number().min(0.005).max(0.045).default(0.015),
  /** Outward surface cling offset along face normal in world units (0.005..0.08). */
  surfaceOffset: z.number().min(0.005).max(0.08).default(0.022),
  /** Normalized lower height bound on the building (0 = ground, 1 = roof peak). */
  minHeightFrac: z.number().min(0).max(1).default(0.0),
  /** Normalized upper height bound on the building (0 = ground, 1 = roof peak). */
  maxHeightFrac: z.number().min(0).max(1).default(0.92),
  /** Automatically steer around glowing glass/crystal window panes. */
  avoidGlass: z.boolean().default(true),
  /** Optional tiny blossoms/berries scattered among the leaves (0..1). */
  flowerDensity: z.number().min(0).max(1).default(0.14),
});
export type IvyScatterParams = z.infer<typeof IvyScatterParamsSchema>;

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

export const GLB_MATERIAL_MAPPING_MODES = ['auto', 'explicit', 'preserve'] as const;
export const GlbMaterialMappingModeSchema = z.enum(GLB_MATERIAL_MAPPING_MODES);
export type GlbMaterialMappingMode = z.infer<typeof GlbMaterialMappingModeSchema>;

export const GlbLodLevelSchema = z.object({
  /** Inclusive maximum `detailLevel` (0..100) at which this simplified LOD URL is selected. */
  maxDetail: z.number().min(0).max(100),
  url: z.string().min(1),
});
export type GlbLodLevel = z.infer<typeof GlbLodLevelSchema>;

export const GlbMeshParamsSchema = z.object({
  url: z.string().min(1),
  /** Optional simplified LOD GLBs (e.g. generated by `scripts/glb-pipeline.mjs`) selected by `detailLevel`. */
  lods: z.array(GlbLodLevelSchema).optional(),
  targetHeight: z.number().positive().optional(),
  centerBottom: z.boolean().default(true),
  /**
   * How GLB sub-mesh materials bind to sxz's 11 reactive 3-layer MaterialSlots:
   * - 'auto' (default): applies explicit `materialSlotMap` first, then maps standard names
   *   (roof*, plaster*, timber*, stone*, brick*, window*, etc.) to sxz slots.
   * - 'explicit': maps only names matched by `materialSlotMap`; others keep original GLB PBR.
   * - 'preserve': keeps all original GLB PBR materials untouched.
   */
  materialMappingMode: GlbMaterialMappingModeSchema.default('auto'),
  /** Optional mapping from GLB material or mesh name/prefix (supports `*` suffix) to sxz MaterialSlotName. */
  materialSlotMap: z.record(z.string(), MaterialSlotNameSchema).optional(),
  /** Generate world-scale UVs (with seam-free curved-roof projection on `roof` slot) when GLB lacks `uv`. */
  autoBoxUV: z.boolean().default(true),
  /** World-space UV tile scale multiplier for generated GLB UVs. */
  uvScale: z.number().positive().default(1.0),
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

export const LIGHT_GLOW_STYLES = [
  'orb',
  'lantern_halo',
  'window_beam',
  'crystal_aura',
] as const;
export type LightGlowStyle = (typeof LIGHT_GLOW_STYLES)[number];

export const LightGlowParamsSchema = z.object({
  style: z.enum(LIGHT_GLOW_STYLES).default('orb'),
  color: z.string().default('#ffbe55'),
  coreColor: z.string().default('#fff6d6'),
  radius: z.number().positive().default(0.45),
  intensity: z.number().min(0).max(5).default(1.4),
  haloOpacity: z.number().min(0).max(1).default(0.75),
  pulseSpeed: z.number().min(0).max(10).default(1.2),
  pulseAmount: z.number().min(0).max(0.8).default(0.14),
  castPointLight: z.boolean().default(true),
  lightIntensity: z.number().min(0).max(10).default(2.2),
  lightDistance: z.number().min(0.5).max(15).default(4.5),
});
export type LightGlowParams = z.infer<typeof LightGlowParamsSchema>;

export const PARTICLE_VFX_STYLES = [
  'fireflies',
  'chimney_smoke',
  'falling_leaves',
  'embers',
  'magic_dust',
  'sparkles',
] as const;
export type ParticleVfxStyle = (typeof PARTICLE_VFX_STYLES)[number];

export const ParticleVfxParamsSchema = z.object({
  style: z.enum(PARTICLE_VFX_STYLES).default('fireflies'),
  count: z.number().int().min(4).max(200).default(28),
  areaRadius: z.number().min(0.2).max(8).default(1.6),
  areaHeight: z.number().min(0.2).max(6).default(1.8),
  size: z.number().min(0.04).max(0.8).default(0.18),
  speed: z.number().min(0.1).max(4).default(1.0),
  color: z.string().default('#ffd966'),
  secondaryColor: z.string().default('#ff9f43'),
  opacity: z.number().min(0.1).max(1).default(0.85),
  windX: z.number().min(-2).max(2).default(0.15),
  windZ: z.number().min(-2).max(2).default(0.05),
  seed: z.number().int().default(1),
});
export type ParticleVfxParams = z.infer<typeof ParticleVfxParamsSchema>;

export const ChamferBlockParamsSchema = z.object({
  width: z.number().positive().default(1.0),
  height: z.number().positive().default(0.6),
  depth: z.number().positive().default(0.8),
  taperTopX: z.number().min(0.05).max(2.5).default(1.0),
  taperTopZ: z.number().min(0.05).max(2.5).default(1.0),
  slopeTopX: z.number().min(-1).max(1).default(0),
  slopeTopZ: z.number().min(-1).max(1).default(0),
  bevelSize: z.number().min(0).max(0.35).default(0.06),
  bevelStyle: z.enum(['chamfer', 'smooth']).default('chamfer'),
  bevelSegments: z.number().int().min(1).max(5).optional(),
  bendAngle: z.number().min(-Math.PI).max(Math.PI).default(0),
  bendAxis: z.enum(['x', 'y', 'z']).default('x'),
  subdivisions: z.number().int().min(2).max(16).default(6),
});
export type ChamferBlockParams = z.infer<typeof ChamferBlockParamsSchema>;

export const PROFILE_SWEEP_PRESETS = [
  'bevel_rect',
  'cornice',
  'arch_rib',
  'molding',
  'octagon',
  'custom',
] as const;
export type ProfileSweepPreset = (typeof PROFILE_SWEEP_PRESETS)[number];

export const ProfileSweepParamsSchema = z.object({
  points: z.array(Vec3Schema).min(2),
  closed: z.boolean().default(false),
  profilePreset: z.enum(PROFILE_SWEEP_PRESETS).default('bevel_rect'),
  customProfile: z.array(Vec2Schema).min(3).optional(),
  profileWidth: z.number().positive().default(0.18),
  profileHeight: z.number().positive().default(0.22),
  scaleStart: z.number().positive().default(1.0),
  scaleMid: z.number().positive().optional(),
  scaleEnd: z.number().positive().default(1.0),
  twist: z.number().finite().default(0),
  tubularSegments: z.number().int().min(4).max(80).default(24),
  capStart: z.boolean().default(true),
  capEnd: z.boolean().default(true),
  flatShaded: z.boolean().default(false),
});
export type ProfileSweepParams = z.infer<typeof ProfileSweepParamsSchema>;

export const ARCH_DETAIL_VARIANTS = [
  'corbel',
  'shutter',
  'awning',
  'wall_lantern',
  'quoin_column',
  'roof_crest',
  'catenary_chain',
  'ivy_vine',
] as const;
export type ArchDetailVariant = (typeof ARCH_DETAIL_VARIANTS)[number];

export const ArchDetailParamsSchema = z.object({
  variant: z.enum(ARCH_DETAIL_VARIANTS).default('corbel'),
  width: z.number().positive().default(0.5),
  height: z.number().positive().default(0.6),
  depth: z.number().positive().default(0.35),
  count: z.number().int().min(1).max(24).default(6),
  sag: z.number().min(0).max(1.5).default(0.25),
  glowing: z.boolean().default(true),
  seed: z.number().int().default(1),
});
export type ArchDetailParams = z.infer<typeof ArchDetailParamsSchema>;

export const PolygonMeshParamsSchema = z.object({
  vertices: z.array(Vec3Schema).min(3),
  faces: z.array(z.array(z.number().int().min(0)).min(3)).min(1),
  uvs: z.array(Vec2Schema).optional(),
  creaseAngle: z.number().min(0).max(180).default(35),
  edgeBevel: z.number().min(0).max(0.2).default(0),
  faceSlots: z.array(MaterialSlotNameSchema).optional(),
  uvMode: z.enum(['box', 'planar', 'explicit']).default('box'),
});
export type PolygonMeshParams = z.infer<typeof PolygonMeshParamsSchema>;

export const LoftSectionSchema = z.object({
  y: z.number().finite(),
  points: z.array(Vec2Schema).min(3),
  scale: z.number().positive().default(1),
  rotationY: z.number().finite().default(0),
  offsetX: z.number().finite().default(0),
  offsetZ: z.number().finite().default(0),
});
export type LoftSection = z.infer<typeof LoftSectionSchema>;
export type LoftSectionInput = z.input<typeof LoftSectionSchema>;

export const LoftMeshParamsSchema = z.object({
  sections: z.array(LoftSectionSchema).min(2),
  capBottom: z.boolean().default(true),
  capTop: z.boolean().default(true),
  flatShaded: z.boolean().default(false),
});
export type LoftMeshParams = z.infer<typeof LoftMeshParamsSchema>;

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
  light_glow: LightGlowParams;
  particle_vfx: ParticleVfxParams;
  chamfer_block: ChamferBlockParams;
  profile_sweep: ProfileSweepParams;
  arch_detail: ArchDetailParams;
  polygon_mesh: PolygonMeshParams;
  loft_mesh: LoftMeshParams;
  foliage_scatter: FoliageScatterParams;
  ivy_scatter: IvyScatterParams;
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
  /** @deprecated Legacy JSON read compatibility only; ignored when normalMap is attached in Three.js. Kept `.optional()` solely to parse legacy `blueprint.json` / `studio-state.json` files without supplying an active default. */
  bumpScale: z.number().min(0).max(0.2).optional(),
  tint: z.string().default('#ffffff'),
  /** @deprecated Legacy JSON read compatibility only; never read by shader or UI. Kept `.optional()` solely to parse legacy `blueprint.json` / `studio-state.json` files. */
  handPaintBlend: z.number().min(0).max(1).optional(),
});
export type CustomTextureConfig = z.infer<typeof CustomTextureConfigSchema>;

/**
 * Parameter-only patch for Auto-PBR & UV settings that NEVER changes a material's
 * locked texture image (`url`). Supports independent per-axis UV edits (`repeatX`/`repeatY`,
 * `offsetX`/`offsetY`) so batch/whole-scene edits preserve each slot's own opposite axis.
 */
export interface CustomTextureParamPatch {
  repeatX?: number;
  repeatY?: number;
  offsetX?: number;
  offsetY?: number;
  rotation?: number;
  normalStrength?: number;
  normalInvertY?: boolean;
  roughnessLevel?: number;
  roughnessContrast?: number;
  aoStrength?: number;
  bumpScale?: number;
}

export function applyCustomTextureParamPatch(
  base: CustomTextureConfig,
  patch: CustomTextureParamPatch,
): CustomTextureConfig {
  return {
    ...base,
    url: base.url,
    repeat: [
      patch.repeatX !== undefined ? patch.repeatX : base.repeat[0],
      patch.repeatY !== undefined ? patch.repeatY : base.repeat[1],
    ],
    offset: [
      patch.offsetX !== undefined ? patch.offsetX : base.offset[0],
      patch.offsetY !== undefined ? patch.offsetY : base.offset[1],
    ],
    ...(patch.rotation !== undefined ? { rotation: patch.rotation } : {}),
    ...(patch.normalStrength !== undefined ? { normalStrength: patch.normalStrength } : {}),
    ...(patch.normalInvertY !== undefined ? { normalInvertY: patch.normalInvertY } : {}),
    ...(patch.roughnessLevel !== undefined ? { roughnessLevel: patch.roughnessLevel } : {}),
    ...(patch.roughnessContrast !== undefined
      ? { roughnessContrast: patch.roughnessContrast }
      : {}),
    ...(patch.aoStrength !== undefined ? { aoStrength: patch.aoStrength } : {}),
    ...(patch.bumpScale !== undefined ? { bumpScale: patch.bumpScale } : {}),
  };
}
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
  tint: '#ffffff',
};

export const MATERIAL_COLOR_FILL_MODES = [
  'solid',
  'vertical_gradient',
  'radial_gradient',
] as const;
export const MaterialColorFillModeSchema = z.enum(MATERIAL_COLOR_FILL_MODES);
export type MaterialColorFillMode = z.infer<typeof MaterialColorFillModeSchema>;

export const MaterialColorLayerSchema = z.object({
  enabled: z.boolean().default(true),
  color: z.string().optional(),
  fillMode: MaterialColorFillModeSchema.default('solid'),
  gradientTopColor: z.string().optional(),
  gradientBottomColor: z.string().optional(),
  gradientBias: z.number().min(-1).max(1).default(0),
  gradientContrast: z.number().min(0.2).max(3).default(1),
  roughness: z.number().min(0).max(1).optional(),
  metalness: z.number().min(0).max(1).optional(),
});
export type MaterialColorLayer = z.infer<typeof MaterialColorLayerSchema>;
export type MaterialColorLayerInput = z.input<typeof MaterialColorLayerSchema>;

export const MATERIAL_PBR_BLEND_MODES = ['replace', 'multiply'] as const;
export const MaterialPbrBlendModeSchema = z.enum(MATERIAL_PBR_BLEND_MODES);
export type MaterialPbrBlendMode = z.infer<typeof MaterialPbrBlendModeSchema>;

export const MaterialPbrLayerSchema = z.object({
  enabled: z.boolean().default(false),
  blendMode: MaterialPbrBlendModeSchema.default('multiply'),
  tintStrength: z.number().min(0).max(1).default(0.35),
  texture: CustomTextureConfigSchema.optional(),
});
export type MaterialPbrLayer = z.infer<typeof MaterialPbrLayerSchema>;
export type MaterialPbrLayerInput = z.input<typeof MaterialPbrLayerSchema>;

export const MaterialStylizedLayerSchema = z.object({
  enabled: z.boolean().default(false),
  handPaintStrength: z.number().min(0).max(1).default(0.65),
  handPaintStyle: HandPaintStyleSchema.default('combo'),
  proceduralSurface: ProceduralSurfaceTypeSchema.default('none'),
  surfaceScale: z.number().min(0.25).max(6).default(1.0),
  surfaceStrength: z.number().min(0).max(1).default(0.65),
  edgeWear: z.number().min(0).max(1).default(0),
  topCover: z.number().min(0).max(1).default(0),
  topCoverColor: z.string().default('#5e9c38'),
  heightGradient: z.number().min(0).max(1).default(0),
  brushNormalStrength: z.number().min(0).max(1).default(0),
  brushNormalScale: z.number().min(0.25).max(8).default(2.0),
  brushFacets: z.number().min(0).max(1).default(0),
  paintedSpecular: z.number().min(0).max(1).default(0),
  chromaticSplash: z.number().min(0).max(1).default(0),
  chiselSculpt: z.number().min(0).max(1).default(0),
  chippedPaint: z.number().min(0).max(1).default(0),
  chippedUndercoatColor: z.string().default('#c9a67c'),
  groundDampness: z.number().min(0).max(1).default(0),
  grimeDrips: z.number().min(0).max(1).default(0),
  macroWash: z.number().min(0).max(1).default(0),
  translucency: z.number().min(0).max(1).default(0),
  foliageHueRange: z.number().min(0).max(0.25).default(0.045),
  foliageSatRange: z.number().min(0).max(0.5).default(0.12),
  foliageValRange: z.number().min(0).max(0.5).default(0.16),
  foliageCrownGradient: z.number().min(0).max(1).default(0.35),
  emissiveGlowIntensity: z.number().min(0).max(4).optional(),
  emissiveGlowColor: z.string().optional(),
});
export type MaterialStylizedLayer = z.infer<typeof MaterialStylizedLayerSchema>;
export type MaterialStylizedLayerInput = z.input<typeof MaterialStylizedLayerSchema>;

export const MaterialColorLayerPatchSchema = z.object({
  enabled: z.boolean().optional(),
  color: z.string().optional(),
  fillMode: MaterialColorFillModeSchema.optional(),
  gradientTopColor: z.string().optional(),
  gradientBottomColor: z.string().optional(),
  gradientBias: z.number().min(-1).max(1).optional(),
  gradientContrast: z.number().min(0.2).max(3).optional(),
  roughness: z.number().min(0).max(1).optional(),
  metalness: z.number().min(0).max(1).optional(),
});

export const MaterialPbrLayerPatchSchema = z.object({
  enabled: z.boolean().optional(),
  blendMode: MaterialPbrBlendModeSchema.optional(),
  tintStrength: z.number().min(0).max(1).optional(),
  texture: CustomTextureConfigSchema.optional(),
});

export const MaterialStylizedLayerPatchSchema = z.object({
  enabled: z.boolean().optional(),
  handPaintStrength: z.number().min(0).max(1).optional(),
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
  paintedSpecular: z.number().min(0).max(1).optional(),
  chromaticSplash: z.number().min(0).max(1).optional(),
  chiselSculpt: z.number().min(0).max(1).optional(),
  chippedPaint: z.number().min(0).max(1).optional(),
  chippedUndercoatColor: z.string().optional(),
  groundDampness: z.number().min(0).max(1).optional(),
  grimeDrips: z.number().min(0).max(1).optional(),
  macroWash: z.number().min(0).max(1).optional(),
  translucency: z.number().min(0).max(1).optional(),
  foliageHueRange: z.number().min(0).max(0.25).optional(),
  foliageSatRange: z.number().min(0).max(0.5).optional(),
  foliageValRange: z.number().min(0).max(0.5).optional(),
  foliageCrownGradient: z.number().min(0).max(1).optional(),
  emissiveGlowIntensity: z.number().min(0).max(4).optional(),
  emissiveGlowColor: z.string().optional(),
});

export const CustomMaterialOverrideSchema = z.object({
  // Sparse patch schemas (NO .default()!) so Zod parsing studio-state.json NEVER stamps
  // hardcoded defaults (like pbrLayer.tintStrength=0.35 or colorLayer.enabled=true) over
  // blueprint defaultMaterialOverrides or sibling layers during layer toggles!
  colorLayer: MaterialColorLayerPatchSchema.optional(),
  pbrLayer: MaterialPbrLayerPatchSchema.optional(),
  stylizedLayer: MaterialStylizedLayerPatchSchema.optional(),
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
  paintedSpecular: z.number().min(0).max(1).optional(),
  chromaticSplash: z.number().min(0).max(1).optional(),
  chiselSculpt: z.number().min(0).max(1).optional(),
  chippedPaint: z.number().min(0).max(1).optional(),
  chippedUndercoatColor: z.string().optional(),
  groundDampness: z.number().min(0).max(1).optional(),
  grimeDrips: z.number().min(0).max(1).optional(),
  macroWash: z.number().min(0).max(1).optional(),
  translucency: z.number().min(0).max(1).optional(),
  texture: CustomTextureConfigSchema.optional(),
});
export type CustomMaterialOverride = z.infer<typeof CustomMaterialOverrideSchema>;

export interface MaterialLayerFallbackSpec {
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
}

export interface ResolvedMaterialLayers {
  colorLayer: MaterialColorLayer;
  pbrLayer: MaterialPbrLayer;
  stylizedLayer: MaterialStylizedLayer;
  emissive?: string;
  emissiveIntensity?: number;
}

function hasActiveLegacyStylizedFields(ov: CustomMaterialOverride): boolean {
  return Boolean(
    (ov.handPaintBlend !== undefined && ov.handPaintBlend > 0.001) ||
      ov.handPaintStyle !== undefined ||
      (ov.proceduralSurface !== undefined && ov.proceduralSurface !== 'none') ||
      (ov.edgeWear !== undefined && ov.edgeWear > 0.001) ||
      (ov.topCover !== undefined && ov.topCover > 0.001) ||
      (ov.heightGradient !== undefined && ov.heightGradient > 0.001) ||
      (ov.brushNormalStrength !== undefined && ov.brushNormalStrength > 0.001) ||
      (ov.brushFacets !== undefined && ov.brushFacets > 0.001) ||
      (ov.translucency !== undefined && ov.translucency > 0.001),
  );
}

/**
 * Normalizes a sparse legacy/mixed `CustomMaterialOverride` into sparse 3-layer fields
 * (`colorLayer`, `pbrLayer`, `stylizedLayer`) without forcing default `enabled: false`
 * on untouched sibling layers so `Slot -> Category -> Subgroup -> Element` inheritance stays exact.
 */
export function migrateLegacyMaterialOverride(
  override?: CustomMaterialOverride,
): CustomMaterialOverride {
  if (!override) return {};

  const colorLayer: Partial<MaterialColorLayer> = { ...(override.colorLayer ?? {}) };
  const pbrLayer: Partial<MaterialPbrLayer> = { ...(override.pbrLayer ?? {}) };
  const stylizedLayer: Partial<MaterialStylizedLayer> = { ...(override.stylizedLayer ?? {}) };

  const legacyTex = override.texture;
  const hasOwnPbrTexture = override.pbrLayer?.texture !== undefined;
  const legacyNonWhiteTint =
    legacyTex?.tint && legacyTex.tint.toLowerCase() !== '#ffffff'
      ? legacyTex.tint
      : undefined;

  if (colorLayer.color === undefined) {
    if (override.color !== undefined) colorLayer.color = override.color;
    else if (legacyNonWhiteTint !== undefined && !hasOwnPbrTexture) {
      colorLayer.color = legacyNonWhiteTint;
    }
  }
  if (colorLayer.roughness === undefined && override.roughness !== undefined) {
    colorLayer.roughness = override.roughness;
  }
  if (colorLayer.metalness === undefined && override.metalness !== undefined) {
    colorLayer.metalness = override.metalness;
  }

  if (pbrLayer.texture === undefined && legacyTex !== undefined) {
    pbrLayer.texture = legacyTex;
  }
  if (pbrLayer.enabled === undefined && legacyTex?.url) {
    pbrLayer.enabled = true;
  }
  if (pbrLayer.blendMode === undefined && legacyTex && !hasOwnPbrTexture) {
    pbrLayer.blendMode = 'multiply';
  }
  if (pbrLayer.tintStrength === undefined && legacyTex && !hasOwnPbrTexture) {
    pbrLayer.tintStrength = 1.0;
  }

  const hasLegacyStylized = hasActiveLegacyStylizedFields(override);
  if (stylizedLayer.enabled === undefined && hasLegacyStylized) {
    stylizedLayer.enabled = true;
  }
  if (stylizedLayer.handPaintStrength === undefined && override.handPaintBlend !== undefined) {
    stylizedLayer.handPaintStrength = override.handPaintBlend;
  }
  if (stylizedLayer.handPaintStyle === undefined && override.handPaintStyle !== undefined) {
    stylizedLayer.handPaintStyle = override.handPaintStyle;
  }
  if (
    stylizedLayer.proceduralSurface === undefined &&
    override.proceduralSurface !== undefined
  ) {
    stylizedLayer.proceduralSurface = override.proceduralSurface;
  }
  if (stylizedLayer.surfaceScale === undefined && override.surfaceScale !== undefined) {
    stylizedLayer.surfaceScale = override.surfaceScale;
  }
  if (stylizedLayer.surfaceStrength === undefined && override.surfaceStrength !== undefined) {
    stylizedLayer.surfaceStrength = override.surfaceStrength;
  }
  if (stylizedLayer.edgeWear === undefined && override.edgeWear !== undefined) {
    stylizedLayer.edgeWear = override.edgeWear;
  }
  if (stylizedLayer.topCover === undefined && override.topCover !== undefined) {
    stylizedLayer.topCover = override.topCover;
  }
  if (stylizedLayer.topCoverColor === undefined && override.topCoverColor !== undefined) {
    stylizedLayer.topCoverColor = override.topCoverColor;
  }
  if (stylizedLayer.heightGradient === undefined && override.heightGradient !== undefined) {
    stylizedLayer.heightGradient = override.heightGradient;
  }
  if (
    stylizedLayer.brushNormalStrength === undefined &&
    override.brushNormalStrength !== undefined
  ) {
    stylizedLayer.brushNormalStrength = override.brushNormalStrength;
  }
  if (
    stylizedLayer.brushNormalScale === undefined &&
    override.brushNormalScale !== undefined
  ) {
    stylizedLayer.brushNormalScale = override.brushNormalScale;
  }
  if (stylizedLayer.brushFacets === undefined && override.brushFacets !== undefined) {
    stylizedLayer.brushFacets = override.brushFacets;
  }
  if (stylizedLayer.translucency === undefined && override.translucency !== undefined) {
    stylizedLayer.translucency = override.translucency;
  }

  const out: CustomMaterialOverride = {};
  if (Object.keys(colorLayer).length > 0) out.colorLayer = colorLayer;
  if (Object.keys(pbrLayer).length > 0) out.pbrLayer = pbrLayer;
  if (Object.keys(stylizedLayer).length > 0) out.stylizedLayer = stylizedLayer;
  if (override.emissive !== undefined) out.emissive = override.emissive;
  if (override.emissiveIntensity !== undefined) {
    out.emissiveIntensity = override.emissiveIntensity;
  }
  return out;
}

export const normalizeMaterialLayers = migrateLegacyMaterialOverride;

/**
 * Resolves a `CustomMaterialOverride` (legacy or 3-layer) into complete, independent,
 * non-overlapping `colorLayer`, `pbrLayer`, and `stylizedLayer` runtime configs.
 */
export function resolveEffectiveMaterialLayers(
  override: CustomMaterialOverride | undefined,
  fallbackColor: string,
  spec: MaterialLayerFallbackSpec = {},
  legacyGlobalHandPaint?: number,
): ResolvedMaterialLayers {
  const migrated = migrateLegacyMaterialOverride(override);
  const rawColor = migrated.colorLayer ?? {};
  const rawPbr = migrated.pbrLayer ?? {};
  const rawStylized = migrated.stylizedLayer ?? {};

  const colorEnabled = rawColor.enabled ?? true;
  const resolvedBaseColor = rawColor.color ?? fallbackColor;

  const colorLayer: MaterialColorLayer = {
    enabled: colorEnabled,
    color: resolvedBaseColor,
    fillMode: rawColor.fillMode ?? 'solid',
    gradientTopColor: rawColor.gradientTopColor ?? resolvedBaseColor,
    gradientBottomColor: rawColor.gradientBottomColor ?? resolvedBaseColor,
    gradientBias: rawColor.gradientBias ?? 0,
    gradientContrast: rawColor.gradientContrast ?? 1,
    roughness: rawColor.roughness ?? spec.roughness,
    metalness: rawColor.metalness ?? spec.metalness,
  };

  const pbrLayer: MaterialPbrLayer = {
    enabled: rawPbr.enabled ?? false,
    blendMode: rawPbr.blendMode ?? 'multiply',
    tintStrength: rawPbr.tintStrength ?? 0.35,
    ...(rawPbr.texture ? { texture: rawPbr.texture } : {}),
  };

  const defaultHpStrength =
    rawStylized.handPaintStrength ??
    (rawStylized.enabled && legacyGlobalHandPaint !== undefined
      ? legacyGlobalHandPaint
      : 0.65);

  const stylizedLayer: MaterialStylizedLayer = {
    enabled: rawStylized.enabled ?? false,
    handPaintStrength: defaultHpStrength,
    handPaintStyle: rawStylized.handPaintStyle ?? 'combo',
    proceduralSurface: rawStylized.proceduralSurface ?? 'none',
    surfaceScale: rawStylized.surfaceScale ?? 1.0,
    surfaceStrength: rawStylized.surfaceStrength ?? 0.65,
    edgeWear: rawStylized.edgeWear ?? 0,
    topCover: rawStylized.topCover ?? 0,
    topCoverColor: rawStylized.topCoverColor ?? '#5e9c38',
    heightGradient: rawStylized.heightGradient ?? 0,
    brushNormalStrength: rawStylized.brushNormalStrength ?? 0,
    brushNormalScale: rawStylized.brushNormalScale ?? 2.0,
    brushFacets: rawStylized.brushFacets ?? 0,
    paintedSpecular: rawStylized.paintedSpecular ?? 0,
    chromaticSplash: rawStylized.chromaticSplash ?? 0,
    chiselSculpt: rawStylized.chiselSculpt ?? 0,
    chippedPaint: rawStylized.chippedPaint ?? 0,
    chippedUndercoatColor: rawStylized.chippedUndercoatColor ?? '#c9a67c',
    groundDampness: rawStylized.groundDampness ?? 0,
    grimeDrips: rawStylized.grimeDrips ?? 0,
    macroWash: rawStylized.macroWash ?? 0,
    translucency: rawStylized.translucency ?? 0,
    foliageHueRange: rawStylized.foliageHueRange ?? 0.045,
    foliageSatRange: rawStylized.foliageSatRange ?? 0.12,
    foliageValRange: rawStylized.foliageValRange ?? 0.16,
    foliageCrownGradient: rawStylized.foliageCrownGradient ?? 0.35,
    ...(rawStylized.emissiveGlowIntensity !== undefined
      ? { emissiveGlowIntensity: rawStylized.emissiveGlowIntensity }
      : {}),
    ...(rawStylized.emissiveGlowColor !== undefined
      ? { emissiveGlowColor: rawStylized.emissiveGlowColor }
      : {}),
  };

  return {
    colorLayer,
    pbrLayer,
    stylizedLayer,
    ...(migrated.emissive !== undefined
      ? { emissive: migrated.emissive }
      : spec.emissive !== undefined
        ? { emissive: spec.emissive }
        : {}),
    ...(migrated.emissiveIntensity !== undefined
      ? { emissiveIntensity: migrated.emissiveIntensity }
      : spec.emissiveIntensity !== undefined
        ? { emissiveIntensity: spec.emissiveIntensity }
        : {}),
  };
}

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
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('light_glow'),
    params: LightGlowParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('particle_vfx'),
    params: ParticleVfxParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('chamfer_block'),
    params: ChamferBlockParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('profile_sweep'),
    params: ProfileSweepParamsSchema,
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('arch_detail'),
    params: ArchDetailParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('polygon_mesh'),
    params: PolygonMeshParamsSchema,
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('loft_mesh'),
    params: LoftMeshParamsSchema,
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('foliage_scatter'),
    params: FoliageScatterParamsSchema.prefault({}),
  }),
  z.object({
    ...BlueprintElementBaseFields,
    type: z.literal('ivy_scatter'),
    params: IvyScatterParamsSchema.prefault({}),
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
  brushEdgeBreakup: z.number().min(0).max(1).default(0),
  backlightHalo: z.number().min(0).max(1).default(0),
  oilRampStrength: z.number().min(0).max(1).default(0),
  oilRampBounceColor: z.string().default('#5b4d96'),
  inkOutlineStrength: z.number().min(0).max(1).default(0),
  inkOutlineColor: z.string().default('#241c38'),
  localLightIntensity: z.number().min(0).max(2).default(0),
  atmosphereStrength: z.number().min(0).max(1).default(0),
  atmosphereColor: z.string().default('#6d84b8'),
  ssgiBounceStrength: z.number().min(0).max(1).default(0),
  /** @deprecated Legacy JSON read compatibility only; backlit translucency is driven by per-material Layer 3 `stylizedLayer.translucency`. Kept `.optional()` solely to parse legacy `blueprint.json` / `studio-state.json` files without an active default. */
  foliageTranslucency: z.number().min(0).max(1).optional(),
  terminatorSharpness: z.number().min(0).max(1).default(0.35),
  terminatorShift: z.number().min(-0.5).max(0.5).default(0.0),
  terminatorWarmth: z.number().min(0).max(1).default(0.45),
  terminatorColor: z.string().default('#e8783a'),
  rimIntensity: z.number().min(0).max(1.5).default(0.28),
  bloomEnabled: z.boolean().default(true),
  bloomStrength: z.number().min(0).max(2).default(0.45),
  bloomThreshold: z.number().min(0.3).max(2.5).default(0.92),
  bloomRadius: z.number().min(0.2).max(2.5).default(1.0),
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
  materialSlot: MaterialSlotNameSchema.optional(),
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
