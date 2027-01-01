import {
  CATEGORY_DEFAULT_MIN_DETAIL,
  type BlueprintElement,
  type DoorSpecInput,
  type ElementCategory,
  type GlbMeshParams,
  type MaterialSlotName,
  type WindowSpecInput,
  type WindowStyle,
} from '../types/blueprint';

export { CATEGORY_DEFAULT_MIN_DETAIL };

export const OPENING_WALL_MARGIN = 0.12;
export const OPENING_MIN_GAP = 0.08;
export const OPENING_MIN_WIDTH = 0.12;

export interface ResolvedOpeningRow {
  rowY: number;
  count: number;
  width: number;
  height: number;
  style: WindowStyle;
  mullions: boolean;
  hasSill: boolean;
  frameDepth: number;
  offsetX: number;
  glowing: boolean;
  glassColor?: string;
  frameMaterial: MaterialSlotName;
  positionsX: number[];
}

export interface ResolvedDoor {
  offsetX: number;
  width: number;
  height: number;
  style: WindowStyle;
  doubleDoor: boolean;
  hasKeystone: boolean;
  frameDepth: number;
  material: MaterialSlotName;
  frameMaterial: MaterialSlotName;
}

export interface TowerDetailSettings {
  showCrenellations: boolean;
  showCorbels: boolean;
  showFinial: boolean;
  shingleRowsScale: number;
  windowScale: number;
  windowCountFactor: number;
}

export interface RoofDetailSettings {
  showShingles: boolean;
  showRidgeCap: boolean;
  shingleRowsScale: number;
}

function clampDetail(detailLevel: number): number {
  if (!Number.isFinite(detailLevel)) return 100;
  return Math.max(0, Math.min(100, detailLevel));
}

/**
 * Resolves the active GLB asset URL and cache bucket for a `glb_mesh` element at
 * a given `detailLevel` (0..100). When `lods` is empty/omitted, returns the base
 * `url` and `'static'` bucket for zero-overhead backwards compatibility.
 */
export function resolveGlbLodUrl(
  params: Pick<GlbMeshParams, 'url' | 'lods'>,
  detailLevel: number,
): { url: string; bucket: string } {
  const lods = params.lods;
  if (!lods || lods.length === 0) {
    return { url: params.url, bucket: 'static' };
  }
  const d = clampDetail(detailLevel);
  const sorted = [...lods].sort((a, b) => a.maxDetail - b.maxDetail);
  for (const lod of sorted) {
    if (d <= lod.maxDetail) {
      return { url: lod.url, bucket: `glb_lod_${lod.maxDetail}` };
    }
  }
  return { url: params.url, bucket: 'glb_full' };
}

export function isElementVisibleAtDetail(
  element: Pick<BlueprintElement, 'category' | 'minDetail' | 'maxDetail'>,
  detailLevel: number,
): boolean {
  const detail = clampDetail(detailLevel);
  const minDetail =
    element.minDetail ?? CATEGORY_DEFAULT_MIN_DETAIL[element.category as ElementCategory] ?? 0;
  if (detail < minDetail) return false;
  if (element.maxDetail !== undefined && detail > element.maxDetail) return false;
  return true;
}

/**
 * Resolves a parametric window row across detailLevel (0..100), performing
 * adaptive consolidation (e.g. 3 -> 2 -> 1 iconic enlarged opening) while
 * strictly clamping widths and X centers inside safe wall margins so 2D
 * ExtrudeGeometry cutout holes never touch, overlap, or breach the wall edges.
 */
