import type {
  ArchDetailParams,
  ArchDetailVariant,
  BlueprintElement,
  ChamferBlockParams,
  DeformConfig,
  ElementCategory,
  ElementGroup,
  FoliageExclusionShape,
  FoliageScatterTreeShape,
  IvyGrowthDirection,
  IvyTargetSide,
  IvyTargetZone,
  MaterialSlotName,
  ProfileSweepParams,
  ProfileSweepPreset,
  StylizedTreeParams,
  Vec3,
} from '../../types/blueprint';

export const CATEGORY_META: Record<ElementCategory, { full: string; dot: string }> = {
  structure: { full: 'Конструкция', dot: '#9aa3b2' },
  opening: { full: 'Проёмы', dot: '#c49a5c' },
  trim: { full: 'Декор', dot: '#7b8ea8' },
  support: { full: 'Опоры', dot: '#757985' },
  foliage: { full: 'Растительность', dot: '#5d9e77' },
  prop: { full: 'Пропсы', dot: '#b37d6b' },
};

export const RAD_TO_DEG = 180 / Math.PI;
export const DEG_TO_RAD = Math.PI / 180;

export function formatNum(n: number, digits = 2): string {
  const fixed = Number(n.toFixed(digits));
  return Object.is(fixed, -0) ? '0' : String(fixed);
}

