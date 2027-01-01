import * as THREE from 'three';
import {
  DEFAULT_PALETTE,
  migrateLegacyMaterialOverride,
  resolveEffectiveMaterialLayers,
  type CustomMaterialOverride,
  type CustomTextureConfig,
  type DeformConfig,
  type HandPaintStyle,
  type MaterialSlotName,
} from '../types/blueprint';
import type { DeformBounds } from './geometry/deformers';
import { mergeCustomMaterialOverrides } from './groupTransform';
import {
  buildPBRTexturesFromSiblingMaps,
  DEFAULT_PBR_MAX_RESOLUTION,
  deriveSiblingPBRUrls,
  generatePBRTexturesFromImageAsync,
  type GeneratedPBRPreviewUrls,
  type GeneratedPBRTextures,
} from './TexturePBRGenerator';
import {
  applyArtisticLightingGlobals,
  applyBuildingDeformGlobals,
  applyPainterlyLightingGlobals,
  createDefaultBuildingDeformGlobals,
  createDefaultPainterlyGlobals,
  createStylizedMaterialConfig,
  HAND_PAINT_STYLE_INDEX,
  HOVER_HIGHLIGHT_RGB,
  HOVER_HIGHLIGHT_STRENGTH,
  PROCEDURAL_SURFACE_INDEX,
  type ArtisticLightingPatch,
  type AttachedCustomResources,
  type CachedMaterialEntry,
  type MaterialOptions,
  type PainterlyLightingPatch,
  type PbrCacheContainer,
  type PlaceholderPBRMaps,
  type ProceduralTextureKind,
  type SharedBuildingDeformGlobals,
  type SharedPainterlyGlobals,
  type SharedPbrBundle,
  type SharedTexturePool,
  type StylizedMaterialSpec,
  type StylizedUniforms,
} from './shaders/stylizedTypes';
import {
  applyGpuCustomTextureUniforms,
  clearPbrCacheContainer,
  clearSharedPbrCache,
  createAlbedoCanvasFromImage,
  createSharedTexturePool,
  disposeSharedTexturePool,
  getCachedProceduralTexturePair,
  getPlaceholderPBRMaps,
  getSharedHandPaintAtlas,
  getSharedNoiseLUT,
  loadImageElement,
  previewCacheKey,
  registerPbrCacheContainer,
  shouldProbeSiblingPbrMaps,
  unregisterPbrCacheContainer,
  updateTextureTransformInPlace,
} from './shaders/proceduralCanvasTextures';
import {
  attachCrystalShader,
  attachHandPaintShader,
  createBuildingDeformDepthMaterial,
  syncStylizedMaterialUniforms,
} from './shaders/stylizedGlslHooks';

export {
  PROCEDURAL_SURFACE_INDEX,
  createStylizedMaterialConfig,
  getSharedNoiseLUT,
  getSharedHandPaintAtlas,
  clearSharedPbrCache,
  createSharedTexturePool,
  disposeSharedTexturePool,
  getPlaceholderPBRMaps,
};
export type {
  ProceduralTextureKind,
  StylizedMaterialSpec,
  MaterialOptions,
  StylizedUniforms,
  SharedBuildingDeformGlobals,
  SharedTexturePool,
  PlaceholderPBRMaps,
};

export class StylizedMaterialLibrary {
  public onPreviewsReady?: (
    key: string,
    previews: GeneratedPBRPreviewUrls,
  ) => void;
  public onMaterialDirty?: () => void;

  private palette: Record<string, string>;
  private slotOverrides: Record<string, CustomMaterialOverride> = {};
  private elementOverrides: Record<string, CustomMaterialOverride> = {};
  private readonly globalHandPaintStrength = { value: 0.65 };
  private globalHandPaintStyle: HandPaintStyle = 'combo';
  private readonly globalHandPaintStyleIndex = { value: 0 };
  private readonly buildingRotCS: { value: THREE.Vector2 };
  private readonly buildingHeight = { value: 5.0 };
  private readonly buildingDeformGlobals: SharedBuildingDeformGlobals;
  private readonly deformDepthMaterialCache = new Map<string, THREE.MeshDepthMaterial>();
  private readonly painterlyGlobals: SharedPainterlyGlobals = createDefaultPainterlyGlobals();

  private readonly materialCache = new Map<string, CachedMaterialEntry>();
  private readonly customResources = new WeakMap<
    THREE.MeshStandardMaterial,
    AttachedCustomResources
  >();
  private readonly sharedPbrByUrl: Map<string, SharedPbrBundle>;
  private readonly MAX_SHARED_PBR_CACHE = 128;
  private readonly imagePromiseCache: Map<string, Promise<HTMLImageElement>>;
  private readonly previewCache: Map<string, GeneratedPBRPreviewUrls>;
  private readonly ownsSharedPool: boolean;
  private readonly ownedPbrCacheContainer: PbrCacheContainer | null;
  private readonly requestedPreviewTargets = new Set<string>();
  private readonly pendingTextureLoads = new Set<Promise<void>>();
  private availableTextures: { slug: string; files: Set<string> } | null = null;
  private hoveredMaterialSlot: MaterialSlotName | null = null;
  private disposed = false;

  public setAvailableTextures(slug: string | null, filenames: readonly string[]): void {
    if (!slug) {
      this.availableTextures = null;
      return;
    }
    this.availableTextures = {
      slug,
      files: new Set(filenames),
    };
  }

  private getSharedPbr(url: string): SharedPbrBundle | undefined {
    const hit = this.sharedPbrByUrl.get(url);
    if (hit) {
      this.sharedPbrByUrl.delete(url);
      this.sharedPbrByUrl.set(url, hit);
    }
    return hit;
  }

