import {
  BuildingBlueprintSchema,
  ExportOptionsSchema,
  MATERIAL_SLOT_NAMES,
  type BlueprintElement,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type ElementGroup,
  type ElementOverride,
  type ExportOptions,
  type MaterialSlotName,
  type StudioState,
  type Vec3,
} from '../types/blueprint';
import { isElementVisibleAtDetail } from '../engine/DetailResolver';
import { isCategoryGroupId } from '../engine/groupTransform';
import { mergeBlueprintWithStudioState } from '../engine/stateMerge';
import type { BundledBuildingEntry } from '../portable/bundledData';
import {
  DEFAULT_EXPORT_OPTIONS,
  DEFAULT_INSPECTOR_WIDTH,
  MAX_CLIENT_BUILDING_CACHE,
  MAX_INSPECTOR_WIDTH,
  MIN_INSPECTOR_WIDTH,
  STORAGE_EXPORT_OPTIONS_KEY,
  STORAGE_INSPECTOR_WIDTH_KEY,
  type BuildingSummary,
  type CachedBuildingResponse,
  type StoreRuntimeContext,
} from './types';

export async function loadBundledBuildingsData(): Promise<BundledBuildingEntry[]> {
  if (typeof __PORTABLE_BUILD__ !== 'undefined' && __PORTABLE_BUILD__) {
    const mod = await import('../portable/bundledData');
    return mod.BUNDLED_BUILDINGS;
  }
  return [];
}

export function loadInitialInspectorWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_INSPECTOR_WIDTH;
  try {
    const raw = window.localStorage.getItem(STORAGE_INSPECTOR_WIDTH_KEY);
    if (!raw) return DEFAULT_INSPECTOR_WIDTH;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_INSPECTOR_WIDTH;
    return Math.max(MIN_INSPECTOR_WIDTH, Math.min(MAX_INSPECTOR_WIDTH, Math.round(parsed)));
  } catch {
    return DEFAULT_INSPECTOR_WIDTH;
  }
}

export function loadInitialExportOptions(): ExportOptions {
  const stored = readStorageJson<unknown>(STORAGE_EXPORT_OPTIONS_KEY, null);
  if (stored && typeof stored === 'object') {
    const parsed = ExportOptionsSchema.safeParse(stored);
    if (parsed.success) {
      return parsed.data;
    }
  }
  return { ...DEFAULT_EXPORT_OPTIONS };
}

export function cloneState<T>(value: T): T {
  return structuredClone(value);
}

export function parseTrustedServerBlueprint(raw: unknown): BuildingBlueprint {
  if (
    raw &&
    typeof raw === 'object' &&
    (raw as { schemaVersion?: unknown }).schemaVersion === 1 &&
    Array.isArray((raw as { elements?: unknown }).elements)
  ) {
    return raw as BuildingBlueprint;
  }
  return BuildingBlueprintSchema.parse(raw);
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function normalizeAngleDeg(deg: number): number {
  const mod = ((deg % 360) + 360) % 360;
  const rounded = Math.round(mod * 10) / 10;
  return rounded >= 360 || Object.is(rounded, -0) ? 0 : rounded;
}

export function countManualEdits(
  blueprint: BuildingBlueprint | null,
  studioState: StudioState | null,
): number {
  if (!blueprint || !studioState) return 0;
  let count =
    Object.keys(studioState.elementOverrides).length +
    Object.keys(studioState.materialOverrides).length +
    Object.keys(studioState.materialLabels ?? {}).length +
    Object.keys(studioState.groups ?? {}).length +
    studioState.userAddedElements.length;
  if (normalizeAngleDeg(studioState.buildingRotationY ?? 0) !== 0) {
    count += 1;
  }
  if (studioState.detailLevel !== blueprint.defaultDetailLevel) {
    count += 1;
  }
  return count;
}

export function isVecEqual(a: Vec3, b: Vec3, eps = 1e-4): boolean {
  return (
    Math.abs(a[0] - b[0]) < eps &&
    Math.abs(a[1] - b[1]) < eps &&
    Math.abs(a[2] - b[2]) < eps
  );
}

export function cleanOverrideObject(ov: ElementOverride): ElementOverride | null {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ov)) {
    if (v === undefined) continue;
    if (k === 'positionDelta' && Array.isArray(v) && isVecEqual(v as Vec3, [0, 0, 0])) continue;
    if (k === 'rotationDelta' && Array.isArray(v) && isVecEqual(v as Vec3, [0, 0, 0])) continue;
    if (k === 'scaleMult' && Array.isArray(v) && isVecEqual(v as Vec3, [1, 1, 1])) continue;
    if (k === 'deleted' && v === false) continue;
    if (k === 'hidden' && v === false) continue;
    cleaned[k] = v;
  }
  return Object.keys(cleaned).length > 0 ? (cleaned as ElementOverride) : null;
}