export function resolveOpeningRow(
  spec: WindowSpecInput,
  wallWidth: number,
  detailLevel: number,
): ResolvedOpeningRow | null {
  const detail = clampDetail(detailLevel);
  if (!Number.isFinite(wallWidth) || wallWidth <= 0) return null;

  const secondary = spec.secondary ?? false;
  if (secondary && detail < 45) return null;

  const baseCount = Math.max(1, Math.round(spec.count ?? 1));
  const baseWidth = Math.max(0.05, spec.width ?? 0.36);
  const baseHeight = Math.max(0.05, spec.height ?? 0.56);
  const style: WindowStyle = spec.style ?? 'arched';
  const baseMullions = spec.mullions ?? true;
  const hasSill = spec.hasSill ?? true;
  const baseFrameDepth = spec.frameDepth ?? 0.08;
  const offsetX = spec.offsetX ?? 0;
  const glowing = spec.glowing ?? true;
  const frameMaterial: MaterialSlotName = spec.frameMaterial ?? 'trim';

  let count: number;
  let width: number;
  let height: number;
  let mullions: boolean;
  let frameDepth: number;

  if (spec.detailVariants && spec.detailVariants.length > 0) {
    const sorted = [...spec.detailVariants].sort((a, b) => b.minDetail - a.minDetail);
    const matched = sorted.find((v) => detail >= v.minDetail);
    if (!matched || matched.count <= 0) return null;

    count = Math.max(1, Math.round(matched.count));
    width = baseWidth * (matched.widthScale ?? 1);
    height = baseHeight * (matched.heightScale ?? 1);
    mullions = matched.mullions ?? (detail >= 35 ? baseMullions : false);
    frameDepth = detail < 35 ? baseFrameDepth * 1.2 : detail < 70 ? baseFrameDepth * 1.1 : baseFrameDepth;
  } else if (detail >= 70) {
    count = baseCount;
    width = baseWidth;
    height = baseHeight;
    mullions = baseMullions;
    frameDepth = baseFrameDepth;
  } else if (detail >= 35) {
    if (baseCount >= 3) {
      count = Math.max(2, Math.ceil(baseCount * 0.6));
      width = baseWidth * 1.32;
      height = baseHeight * 1.15;
    } else {
      count = baseCount;
      width = baseWidth * 1.15;
      height = baseHeight * 1.08;
    }
    mullions = baseMullions;
    frameDepth = baseFrameDepth * 1.1;
  } else {
    if (baseCount >= 2) {
      count = 1;
      width = baseWidth * (baseCount >= 3 ? 1.72 : 1.48);
      height = baseHeight * (baseCount >= 3 ? 1.28 : 1.18);
    } else {
      count = 1;
      width = baseWidth * 1.25;
      height = baseHeight * 1.15;
    }
    mullions = false;
    frameDepth = baseFrameDepth * 1.22;
  }

  // Enforce safe wall margin and minimum solid pier gap between cutouts
  const availableSpan = wallWidth - 2 * OPENING_WALL_MARGIN;
  if (availableSpan < OPENING_MIN_WIDTH) {
    return null;
  }

  // Reduce count if openings cannot fit even at minimum usable width
  while (count > 1) {
    const maxWidthForCount = (availableSpan - (count - 1) * OPENING_MIN_GAP) / count;
    if (maxWidthForCount >= OPENING_MIN_WIDTH) break;
    count--;
  }

  const maxAllowedWidth = (availableSpan - (count - 1) * OPENING_MIN_GAP) / count;
  width = Math.min(width, maxAllowedWidth);
  if (width < 0.08) {
    return null;
  }

  // Compute safe centered X positions strictly inside [-availableSpan/2, +availableSpan/2]
  const positionsX: number[] = [];
  if (count === 1) {
    const maxShift = Math.max(0, availableSpan / 2 - width / 2);
    const cx = Math.max(-maxShift, Math.min(maxShift, offsetX));
    positionsX.push(cx);
  } else {
    const maxPossibleGap = (availableSpan - count * width) / (count - 1);
    const defaultGap = (availableSpan - count * width) / (count + 0.5);
    const desiredGap =
      spec.spacing !== undefined ? spec.spacing - width : Math.max(OPENING_MIN_GAP, defaultGap);
    const gap = Math.max(OPENING_MIN_GAP, Math.min(maxPossibleGap, desiredGap));
    const groupSpan = count * width + (count - 1) * gap;
    const maxShift = Math.max(0, (availableSpan - groupSpan) / 2);
    const clampedOffset = Math.max(-maxShift, Math.min(maxShift, offsetX));
    const startX = clampedOffset - groupSpan / 2 + width / 2;
    for (let i = 0; i < count; i++) {
      positionsX.push(startX + i * (width + gap));
    }
  }

  return {
    rowY: spec.rowY,
    count,
    width,
    height,
    style,
    mullions,
    hasSill,
    frameDepth,
    offsetX,
    glowing,
    glassColor: spec.glassColor,
    frameMaterial,
    positionsX,
  };
}

/**
 * Resolves wall doors across detailLevel, dropping secondary doors at low detail
 * and clamping door widths safely within wall margins.
 */