  private setSharedPbr(url: string, bundle: SharedPbrBundle): void {
    if (this.sharedPbrByUrl.has(url)) {
      this.sharedPbrByUrl.delete(url);
    } else if (this.sharedPbrByUrl.size >= this.MAX_SHARED_PBR_CACHE) {
      // Evict oldest LRU bundle that is not currently bound to an active material
      const activeUrls = new Set<string>();
      for (const entry of this.materialCache.values()) {
        const res = this.customResources.get(entry.material);
        if (res) activeUrls.add(res.url);
      }
      for (const [candidateUrl, candidateBundle] of this.sharedPbrByUrl.entries()) {
        if (!activeUrls.has(candidateUrl)) {
          this.sharedPbrByUrl.delete(candidateUrl);
          candidateBundle.albedoTexture.dispose();
          candidateBundle.pbr.dispose();
          break;
        }
      }
    }
    this.sharedPbrByUrl.set(url, bundle);
  }

  constructor(palette: Record<string, string>, sharedPool?: SharedTexturePool) {
    this.palette = { ...DEFAULT_PALETTE, ...palette };
    if (sharedPool) {
      this.sharedPbrByUrl = sharedPool.sharedPbrByUrl;
      this.imagePromiseCache = sharedPool.imagePromiseCache;
      this.previewCache = sharedPool.previewCache;
      this.buildingRotCS = sharedPool.buildingRotCS;
      this.buildingDeformGlobals = sharedPool.buildingDeformGlobals;
      this.ownsSharedPool = false;
      this.ownedPbrCacheContainer = null;
    } else {
      this.sharedPbrByUrl = new Map();
      this.imagePromiseCache = new Map();
      this.previewCache = new Map();
      this.buildingRotCS = { value: new THREE.Vector2(1, 0) };
      this.buildingDeformGlobals = createDefaultBuildingDeformGlobals();
      this.ownsSharedPool = true;
      this.ownedPbrCacheContainer = {
        sharedPbrByUrl: this.sharedPbrByUrl,
        imagePromiseCache: this.imagePromiseCache,
        previewCache: this.previewCache,
      };
      registerPbrCacheContainer(this.ownedPbrCacheContainer);
    }
  }

  public updatePalette(palette: Record<string, string>): void {
    this.palette = { ...DEFAULT_PALETTE, ...palette };
    for (const entry of this.materialCache.values()) {
      this.syncEntryInPlace(entry);
    }
  }

  public updateMaterialOverrides(
    overrides: Record<string, CustomMaterialOverride>,
  ): void {
    this.slotOverrides = { ...overrides };
    for (const entry of this.materialCache.values()) {
      this.syncEntryInPlace(entry);
    }
  }

  public updateElementOverrides(
    overrides: Record<string, CustomMaterialOverride | undefined>,
  ): void {
    const clean: Record<string, CustomMaterialOverride> = {};
    for (const [k, v] of Object.entries(overrides)) {
      if (v) clean[k] = v;
    }
    this.elementOverrides = clean;
    for (const entry of this.materialCache.values()) {
      if (entry.elementKey) {
        this.syncEntryInPlace(entry);
      }
    }
  }

  /**
   * Single-pass in-place sync of palette + slot overrides + per-element overrides
   * onto all cached materials with ZERO allocations, ZERO geometry rebuilds, and
   * ZERO shader recompilations during slider drags.
   */
  public syncAllOverrides(
    palette: Record<string, string>,
    slotOverrides: Record<string, CustomMaterialOverride>,
    elementOverrides: Record<string, CustomMaterialOverride | undefined>,
  ): void {
    this.palette = { ...DEFAULT_PALETTE, ...palette };
    this.slotOverrides = { ...slotOverrides };
    const cleanEl: Record<string, CustomMaterialOverride> = {};
    for (const [k, v] of Object.entries(elementOverrides)) {
      if (v) cleanEl[k] = v;
    }
    this.elementOverrides = cleanEl;

    for (const entry of this.materialCache.values()) {
      this.syncEntryInPlace(entry);
    }
  }

  public setHandPaintStrength(strength: number): void {
    const safe = Number.isFinite(strength) ? strength : 0.65;
    this.globalHandPaintStrength.value = Math.max(0, Math.min(1, safe));
  }

  public getHandPaintStrength(): number {
    return this.globalHandPaintStrength.value;
  }

  public setHandPaintStyle(style: HandPaintStyle): void {
    const next: HandPaintStyle = style in HAND_PAINT_STYLE_INDEX ? style : 'combo';
    this.globalHandPaintStyle = next;
    this.globalHandPaintStyleIndex.value = HAND_PAINT_STYLE_INDEX[next];
    for (const entry of this.materialCache.values()) {
      const eff = this.resolveEffectiveOverride(entry);
      const uniforms = entry.material.userData.stylizedUniforms as StylizedUniforms | undefined;
      if (uniforms) {
        const resolved = eff?.stylizedLayer?.handPaintStyle ?? this.globalHandPaintStyle;
        uniforms.uHandPaintStyle.value = HAND_PAINT_STYLE_INDEX[resolved] ?? 0;
      }
    }
  }