export function cleanNestedLayer<T extends Record<string, unknown>>(obj: T | undefined): T | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) cleaned[k] = v;
  }
  return Object.keys(cleaned).length > 0 ? (cleaned as T) : undefined;
}

export function cleanMaterialOverride(ov: CustomMaterialOverride | null): CustomMaterialOverride | null {
  if (!ov) return null;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ov)) {
    if (v === undefined) continue;
    if (k === 'colorLayer' || k === 'pbrLayer' || k === 'stylizedLayer') {
      const nested = cleanNestedLayer(v as Record<string, unknown>);
      if (nested) cleaned[k] = nested;
    } else {
      cleaned[k] = v;
    }
  }
  return Object.keys(cleaned).length > 0 ? (cleaned as CustomMaterialOverride) : null;
}

const VALID_SLOT_SET = new Set<string>(MATERIAL_SLOT_NAMES);
const SLOT_ORDER_MAP = new Map<string, number>(MATERIAL_SLOT_NAMES.map((s, i) => [s, i]));

export function inferElementMaterialSlots(el: BlueprintElement): MaterialSlotName[] {
  const slots = new Set<MaterialSlotName>();
  if (el.materialSlot && VALID_SLOT_SET.has(el.materialSlot)) {
    slots.add(el.materialSlot);
  }
  const p = el.params as Record<string, unknown>;
  switch (el.type) {
    case 'masonry_base':
      slots.add('stone');
      if (p.grassInset) slots.add('grass');
      break;
    case 'stone_stairs':
      slots.add('stone');
      break;
    case 'facade_wall':
      slots.add('wall');
      slots.add('trim');
      if (p.quoins !== false || (typeof p.plinthHeight === 'number' && p.plinthHeight > 0)) slots.add('stone');
      if (p.openings && typeof p.openings === 'object') {
        const hasOpenings = Object.values(p.openings as Record<string, unknown[]>).some(
          (arr) => Array.isArray(arr) && arr.length > 0,
        );
        if (hasOpenings) slots.add('glass');
      }
      if (p.doors && typeof p.doors === 'object') {
        for (const list of Object.values(p.doors as Record<string, Array<{ material?: string; frameMaterial?: string }>>)) {
          if (!Array.isArray(list)) continue;
          for (const d of list) {
            slots.add((d.material as MaterialSlotName) ?? 'wood');
            slots.add((d.frameMaterial as MaterialSlotName) ?? 'stone');
          }
        }
      }
      break;
    case 'pitched_roof':
      slots.add('roof');
      slots.add('trim');
      if (typeof p.gableMaterial === 'string' && VALID_SLOT_SET.has(p.gableMaterial)) {
        slots.add(p.gableMaterial as MaterialSlotName);
      } else {
        slots.add('wall');
      }
      if (p.endFinials) slots.add('gold');
      break;
    case 'hip_roof':
      slots.add('roof');
      slots.add('trim');
      if (p.endFinials) slots.add('gold');
      break;
    case 'dormer':
      slots.add('wall');
      slots.add('roof');
      slots.add('trim');
      slots.add('glass');
      if (p.finial) slots.add('gold');
      break;
    case 'round_tower':
      slots.add('wall');
      slots.add('stone');
      slots.add('trim');
      if (typeof p.spireHeight === 'number' ? p.spireHeight > 0 : true) slots.add('roof');
      if (Array.isArray(p.windowRows) && p.windowRows.length > 0) slots.add('glass');
      if (p.finial !== false) slots.add('gold');
      break;
    case 'bartizan':
      slots.add('wall');
      slots.add('trim');
      slots.add('roof');
      if (typeof p.windowCount === 'number' ? p.windowCount > 0 : true) slots.add('glass');
      if (p.finial !== false) slots.add('gold');
      break;
    case 'gatehouse':
      slots.add('wall');
      slots.add('stone');
      slots.add('trim');
      slots.add('roof');
      if (p.hasDoor !== false) slots.add('wood');
      if (p.upperWindow !== false) slots.add('glass');
      break;
    case 'oriel_bay':
      slots.add('wall');
      slots.add('trim');
      slots.add('roof');
      slots.add('glass');
      if (p.finial) slots.add('gold');
      break;
    case 'balcony':
      slots.add('stone');
      slots.add('trim');
      if (typeof p.canopyHeight === 'number' && p.canopyHeight > 0) slots.add('roof');
      break;
    case 'buttress':
      slots.add('stone');
      slots.add('trim');
      break;
    case 'glass_vault':
      slots.add('glass');
      slots.add(
        typeof p.ribMaterial === 'string' && VALID_SLOT_SET.has(p.ribMaterial)
          ? (p.ribMaterial as MaterialSlotName)
          : 'trim',
      );
      break;
    case 'dome':
      slots.add('roof');
      slots.add('trim');
      if (p.finial !== false) slots.add('gold');
      break;
    case 'floating_rock_island':
      slots.add('stone');
      if (p.grassCap !== false) slots.add('grass');
      break;
    case 'curved_arcade_ring':
      slots.add('wall');
      slots.add(
        typeof p.archTrimSlot === 'string' && VALID_SLOT_SET.has(p.archTrimSlot)
          ? (p.archTrimSlot as MaterialSlotName)
          : 'trim',
      );
      if (typeof p.backingSlot === 'string' && VALID_SLOT_SET.has(p.backingSlot)) {
        slots.add(p.backingSlot as MaterialSlotName);
      }
      break;
    case 'ornate_crown':
      slots.add(
        typeof p.trimSlot === 'string' && VALID_SLOT_SET.has(p.trimSlot)
          ? (p.trimSlot as MaterialSlotName)
          : 'gold',
      );
      slots.add(
        typeof p.accentSlot === 'string' && VALID_SLOT_SET.has(p.accentSlot)
          ? (p.accentSlot as MaterialSlotName)
          : 'crystal',
      );
      break;
    case 'stylized_tree':
      slots.add('wood');
      slots.add('foliage');
      break;
    case 'stylized_bush':
      slots.add('grass');
      if (p.flowers) slots.add('accent');
      break;
    case 'flower_bed':
      slots.add(
        typeof p.borderMaterial === 'string' && VALID_SLOT_SET.has(p.borderMaterial)
          ? (p.borderMaterial as MaterialSlotName)
          : 'stone',
      );
      slots.add('grass');
      slots.add('accent');
      break;
    case 'foliage_scatter':
      if ((p.grassDensity as number | undefined) !== 0 || (p.bushDensity as number | undefined) !== 0) {
        slots.add('grass');
      }
      if ((p.treeDensity as number | undefined) !== 0) {
        slots.add('wood');
        slots.add('foliage');
      }
      if ((p.flowerDensity as number | undefined) !== 0) {
        slots.add('accent');
      }
      break;
    case 'ivy_scatter':
      slots.add(el.materialSlot ?? 'foliage');
      slots.add('wood');
      if ((p.flowerDensity as number | undefined) !== 0) {
        slots.add('accent');
      }
      break;
    case 'organic_timber':
      if (!el.materialSlot) slots.add('wood');
      break;
    case 'layered_rock':
      if (!el.materialSlot) slots.add('stone');
      if (p.mossCap !== false) slots.add('grass');
      break;
    case 'tapered_curve':
    case 'profile_sweep':
      if (!el.materialSlot) slots.add('trim');
      break;
    case 'chamfer_block':
      if (!el.materialSlot) slots.add('stone');
      break;
    case 'arch_detail': {
      const variant = typeof p.variant === 'string' ? p.variant : 'corbel';
      if (variant === 'shutter') {
        if (!el.materialSlot) slots.add('wood');
        slots.add('stone');
      } else if (variant === 'awning') {
        if (!el.materialSlot) slots.add('accent');
        slots.add('wood');
      } else if (variant === 'wall_lantern') {
        if (!el.materialSlot) slots.add('stone');
        slots.add('glass');
      } else if (variant === 'roof_crest') {
        if (!el.materialSlot) slots.add('trim');
      } else if (variant === 'catenary_chain') {
        if (!el.materialSlot) slots.add('trim');
        slots.add('accent');
      } else if (variant === 'ivy_vine') {
        if (!el.materialSlot) slots.add('foliage');
        slots.add('wood');
      } else {
        if (!el.materialSlot) slots.add('stone');
      }
      break;
    }
    case 'polygon_mesh':
      if (!el.materialSlot) slots.add('wall');
      if (Array.isArray(p.faceSlots)) {
        for (const s of p.faceSlots) {
          if (typeof s === 'string' && VALID_SLOT_SET.has(s)) {
            slots.add(s as MaterialSlotName);
          }
        }
      }
      break;
    case 'loft_mesh':
      if (!el.materialSlot) slots.add('wall');
      break;
    case 'prop':
    case 'custom_extrude':
    case 'custom_lathe':
      if (!el.materialSlot) slots.add(el.type === 'prop' ? 'wood' : 'wall');
      break;
    case 'glb_mesh': {
      const slotMap = p.materialSlotMap;
      if (slotMap && typeof slotMap === 'object' && !Array.isArray(slotMap)) {
        for (const s of Object.values(slotMap as Record<string, unknown>)) {
          if (typeof s === 'string' && VALID_SLOT_SET.has(s)) {
            slots.add(s as MaterialSlotName);
          }
        }
      }
      if (slots.size === 0 && !el.materialSlot) {
        slots.add('wall');
      }
      break;
    }
    case 'energy_vfx':
    case 'water_surface':
    case 'light_glow':
    case 'particle_vfx':
      break;
  }
  return Array.from(slots);
}