export function resolveDoorList(
  doors: DoorSpecInput[] | undefined,
  wallWidth: number,
  detailLevel: number,
): ResolvedDoor[] {
  if (!doors || doors.length === 0) return [];
  const detail = clampDetail(detailLevel);
  const availableSpan = wallWidth - 2 * OPENING_WALL_MARGIN;
  if (availableSpan < 0.2) return [];

  const filtered = doors.filter((d, idx) => {
    if (d.secondary && detail < 45) return false;
    // At very low detail (< 35), keep only the primary entrance if multiple doors exist
    if (detail < 35 && idx > 0) return false;
    return true;
  });

  const widthScale = detail < 35 ? 1.12 : 1.0;
  return filtered.map((d) => {
    const rawWidth = (d.width ?? 0.55) * widthScale;
    const width = Math.min(rawWidth, availableSpan);
    const maxShift = Math.max(0, availableSpan / 2 - width / 2);
    const offsetX = Math.max(-maxShift, Math.min(maxShift, d.offsetX ?? 0));
    return {
      offsetX,
      width,
      height: d.height ?? 0.95,
      style: d.style ?? 'arched',
      doubleDoor: d.doubleDoor ?? true,
      hasKeystone: detail >= 35 ? (d.hasKeystone ?? true) : false,
      frameDepth: d.frameDepth ?? 0.1,
      material: d.material ?? 'wood',
      frameMaterial: d.frameMaterial ?? 'stone',
    };
  });
}

export function resolveTowerDetail(detailLevel: number): TowerDetailSettings {
  const d = clampDetail(detailLevel);
  return {
    showCrenellations: d >= 45,
    showCorbels: d >= 50,
    showFinial: d >= 30,
    shingleRowsScale: d >= 70 ? 1.0 : d >= 35 ? 0.65 : 0.4,
    windowScale: d >= 70 ? 1.0 : d >= 35 ? 1.25 : 1.5,
    windowCountFactor: d >= 70 ? 1.0 : d >= 35 ? 0.7 : 0.45,
  };
}

export function resolveRoofDetail(detailLevel: number): RoofDetailSettings {
  const d = clampDetail(detailLevel);
  return {
    showShingles: d >= 30,
    showRidgeCap: d >= 20,
    shingleRowsScale: d >= 70 ? 1.0 : d >= 35 ? 0.65 : 0.4,
  };
}

/**
 * Returns a discrete geometry-cache bucket key for an element at `detailLevel` (0..100).
 * - Static-geometry types ALWAYS return `'static'` (never rebuilt when detailLevel changes;
 *   only `group.visible` is toggled).
 * - Adaptive types (`facade_wall`, `round_tower`, `pitched_roof`, `hip_roof`, `gatehouse`)
 *   collapse 101 slider values into only 2–6 discrete buckets matching their exact resolved geometry.
 */
