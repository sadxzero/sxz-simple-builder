import * as THREE from 'three';
import type {
  HandPaintStyle,
  resolveEffectiveMaterialLayers,
} from '../../types/blueprint';
import { BUILDING_DEFORM_GLSL_HELPERS } from '../geometry/deformers';
import {
  getSharedHandPaintAtlas,
  getSharedNoiseLUT,
} from './proceduralCanvasTextures';
import {
  CRYSTAL_COLOR_FRAGMENT_GLSL,
  CRYSTAL_FRAGMENT_UNIFORMS_GLSL,
  CRYSTAL_OPAQUE_FRAGMENT_GLSL,
  HAND_PAINT_FRAGMENT_UNIFORMS_GLSL,
  HAND_PAINT_OPAQUE_FRAGMENT_GLSL,
  STYLIZED_COLOR_AND_LIGHT_HELPERS_GLSL,
} from './stylizedGlslCore';
import {
  HAND_PAINT_COLOR_FRAGMENT_GLSL,
  HAND_PAINT_NORMAL_FRAGMENT_GLSL,
  HAND_PAINT_ROUGHNESS_FRAGMENT_GLSL,
  STYLIZED_NOISE_AND_SURFACE_GLSL,
} from './stylizedGlslWeathering';
import {
  COLOR_FILL_MODE_INDEX,
  DEFAULT_TOP_COVER_COLOR,
  HAND_PAINT_STYLE_INDEX,
  HOVER_HIGHLIGHT_RGB,
  HOVER_HIGHLIGHT_STRENGTH,
  PROCEDURAL_SURFACE_INDEX,
  type SharedBuildingDeformGlobals,
  type SharedPainterlyGlobals,
  type StylizedUniforms,
} from './stylizedTypes';

type ResolvedMaterialLayers = ReturnType<typeof resolveEffectiveMaterialLayers>;

function createStylizedUniforms(
  globalStrengthUniform: { value: number },
  handPaintStyleValue: number,
  buildingRotCSUniform: { value: THREE.Vector2 },
  buildingHeightUniform: { value: number },
  painterlyGlobals: SharedPainterlyGlobals,
  isFoliageSlot: boolean,
  gradientTop: number,
  gradientBottom: number,
  materialBlend: number,
): StylizedUniforms {
  const atlas = getSharedHandPaintAtlas();
  const noiseLUT = getSharedNoiseLUT();
  return {
    uStylizedEnabled: { value: 0 },
    uColorFillMode: { value: 0 },
    uGradTopColor: { value: new THREE.Color('#ffffff') },
    uGradBottomColor: { value: new THREE.Color('#ffffff') },
    uGradBias: { value: 0 },
    uGradContrast: { value: 1 },
    uPbrTintStrength: { value: 1 },
    uHoverHighlight: { value: new THREE.Vector4(0, 0, 0, 0) },
    uGlobalHandPaint: globalStrengthUniform,
    uHandPaintStrength: globalStrengthUniform,
    uMaterialHandPaintBlend: { value: materialBlend },
    uHandPaintStyle: { value: handPaintStyleValue },
    uHandPaintAtlas: { value: atlas },
    uNoiseLUT: { value: noiseLUT },
    uBuildingRotCS: buildingRotCSUniform,
    uGradientTop: { value: gradientTop },
    uGradientBottom: { value: gradientBottom },
    uProcSurfaceKind: { value: 0 },
    uProcSurfaceScale: { value: 1.0 },
    uProcSurfaceStrength: { value: 0 },
    uEdgeWear: { value: 0 },
    uTopCover: { value: 0 },
    uTopCoverColor: { value: new THREE.Color(DEFAULT_TOP_COVER_COLOR) },
    uHeightGradStrength: { value: 0 },
    uBuildingHeight: buildingHeightUniform,
    uBrushNormalStrength: { value: 0 },
    uBrushNormalScale: { value: 2.0 },
    uBrushFacets: { value: 0 },
    uPaintedSpecular: { value: 0 },
    uChromaticSplash: { value: 0 },
    uChiselSculpt: { value: 0 },
    uChippedPaint: { value: 0 },
    uChippedUndercoat: { value: new THREE.Color('#c9a67c') },
    uGroundDampness: { value: 0 },
    uGrimeDrips: { value: 0 },
    uMacroWash: { value: 0 },
    uTranslucency: { value: 0 },
    uGlobalPainterly: painterlyGlobals.painterly,
    uGlobalPainterlyBands: painterlyGlobals.painterlyBands,
    uGlobalPainterlyShadow: painterlyGlobals.painterlyShadow,
    uSunDirection: painterlyGlobals.sunDirection,
    uIsFoliageSlot: { value: isFoliageSlot ? 1.0 : 0.0 },
    uTerminatorSharpness: painterlyGlobals.terminatorSharpness,
    uTerminatorShift: painterlyGlobals.terminatorShift,
    uTerminatorWarmth: painterlyGlobals.terminatorWarmth,
    uTerminatorColor: painterlyGlobals.terminatorColor,
    uRimIntensity: painterlyGlobals.rimIntensity,
    uShadowTintColor: painterlyGlobals.shadowTintColor,
    uOilRampStrength: painterlyGlobals.oilRampStrength,
    uOilRampBounceColor: painterlyGlobals.oilRampBounceColor,
    uBacklightHalo: painterlyGlobals.backlightHalo,
    uFoliageHueRange: { value: 0 },
    uFoliageSatRange: { value: 0 },
    uFoliageValRange: { value: 0 },
    uFoliageCrownGradient: { value: 0 },
  };
}