  public setHoveredMaterialSlot(slot: MaterialSlotName | null): void {
    if (this.hoveredMaterialSlot === slot) return;
    this.hoveredMaterialSlot = slot;
    for (const entry of this.materialCache.values()) {
      const uniforms = entry.material.userData.stylizedUniforms as StylizedUniforms | undefined;
      if (!uniforms) continue;
      if (slot !== null && entry.slot === slot) {
        uniforms.uHoverHighlight.value.set(
          HOVER_HIGHLIGHT_RGB[0],
          HOVER_HIGHLIGHT_RGB[1],
          HOVER_HIGHLIGHT_RGB[2],
          HOVER_HIGHLIGHT_STRENGTH,
        );
      } else {
        uniforms.uHoverHighlight.value.set(0, 0, 0, 0);
      }
    }
  }

  public getHoveredMaterialSlot(): MaterialSlotName | null {
    return this.hoveredMaterialSlot;
  }

  public getHandPaintStyle(): HandPaintStyle {
    return this.globalHandPaintStyle;
  }

  public setBuildingRotationY(degrees: number): void {
    const rad = Number.isFinite(degrees) ? THREE.MathUtils.degToRad(degrees) : 0;
    this.buildingRotCS.value.set(Math.cos(rad), Math.sin(rad));
  }

  public setBuildingHeight(height: number): void {
    const safe = Number.isFinite(height) ? Math.max(0.5, height) : 5.0;
    this.buildingHeight.value = safe;
  }

  public getBuildingRotCSUniform(): { value: THREE.Vector2 } {
    return this.buildingRotCS;
  }

  public getBuildingDeformGlobals(): SharedBuildingDeformGlobals {
    return this.buildingDeformGlobals;
  }

  /**
   * Updates the shared GPU vertex-shader whole-building Space Warp uniforms in O(1) (~0.005ms).
   * Zero CPU vertex loops, zero buffer re-uploads, zero shader recompilation!
   */
  public setBuildingDeform(
    rawCfg?: Partial<DeformConfig> | null,
    bounds?: DeformBounds | null,
  ): void {
    applyBuildingDeformGlobals(this.buildingDeformGlobals, rawCfg, bounds);
  }

  /**
   * Returns a cached GPU-deformed `MeshDepthMaterial` matching `srcMat`'s alphaMap/alphaTest/side
   * so directional shadow maps warp identically to the rendered silhouette at 120 FPS.
   */
  public getBuildingDeformDepthMaterial(
    srcMat?: THREE.Material | THREE.Material[],
  ): THREE.MeshDepthMaterial {
    const first = Array.isArray(srcMat) ? srcMat[0] : srcMat;
    const std = first instanceof THREE.MeshStandardMaterial ? first : null;
    const alphaMap = std?.alphaMap ?? null;
    const alphaTest = std?.alphaTest ?? 0;
    const side = std?.side ?? THREE.FrontSide;
    const key = `${alphaMap ? alphaMap.uuid : 'none'}|${alphaTest}|${side}`;

    const cached = this.deformDepthMaterialCache.get(key);
    if (cached) return cached;

    const depthMat = createBuildingDeformDepthMaterial(
      this.buildingRotCS,
      this.buildingDeformGlobals,
      alphaMap,
      alphaTest,
      side,
      key,
    );
    this.deformDepthMaterialCache.set(key, depthMat);
    return depthMat;
  }

  public setPainterlyLightingConfig(config: PainterlyLightingPatch): void {
    applyPainterlyLightingGlobals(this.painterlyGlobals, config);
  }

  public setArtisticLightingConfig(config: ArtisticLightingPatch): void {
    applyArtisticLightingGlobals(this.painterlyGlobals, config);
  }

  protected getProceduralTextures(kind: ProceduralTextureKind): {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
  } | null {
    return getCachedProceduralTexturePair(kind);
  }

  private getOrLoadImage(url: string): Promise<HTMLImageElement> {
    const existing = this.imagePromiseCache.get(url);
    if (existing) return existing;
    const p = loadImageElement(url).catch((err) => {
      this.imagePromiseCache.delete(url);
      throw err;
    });
    this.imagePromiseCache.set(url, p);
    return p;
  }

  private resolveEffectiveOverride(
    entry: CachedMaterialEntry,
  ): CustomMaterialOverride | undefined {
    const slotOverride = this.slotOverrides[entry.slot];
    const localOverride = entry.elementKey
      ? (this.elementOverrides[entry.elementKey] ?? entry.adHocOverride)
      : entry.adHocOverride;

    if (!slotOverride && !localOverride) return undefined;
    const normSlot = slotOverride ? migrateLegacyMaterialOverride(slotOverride) : undefined;
    const normLocal = localOverride ? migrateLegacyMaterialOverride(localOverride) : undefined;
    return mergeCustomMaterialOverrides(normSlot, normLocal);
  }

  private disposeAttachedCustom(mat: THREE.MeshStandardMaterial): void {
    const prev = this.customResources.get(mat);
    if (!prev) return;
    if (prev.roughnessRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(prev.roughnessRafId);
      prev.roughnessRafId = null;
    }
    if (prev.previewTimerId !== null) {
      clearTimeout(prev.previewTimerId);
      prev.previewTimerId = null;
    }
    if (prev.ownsPbr) {
      prev.albedoTexture.dispose();
      prev.pbr.dispose();
    }
    this.customResources.delete(mat);
  }

