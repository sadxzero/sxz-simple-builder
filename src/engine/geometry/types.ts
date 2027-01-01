import * as THREE from 'three';
import type {
  BlueprintElement,
  CustomMaterialOverride,
  GeneratorType,
  MaterialSlotName,
} from '../../types/blueprint';

export interface MaterialOptions {
  colorOverride?: string;
  lockStaticColor?: boolean;
  customMaterial?: CustomMaterialOverride;
  elementKey?: string;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
  alphaMap?: THREE.Texture;
  alphaTest?: number;
  doubleSided?: boolean;
  emissive?: string;
  emissiveIntensity?: number;
}

export interface MaterialProvider {
  getMaterial(slot: MaterialSlotName, options?: MaterialOptions): THREE.MeshStandardMaterial;
}

export interface ExclusionBox2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface IvySurfaceTriangleSoup {
  /** Packed triangle vertices in building-root space: 9 floats per triangle (ax,ay,az, bx,by,bz, cx,cy,cz). */
  positions: Float32Array;
  /** Packed unit face normals: 3 floats per triangle. */
  normals: Float32Array;
  /** Packed triangle centroids: 3 floats per triangle. */
  centroids: Float32Array;
  /** Triangle surface areas: 1 float per triangle. */
  areas: Float32Array;
  /** Material slot per triangle (or null if unmapped). */
  slots: Array<MaterialSlotName | null>;
  /** Owning element ID per triangle. */
  elementIds: string[];
  /** Owning group ID per triangle (or empty string). */
  groupIds: string[];
  /** Total number of triangles. */
  triangleCount: number;
  /** Overall AABB of the solid building geometry (used for normalized height bands). */
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };
}

export interface GeometryBuildContext {
  detailLevel: number;
  palette: Record<string, string>;
  materials: MaterialProvider;
  materialOverrides?: Record<string, CustomMaterialOverride>;
  /** Building footprint in world units (used by procedural ground scatter generators). */
  footprint?: { width: number; depth: number };
  /** 2D XZ ground-level exclusion AABBs of solid/water/stair elements so flora never clips into walls. */
  exclusionBoxes?: ExclusionBox2D[];
  /** Cached solid building triangle soup (building-root space) for real geometry-clinging `ivy_scatter`. */
  ivySurfaceSoup?: IvySurfaceTriangleSoup;
  /** Inverse matrix from building-root space into the `ivy_scatter` element's local space. */
  ivyTargetToLocal?: THREE.Matrix4;
  onAsyncAssetStart?: () => void;
  onAsyncAssetLoaded?: () => void;
  onAsyncAssetFailed?: (error?: unknown) => void;
  /** When true (SceneManager), pure show/hide detail parts are kept as tagged sub-meshes so detailLevel toggles .visible without rebuilding geometry. */
  includeSubDetailNodes?: boolean;
  /** Internal hook used by buildElementObject to track primary material bindings for zero-rebuild material swaps. */
  onPrimaryMaterial?: (
    material: THREE.MeshStandardMaterial,
    slot: MaterialSlotName,
    options: MaterialOptions,
  ) => void;
}

export type BuildableElement = BlueprintElement & {
  customMaterial?: CustomMaterialOverride;
  /** Shared material owner key (e.g. `group:<groupId>`) when inheriting a group's customMaterial without an element-own override. */
  materialOwnerKey?: string;
};

export type ElementBuilder = (
  element: BuildableElement,
  ctx: GeometryBuildContext,
) => THREE.Group;

export function resolveElementMaterial(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  defaultSlot: MaterialSlotName,
  options: {
    isPrimary?: boolean;
    colorOverride?: string;
    vertexColors?: boolean;
    transparent?: boolean;
    opacity?: number;
    alphaMap?: THREE.Texture;
    alphaTest?: number;
    doubleSided?: boolean;
    emissive?: string;
    emissiveIntensity?: number;
  } = {},
): THREE.MeshStandardMaterial {
  const isPrimary = options.isPrimary ?? false;
  const slot: MaterialSlotName =
    isPrimary && element.materialSlot ? element.materialSlot : defaultSlot;

  const customMaterial =
    isPrimary && element.customMaterial
      ? element.customMaterial
      : ctx.materialOverrides?.[slot];

  const colorOverride =
    options.colorOverride ?? (isPrimary ? element.colorOverride : undefined);

  const elementKey =
    isPrimary && element.customMaterial
      ? (element.materialOwnerKey ?? element.id)
      : undefined;

  const matOptions: MaterialOptions = {
    colorOverride,
    customMaterial,
    elementKey,
    vertexColors: options.vertexColors,
    transparent: options.transparent,
    opacity: options.opacity,
    alphaMap: options.alphaMap,
    alphaTest: options.alphaTest,
    doubleSided: options.doubleSided,
    emissive: options.emissive,
    emissiveIntensity: options.emissiveIntensity,
  };

  const mat = ctx.materials.getMaterial(slot, matOptions);
  if (isPrimary && ctx.onPrimaryMaterial) {
    ctx.onPrimaryMaterial(mat, slot, matOptions);
  }
  return mat;
}

export function hasMaterialColorOverrideOrDisabled(
  ov?: CustomMaterialOverride,
): boolean {
  if (!ov) return false;
  if (ov.colorLayer?.enabled === false) return true;
  if (ov.colorLayer?.fillMode && ov.colorLayer.fillMode !== 'solid') return true;
  return Boolean(ov.colorLayer?.color ?? ov.color);
}

export function getPaletteHex(
  ctx: GeometryBuildContext,
  slot: MaterialSlotName,
  fallback: string,
): string {
  return ctx.palette[slot] ?? fallback;
}

export type GeneratorRegistry = Record<GeneratorType, ElementBuilder>;