/**
 * Returns the primary material slot currently assigned to an element (explicit override/base
 * `materialSlot` first, falling back to the generator's main inferred slot). Returns `null`
 * for pure procedural shader elements (`energy_vfx`, `water_surface`).
 */
export function getPrimaryMaterialSlot(
  el: Pick<BlueprintElement, 'type' | 'materialSlot' | 'params'>,
): MaterialSlotName | null {
  if (el.materialSlot && VALID_SLOT_SET.has(el.materialSlot)) {
    return el.materialSlot;
  }
  const slots = inferElementMaterialSlots(el as BlueprintElement);
  return slots[0] ?? null;
}

/**
 * Pure fallback derivation of active visible material slots & element counts from
 * `blueprint` + `studioState` (used before `SceneManager` mounts and in headless tests).
 */
export function deriveUsedMaterialSlotsFromData(
  blueprint: BuildingBlueprint | null,
  studioState: StudioState | null,
): { slots: MaterialSlotName[]; counts: Record<string, number> } {
  if (!blueprint || !studioState) {
    return { slots: [], counts: {} };
  }
  const merged = mergeBlueprintWithStudioState(blueprint, studioState);
  const clampedDetail = Math.max(0, Math.min(100, studioState.detailLevel));
  const countMap = new Map<MaterialSlotName, number>();

  for (const el of merged.elements) {
    if (el.isDeleted || el.isHidden || !isElementVisibleAtDetail(el, clampedDetail)) continue;
    const elSlots = inferElementMaterialSlots(el);
    for (const s of elSlots) {
      countMap.set(s, (countMap.get(s) ?? 0) + 1);
    }
  }

  const slots = Array.from(countMap.keys()).sort(
    (a, b) => (SLOT_ORDER_MAP.get(a) ?? 99) - (SLOT_ORDER_MAP.get(b) ?? 99),
  );
  const counts: Record<string, number> = {};
  for (const s of slots) {
    counts[s] = countMap.get(s) ?? 0;
  }
  return { slots, counts };
}

