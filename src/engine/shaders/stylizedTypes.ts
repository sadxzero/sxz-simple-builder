import * as THREE from 'three';
import {
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  type CustomMaterialOverride,
  type DeformConfig,
  type HandPaintStyle,
  type LightingConfig,
  type MaterialColorFillMode,
  type MaterialSlotName,
  type ProceduralSurfaceType,
} from '../../types/blueprint';
import {
  isDeformActive,
  normalizeDeformConfig,
  type DeformBounds,
} from '../geometry/deformers';
import { computeSunPosition } from '../LightingRig';
import type {
  GeneratedPBRPreviewUrls,
  GeneratedPBRTextures,
} from '../TexturePBRGenerator';

export const COLOR_FILL_MODE_INDEX: Record<MaterialColorFillMode, number> = {
  solid: 0,
  vertical_gradient: 1,
  radial_gradient: 2,
};

export const HOVER_HIGHLIGHT_RGB: readonly [number, number, number] = [0.97, 0.72, 0.24];
export const HOVER_HIGHLIGHT_STRENGTH = 0.72;

export const HAND_PAINT_STYLE_INDEX: Record<HandPaintStyle, number> = {
  combo: 0,
  brush: 1,
  hatch: 2,
  halftone: 3,
};

export const PROCEDURAL_SURFACE_INDEX: Record<ProceduralSurfaceType, number> = {
  none: 0,
  wood_grain: 1,
  stone_moss: 2,
  plaster_stucco: 3,
  bark: 4,
  shingle_grain: 5,
};

export const DEFAULT_TOP_COVER_COLOR = '#5e9c38';

export type ProceduralTextureKind =
  | 'plaster'
  | 'shingle'
  | 'stone'
  | 'wood'
  | 'grass'
  | 'foliage'
  | 'none';

export interface StylizedMaterialSpec {
  slot: MaterialSlotName;
  color: string;
  roughness: number;
  metalness: number;
  emissive: string;
  emissiveIntensity: number;
  gradientTop: number;
  gradientBottom: number;
  textureKind: ProceduralTextureKind;
  bumpScale: number;
}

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

export interface SharedPbrBundle {
  url: string;
  albedoCanvas: HTMLCanvasElement;
  albedoTexture: THREE.CanvasTexture;
  pbr: GeneratedPBRTextures;
  roughnessLevel: number;
  roughnessContrast: number;
  repeatX: number;
  repeatY: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
}

export interface AttachedCustomResources {
  url: string;
  previewTargetKey: string;
  albedoTexture: THREE.CanvasTexture;
  pbr: GeneratedPBRTextures;
  ownsPbr: boolean;
  lastRoughnessLevel: number;
  lastRoughnessContrast: number;
  pendingRoughness: { level: number; contrast: number } | null;
  roughnessRafId: number | null;
  previewTimerId: ReturnType<typeof setTimeout> | null;
}

export interface StylizedUniforms {
  uStylizedEnabled: { value: number };
  uColorFillMode: { value: number };
  uGradTopColor: { value: THREE.Color };
  uGradBottomColor: { value: THREE.Color };
  uGradBias: { value: number };
  uGradContrast: { value: number };
  uPbrTintStrength: { value: number };
  uHoverHighlight: { value: THREE.Vector4 };
  uGlobalHandPaint: { value: number };
  uHandPaintStrength: { value: number };
  uMaterialHandPaintBlend: { value: number };
  uHandPaintStyle: { value: number };
  uHandPaintAtlas: { value: THREE.DataTexture };
  uNoiseLUT: { value: THREE.DataTexture };
  uBuildingRotCS: { value: THREE.Vector2 };
  uGradientTop: { value: number };
  uGradientBottom: { value: number };
  uProcSurfaceKind: { value: number };
  uProcSurfaceScale: { value: number };
  uProcSurfaceStrength: { value: number };
  uEdgeWear: { value: number };
  uTopCover: { value: number };
  uTopCoverColor: { value: THREE.Color };
  uHeightGradStrength: { value: number };
  uBuildingHeight: { value: number };
  uBrushNormalStrength: { value: number };
  uBrushNormalScale: { value: number };
  uBrushFacets: { value: number };
  uPaintedSpecular: { value: number };
  uChromaticSplash: { value: number };
  uChiselSculpt: { value: number };
  uChippedPaint: { value: number };
  uChippedUndercoat: { value: THREE.Color };
  uGroundDampness: { value: number };
  uGrimeDrips: { value: number };
  uMacroWash: { value: number };
  uTranslucency: { value: number };
  uGlobalPainterly: { value: number };
  uGlobalPainterlyBands: { value: number };
  uGlobalPainterlyShadow: { value: THREE.Color };
  uSunDirection: { value: THREE.Vector3 };
  uIsFoliageSlot: { value: number };
  uTerminatorSharpness: { value: number };
  uTerminatorShift: { value: number };
  uTerminatorWarmth: { value: number };
  uTerminatorColor: { value: THREE.Color };
  uRimIntensity: { value: number };
  uShadowTintColor: { value: THREE.Color };
  uOilRampStrength: { value: number };
  uOilRampBounceColor: { value: THREE.Color };
  uBacklightHalo: { value: number };
  uFoliageHueRange: { value: number };
  uFoliageSatRange: { value: number };
  uFoliageValRange: { value: number };
  uFoliageCrownGradient: { value: number };
}