function patchStylizedVertexShader(vertexShader: string, includeLeafSeed: boolean): string {
  const commonBlock = includeLeafSeed
    ? `#include <common>
uniform vec2 uBuildingRotCS;
${BUILDING_DEFORM_GLSL_HELPERS}
attribute vec2 aHandPaintAO;
attribute vec3 aLeafSeed;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vHpAO;
varying vec3 vLeafSeed;`
    : `#include <common>
uniform vec2 uBuildingRotCS;
${BUILDING_DEFORM_GLSL_HELPERS}
attribute vec2 aHandPaintAO;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vHpAO;`;

  const aoAndLeafBlock = includeLeafSeed
    ? `// WebGL binds missing vertex attributes to vec2(0.0, 0.0); computed aHandPaintAO.x is always >= 0.18
vHpAO = ( aHandPaintAO.x + aHandPaintAO.y ) < 0.01 ? vec2( 1.0, 0.0 ) : aHandPaintAO;
vec3 hpLeafSeed = ( aLeafSeed.x + aLeafSeed.y + aLeafSeed.z ) < 0.001 ? vec3( 0.5, 0.5, 0.5 ) : aLeafSeed;
#ifdef USE_INSTANCING
  vec2 hpInstHash = fract( sin( vec2(
    dot( instanceMatrix[3].xyz, vec3( 12.9898, 78.233, 37.719 ) ),
    dot( instanceMatrix[3].xyz, vec3( 39.346, 11.135, 83.155 ) )
  ) ) * 43758.5453 );
  hpLeafSeed.x = fract( hpLeafSeed.x + hpInstHash.x );
  hpLeafSeed.y = fract( hpLeafSeed.y + hpInstHash.y );
#endif
vLeafSeed = hpLeafSeed;`
    : `vHpAO = ( aHandPaintAO.x + aHandPaintAO.y ) < 0.01 ? vec2( 1.0, 0.0 ) : aHandPaintAO;`;

  return vertexShader
    .replace('#include <common>', commonBlock)
    .replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
vec3 hpObjNormal = objectNormal;
#ifdef USE_INSTANCING
  mat3 hpIm = mat3( instanceMatrix );
  hpObjNormal /= max( vec3( dot( hpIm[ 0 ], hpIm[ 0 ] ), dot( hpIm[ 1 ], hpIm[ 1 ] ), dot( hpIm[ 2 ], hpIm[ 2 ] ) ), vec3( 1e-6 ) );
  hpObjNormal = hpIm * hpObjNormal;
#endif
vWorldNormal = normalize( mat3( modelMatrix ) * hpObjNormal );`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
vLocalPos = transformed;
vec4 hpWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  hpWp = instanceMatrix * hpWp;
#endif
hpWp = modelMatrix * hpWp;
vec3 bdFinalWorldPos = hpWp.xyz;
#ifndef USE_INSTANCING
  if ( uDeformEnabled > 0.5 ) {
    vec3 bdBPos = bdWorldToBuilding( hpWp.xyz );
    vec3 bdBDef = bdEvaluateDeform( bdBPos );
    vec3 bdBNrm = bdWorldToBuilding( vWorldNormal );
    vec3 bdBDefNrm = bdTransformNormal( bdBPos, bdBDef, bdBNrm );
    vWorldNormal = normalize( bdBuildingToWorld( bdBDefNrm ) );
    vec3 bdViewNrm = normalize( mat3( viewMatrix ) * vWorldNormal );
    transformedNormal = bdViewNrm;
    #ifndef FLAT_SHADED
      vNormal = bdViewNrm;
    #endif
    bdFinalWorldPos = bdBuildingToWorld( bdBDef );
  }
#endif
vWorldPos = bdFinalWorldPos;
${aoAndLeafBlock}`,
    )
    .replace(
      '#include <project_vertex>',
      `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = modelViewMatrix * mvPosition;
#else
  if ( uDeformEnabled > 0.5 ) {
    mvPosition = viewMatrix * vec4( bdFinalWorldPos, 1.0 );
  } else {
    mvPosition = modelViewMatrix * mvPosition;
  }
#endif
gl_Position = projectionMatrix * mvPosition;`,
    )
    .replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  #ifndef USE_INSTANCING
    if ( uDeformEnabled > 0.5 ) {
      worldPosition = vec4( bdFinalWorldPos, 1.0 );
    }
  #endif