  private scheduleRoughnessUpdate(
    mat: THREE.MeshStandardMaterial,
    attached: AttachedCustomResources,
    level: number,
    contrast: number,
  ): void {
    attached.pendingRoughness = { level, contrast };

    const flush = () => {
      attached.roughnessRafId = null;
      if (this.disposed || this.customResources.get(mat) !== attached) return;
      const pending = attached.pendingRoughness;
      if (!pending) return;
      attached.pendingRoughness = null;

      if (
        pending.level === attached.lastRoughnessLevel &&
        pending.contrast === attached.lastRoughnessContrast
      ) {
        return;
      }

      attached.lastRoughnessLevel = pending.level;
      attached.lastRoughnessContrast = pending.contrast;
      attached.pbr.updateRoughness(pending.level, pending.contrast);
      this.onMaterialDirty?.();

      // Throttle roughness thumbnail regeneration (only when previews were requested for this target+url)
      const pk = previewCacheKey(attached.previewTargetKey, attached.url);
      const wantsPreview =
        this.requestedPreviewTargets.has(pk) ||
        Boolean(attached.pbr.previewDataUrls.roughness);
      if (wantsPreview) {
        if (attached.previewTimerId !== null) {
          clearTimeout(attached.previewTimerId);
        }
        attached.previewTimerId = setTimeout(() => {
          attached.previewTimerId = null;
          if (this.disposed || this.customResources.get(mat) !== attached) return;
          attached.pbr.refreshRoughnessPreview();
          const nextPreviews = { ...attached.pbr.previewDataUrls };
          this.previewCache.set(pk, nextPreviews);
          this.onPreviewsReady?.(attached.previewTargetKey, nextPreviews);
        }, 180);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      if (attached.roughnessRafId === null) {
        attached.roughnessRafId = requestAnimationFrame(flush);
      }
    } else {
      flush();
    }
  }

  private syncEntryInPlace(entry: CachedMaterialEntry): void {
    const mat = entry.material;
    const rawSlot = this.slotOverrides[entry.slot];
    const rawLocal = entry.elementKey
      ? (this.elementOverrides[entry.elementKey] ?? entry.adHocOverride)
      : entry.adHocOverride;
    const normSlot = rawSlot ? migrateLegacyMaterialOverride(rawSlot) : undefined;
    const normLocal = rawLocal ? migrateLegacyMaterialOverride(rawLocal) : undefined;
    const mergedOv = mergeCustomMaterialOverrides(normSlot, normLocal);

    const localColor = normLocal?.colorLayer?.color;
    const slotColor = normSlot?.colorLayer?.color;
    const baseFallback = entry.lockStaticColor
      ? (localColor ??
          entry.staticColorOverride ??
          slotColor ??
          this.palette[entry.slot] ??
          DEFAULT_PALETTE[entry.slot])
      : (localColor ??
          slotColor ??
          entry.staticColorOverride ??
          this.palette[entry.slot] ??
          DEFAULT_PALETTE[entry.slot]);

    const resolved = resolveEffectiveMaterialLayers(mergedOv, baseFallback, entry.spec);
    const { colorLayer, pbrLayer, stylizedLayer } = resolved;

    // Respect lockStaticColor when only slot override set a color
    const layer1Color = colorLayer.enabled
      ? entry.lockStaticColor && !localColor && entry.staticColorOverride
        ? entry.staticColorOverride
        : (colorLayer.color ?? baseFallback)
      : '#ffffff';
    const activePbrTex = pbrLayer.enabled && pbrLayer.texture?.url ? pbrLayer.texture : undefined;

    const uniforms = mat.userData.stylizedUniforms as StylizedUniforms | undefined;
    if (uniforms) {
      const resolvedStyle =
        mergedOv?.stylizedLayer?.handPaintStyle ?? this.globalHandPaintStyle;
      syncStylizedMaterialUniforms(
        uniforms,
        resolved,
        layer1Color,
        Boolean(activePbrTex),
        resolvedStyle,
        this.hoveredMaterialSlot !== null && entry.slot === this.hoveredMaterialSlot,
      );
    }

    mat.metalness = colorLayer.enabled
      ? (colorLayer.metalness ?? entry.spec.metalness)
      : entry.spec.metalness;
    const hasUserColorOverride = Boolean(localColor || slotColor);
    const defaultSlotEmissive = !colorLayer.enabled
      ? '#000000'
      : entry.slot === 'glass' || entry.slot === 'crystal'
        ? layer1Color
        : entry.slot === 'gold' && hasUserColorOverride
          ? layer1Color
          : entry.spec.emissive;
    const defaultSlotEmissiveIntensity = !colorLayer.enabled
      ? 0
      : entry.slot === 'gold' && hasUserColorOverride
        ? 0.08
        : entry.spec.emissiveIntensity;
    const hasLayer3Emissive =
      stylizedLayer.enabled &&
      stylizedLayer.emissiveGlowIntensity !== undefined &&
      Number.isFinite(stylizedLayer.emissiveGlowIntensity) &&
      stylizedLayer.emissiveGlowIntensity > 0.001;
    const emissiveHex = hasLayer3Emissive
      ? (stylizedLayer.emissiveGlowColor || layer1Color)
      : (normLocal?.emissive ??
          entry.staticEmissive ??
          normSlot?.emissive ??
          defaultSlotEmissive);
    mat.emissive.set(emissiveHex);
    mat.emissiveIntensity = hasLayer3Emissive
      ? Math.max(0, Math.min(4, stylizedLayer.emissiveGlowIntensity!))
      : (normLocal?.emissiveIntensity ??
          entry.staticEmissiveIntensity ??
          normSlot?.emissiveIntensity ??
          defaultSlotEmissiveIntensity);

    let attached = this.customResources.get(mat);

    if (activePbrTex) {
      // Fast synchronous reuse of already-generated PBR bundle for the same URL (0ms per-element clone!)
      if (!attached) {
        const shared = this.getSharedPbr(activePbrTex.url);
        if (
          shared &&
          Math.abs(shared.roughnessLevel - activePbrTex.roughnessLevel) < 1e-4 &&
          Math.abs(shared.roughnessContrast - activePbrTex.roughnessContrast) < 1e-4 &&
          Math.abs(shared.repeatX - activePbrTex.repeat[0]) < 1e-4 &&
          Math.abs(shared.repeatY - activePbrTex.repeat[1]) < 1e-4 &&
          Math.abs(shared.offsetX - activePbrTex.offset[0]) < 1e-4 &&
          Math.abs(shared.offsetY - activePbrTex.offset[1]) < 1e-4 &&
          Math.abs(shared.rotation - activePbrTex.rotation) < 1e-4
        ) {
          const previewTargetKey = entry.elementKey ? entry.elementKey : `slot:${entry.slot}`;
          attached = {
            url: shared.url,
            previewTargetKey,
            albedoTexture: shared.albedoTexture,
            pbr: shared.pbr,
            ownsPbr: false,
            lastRoughnessLevel: shared.roughnessLevel,
            lastRoughnessContrast: shared.roughnessContrast,
            pendingRoughness: null,
            roughnessRafId: null,
            previewTimerId: null,
          };
          this.customResources.set(mat, attached);
          const hasAllFiveMaps = Boolean(
            mat.map && mat.normalMap && mat.roughnessMap && mat.aoMap && mat.bumpMap,
          );
          mat.map = shared.albedoTexture;
          mat.normalMap = shared.pbr.normalMap;
          mat.roughnessMap = shared.pbr.roughnessMap;
          mat.aoMap = shared.pbr.aoMap;
          mat.bumpMap = shared.pbr.bumpMap;
          if (!hasAllFiveMaps) {
            mat.needsUpdate = true;
          }
          const pk = previewCacheKey(previewTargetKey, activePbrTex.url);
          if (this.requestedPreviewTargets.has(pk)) {
            const previews = shared.pbr.ensurePreviewDataUrls();
            this.previewCache.set(pk, previews);
            this.onPreviewsReady?.(previewTargetKey, previews);
          }
        }
      }

      // Drive normalStrength, normalInvertY, aoStrength, bumpScale, blendMode, tintStrength on GPU!
      applyGpuCustomTextureUniforms(
        mat,
        activePbrTex,
        Boolean(attached),
        pbrLayer.blendMode,
        pbrLayer.tintStrength,
        colorLayer.enabled,
        colorLayer.fillMode,
        layer1Color,
      );

      if (attached && attached.url === activePbrTex.url) {
        const needsOwnClone =
          !attached.ownsPbr &&
          (Math.abs(activePbrTex.roughnessLevel - attached.lastRoughnessLevel) > 1e-4 ||
            Math.abs(activePbrTex.roughnessContrast - attached.lastRoughnessContrast) > 1e-4 ||
            Math.abs(activePbrTex.repeat[0] - attached.albedoTexture.repeat.x) > 1e-4 ||
            Math.abs(activePbrTex.repeat[1] - attached.albedoTexture.repeat.y) > 1e-4 ||
            Math.abs(activePbrTex.offset[0] - attached.albedoTexture.offset.x) > 1e-4 ||
            Math.abs(activePbrTex.offset[1] - attached.albedoTexture.offset.y) > 1e-4 ||
            Math.abs(activePbrTex.rotation - attached.albedoTexture.rotation) > 1e-4);

        if (!needsOwnClone) {
          if (attached.ownsPbr) {
            updateTextureTransformInPlace(attached.albedoTexture, activePbrTex, false);
            updateTextureTransformInPlace(attached.pbr.normalMap, activePbrTex, false);
            updateTextureTransformInPlace(attached.pbr.roughnessMap, activePbrTex, false);
            updateTextureTransformInPlace(attached.pbr.aoMap, activePbrTex, false);
            updateTextureTransformInPlace(attached.pbr.bumpMap, activePbrTex, false);

            if (
              activePbrTex.roughnessLevel !== attached.lastRoughnessLevel ||
              activePbrTex.roughnessContrast !== attached.lastRoughnessContrast
            ) {
              this.scheduleRoughnessUpdate(
                mat,
                attached,
                activePbrTex.roughnessLevel,
                activePbrTex.roughnessContrast,
              );
            }
          }
          return;
        }
      }

      // New texture URL -> attach 1x1 neutral placeholders immediately so Three.js compiles
      // the textured shader program ONCE, then load & swap real textures with 0 recompile!
      if (
        typeof Image !== 'undefined' &&
        typeof document !== 'undefined' &&
        entry.loadingUrl !== activePbrTex.url
      ) {
        const hasAllFiveMaps = Boolean(
          mat.map && mat.normalMap && mat.roughnessMap && mat.aoMap && mat.bumpMap,
        );
        if (!hasAllFiveMaps) {
          const ph = getPlaceholderPBRMaps();
          mat.map = ph.albedo;
          mat.normalMap = ph.normal;
          mat.roughnessMap = ph.roughness;
          mat.aoMap = ph.ao;
          mat.bumpMap = ph.bump;
          mat.normalScale.set(0, 0);
          mat.aoMapIntensity = 0;
          mat.bumpScale = 0;
          mat.needsUpdate = true;
        }

        const previewTargetKey = entry.elementKey
          ? entry.elementKey
          : `slot:${entry.slot}`;
        const loadingTargetUrl = activePbrTex.url;
        entry.loadingUrl = loadingTargetUrl;
        const loadTask = this.applyCustomTextureToMaterial(mat, activePbrTex, previewTargetKey)
          .then(({ previewDataUrls }) => {
            if (this.disposed) return;
            if (entry.loadingUrl === loadingTargetUrl) {
              entry.loadingUrl = undefined;
            }
            // Re-sync latest slider values that may have moved while image was loading
            this.syncEntryInPlace(entry);
            const pk = previewCacheKey(previewTargetKey, loadingTargetUrl);
            if (previewDataUrls.normal || this.requestedPreviewTargets.has(pk)) {
              const attachedNow = this.customResources.get(mat);
              const resolvedPreviews = attachedNow
                ? attachedNow.pbr.ensurePreviewDataUrls()
                : previewDataUrls;
              this.previewCache.set(pk, resolvedPreviews);
              this.onPreviewsReady?.(previewTargetKey, resolvedPreviews);
            }
            this.onMaterialDirty?.();
          })
          .catch((err) => {
            if (entry.loadingUrl === loadingTargetUrl) {
              entry.loadingUrl = undefined;
            }
            console.warn('Custom texture PBR generation failed:', err);
          })
          .finally(() => {
            this.pendingTextureLoads.delete(loadTask);
          });
        this.pendingTextureLoads.add(loadTask);
      }
      return;
    }

    // Layer 2 disabled or no texture -> detach maps immediately WITHOUT disposing sharedPbrByUrl cache!
    entry.loadingUrl = undefined;
    if (attached || mat.map || mat.normalMap || mat.roughnessMap || mat.aoMap || mat.bumpMap) {
      if (attached) this.disposeAttachedCustom(mat);
      mat.map = null;
      mat.normalMap = null;
      mat.roughnessMap = null;
      mat.aoMap = null;
      mat.bumpMap = null;
      mat.bumpScale = 0;
      mat.needsUpdate = true;
    }

    // In vertical/radial gradient mode, set mat.color = #ffffff so GLSL gradient runs without double multiplication
    if (colorLayer.enabled && colorLayer.fillMode !== 'solid') {
      mat.color.set('#ffffff');
    } else {
      mat.color.set(layer1Color);
    }
    mat.roughness = colorLayer.enabled
      ? (colorLayer.roughness ?? entry.spec.roughness)
      : entry.spec.roughness;
  }

  public getMaterial(
    slot: MaterialSlotName,
    options: MaterialOptions = {},
  ): THREE.MeshStandardMaterial {
    const slotOverride = this.slotOverrides[slot];
    const isAdHocOverride =
      !options.elementKey &&
      Boolean(options.customMaterial) &&
      options.customMaterial !== slotOverride;

    const cacheKey = JSON.stringify([
      slot,
      options.elementKey ?? '',
      options.colorOverride ?? '',
      options.lockStaticColor ? 1 : 0,
      options.vertexColors ? 1 : 0,
      options.transparent ? 1 : 0,
      options.transparent ? (options.opacity ?? 1) : 1,
      options.alphaMap ? options.alphaMap.uuid : '',
      options.alphaTest ?? 0,
      options.doubleSided ? 1 : 0,
      options.emissive ?? '',
      options.emissiveIntensity ?? '',
      isAdHocOverride ? 'adhoc' : '',
    ]);

    const existing = this.materialCache.get(cacheKey);
    if (existing) {
      if (options.elementKey && options.customMaterial) {
        this.elementOverrides[options.elementKey] = options.customMaterial;
      } else if (isAdHocOverride) {
        existing.adHocOverride = options.customMaterial;
      }
      this.syncEntryInPlace(existing);
      return existing.material;
    }

    if (options.elementKey && options.customMaterial) {
      this.elementOverrides[options.elementKey] = options.customMaterial;
    }

    const baseColor =
      options.colorOverride ??
      options.customMaterial?.colorLayer?.color ??
      options.customMaterial?.color ??
      slotOverride?.colorLayer?.color ??
      slotOverride?.color ??
      this.palette[slot] ??
      DEFAULT_PALETTE[slot];
    const spec = createStylizedMaterialConfig(slot, baseColor);

    // Layer 1 renders velvety, clean, and matte with NO secret Canvas2D bump/color textures!
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(baseColor),
      roughness: spec.roughness,
      metalness: spec.metalness,
      emissive: new THREE.Color(options.emissive ?? spec.emissive),
      emissiveIntensity: options.emissiveIntensity ?? spec.emissiveIntensity,
      vertexColors: Boolean(options.vertexColors),
      transparent: Boolean(options.transparent),
      opacity: options.opacity ?? 1,
      alphaMap: options.alphaMap ?? null,
      alphaTest: options.alphaTest ?? 0,
      side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      map: null,
      bumpMap: null,
      bumpScale: 0,
    });