export interface CachedMaterialEntry {
  material: THREE.MeshStandardMaterial;
  slot: MaterialSlotName;
  elementKey?: string;
  staticColorOverride?: string;
  lockStaticColor?: boolean;
  staticEmissive?: string;
  staticEmissiveIntensity?: number;
  adHocOverride?: CustomMaterialOverride;
  spec: StylizedMaterialSpec;
  loadingUrl?: string;
}

export interface SharedPainterlyGlobals {
  painterly: { value: number };
  painterlyBands: { value: number };
  painterlyShadow: { value: THREE.Color };
  sunDirection: { value: THREE.Vector3 };
  terminatorSharpness: { value: number };
  terminatorShift: { value: number };
  terminatorWarmth: { value: number };
  terminatorColor: { value: THREE.Color };
  rimIntensity: { value: number };
  shadowTintColor: { value: THREE.Color };
  oilRampStrength: { value: number };
  oilRampBounceColor: { value: THREE.Color };
  backlightHalo: { value: number };
}

export interface SharedBuildingDeformGlobals {
  enabled: { value: number };
  boundsMin: { value: THREE.Vector3 };
  boundsMax: { value: THREE.Vector3 };
  paramsA: { value: THREE.Vector4 };
  paramsB: { value: THREE.Vector4 };
  paramsC: { value: THREE.Vector4 };
}

export interface SharedTexturePool {
  sharedPbrByUrl: Map<string, SharedPbrBundle>;
  imagePromiseCache: Map<string, Promise<HTMLImageElement>>;
  previewCache: Map<string, GeneratedPBRPreviewUrls>;
  buildingRotCS: { value: THREE.Vector2 };
  buildingDeformGlobals: SharedBuildingDeformGlobals;
}

export interface PbrCacheContainer {
  sharedPbrByUrl: Map<string, SharedPbrBundle>;
  imagePromiseCache: Map<string, Promise<HTMLImageElement>>;
  previewCache: Map<string, GeneratedPBRPreviewUrls>;
}

export interface PlaceholderPBRMaps {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
  ao: THREE.DataTexture;
  bump: THREE.DataTexture;
}

/**
 * Returns calibrated Screen-2 casual hand-paint PBR defaults for each material slot.
 * Velvety matte roughness (0.78-0.92) for architecture, warm emissive glow for windows,
 * satin metallic finish for gold accents.
 */