#endif`,
    );
}

export function attachHandPaintShader(
  material: THREE.MeshStandardMaterial,
  globalStrengthUniform: { value: number },
  globalStyleUniform: { value: number },
  buildingRotCSUniform: { value: THREE.Vector2 },
  buildingHeightUniform: { value: number },
  painterlyGlobals: SharedPainterlyGlobals,
  deformGlobals: SharedBuildingDeformGlobals,
  isFoliageSlot: boolean,
  gradientTop: number,
  gradientBottom: number,
  materialBlend: number,
): StylizedUniforms {
  const uniforms = createStylizedUniforms(
    globalStrengthUniform,
    globalStyleUniform.value,
    buildingRotCSUniform,
    buildingHeightUniform,
    painterlyGlobals,
    isFoliageSlot,
    gradientTop,
    gradientBottom,
    materialBlend,
  );

  material.customProgramCacheKey = () => 'stylized_hand_paint_pbr_v5';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStylizedEnabled = uniforms.uStylizedEnabled;
    shader.uniforms.uColorFillMode = uniforms.uColorFillMode;
    shader.uniforms.uGradTopColor = uniforms.uGradTopColor;
    shader.uniforms.uGradBottomColor = uniforms.uGradBottomColor;
    shader.uniforms.uGradBias = uniforms.uGradBias;
    shader.uniforms.uGradContrast = uniforms.uGradContrast;
    shader.uniforms.uPbrTintStrength = uniforms.uPbrTintStrength;
    shader.uniforms.uHoverHighlight = uniforms.uHoverHighlight;
    shader.uniforms.uGlobalHandPaint = uniforms.uGlobalHandPaint;
    shader.uniforms.uMaterialHandPaintBlend = uniforms.uMaterialHandPaintBlend;
    shader.uniforms.uHandPaintStyle = uniforms.uHandPaintStyle;
    shader.uniforms.uHandPaintAtlas = uniforms.uHandPaintAtlas;
    shader.uniforms.uNoiseLUT = uniforms.uNoiseLUT;
    shader.uniforms.uBuildingRotCS = uniforms.uBuildingRotCS;
    shader.uniforms.uGradientTop = uniforms.uGradientTop;
    shader.uniforms.uGradientBottom = uniforms.uGradientBottom;
    shader.uniforms.uProcSurfaceKind = uniforms.uProcSurfaceKind;
    shader.uniforms.uProcSurfaceScale = uniforms.uProcSurfaceScale;
    shader.uniforms.uProcSurfaceStrength = uniforms.uProcSurfaceStrength;
    shader.uniforms.uEdgeWear = uniforms.uEdgeWear;
    shader.uniforms.uTopCover = uniforms.uTopCover;
    shader.uniforms.uTopCoverColor = uniforms.uTopCoverColor;
    shader.uniforms.uHeightGradStrength = uniforms.uHeightGradStrength;
    shader.uniforms.uBuildingHeight = uniforms.uBuildingHeight;
    shader.uniforms.uBrushNormalStrength = uniforms.uBrushNormalStrength;
    shader.uniforms.uBrushNormalScale = uniforms.uBrushNormalScale;
    shader.uniforms.uBrushFacets = uniforms.uBrushFacets;
    shader.uniforms.uPaintedSpecular = uniforms.uPaintedSpecular;
    shader.uniforms.uChromaticSplash = uniforms.uChromaticSplash;
    shader.uniforms.uChiselSculpt = uniforms.uChiselSculpt;
    shader.uniforms.uChippedPaint = uniforms.uChippedPaint;
    shader.uniforms.uChippedUndercoat = uniforms.uChippedUndercoat;
    shader.uniforms.uGroundDampness = uniforms.uGroundDampness;
    shader.uniforms.uGrimeDrips = uniforms.uGrimeDrips;
    shader.uniforms.uMacroWash = uniforms.uMacroWash;
    shader.uniforms.uTranslucency = uniforms.uTranslucency;
    shader.uniforms.uGlobalPainterly = uniforms.uGlobalPainterly;
    shader.uniforms.uGlobalPainterlyBands = uniforms.uGlobalPainterlyBands;
    shader.uniforms.uGlobalPainterlyShadow = uniforms.uGlobalPainterlyShadow;
    shader.uniforms.uSunDirection = uniforms.uSunDirection;
    shader.uniforms.uIsFoliageSlot = uniforms.uIsFoliageSlot;
    shader.uniforms.uTerminatorSharpness = uniforms.uTerminatorSharpness;
    shader.uniforms.uTerminatorShift = uniforms.uTerminatorShift;
    shader.uniforms.uTerminatorWarmth = uniforms.uTerminatorWarmth;
    shader.uniforms.uTerminatorColor = uniforms.uTerminatorColor;
    shader.uniforms.uRimIntensity = uniforms.uRimIntensity;
    shader.uniforms.uShadowTintColor = uniforms.uShadowTintColor;
    shader.uniforms.uOilRampStrength = uniforms.uOilRampStrength;
    shader.uniforms.uOilRampBounceColor = uniforms.uOilRampBounceColor;
    shader.uniforms.uBacklightHalo = uniforms.uBacklightHalo;
    shader.uniforms.uFoliageHueRange = uniforms.uFoliageHueRange;
    shader.uniforms.uFoliageSatRange = uniforms.uFoliageSatRange;
    shader.uniforms.uFoliageValRange = uniforms.uFoliageValRange;
    shader.uniforms.uFoliageCrownGradient = uniforms.uFoliageCrownGradient;
    shader.uniforms.uDeformEnabled = deformGlobals.enabled;
    shader.uniforms.uDeformBoundsMin = deformGlobals.boundsMin;
    shader.uniforms.uDeformBoundsMax = deformGlobals.boundsMax;
    shader.uniforms.uDeformParamsA = deformGlobals.paramsA;
    shader.uniforms.uDeformParamsB = deformGlobals.paramsB;
    shader.uniforms.uDeformParamsC = deformGlobals.paramsC;

    shader.vertexShader = patchStylizedVertexShader(shader.vertexShader, true);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${HAND_PAINT_FRAGMENT_UNIFORMS_GLSL}

${STYLIZED_COLOR_AND_LIGHT_HELPERS_GLSL}

${STYLIZED_NOISE_AND_SURFACE_GLSL}`,
      )
      .replace('#include <color_fragment>', HAND_PAINT_COLOR_FRAGMENT_GLSL)
      .replace('#include <roughnessmap_fragment>', HAND_PAINT_ROUGHNESS_FRAGMENT_GLSL)
      .replace('#include <normal_fragment_maps>', HAND_PAINT_NORMAL_FRAGMENT_GLSL)
      .replace('#include <opaque_fragment>', HAND_PAINT_OPAQUE_FRAGMENT_GLSL);
  };

  material.userData.stylizedUniforms = uniforms;
  return uniforms;
}

/**
 * Dedicated stylized translucent jewel / crystal shader for the `crystal` slot.
 * Delivers crisp hand-painted facet separation, glowing translucent Fresnel edges,
 * rich deep saturated gem core, internal upward radiance, and crisp specular glints
 * for ANY base hue (pink diamond, ruby, amethyst, emerald, sapphire, amber).
 */
export function attachCrystalShader(
  material: THREE.MeshStandardMaterial,
  globalStrengthUniform: { value: number },
  buildingRotCSUniform: { value: THREE.Vector2 },
  buildingHeightUniform: { value: number },
  painterlyGlobals: SharedPainterlyGlobals,
  deformGlobals: SharedBuildingDeformGlobals,
  gradientTop: number,
  gradientBottom: number,
  materialBlend: number,
): StylizedUniforms {
  const uniforms = createStylizedUniforms(
    globalStrengthUniform,
    0,
    buildingRotCSUniform,
    buildingHeightUniform,
    painterlyGlobals,
    false,
    gradientTop,
    gradientBottom,
    materialBlend,
  );

  material.customProgramCacheKey = () => 'stylized_crystal_gem_v2';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStylizedEnabled = uniforms.uStylizedEnabled;
    shader.uniforms.uColorFillMode = uniforms.uColorFillMode;
    shader.uniforms.uGradTopColor = uniforms.uGradTopColor;
    shader.uniforms.uGradBottomColor = uniforms.uGradBottomColor;
    shader.uniforms.uGradBias = uniforms.uGradBias;
    shader.uniforms.uGradContrast = uniforms.uGradContrast;
    shader.uniforms.uPbrTintStrength = uniforms.uPbrTintStrength;
    shader.uniforms.uHoverHighlight = uniforms.uHoverHighlight;
    shader.uniforms.uMaterialHandPaintBlend = uniforms.uMaterialHandPaintBlend;
    shader.uniforms.uHandPaintStyle = uniforms.uHandPaintStyle;
    shader.uniforms.uHandPaintAtlas = uniforms.uHandPaintAtlas;
    shader.uniforms.uBuildingRotCS = uniforms.uBuildingRotCS;
    shader.uniforms.uBuildingHeight = uniforms.uBuildingHeight;
    shader.uniforms.uEdgeWear = uniforms.uEdgeWear;
    shader.uniforms.uTopCover = uniforms.uTopCover;
    shader.uniforms.uTopCoverColor = uniforms.uTopCoverColor;
    shader.uniforms.uHeightGradStrength = uniforms.uHeightGradStrength;
    shader.uniforms.uTranslucency = uniforms.uTranslucency;
    shader.uniforms.uSunDirection = uniforms.uSunDirection;
    shader.uniforms.uDeformEnabled = deformGlobals.enabled;
    shader.uniforms.uDeformBoundsMin = deformGlobals.boundsMin;
    shader.uniforms.uDeformBoundsMax = deformGlobals.boundsMax;
    shader.uniforms.uDeformParamsA = deformGlobals.paramsA;
    shader.uniforms.uDeformParamsB = deformGlobals.paramsB;
    shader.uniforms.uDeformParamsC = deformGlobals.paramsC;

    shader.vertexShader = patchStylizedVertexShader(shader.vertexShader, false);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', CRYSTAL_FRAGMENT_UNIFORMS_GLSL)
      .replace('#include <color_fragment>', CRYSTAL_COLOR_FRAGMENT_GLSL)
      .replace('#include <opaque_fragment>', CRYSTAL_OPAQUE_FRAGMENT_GLSL);
  };

  material.userData.stylizedUniforms = uniforms;
  return uniforms;
}

/**
 * Builds a GPU-deformed `MeshDepthMaterial` matching `alphaMap`/`alphaTest`/`side`
 * so directional shadow maps warp identically to the rendered silhouette at 120 FPS.
 */
export function createBuildingDeformDepthMaterial(
  rotCS: { value: THREE.Vector2 },
  defG: SharedBuildingDeformGlobals,
  alphaMap: THREE.Texture | null,
  alphaTest: number,
  side: THREE.Side,
  cacheKey: string,
): THREE.MeshDepthMaterial {
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    alphaMap,
    alphaTest,
    side,
  });
  depthMat.onBeforeCompile = (shader) => {
    shader.uniforms.uBuildingRotCS = rotCS;
    shader.uniforms.uDeformEnabled = defG.enabled;
    shader.uniforms.uDeformBoundsMin = defG.boundsMin;
    shader.uniforms.uDeformBoundsMax = defG.boundsMax;
    shader.uniforms.uDeformParamsA = defG.paramsA;
    shader.uniforms.uDeformParamsB = defG.paramsB;
    shader.uniforms.uDeformParamsC = defG.paramsC;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec2 uBuildingRotCS;
${BUILDING_DEFORM_GLSL_HELPERS}`,
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = modelViewMatrix * mvPosition;
#else
  if ( uDeformEnabled > 0.5 ) {
    vec4 bdWp = modelMatrix * mvPosition;
    vec3 bdBDef = bdEvaluateDeform( bdWorldToBuilding( bdWp.xyz ) );
    vec3 bdWDef = bdBuildingToWorld( bdBDef );
    mvPosition = viewMatrix * vec4( bdWDef, 1.0 );
  } else {
    mvPosition = modelViewMatrix * mvPosition;
  }
#endif
gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  depthMat.customProgramCacheKey = () => `bd_depth_${cacheKey}`;
  return depthMat;
}