export function cleanElementGroup(
  grp: ElementGroup,
  defaultCategoryName?: string,
): ElementGroup | null {
  const isCat = grp.source === 'category' || isCategoryGroupId(grp.id);
  const next: ElementGroup = {
    id: grp.id,
    name: grp.name,
    memberIds: [...grp.memberIds],
    pivot: [...grp.pivot] as Vec3,
  };
  if (grp.parentGroupId) {
    next.parentGroupId = grp.parentGroupId;
  }
  if (grp.source) {
    next.source = grp.source;
  }
  if (grp.categoryKey) {
    next.categoryKey = grp.categoryKey;
  }
  if (grp.positionDelta && !isVecEqual(grp.positionDelta, [0, 0, 0])) {
    next.positionDelta = [...grp.positionDelta] as Vec3;
  }
  if (grp.rotationDelta && !isVecEqual(grp.rotationDelta, [0, 0, 0])) {
    next.rotationDelta = [...grp.rotationDelta] as Vec3;
  }
  if (grp.scaleMult && !isVecEqual(grp.scaleMult, [1, 1, 1])) {
    next.scaleMult = [...grp.scaleMult] as Vec3;
  }
  if (grp.hidden) {
    next.hidden = true;
  }
  const cleanedMat = cleanMaterialOverride(grp.customMaterial ?? null);
  if (cleanedMat) {
    next.customMaterial = cleanedMat;
  }
  // Drop untouched sparse auto-category group entries so studio-state.json & manual edit count stay clean
  if (
    isCat &&
    !next.parentGroupId &&
    !next.positionDelta &&
    !next.rotationDelta &&
    !next.scaleMult &&
    !next.hidden &&
    !next.customMaterial &&
    defaultCategoryName !== undefined &&
    next.name === defaultCategoryName
  ) {
    return null;
  }
  return next;
}