export function addVec3(a: Vec3, b?: Vec3): Vec3 {
  if (!b) return [a[0], a[1], a[2]];
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function mulVec3(a: Vec3, b?: Vec3): Vec3 {
  if (!b) return [a[0], a[1], a[2]];
  return [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
}

export interface OutlinerElementItem {
  id: string;
  name: string;
  baseName: string;
  type: BlueprintElement['type'];
  category: ElementCategory;
  baseCategory: ElementCategory;
  materialSlot: MaterialSlotName | null;
  baseMaterialSlot: MaterialSlotName | null;
  hasMaterialSlotOverride: boolean;
  materialLabel: string;
  materialSwatch: string;
  groupId?: string;
  minDetail: number;
  baseMinDetail: number;
  maxDetail?: number;
  isHidden: boolean;
  basePosition: Vec3;
  baseRotation: Vec3;
  baseScale: Vec3;
  positionDelta?: Vec3;
  rotationDelta?: Vec3;
  scaleMult?: Vec3;
  effectivePosition: Vec3;
  effectiveRotation: Vec3;
  effectiveScale: Vec3;
  baseDeform?: Partial<DeformConfig>;
  deformOverride?: Partial<DeformConfig>;
  baseParams: Record<string, unknown>;
  effectiveParams: Record<string, unknown>;
  paramsPatch?: Record<string, unknown>;
}

export interface GroupTreeNode {
  group: ElementGroup;
  isCategory: boolean;
  children: GroupTreeNode[];
  directItems: OutlinerElementItem[];
  totalMatchingElements: number;
  effectivelyHidden: boolean;
}

export const ARCH_DETAIL_VARIANT_LABELS: Record<ArchDetailVariant, string> = {
  corbel: 'Кронштейн',
  shutter: 'Ставни',
  awning: 'Навес',
  wall_lantern: 'Настенный фонарь',
  quoin_column: 'Угловая кладка',
  roof_crest: 'Коньковый гребень',
  catenary_chain: 'Цепь / гирлянда',
  ivy_vine: 'Вьющийся плющ',
};

export const PROFILE_SWEEP_PRESET_LABELS: Record<ProfileSweepPreset, string> = {
  bevel_rect: 'Прямоугольник с фаской',
  cornice: 'Карниз',
  arch_rib: 'Ребро арки',
  molding: 'Молдинг',
  octagon: 'Восьмиугольник',
  custom: 'Свой контур',
};

export const FOLIAGE_SCATTER_SHAPE_LABELS: Record<FoliageScatterTreeShape, string> = {
  round: 'Округлые',
  layered: 'Ярусные',
  cypress: 'Кипарис',
  branching: 'Ветвистые',
};

export const FOLIAGE_EXCLUSION_SHAPE_LABELS: Record<FoliageExclusionShape, string> = {
  circle: 'Круг',
  ellipse: 'Овал',
  box: 'Контур',
};

export const IVY_ZONE_LABELS: Record<IvyTargetZone, string> = {
  walls: 'Стены',
  roof: 'Крыша',
  stone: 'Камень',
  wood: 'Дерево',
  all: 'Всё здание',
};

export const IVY_SIDE_LABELS: Record<IvyTargetSide, string> = {
  front: 'Фасад',
  rear: 'Тыл',
  left: 'Лево',
  right: 'Право',
  top: 'Верх',
};

export const IVY_GROWTH_LABELS: Record<IvyGrowthDirection, string> = {
  up: 'Вверх',
  down: 'Вниз',
  spread: 'Очагами',
};

export const STYLIZED_TREE_SHAPE_LABELS: Record<StylizedTreeParams['shape'], string> = {
  round: 'Круглая',
  layered: 'Ярусная',
  cypress: 'Кипарис',
  branching: 'Ветвистая',
};

export const NON_CONVERTIBLE_TO_POLYGON = new Set<BlueprintElement['type']>([
  'polygon_mesh',
  'glb_mesh',
  'energy_vfx',
  'water_surface',
  'light_glow',
  'particle_vfx',
  'foliage_scatter',
  'ivy_scatter',
]);

export const STYLIZED_SILHOUETTE_VALUES: Partial<DeformConfig> = {
  taper: 0.14,
  flare: 0.1,
  bulge: 0.08,
  bendX: 0.03,
  bendZ: 0,
  leanX: 0.02,
  leanZ: 0,
  sag: 0.06,
  twist: 0,
  jitter: 0.015,
};

export const STRICT_SILHOUETTE_VALUES: Partial<DeformConfig> = {
  taper: 0,
  flare: 0,
  bulge: 0,
  bendX: 0,
  bendZ: 0,
  leanX: 0,
  leanZ: 0,
  sag: 0,
  twist: 0,
  jitter: 0,
};

export interface DeformSliderSpec {
  key: keyof DeformConfig;
  label: string;
  min: number;
  max: number;
  step: number;
}

export const BUILDING_DEFORM_SLIDERS: DeformSliderSpec[] = [
  { key: 'taper', label: 'Расширение верха', min: -0.4, max: 0.5, step: 0.02 },
  { key: 'flare', label: 'Расклешение скатов', min: -0.35, max: 0.45, step: 0.02 },
  { key: 'bulge', label: 'Выпуклость / талия', min: -0.35, max: 0.4, step: 0.02 },
  { key: 'sag', label: 'Прогиб коньков', min: -0.3, max: 0.4, step: 0.02 },
  { key: 'bendX', label: 'Изгиб X', min: -0.35, max: 0.35, step: 0.02 },
  { key: 'bendZ', label: 'Изгиб Z', min: -0.35, max: 0.35, step: 0.02 },
  { key: 'leanX', label: 'Наклон X', min: -0.25, max: 0.25, step: 0.01 },
  { key: 'leanZ', label: 'Наклон Z', min: -0.25, max: 0.25, step: 0.01 },
  { key: 'jitter', label: 'Ручная неровность', min: 0, max: 0.08, step: 0.005 },
];

export const ELEMENT_DEFORM_SLIDERS: DeformSliderSpec[] = [
  { key: 'taper', label: 'Сужение / расширение', min: -0.5, max: 0.6, step: 0.02 },
  { key: 'flare', label: 'Расклешение', min: -0.4, max: 0.5, step: 0.02 },
  { key: 'bulge', label: 'Выпуклость', min: -0.4, max: 0.5, step: 0.02 },
  { key: 'sag', label: 'Прогиб середины', min: -0.4, max: 0.5, step: 0.02 },
  { key: 'bendX', label: 'Изгиб X', min: -0.45, max: 0.45, step: 0.02 },
  { key: 'bendZ', label: 'Изгиб Z', min: -0.45, max: 0.45, step: 0.02 },
  { key: 'leanX', label: 'Наклон X', min: -0.3, max: 0.3, step: 0.02 },
  { key: 'jitter', label: 'Живость', min: 0, max: 0.1, step: 0.005 },
];

export interface ArchDetailSliderSpec {
  key: keyof ArchDetailParams;
  label: string;
  min: number;
  max: number;
  step: number;
  decimals: number;
  defFallback: number;
}

export interface ChamferBlockSliderSpec {
  key: keyof ChamferBlockParams;
  label: string;
  min: number;
  max: number;
  step: number;
  decimals: number;
  scale?: number;
  suffix?: string;
  defFallback: number;
}

export const CHAMFER_BLOCK_SLIDERS: ChamferBlockSliderSpec[] = [
  { key: 'width', label: 'Ширина', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 1.0 },
  { key: 'height', label: 'Высота', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 0.6 },
  { key: 'depth', label: 'Глубина', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 0.8 },
  { key: 'taperTopX', label: 'Сужение X', min: 0.1, max: 2.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
  { key: 'taperTopZ', label: 'Сужение Z', min: 0.1, max: 2.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
  { key: 'slopeTopX', label: 'Наклон X', min: -1, max: 1, step: 0.05, decimals: 2, defFallback: 0 },
  { key: 'slopeTopZ', label: 'Наклон Z', min: -1, max: 1, step: 0.05, decimals: 2, defFallback: 0 },
  { key: 'bevelSize', label: 'Фаска', min: 0, max: 0.35, step: 0.01, decimals: 2, defFallback: 0.06 },
  { key: 'bendAngle', label: 'Изгиб', min: -Math.PI, max: Math.PI, step: 0.05, decimals: 0, scale: RAD_TO_DEG, suffix: '°', defFallback: 0 },
];

export interface ProfileSweepSliderSpec {
  key: keyof ProfileSweepParams;
  label: string;
  min: number;
  max: number;
  step: number;
  decimals: number;
  scale?: number;
  suffix?: string;
  defFallback: number;
}

export const PROFILE_SWEEP_SLIDERS: ProfileSweepSliderSpec[] = [
  { key: 'profileWidth', label: 'Ширина профиля', min: 0.03, max: 1.0, step: 0.01, decimals: 2, defFallback: 0.18 },
  { key: 'profileHeight', label: 'Высота профиля', min: 0.03, max: 1.0, step: 0.01, decimals: 2, defFallback: 0.22 },
  { key: 'scaleStart', label: 'Масштаб нач.', min: 0.1, max: 2.5, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
  { key: 'scaleEnd', label: 'Масштаб кон.', min: 0.1, max: 2.5, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
  { key: 'twist', label: 'Скручивание', min: -Math.PI * 2, max: Math.PI * 2, step: 0.1, decimals: 0, scale: RAD_TO_DEG, suffix: '°', defFallback: 0 },
  { key: 'tubularSegments', label: 'Сегменты', min: 4, max: 64, step: 2, decimals: 0, defFallback: 24 },
];

export const FOLIAGE_LAYER_SLIDERS: Array<{
  key: 'grassDensity' | 'bushDensity' | 'treeDensity' | 'flowerDensity';
  label: string;
  defFallback: number;
}> = [
  { key: 'grassDensity', label: 'Трава', defFallback: 1.0 },
  { key: 'bushDensity', label: 'Кусты', defFallback: 0.8 },
  { key: 'treeDensity', label: 'Деревья', defFallback: 0.6 },
  { key: 'flowerDensity', label: 'Цветы', defFallback: 0.7 },
];

export const FOLIAGE_AREA_SLIDERS: Array<{
  key: 'innerMargin' | 'outerRadius' | 'clustering' | 'groundY' | 'scaleMin' | 'scaleMax';
  label: string;
  min: number;
  max: number;
  step: number;
  decimals: number;
  displayScale?: number;
  suffix?: string;
  defFallback: number;
}> = [
  { key: 'innerMargin', label: 'Отступ от края', min: -2.0, max: 3.0, step: 0.05, decimals: 2, defFallback: 0.12 },
  { key: 'outerRadius', label: 'Радиус поляны', min: 0.4, max: 12, step: 0.1, decimals: 1, defFallback: 2.6 },
  { key: 'clustering', label: 'Кучкование', min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.55 },
  { key: 'groundY', label: 'Уровень земли Y', min: -2, max: 4, step: 0.05, decimals: 2, defFallback: 0 },
  { key: 'scaleMin', label: 'Мин. масштаб', min: 0.25, max: 2.5, step: 0.05, decimals: 2, suffix: '×', defFallback: 0.7 },
  { key: 'scaleMax', label: 'Макс. масштаб', min: 0.25, max: 3.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.35 },
];

export const IVY_SLIDERS: Array<{
  key:
    | 'strandCount'
    | 'climbLength'
    | 'branchiness'
    | 'droop'
    | 'leafDensity'
    | 'leafSize'
    | 'stemThickness'
    | 'surfaceOffset'
    | 'minHeightFrac'
    | 'maxHeightFrac'
    | 'flowerDensity';
  label: string;
  min: number;
  max: number;
  step: number;
  decimals: number;
  displayScale?: number;
  suffix?: string;
  roundInt?: boolean;
  defFallback: number;
}> = [
  { key: 'strandCount', label: 'Побеги', min: 2, max: 80, step: 1, decimals: 0, roundInt: true, defFallback: 24 },
  { key: 'climbLength', label: 'Длина роста', min: 0.3, max: 6.5, step: 0.1, decimals: 1, defFallback: 2.4 },
  { key: 'branchiness', label: 'Ветвистость', min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.48 },
  { key: 'droop', label: 'Свисание плетей', min: 0, max: 1.5, step: 0.05, decimals: 2, defFallback: 0.42 },
  { key: 'leafDensity', label: 'Густота листвы', min: 0.2, max: 2.5, step: 0.05, decimals: 0, displayScale: 100, suffix: '%', defFallback: 1.15 },
  { key: 'leafSize', label: 'Размер листьев', min: 0.05, max: 0.32, step: 0.01, decimals: 2, defFallback: 0.15 },
  { key: 'stemThickness', label: 'Толщина стебля', min: 0.005, max: 0.04, step: 0.002, decimals: 3, defFallback: 0.015 },
  { key: 'surfaceOffset', label: 'Отступ от стен', min: 0.005, max: 0.07, step: 0.003, decimals: 3, defFallback: 0.022 },
  { key: 'minHeightFrac', label: 'Мин. высота', min: 0, max: 1, step: 0.02, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.0 },
  { key: 'maxHeightFrac', label: 'Макс. высота', min: 0, max: 1, step: 0.02, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.92 },
  { key: 'flowerDensity', label: 'Цветки / почки', min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.14 },
];

export function createDefaultFoliageScatterElement() {
  return {
    id: 'foliage-scatter',
    name: 'Авто-озеленение вокруг здания',
    type: 'foliage_scatter' as const,
    category: 'foliage' as const,
    minDetail: 20,
    position: [0, 0, 0] as Vec3,
    params: {
      seed: Math.floor(Math.random() * 9999) + 1,
      density: 1.0,
      grassDensity: 1.0,
      bushDensity: 0.8,
      treeDensity: 0.6,
      flowerDensity: 0.7,
      exclusionShape: 'circle' as FoliageExclusionShape,
      innerMargin: 0.12,
      outerRadius: 2.6,
      scaleMin: 0.7,
      scaleMax: 1.35,
      clustering: 0.55,
      treeShapes: ['round', 'layered', 'cypress'] as FoliageScatterTreeShape[],
      hugWalls: true,
      groundY: 0,
    },
  };
}