export function createStylizedMaterialConfig(
  slot: MaterialSlotName,
  color: string,
): StylizedMaterialSpec {
  switch (slot) {
    case 'wall':
      return {
        slot,
        color,
        roughness: 0.86,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.08,
        gradientBottom: 0.1,
        textureKind: 'plaster',
        bumpScale: 0.012,
      };
    case 'roof':
      return {
        slot,
        color,
        roughness: 0.81,
        metalness: 0.04,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.11,
        gradientBottom: 0.13,
        textureKind: 'shingle',
        bumpScale: 0.018,
      };
    case 'trim':
      return {
        slot,
        color,
        roughness: 0.84,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.07,
        gradientBottom: 0.09,
        textureKind: 'plaster',
        bumpScale: 0.01,
      };
    case 'stone':
      return {
        slot,
        color,
        roughness: 0.9,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.06,
        gradientBottom: 0.12,
        textureKind: 'stone',
        bumpScale: 0.022,
      };
    case 'wood':
      return {
        slot,
        color,
        roughness: 0.84,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.06,
        gradientBottom: 0.1,
        textureKind: 'wood',
        bumpScale: 0.016,
      };
    case 'glass':
      return {
        slot,
        color,
        roughness: 0.22,
        metalness: 0.08,
        emissive: color,
        emissiveIntensity: 0.85,
        gradientTop: 0.04,
        gradientBottom: 0.04,
        textureKind: 'none',
        bumpScale: 0,
      };
    case 'crystal':
      return {
        slot,
        color,
        roughness: 0.14,
        metalness: 0.06,
        emissive: color,
        emissiveIntensity: 0.34,
        gradientTop: 0.16,
        gradientBottom: 0.18,
        textureKind: 'none',
        bumpScale: 0,
      };
    case 'gold':
      return {
        slot,
        color,
        roughness: 0.3,
        metalness: 0.6,
        emissive: '#78500a',
        emissiveIntensity: 0.18,
        gradientTop: 0.04,
        gradientBottom: 0.04,
        textureKind: 'none',
        bumpScale: 0,
      };
    case 'foliage':
      return {
        slot,
        color,
        roughness: 0.88,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.1,
        gradientBottom: 0.12,
        textureKind: 'foliage',
        bumpScale: 0.008,
      };
    case 'grass':
      return {
        slot,
        color,
        roughness: 0.9,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.08,
        gradientBottom: 0.1,
        textureKind: 'grass',
        bumpScale: 0.012,
      };
    case 'accent':
    default:
      return {
        slot: 'accent',
        color,
        roughness: 0.8,
        metalness: 0.05,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.07,
        gradientBottom: 0.09,
        textureKind: 'plaster',
        bumpScale: 0.012,
      };
  }
}

export function createDefaultBuildingDeformGlobals(): SharedBuildingDeformGlobals {
  return {
    enabled: { value: 0.0 },
    boundsMin: { value: new THREE.Vector3(-2, 0, -2) },
    boundsMax: { value: new THREE.Vector3(2, 4, 2) },
    paramsA: { value: new THREE.Vector4(0, 0, 0, 0) },
    paramsB: { value: new THREE.Vector4(0, 0, 0, 0) },
    paramsC: { value: new THREE.Vector4(0, 0, 0, 1) },
  };
}

export function createDefaultPainterlyGlobals(): SharedPainterlyGlobals {
  return {
    painterly: { value: DEFAULT_LIGHTING.painterlyLighting },
    painterlyBands: { value: DEFAULT_LIGHTING.painterlyBands },
    painterlyShadow: { value: new THREE.Color(DEFAULT_LIGHTING.painterlyShadowColor) },
    sunDirection: {
      value: computeSunPosition(
        DEFAULT_LIGHTING.sunAzimuth,
        DEFAULT_LIGHTING.sunElevation,
        1.0,
      ).normalize(),
    },
    terminatorSharpness: { value: DEFAULT_LIGHTING.terminatorSharpness },
    terminatorShift: { value: DEFAULT_LIGHTING.terminatorShift },
    terminatorWarmth: { value: DEFAULT_LIGHTING.terminatorWarmth },
    terminatorColor: { value: new THREE.Color(DEFAULT_LIGHTING.terminatorColor) },
    rimIntensity: { value: DEFAULT_LIGHTING.rimIntensity },
    shadowTintColor: { value: new THREE.Color(DEFAULT_LIGHTING.shadowTint) },
    oilRampStrength: { value: DEFAULT_LIGHTING.oilRampStrength },
    oilRampBounceColor: { value: new THREE.Color(DEFAULT_LIGHTING.oilRampBounceColor) },
    backlightHalo: { value: DEFAULT_LIGHTING.backlightHalo },
  };
}

export function applyBuildingDeformGlobals(
  globals: SharedBuildingDeformGlobals,
  rawCfg?: Partial<DeformConfig> | null,
  bounds?: DeformBounds | null,
): void {
  const active = Boolean(bounds) && isDeformActive(rawCfg);
  if (!active || !bounds) {
    globals.enabled.value = 0.0;
    globals.paramsA.value.set(0, 0, 0, 0);
    globals.paramsB.value.set(0, 0, 0, 0);
    globals.paramsC.value.set(0, 0, 0, 1);
    return;
  }
  const cfg = normalizeDeformConfig(rawCfg, DEFAULT_DEFORM.yStart);
  globals.enabled.value = 1.0;
  globals.boundsMin.value.set(bounds.minX, bounds.minY, bounds.minZ);
  globals.boundsMax.value.set(bounds.maxX, bounds.maxY, bounds.maxZ);
  globals.paramsA.value.set(cfg.taper, cfg.flare, cfg.bulge, cfg.twist);
  globals.paramsB.value.set(cfg.leanX, cfg.leanZ, cfg.bendX, cfg.bendZ);
  globals.paramsC.value.set(cfg.sag, cfg.jitter, cfg.yStart, cfg.seed);
}