export function pruneIdsFromGroups(
  groups: Record<string, ElementGroup>,
  removedIds: Set<string>,
): Record<string, ElementGroup> {
  const candidates = new Map<string, ElementGroup>();
  for (const [gid, grp] of Object.entries(groups)) {
    if (grp.source === 'category' || isCategoryGroupId(gid)) {
      candidates.set(gid, grp);
      continue;
    }
    const kept = grp.memberIds.filter((id) => !removedIds.has(id));
    candidates.set(gid, kept.length === grp.memberIds.length ? grp : { ...grp, memberIds: kept });
  }

  // Keep every category group + every user group that still has direct members OR a surviving child subgroup
  const keptIds = new Set<string>();
  for (const [gid, grp] of candidates.entries()) {
    if (grp.source === 'category' || isCategoryGroupId(gid) || grp.memberIds.length > 0) {
      keptIds.add(gid);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [gid, grp] of candidates.entries()) {
      if (keptIds.has(gid)) continue;
      for (const kid of keptIds) {
        if (candidates.get(kid)?.parentGroupId === gid) {
          keptIds.add(gid);
          changed = true;
          break;
        }
      }
    }
  }

  const nextGroups: Record<string, ElementGroup> = {};
  for (const gid of keptIds) {
    nextGroups[gid] = candidates.get(gid)!;
  }
  return nextGroups;
}

export function generateUniqueElementId(baseId: string, existingIds: Set<string>): string {
  const sanitized = baseId.replace(/[^a-zA-Z0-9_-]/g, '-');
  if (!existingIds.has(sanitized)) return sanitized;
  let counter = 2;
  while (existingIds.has(`${sanitized}-${counter}`)) {
    counter++;
  }
  return `${sanitized}-${counter}`;
}

export function generateCopySlugAndName(
  source: BuildingBlueprint,
  existingSlugs: Set<string>,
  customName?: string,
): { newSlug: string; newName: string } {
  const baseSlug = source.slug.replace(/-baked-\d+$/, '').replace(/-copy(?:-\d+)?$/, '') || 'b';
  let idx = 1;
  let candidateSlug = `${baseSlug.slice(0, 56)}-baked-1`;
  while (idx <= 9999) {
    const suffix = `-baked-${idx}`;
    const maxPrefixLen = Math.max(1, 64 - suffix.length);
    const trimmedPrefix = baseSlug.slice(0, maxPrefixLen).replace(/-+$/, '') || 'b';
    const candidate = `${trimmedPrefix}${suffix}`;
    if (!existingSlugs.has(candidate)) {
      candidateSlug = candidate;
      break;
    }
    idx++;
  }

  const trimmedCustom = customName?.trim();
  const baseName =
    source.name.replace(/\s*\(копия(?:\s+#?\d+)?\)\s*$/, '').trim() || source.name;
  const newName =
    trimmedCustom && trimmedCustom.length > 0
      ? trimmedCustom.slice(0, 120)
      : `${baseName} (копия #${idx})`.slice(0, 120);

  return { newSlug: candidateSlug, newName };
}

export function summaryFromBlueprint(bp: BuildingBlueprint, updatedAt?: string): BuildingSummary {
  return {
    slug: bp.slug,
    name: bp.name,
    footprint: { width: bp.footprint.width, depth: bp.footprint.depth },
    elementCount: bp.elements.length,
    updatedAt,
  };
}

export function resolveEffectiveReferenceUrl(
  blueprint: BuildingBlueprint | null,
  studioState: StudioState | null,
  fallbackUrl?: string | null,
): string | null {
  if (studioState && studioState.referenceImage === null) {
    return null;
  }
  if (typeof studioState?.referenceImage === 'string' && studioState.referenceImage.length > 0) {
    return studioState.referenceImage;
  }
  if (typeof fallbackUrl === 'string' && fallbackUrl.length > 0) {
    return fallbackUrl;
  }
  if (typeof blueprint?.referenceImage === 'string' && blueprint.referenceImage.length > 0) {
    return blueprint.referenceImage;
  }
  return null;
}

export function waitFrames(frames = 2, settleMs = 100): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setTimeout(resolve, settleMs);
      return;
    }
    let remaining = frames;
    const tick = () => {
      remaining--;
      if (remaining <= 0) {
        setTimeout(resolve, settleMs);
      } else {
        window.requestAnimationFrame(tick);
      }
    };
    window.requestAnimationFrame(tick);
  });
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