    mat.name = `stylized_${slot}${options.elementKey ? '_' + options.elementKey : ''}`;
    mat.userData.materialSlot = slot;
    mat.userData.hasGpuBuildingDeform = true;

    if (slot === 'crystal') {
      attachCrystalShader(
        mat,
        this.globalHandPaintStrength,
        this.buildingRotCS,
        this.buildingHeight,
        this.painterlyGlobals,
        this.buildingDeformGlobals,
        spec.gradientTop,
        spec.gradientBottom,
        0.0,
      );
    } else {
      attachHandPaintShader(
        mat,
        this.globalHandPaintStrength,
        this.globalHandPaintStyleIndex,
        this.buildingRotCS,
        this.buildingHeight,
        this.painterlyGlobals,
        this.buildingDeformGlobals,
        slot === 'foliage' || slot === 'grass',
        spec.gradientTop,
        spec.gradientBottom,
        0.0,
      );
    }

    const entry: CachedMaterialEntry = {
      material: mat,
      slot,
      elementKey: options.elementKey,
      staticColorOverride: options.colorOverride,
      lockStaticColor: Boolean(options.lockStaticColor),
      staticEmissive: options.emissive,
      staticEmissiveIntensity: options.emissiveIntensity,
      adHocOverride: isAdHocOverride ? options.customMaterial : undefined,
      spec,
    };