/**
 * Synchronizes Layer 1 color fill, Layer 3 stylization/weathering uniforms, and hover highlight
 * in place on an attached `StylizedUniforms` object.
 */
export function syncStylizedMaterialUniforms(
  uniforms: StylizedUniforms,
  resolved: ResolvedMaterialLayers,
  layer1Color: string,
  hasActivePbrTex: boolean,
  resolvedHandPaintStyle: HandPaintStyle,
  isHovered: boolean,
): void {
  const { colorLayer, pbrLayer, stylizedLayer } = resolved;

  // Layer 1 fill mode & gradient uniforms
  const fillMode = colorLayer.enabled ? colorLayer.fillMode : 'solid';
  uniforms.uColorFillMode.value = COLOR_FILL_MODE_INDEX[fillMode] ?? 0;
  uniforms.uGradTopColor.value.set(colorLayer.gradientTopColor || layer1Color);
  uniforms.uGradBottomColor.value.set(colorLayer.gradientBottomColor || layer1Color);
  uniforms.uGradBias.value = Number.isFinite(colorLayer.gradientBias)
    ? Math.max(-1, Math.min(1, colorLayer.gradientBias))
    : 0;
  uniforms.uGradContrast.value = Number.isFinite(colorLayer.gradientContrast)
    ? Math.max(0.2, Math.min(3, colorLayer.gradientContrast))
    : 1;
  if (hasActivePbrTex) {
    uniforms.uPbrTintStrength.value =
      colorLayer.enabled && pbrLayer.blendMode === 'multiply'
        ? Math.max(0, Math.min(1, pbrLayer.tintStrength))
        : 0;
  } else {
    uniforms.uPbrTintStrength.value = colorLayer.enabled ? 1.0 : 0.0;
  }

  // Layer 3 strictly gated by uStylizedEnabled — disabling zeroes all stylization uniforms!
  const styOn = stylizedLayer.enabled;
  uniforms.uStylizedEnabled.value = styOn ? 1.0 : 0.0;
  uniforms.uHandPaintStyle.value = HAND_PAINT_STYLE_INDEX[resolvedHandPaintStyle] ?? 0;

  if (styOn) {
    const hpStr = Number.isFinite(stylizedLayer.handPaintStrength)
      ? Math.max(0, Math.min(1, stylizedLayer.handPaintStrength))
      : 0.65;
    uniforms.uMaterialHandPaintBlend.value = hpStr;

    const surfaceKind = PROCEDURAL_SURFACE_INDEX[stylizedLayer.proceduralSurface] ?? 0;
    const rawStrength = surfaceKind === 0 ? 0 : stylizedLayer.surfaceStrength;
    uniforms.uProcSurfaceKind.value = surfaceKind;
    uniforms.uProcSurfaceScale.value = Number.isFinite(stylizedLayer.surfaceScale)
      ? Math.max(0.25, Math.min(6, stylizedLayer.surfaceScale))
      : 1.0;
    uniforms.uProcSurfaceStrength.value = Number.isFinite(rawStrength)
      ? Math.max(0, Math.min(1, rawStrength))
      : 0;
    uniforms.uEdgeWear.value = Number.isFinite(stylizedLayer.edgeWear)
      ? Math.max(0, Math.min(1, stylizedLayer.edgeWear))
      : 0;
    uniforms.uTopCover.value = Number.isFinite(stylizedLayer.topCover)
      ? Math.max(0, Math.min(1, stylizedLayer.topCover))
      : 0;
    uniforms.uTopCoverColor.value.set(stylizedLayer.topCoverColor || DEFAULT_TOP_COVER_COLOR);
    uniforms.uHeightGradStrength.value = Number.isFinite(stylizedLayer.heightGradient)
      ? Math.max(0, Math.min(1, stylizedLayer.heightGradient))
      : 0;
    uniforms.uBrushNormalStrength.value = Number.isFinite(stylizedLayer.brushNormalStrength)
      ? Math.max(0, Math.min(1, stylizedLayer.brushNormalStrength))
      : 0;
    uniforms.uBrushNormalScale.value = Number.isFinite(stylizedLayer.brushNormalScale)
      ? Math.max(0.25, Math.min(8, stylizedLayer.brushNormalScale))
      : 2.0;
    uniforms.uBrushFacets.value = Number.isFinite(stylizedLayer.brushFacets)
      ? Math.max(0, Math.min(1, stylizedLayer.brushFacets))
      : 0;
    uniforms.uPaintedSpecular.value = Number.isFinite(stylizedLayer.paintedSpecular)
      ? Math.max(0, Math.min(1, stylizedLayer.paintedSpecular))
      : 0;
    uniforms.uChromaticSplash.value = Number.isFinite(stylizedLayer.chromaticSplash)
      ? Math.max(0, Math.min(1, stylizedLayer.chromaticSplash))
      : 0;
    uniforms.uChiselSculpt.value = Number.isFinite(stylizedLayer.chiselSculpt)
      ? Math.max(0, Math.min(1, stylizedLayer.chiselSculpt))
      : 0;
    uniforms.uChippedPaint.value = Number.isFinite(stylizedLayer.chippedPaint)
      ? Math.max(0, Math.min(1, stylizedLayer.chippedPaint))
      : 0;
    uniforms.uChippedUndercoat.value.set(stylizedLayer.chippedUndercoatColor || '#c9a67c');
    uniforms.uGroundDampness.value = Number.isFinite(stylizedLayer.groundDampness)
      ? Math.max(0, Math.min(1, stylizedLayer.groundDampness))
      : 0;
    uniforms.uGrimeDrips.value = Number.isFinite(stylizedLayer.grimeDrips)
      ? Math.max(0, Math.min(1, stylizedLayer.grimeDrips))
      : 0;
    uniforms.uMacroWash.value = Number.isFinite(stylizedLayer.macroWash)
      ? Math.max(0, Math.min(1, stylizedLayer.macroWash))
      : 0;
    uniforms.uTranslucency.value = Number.isFinite(stylizedLayer.translucency)
      ? Math.max(0, Math.min(1, stylizedLayer.translucency))
      : 0;
    uniforms.uFoliageHueRange.value = Number.isFinite(stylizedLayer.foliageHueRange)
      ? Math.max(0, Math.min(0.25, stylizedLayer.foliageHueRange))
      : 0.045;
    uniforms.uFoliageSatRange.value = Number.isFinite(stylizedLayer.foliageSatRange)
      ? Math.max(0, Math.min(0.5, stylizedLayer.foliageSatRange))
      : 0.12;
    uniforms.uFoliageValRange.value = Number.isFinite(stylizedLayer.foliageValRange)
      ? Math.max(0, Math.min(0.5, stylizedLayer.foliageValRange))
      : 0.16;
    uniforms.uFoliageCrownGradient.value = Number.isFinite(stylizedLayer.foliageCrownGradient)
      ? Math.max(0, Math.min(1, stylizedLayer.foliageCrownGradient))
      : 0.35;
  } else {
    uniforms.uMaterialHandPaintBlend.value = 0;
    uniforms.uProcSurfaceKind.value = 0;
    uniforms.uProcSurfaceStrength.value = 0;
    uniforms.uEdgeWear.value = 0;
    uniforms.uTopCover.value = 0;
    uniforms.uHeightGradStrength.value = 0;
    uniforms.uBrushNormalStrength.value = 0;
    uniforms.uBrushFacets.value = 0;
    uniforms.uPaintedSpecular.value = 0;
    uniforms.uChromaticSplash.value = 0;
    uniforms.uChiselSculpt.value = 0;
    uniforms.uChippedPaint.value = 0;
    uniforms.uGroundDampness.value = 0;
    uniforms.uGrimeDrips.value = 0;
    uniforms.uMacroWash.value = 0;
    uniforms.uTranslucency.value = 0;
    uniforms.uFoliageHueRange.value = 0;
    uniforms.uFoliageSatRange.value = 0;
    uniforms.uFoliageValRange.value = 0;
    uniforms.uFoliageCrownGradient.value = 0;
  }

  if (isHovered) {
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
