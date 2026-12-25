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

export interface GeometryBuildContext {
  detailLevel: number;
  palette: Record<string, string>;
  materials: MaterialProvider;
  materialOverrides?: Record<string, CustomMaterialOverride>;
  onAsyncAssetLoaded?: () => void;
  /** When true (SceneManager), pure show/hide detail parts are kept as tagged sub-meshes so detailLevel toggles .visible without rebuilding geometry. */
  includeSubDetailNodes?: boolean;
}

export type BuildableElement = BlueprintElement & {
  customMaterial?: CustomMaterialOverride;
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
    isPrimary && element.customMaterial ? element.id : undefined;

  return ctx.materials.getMaterial(slot, {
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
  });
}

export function getPaletteHex(
  ctx: GeometryBuildContext,
  slot: MaterialSlotName,
  fallback: string,
): string {
  return ctx.palette[slot] ?? fallback;
}

export type GeneratorRegistry = Record<GeneratorType, ElementBuilder>;