export type ArtisticLightingPatch = Partial<
  Pick<
    LightingConfig,
    | 'terminatorSharpness'
    | 'terminatorShift'
    | 'terminatorWarmth'
    | 'terminatorColor'
    | 'rimIntensity'
    | 'shadowTint'
    | 'oilRampStrength'
    | 'oilRampBounceColor'
    | 'backlightHalo'
    | 'sunAzimuth'
    | 'sunElevation'
  >
>;

export type PainterlyLightingPatch = Partial<LightingConfig> &
  Pick<
    LightingConfig,
    | 'painterlyLighting'
    | 'painterlyBands'
    | 'painterlyShadowColor'
    | 'sunAzimuth'
    | 'sunElevation'
  >;

export function applyArtisticLightingGlobals(
  globals: SharedPainterlyGlobals,
  config: ArtisticLightingPatch,
): void {
  if (config.terminatorSharpness !== undefined && Number.isFinite(config.terminatorSharpness)) {
    globals.terminatorSharpness.value = Math.max(0, Math.min(1, config.terminatorSharpness));
  }
  if (config.terminatorShift !== undefined && Number.isFinite(config.terminatorShift)) {
    globals.terminatorShift.value = Math.max(-0.5, Math.min(0.5, config.terminatorShift));
  }
  if (config.terminatorWarmth !== undefined && Number.isFinite(config.terminatorWarmth)) {
    globals.terminatorWarmth.value = Math.max(0, Math.min(1, config.terminatorWarmth));
  }
  if (config.terminatorColor) {
    globals.terminatorColor.value.set(config.terminatorColor);
  }
  if (config.rimIntensity !== undefined && Number.isFinite(config.rimIntensity)) {
    globals.rimIntensity.value = Math.max(0, Math.min(1.5, config.rimIntensity));
  }
  if (config.shadowTint) {
    globals.shadowTintColor.value.set(config.shadowTint);
  }
  if (config.oilRampStrength !== undefined && Number.isFinite(config.oilRampStrength)) {
    globals.oilRampStrength.value = Math.max(0, Math.min(1, config.oilRampStrength));
  }
  if (config.oilRampBounceColor) {
    globals.oilRampBounceColor.value.set(config.oilRampBounceColor);
  }
  if (config.backlightHalo !== undefined && Number.isFinite(config.backlightHalo)) {
    globals.backlightHalo.value = Math.max(0, Math.min(1, config.backlightHalo));
  }
  if (
    config.sunAzimuth !== undefined &&
    config.sunElevation !== undefined &&
    Number.isFinite(config.sunAzimuth) &&
    Number.isFinite(config.sunElevation)
  ) {
    const sunVec = computeSunPosition(config.sunAzimuth, config.sunElevation, 1.0);
    if (sunVec.lengthSq() > 1e-6) {
      globals.sunDirection.value.copy(sunVec).normalize();
    }
  }
}

export function applyPainterlyLightingGlobals(
  globals: SharedPainterlyGlobals,
  config: PainterlyLightingPatch,
): void {
  const p = Number.isFinite(config.painterlyLighting) ? config.painterlyLighting : 0;
  const b = Number.isFinite(config.painterlyBands) ? config.painterlyBands : 0;
  globals.painterly.value = Math.max(0, Math.min(1, p));
  globals.painterlyBands.value = Math.max(0, Math.min(1, b));
  globals.painterlyShadow.value.set(
    config.painterlyShadowColor || DEFAULT_LIGHTING.painterlyShadowColor,
  );
  const sunVec = computeSunPosition(
    Number.isFinite(config.sunAzimuth) ? config.sunAzimuth : DEFAULT_LIGHTING.sunAzimuth,
    Number.isFinite(config.sunElevation) ? config.sunElevation : DEFAULT_LIGHTING.sunElevation,
    1.0,
  );
  if (sunVec.lengthSq() > 1e-6) {
    globals.sunDirection.value.copy(sunVec).normalize();
  }
  applyArtisticLightingGlobals(globals, config);
}