export function getElementDetailBucket(
  element: BlueprintElement,
  detailLevel: number,
): string {
  const d = clampDetail(detailLevel);

  switch (element.type) {
    case 'facade_wall': {
      const p = element.params;
      const w = Math.max(0.35, p.width);
      const depth = Math.max(0.35, p.depth);
      const faces = ['front', 'right', 'back', 'left'] as const;
      const parts: string[] = [];

      for (const face of faces) {
        const rawW = face === 'left' || face === 'right' ? depth : w;
        const panelWidth =
          face === 'left' || face === 'right' ? Math.max(0.2, rawW - 0.008) : rawW;

        const doors = resolveDoorList(p.doors?.[face], panelWidth, d);
        const doorSig =
          doors.length === 0
            ? ''
            : doors
                .map((dr) => `${dr.width.toFixed(3)}:${dr.hasKeystone ? 1 : 0}`)
                .join(',');

        const rows = p.openings?.[face];
        const rowSig =
          !rows || rows.length === 0
            ? ''
            : rows
                .map((spec) => {
                  const r = resolveOpeningRow(spec, panelWidth, d);
                  if (!r) return 'x';
                  return `${r.count}:${r.width.toFixed(3)}:${r.height.toFixed(3)}:${r.mullions ? 1 : 0}:${r.frameDepth.toFixed(3)}`;
                })
                .join(',');

        if (doorSig || rowSig) {
          parts.push(`${face[0]}[${doorSig}|${rowSig}]`);
        }
      }

      // Stringcourses toggle .visible via subMinDetail=30 without rebuilding wall geometry
      const quoinTier = p.quoins ? (d >= 70 ? '2' : d >= 35 ? '1' : '0') : '0';
      return `wall:${quoinTier}:${parts.join(';')}`;
    }

    case 'round_tower': {
      const p = element.params;
      const td = resolveTowerDetail(d);
      // Corbels/plinth blocks (d>=50) and finial (d>=30) toggle .visible via subMinDetail
      const cren = p.crenellations && td.showCrenellations ? 1 : 0;
      const shing =
        (p.spireHeight ?? 1.2) > 0.05
          ? Math.max(2, Math.round((p.shingleTiers ?? 5) * td.shingleRowsScale))
          : 0;
      const hasWins = Boolean(p.windowRows && p.windowRows.length > 0);
      const secWin =
        hasWins && p.windowRows!.some((r) => r.secondary) ? (d >= 45 ? 1 : 0) : 0;
      const winPart = hasWins
        ? `${td.windowCountFactor}:${td.windowScale}:${secWin}`
        : '0';
      return `tower:${cren}:${shing}:${winPart}`;
    }

    case 'pitched_roof': {
      const p = element.params;
      // Shingles (>=30), ridge cap (>=20), and end finials (>=35) toggle .visible via subMinDetail;
      // only shingle course density changes at d >= 70 vs d < 70!
      return p.shingles ? (d >= 70 ? 'roof:high' : 'roof:low') : 'roof:plain';
    }

    case 'hip_roof': {
      const p = element.params;
      return p.shingles ? (d >= 70 ? 'hip:high' : 'hip:low') : 'hip:plain';
    }

    case 'gatehouse': {
      return d >= 35 ? 'high' : 'low';
    }

    case 'stylized_tree':
      return element.params.shape === 'branching'
        ? d >= 45
          ? 'tree:branch:hi'
          : 'tree:branch:lo'
        : 'static';

    case 'foliage_scatter':
      return d >= 70 ? 'scatter:hi' : d >= 35 ? 'scatter:mid' : 'scatter:lo';

    case 'ivy_scatter':
      return d >= 70 ? 'ivy:hi' : d >= 35 ? 'ivy:mid' : 'ivy:lo';

    case 'glb_mesh':
      return resolveGlbLodUrl(element.params, d).bucket;

    case 'masonry_base':
    case 'stone_stairs':
    case 'dormer':
    case 'bartizan':
    case 'oriel_bay':
    case 'balcony':
    case 'buttress':
    case 'glass_vault':
    case 'dome':
    case 'floating_rock_island':
    case 'curved_arcade_ring':
    case 'ornate_crown':
    case 'stylized_bush':
    case 'flower_bed':
    case 'prop':
    case 'custom_extrude':
    case 'custom_lathe':
    default:
      return 'static';
  }
}

/**
 * Returns minimal representative `detailLevel` values covering every distinct
 * `getElementDetailBucket(element, d)` across 0..100 so `SceneManager` can
 * pre-warm all adaptive geometry buckets in tiny non-blocking idle slices right
 * after initial building load (eliminating cold-drag spikes completely!).
 */
export function getDistinctDetailBucketSamples(
  element: BlueprintElement,
): Array<{ bucket: string; sampleDetail: number }> {
  if (getElementDetailBucket(element, 100) === 'static') {
    return [];
  }

  const candidates = new Set<number>([100, 69, 49, 44, 34, 29, 19, 0]);
  if (element.type === 'facade_wall' && element.params.openings) {
    for (const faceRows of Object.values(element.params.openings)) {
      if (!faceRows) continue;
      for (const spec of faceRows) {
        if (spec.detailVariants) {
          for (const v of spec.detailVariants) {
            const md = Math.max(0, Math.min(100, Math.round(v.minDetail)));
            candidates.add(md);
            if (md > 0) candidates.add(md - 1);
          }
        }
      }
    }
  }

  if (element.type === 'glb_mesh' && element.params.lods && element.params.lods.length > 0) {
    for (const lod of element.params.lods) {
      const md = Math.max(0, Math.min(100, Math.round(lod.maxDetail)));
      candidates.add(md);
      if (md < 100) candidates.add(md + 1);
    }
  }

  const seen = new Set<string>();
  const out: Array<{ bucket: string; sampleDetail: number }> = [];
  const sorted = Array.from(candidates).sort((a, b) => b - a);
  for (const d of sorted) {
    const bucket = getElementDetailBucket(element, d);
    if (!seen.has(bucket)) {
      seen.add(bucket);
      out.push({ bucket, sampleDetail: d });
    }
  }
  return out;
}