export function getSafeStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStorageJson<T>(key: string, fallback: T): T {
  const storage = getSafeStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStorageJson(key: string, value: unknown): boolean {
  const storage = getSafeStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function stripUpdatedAt(st: StudioState): string {
  const { updatedAt: _u, ...rest } = st;
  return JSON.stringify(rest);
}

export function createOfflineStarterBlueprint(): BuildingBlueprint {
  return BuildingBlueprintSchema.parse({
    slug: 'starter-pavilion',
    name: 'Стартовый павильон',
    description: 'Локальный демонстрационный чертёж.',
    footprint: { width: 4, depth: 4 },
    elements: [
      {
        id: 'base-plinth',
        name: 'Каменное основание',
        type: 'masonry_base',
        category: 'structure',
        position: [0, 0, 0],
        params: { width: 4, depth: 4, height: 0.45, grassInset: true },
      },
      {
        id: 'main-hall',
        name: 'Главный корпус',
        type: 'facade_wall',
        category: 'structure',
        position: [-0.2, 0.45, 0],
        params: {
          width: 2.6,
          height: 2.1,
          depth: 2.2,
          openings: {
            front: [{ rowY: 0.65, count: 3, width: 0.34, height: 0.56, style: 'arched' }],
            right: [{ rowY: 0.65, count: 2, width: 0.34, height: 0.56, style: 'arched' }],
          },
        },
      },
      {
        id: 'main-roof',
        name: 'Черепичная крыша',
        type: 'pitched_roof',
        category: 'structure',
        position: [-0.2, 2.55, 0],
        params: { width: 2.7, depth: 2.3, height: 1.25, shingles: true, ridgeCap: true },
      },
      {
        id: 'corner-tower',
        name: 'Угловая башня',
        type: 'round_tower',
        category: 'structure',
        position: [1.15, 0.45, -0.75],
        params: { radius: 0.55, height: 2.7, spireHeight: 1.35, crenellations: true, finial: true },
      },
      {
        id: 'front-tree',
        name: 'Осеннее дерево',
        type: 'stylized_tree',
        category: 'foliage',
        minDetail: 30,
        position: [-1.45, 0.45, 1.35],
        params: { height: 1.45, canopyColor: '#e64539', seed: 3 },
      },
    ],
  });
}

export function createStoreRuntimeContext(): StoreRuntimeContext {
  const buildingResponseCache = new Map<string, CachedBuildingResponse>();

  const runtime: StoreRuntimeContext = {
    bridgeEnabled: false,
    ws: null,
    reconnectTimer: null,
    reconnectAttempt: 0,
    disposed: false,
    saveTimer: null,
    inFlightSaves: 0,
    lastSavedServerUpdatedAt: null,
    lastSentStudioJson: null,
    lastSaveErrorToastAt: 0,
    beforeUnloadListener: null,
    toastSeq: 0,

    localBlueprints: new Map<string, BuildingBlueprint>(),
    localStates: new Map<string, StudioState>(),
    localReferences: new Map<string, string>(),
    baseReferenceFallback: null,

    buildingResponseCache,
    prefetchTimer: null,
    loadBuildingSeq: 0,
    activeLoadAbortController: null,

    batchSnapshot: null,
    batchDirty: false,

    abortInFlightLoad: () => {
      runtime.loadBuildingSeq++;
      if (runtime.activeLoadAbortController) {
        runtime.activeLoadAbortController.abort();
        runtime.activeLoadAbortController = null;
      }
    },

    cacheBuildingResponse: (slug: string, entry: CachedBuildingResponse) => {
      if (buildingResponseCache.has(slug)) {
        buildingResponseCache.delete(slug);
      } else if (buildingResponseCache.size >= MAX_CLIENT_BUILDING_CACHE) {
        const oldest = buildingResponseCache.keys().next().value;
        if (oldest !== undefined) buildingResponseCache.delete(oldest);
      }
      buildingResponseCache.set(slug, entry);
    },

    invalidateBuildingResponseCache: (slug?: string) => {
      if (slug) buildingResponseCache.delete(slug);
      else buildingResponseCache.clear();
    },
  };

  return runtime;
}