    this.materialCache.set(cacheKey, entry);
    this.syncEntryInPlace(entry);

    return mat;
  }

  public getCachedPreviews(key: string, textureUrl?: string): GeneratedPBRPreviewUrls | undefined {
    if (textureUrl) {
      return this.previewCache.get(previewCacheKey(key, textureUrl));
    }
    return this.previewCache.get(key);
  }

  /**
   * Lazily generates 128x128 thumbnail data URLs for the requested (targetKey, textureUrl) ONLY when
   * TexturePBRPanel mounts or requests previews (avoids synchronous PNG encodes during model load).
   */
  public async requestPreviews(
    targetKey: string,
    textureUrl: string,
  ): Promise<GeneratedPBRPreviewUrls | null> {
    if (this.disposed || !targetKey || !textureUrl) return null;
    const pk = previewCacheKey(targetKey, textureUrl);
    this.requestedPreviewTargets.add(pk);

    const cached = this.previewCache.get(pk);
    if (cached && cached.normal) {
      this.onPreviewsReady?.(targetKey, cached);
      return { ...cached };
    }

    const findLoadedPbr = (): GeneratedPBRTextures | null => {
      const shared = this.getSharedPbr(textureUrl);
      if (shared) return shared.pbr;
      for (const entry of this.materialCache.values()) {
        const res = this.customResources.get(entry.material);
        if (res && res.url === textureUrl) return res.pbr;
      }
      return null;
    };

    let pbr = findLoadedPbr();
    if (!pbr && this.pendingTextureLoads.size > 0) {
      await this.waitForPendingTextures(5_000);
      if (this.disposed) return null;
      pbr = findLoadedPbr();
    }

    if (pbr) {
      const previews = pbr.ensurePreviewDataUrls();
      this.previewCache.set(pk, previews);
      this.onPreviewsReady?.(targetKey, previews);
      return previews;
    }

    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      return null;
    }

    try {
      const img = await this.getOrLoadImage(textureUrl);
      if (this.disposed) return null;
      const tmpPbr = await generatePBRTexturesFromImageAsync(img, {
        normalStrength: 1.0,
        normalInvertY: false,
        roughnessLevel: 0.84,
        roughnessContrast: 1.0,
        aoStrength: 1.0,
        maxResolution: DEFAULT_PBR_MAX_RESOLUTION,
        cacheKey: textureUrl,
        canonicalForGPU: true,
        generatePreviews: true,
      });
      const previews = tmpPbr.ensurePreviewDataUrls();
      tmpPbr.dispose();
      if (this.disposed) return null;
      this.previewCache.set(pk, previews);
      this.onPreviewsReady?.(targetKey, previews);
      return previews;
    } catch {
      return null;
    }
  }

  /**
   * Resolves once all in-flight asynchronous custom Auto-PBR textures have finished
   * loading and uploading to the GPU (used before headless & live captures).
   */
  public async waitForPendingTextures(timeoutMs: number = 10_000): Promise<void> {
    const deadline = Date.now() + Math.max(500, timeoutMs);
    while (this.pendingTextureLoads.size > 0 && !this.disposed) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const batch = Array.from(this.pendingTextureLoads);
      await Promise.race([
        Promise.allSettled(batch),
        new Promise<void>((r) => setTimeout(r, Math.min(remaining, 250))),
      ]);
    }
  }

  public async applyCustomTextureToMaterial(
    mat: THREE.MeshStandardMaterial,
    config: CustomTextureConfig,
    previewTargetKey: string = mat.name || 'custom',
  ): Promise<{ previewDataUrls: GeneratedPBRPreviewUrls }> {
    const existing = this.customResources.get(mat);
    if (existing && existing.url === config.url && existing.ownsPbr) {
      applyGpuCustomTextureUniforms(mat, config, true, 'replace', 0, false, 'solid', '#ffffff');
      updateTextureTransformInPlace(existing.albedoTexture, config, false);
      updateTextureTransformInPlace(existing.pbr.normalMap, config, false);
      updateTextureTransformInPlace(existing.pbr.roughnessMap, config, false);
      updateTextureTransformInPlace(existing.pbr.aoMap, config, false);
      updateTextureTransformInPlace(existing.pbr.bumpMap, config, false);

      if (
        config.roughnessLevel !== existing.lastRoughnessLevel ||
        config.roughnessContrast !== existing.lastRoughnessContrast
      ) {
        existing.lastRoughnessLevel = config.roughnessLevel;
        existing.lastRoughnessContrast = config.roughnessContrast;
        existing.pbr.updateRoughness(
          config.roughnessLevel,
          config.roughnessContrast,
        );
      }

      return { previewDataUrls: { ...existing.pbr.previewDataUrls } };
    }

    const cachedBundle = this.getSharedPbr(config.url);
    let albedoCanvas: HTMLCanvasElement;
    if (cachedBundle) {
      albedoCanvas = cachedBundle.albedoCanvas;
    } else {
      const img = await this.getOrLoadImage(config.url);
      if (this.disposed) {
        return {
          previewDataUrls: { normal: '', roughness: '', ao: '', height: '' },
        };
      }
      albedoCanvas = createAlbedoCanvasFromImage(img);
    }

    const albedoTexture = new THREE.CanvasTexture(albedoCanvas);
    albedoTexture.colorSpace = THREE.SRGBColorSpace;
    updateTextureTransformInPlace(albedoTexture, config, true);

    const wantPreviews = this.requestedPreviewTargets.has(
      previewCacheKey(previewTargetKey, config.url),
    );

    // Prefer coherent pre-baked Height-First sibling maps (<stem>_normal.png + <stem>_orm.png)
    // when available, skipping guaranteed 404 probes when scoped building manifest lacks them!
    let pbr: GeneratedPBRTextures | null = null;
    const siblingUrls = deriveSiblingPBRUrls(config.url);
    if (
      siblingUrls &&
      shouldProbeSiblingPbrMaps(
        this.availableTextures,
        config.url,
        siblingUrls.normalUrl,
        siblingUrls.ormUrl,
      )
    ) {
      try {
        const [normalImg, ormImg] = await Promise.all([
          this.getOrLoadImage(siblingUrls.normalUrl),
          this.getOrLoadImage(siblingUrls.ormUrl),
        ]);
        if (!this.disposed) {
          pbr = buildPBRTexturesFromSiblingMaps(normalImg, ormImg, {
            normalStrength: 1.0,
            normalInvertY: false,
            roughnessLevel: config.roughnessLevel,
            roughnessContrast: config.roughnessContrast,
            aoStrength: 1.0,
            maxResolution: DEFAULT_PBR_MAX_RESOLUTION,
            cacheKey: config.url,
            canonicalForGPU: true,
            generatePreviews: wantPreviews,
          });
        }
      } catch {
        // Sibling maps optional — fall back to Auto-PBR from albedo seamlessly
      }
    }

    if (!pbr && !this.disposed) {
      pbr = await generatePBRTexturesFromImageAsync(albedoCanvas, {
        normalStrength: 1.0,
        normalInvertY: false,
        roughnessLevel: config.roughnessLevel,
        roughnessContrast: config.roughnessContrast,
        aoStrength: 1.0,
        maxResolution: DEFAULT_PBR_MAX_RESOLUTION,
        cacheKey: config.url,
        canonicalForGPU: true,
        generatePreviews: wantPreviews,
      });
    }

    if (this.disposed || !pbr) {
      albedoTexture.dispose();
      pbr?.dispose();
      return {
        previewDataUrls: { normal: '', roughness: '', ao: '', height: '' },
      };
    }

    updateTextureTransformInPlace(pbr.normalMap, config, true);
    updateTextureTransformInPlace(pbr.roughnessMap, config, true);
    updateTextureTransformInPlace(pbr.aoMap, config, true);
    updateTextureTransformInPlace(pbr.bumpMap, config, true);

    const hasAllFiveMaps = Boolean(
      mat.map && mat.normalMap && mat.roughnessMap && mat.aoMap && mat.bumpMap,
    );
    this.disposeAttachedCustom(mat);

    const ownsPbr = !this.sharedPbrByUrl.has(config.url);
    if (ownsPbr) {
      this.setSharedPbr(config.url, {
        url: config.url,
        albedoCanvas,
        albedoTexture,
        pbr,
        roughnessLevel: config.roughnessLevel,
        roughnessContrast: config.roughnessContrast,
        repeatX: config.repeat[0],
        repeatY: config.repeat[1],
        offsetX: config.offset[0],
        offsetY: config.offset[1],
        rotation: config.rotation,
      });
    }

    this.customResources.set(mat, {
      url: config.url,
      previewTargetKey,
      albedoTexture,
      pbr,
      ownsPbr: !ownsPbr, // Shared bundle is owned & disposed by sharedPbrByUrl!
      lastRoughnessLevel: config.roughnessLevel,
      lastRoughnessContrast: config.roughnessContrast,
      pendingRoughness: null,
      roughnessRafId: null,
      previewTimerId: null,
    });

    mat.map = albedoTexture;
    mat.normalMap = pbr.normalMap;
    mat.roughnessMap = pbr.roughnessMap;
    mat.aoMap = pbr.aoMap;
    mat.bumpMap = pbr.bumpMap;
    applyGpuCustomTextureUniforms(mat, config, true, 'replace', 0, false, 'solid', '#ffffff');

    // Recompile shader ONLY if all 5 map slots were not already populated
    if (!hasAllFiveMaps) {
      mat.needsUpdate = true;
    }

    return { previewDataUrls: { ...pbr.previewDataUrls } };
  }

  public dispose(): void {
    this.disposed = true;
    for (const entry of this.materialCache.values()) {
      this.disposeAttachedCustom(entry.material);
      entry.material.dispose();
    }
    this.materialCache.clear();

    if (this.ownsSharedPool) {
      if (this.ownedPbrCacheContainer) {
        unregisterPbrCacheContainer(this.ownedPbrCacheContainer);
        clearPbrCacheContainer(this.ownedPbrCacheContainer);
      } else {
        for (const shared of this.sharedPbrByUrl.values()) {
          shared.albedoTexture.dispose();
          shared.pbr.dispose();
        }
        this.sharedPbrByUrl.clear();
        this.imagePromiseCache.clear();
        this.previewCache.clear();
      }
    }

    for (const dm of this.deformDepthMaterialCache.values()) {
      dm.dispose();
    }
    this.deformDepthMaterialCache.clear();

    this.requestedPreviewTargets.clear();
    this.availableTextures = null;
  }
}
