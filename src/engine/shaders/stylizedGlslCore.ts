/**
 * Core stylized lighting & perceptual color GLSL chunks:
 * - Hand-paint & crystal fragment uniform/varying declarations
 * - Fast NaN-safe RGB <-> HSV conversion
 * - Perceptual OKLab (Bjorn Ottosson) color conversion
 * - Jimenez (SIGGRAPH 2016) Multi-Bounce Colored AO
 * - Lagarde (SIGGRAPH 2014) Specular Occlusion
 * - Height-Lerp architectural weathering mask & Layer 1 gradient evaluator
 * - AAA stylized lighting opaque fragment (warm/cool terminator, dual-temp rim,
 *   painterly gouache ramp, 5-stop oil ramp, 3-tier anisotropic painted specular,
 *   4-gate backlight halo, SSS translucency, cross-hatching, halftone, hover highlight)
 * - Stylized jewel / crystal fragment chunks
 */

export const HAND_PAINT_FRAGMENT_UNIFORMS_GLSL = `uniform float uStylizedEnabled;
uniform float uColorFillMode;
uniform vec3 uGradTopColor;
uniform vec3 uGradBottomColor;
uniform float uGradBias;
uniform float uGradContrast;
uniform float uPbrTintStrength;
uniform vec4 uHoverHighlight;
uniform float uGlobalHandPaint;
uniform float uMaterialHandPaintBlend;
uniform float uHandPaintStyle;
uniform sampler2D uHandPaintAtlas;
uniform sampler2D uNoiseLUT;
uniform vec2 uBuildingRotCS;
uniform float uGradientTop;
uniform float uGradientBottom;
uniform float uProcSurfaceKind;
uniform float uProcSurfaceScale;
uniform float uProcSurfaceStrength;
uniform float uEdgeWear;
uniform float uTopCover;
uniform vec3 uTopCoverColor;
uniform float uHeightGradStrength;
uniform float uBuildingHeight;
uniform float uBrushNormalStrength;
uniform float uBrushNormalScale;
uniform float uBrushFacets;
uniform float uPaintedSpecular;
uniform float uChromaticSplash;
uniform float uChiselSculpt;
uniform float uChippedPaint;
uniform vec3 uChippedUndercoat;
uniform float uGroundDampness;
uniform float uGrimeDrips;
uniform float uMacroWash;
uniform float uTranslucency;
uniform float uGlobalPainterly;
uniform float uGlobalPainterlyBands;
uniform vec3 uGlobalPainterlyShadow;
uniform vec3 uSunDirection;
uniform float uIsFoliageSlot;
uniform float uTerminatorSharpness;
uniform float uTerminatorShift;
uniform float uTerminatorWarmth;
uniform vec3 uTerminatorColor;
uniform float uRimIntensity;
uniform vec3 uShadowTintColor;
uniform float uOilRampStrength;
uniform vec3 uOilRampBounceColor;
uniform float uBacklightHalo;
uniform float uFoliageHueRange;
uniform float uFoliageSatRange;
uniform float uFoliageValRange;
uniform float uFoliageCrownGradient;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vHpAO;
varying vec3 vLeafSeed;`;

export const STYLIZED_COLOR_AND_LIGHT_HELPERS_GLSL = `// Fast NaN-safe RGB <-> HSV conversion for procedural foliage tone range
vec3 hpRgbToHsv( vec3 c ) {
  vec4 K = vec4( 0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0 );
  vec4 p = mix( vec4( c.bg, K.wz ), vec4( c.gb, K.xy ), step( c.b, c.g ) );
  vec4 q = mix( vec4( p.xyw, c.r ), vec4( c.r, p.yzx ), step( p.x, c.r ) );
  float d = q.x - min( q.w, q.y );
  float e = 1.0e-5;
  return vec3( abs( q.z + ( q.w - q.y ) / ( 6.0 * d + e ) ), d / ( q.x + e ), q.x );
}

vec3 hpHsvToRgb( vec3 c ) {
  vec3 p = abs( fract( c.xxx + vec3( 1.0, 2.0 / 3.0, 1.0 / 3.0 ) ) * 6.0 - 3.0 );
  return c.z * mix( vec3( 1.0 ), clamp( p - 1.0, 0.0, 1.0 ), clamp( c.y, 0.0, 1.0 ) );
}

// Perceptual OKLab (Bjorn Ottosson) for hue-true shadow/highlight shifts without muddy olive/gray midpoints
vec3 hpLinearToOklab( vec3 c ) {
  vec3 safeC = max( c, vec3( 0.0 ) );
  float l = 0.4122214708 * safeC.r + 0.5363325363 * safeC.g + 0.0514459929 * safeC.b;
  float m = 0.2119034982 * safeC.r + 0.6806995451 * safeC.g + 0.1073969566 * safeC.b;
  float s = 0.0883024619 * safeC.r + 0.2817188376 * safeC.g + 0.6299787005 * safeC.b;
  vec3 lms_ = exp2( log2( max( vec3( l, m, s ), vec3( 1e-6 ) ) ) * 0.33333334 );
  return vec3(
    0.2104542553 * lms_.x + 0.7936177850 * lms_.y - 0.0040720468 * lms_.z,
    1.9779984951 * lms_.x - 2.4285922050 * lms_.y + 0.4505937099 * lms_.z,
    0.0259040371 * lms_.x + 0.7827717662 * lms_.y - 0.8086757660 * lms_.z
  );
}

vec3 hpOklabToLinear( vec3 lab ) {
  float l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;
  return max( vec3(
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ), vec3( 0.0 ) );
}

// Jimenez (SIGGRAPH 2016) Multi-Bounce Colored AO: enriches shadowed crevices with saturated pigment bounce
vec3 hpMultiBounceAO( float vis, vec3 albedo ) {
  float v = clamp( vis, 0.0, 1.0 );
  vec3 a = 2.0404 * albedo - 0.3324;
  vec3 b = -4.7951 * albedo + 0.6417;
  vec3 c = 2.7552 * albedo + 0.6903;
  return max( vec3( v ), ( ( v * a + b ) * v + c ) * v );
}

// Lagarde / Frostbite (SIGGRAPH 2014) Specular Occlusion: kills plastic specular sheen inside occluded joints
float hpSpecularOcclusion( float ndotv, float ao, float rough ) {
  float base = max( ndotv + ao, 1e-4 );
  float expTerm = exp2( -16.0 * rough - 1.0 );
  return clamp( pow( base, expTerm ) - 1.0 + ao, 0.0, 1.0 );
}

// Height-Lerp architectural weathering mask: blends into recessed seams first (crevicesFirst=true) or peaks first
float hpHeightLerpMask( float mask, float tileH, float contrast, bool crevicesFirst ) {
  float h = crevicesFirst ? ( 1.0 - tileH ) : tileH;
  float c = max( contrast, 0.05 );
  return smoothstep( 0.5 - c * 0.5, 0.5 + c * 0.5, mask + ( h - 0.5 ) * 0.78 );
}

// Evaluates Layer 1 color fill gradient (0=solid, 1=vertical_gradient, 2=radial_gradient)
vec3 hpEvalLayer1Gradient( vec3 localPos, vec3 bldgPos ) {
  float rawT = 0.5;
  if ( uColorFillMode < 1.5 ) {
    rawT = clamp( bldgPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 );
  } else {
    float rDist = length( vec3( localPos.x, localPos.y * 0.5, localPos.z ) );
    rawT = clamp( rDist / max( uBuildingHeight * 0.35, 0.75 ), 0.0, 1.0 );
  }
  float gT = clamp( ( rawT - 0.5 + uGradBias * 0.5 ) * uGradContrast + 0.5, 0.0, 1.0 );
  return mix( uGradBottomColor, uGradTopColor, gT );
}`;

export const HAND_PAINT_OPAQUE_FRAGMENT_GLSL = `{
  // AAA Stylized Lighting: OKLab Hue-Shifted Shadows, Jimenez Multi-Bounce Colored AO,
  // Lagarde Specular Occlusion, Dual-Normal Opposite-Sun Warm Bounce & 3-Tier Anisotropic Specular
  vec3 hpSunW = normalize( uSunDirection );
  vec3 hpViewWAll = normalize( cameraPosition - vWorldPos );
  float hpNdotVAll = clamp( abs( dot( hpSafeWN, hpViewWAll ) ), 0.0, 1.0 );
  float ndotlRaw = dot( hpSafeWN, hpSunW );
  float brushTermPerturb = uStylizedEnabled * (
    ( hpBrushDab - 0.5 ) * 0.22 * max( uGlobalPainterly, hpEff * 0.55 ) +
    hpStrokeVal * 0.14 * hpEff
  );
  float ndotl = ndotlRaw + brushTermPerturb;
  float baseLumT = max( dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) ), 0.04 );
  float nonMetalT = max( 1.0 - metalnessFactor, 0.12 );
  float directLT = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
  float directShadowFactor = clamp( directLT / max( baseLumT * nonMetalT * 0.42, 0.015 ), 0.0, 1.0 );

  // Lagarde / Frostbite Specular Occlusion + Jimenez Multi-Bounce Colored AO
  float hpSpecAO = hpSpecularOcclusion( hpNdotVAll, vHpAO.x, roughnessFactor );
  vec3 hpBounceAO = hpMultiBounceAO( vHpAO.x, diffuseColor.rgb );
  outgoingLight -= reflectedLight.indirectSpecular * ( 1.0 - hpSpecAO ) * ( 0.68 + 0.32 * uStylizedEnabled );

  {
    float tSharp = clamp( uTerminatorSharpness, 0.0, 1.0 );
    float tHalfW = mix( 0.46, 0.085, tSharp );
    float tLitGeom = smoothstep( uTerminatorShift - tHalfW, uTerminatorShift + tHalfW, ndotl );
    float tLit = min( tLitGeom, mix( 1.0, directShadowFactor, 0.58 ) );
    float tCoreShadow = 1.0 - tLit;

    if ( tSharp > 0.001 ) {
      // OKLab luminance-coupled cool hue-shifting in core shadows + 3-zone opposite-sun warm bounce!
      vec3 shLab = hpLinearToOklab( outgoingLight );
      vec3 tgtLab = hpLinearToOklab( max( uShadowTintColor, vec3( 0.04 ) ) );
      float shW = tCoreShadow * tSharp * ( 1.0 - metalnessFactor * 0.55 );
      shLab.yz = mix( shLab.yz, mix( shLab.yz, tgtLab.yz * 0.85, 0.52 ), shW );
      outgoingLight = hpOklabToLinear( shLab );

      // Opposite-sun warm ground radiosity bounce + cool zenith sky fill (using clean N_macro!)
      vec3 hpBounceDir = normalize( vec3( -hpSunW.x, 0.35, -hpSunW.z ) );
      float bounceAmt = max( dot( hpSafeWN, hpBounceDir ), 0.0 ) * ( 0.60 + 0.40 * ( 1.0 - abs( hpSafeWN.y ) ) );
      float zenithSky = clamp( hpSafeWN.y * 0.5 + 0.5, 0.0, 1.0 );
      vec3 warmGroundBounce = diffuseColor.rgb * mix( vec3( 1.0, 0.76, 0.48 ), uTerminatorColor * 1.15, 0.35 ) * ( bounceAmt * 0.14 * tCoreShadow * tSharp * nonMetalT );
      vec3 skyBounceLift = uShadowTintColor * ( 0.016 + 0.024 * baseLumT ) * zenithSky * tCoreShadow * tSharp * ( 1.0 - metalnessFactor * 0.65 );
      outgoingLight += ( warmGroundBounce + skyBounceLift ) * hpBounceAO;
    }

    if ( uTerminatorWarmth > 0.001 ) {
      // Warm chromatic scatter right along the brush-broken light-shadow boundary!
      float bandWidth = mix( 2.6, 6.8, tSharp );
      float tDelta = ( ndotl - uTerminatorShift ) * bandWidth;
      float tBand = exp( -min( tDelta * tDelta, 24.0 ) );
      float bandVis = mix( 0.38, 1.0, smoothstep( 0.0, 0.48, directShadowFactor + 0.22 ) );
      float lumGate = smoothstep( 0.04, 0.24, baseLumT );
      float brushBreak = 0.82 + 0.34 * hpBrushDab;
      // Localized OKLab chroma pop (+14%) along terminator + warm scatter
      vec3 termLab = hpLinearToOklab( outgoingLight );
      termLab.yz *= ( 1.0 + 0.14 * tBand * uTerminatorWarmth * lumGate );
      outgoingLight = hpOklabToLinear( termLab );
      vec3 warmBand = uTerminatorColor * diffuseColor.rgb * ( uTerminatorWarmth * 0.62 * tBand * bandVis * lumGate * nonMetalT * brushBreak );
      outgoingLight += warmBand;
    }

    if ( uRimIntensity > 0.001 ) {
      // Dramatic dual-temperature silhouette rim halo (4-gate, zero flat-wall haze!)
      // Direct multiplication replaces pow( max( 1.0 - ndotv, 1e-4 ), 3.0 ) for faster FXC compile
      vec3 hpViewW = hpViewWAll;
      float ndotv = hpNdotVAll;
      float rimInv = max( 1.0 - ndotv, 1e-4 );
      float rimInv3 = rimInv * rimInv * rimInv;
      float fresRim = mix( rimInv3, pow( rimInv, 4.2 ), 0.48 );
      float sunSide = clamp( ndotlRaw * 0.5 + 0.5, 0.0, 1.0 );
      float backRim = smoothstep( -0.55, 0.55, ndotlRaw + 0.22 );
      float upWeight = clamp( hpSafeWN.y * 0.40 + 0.60, 0.22, 1.0 );
      float aoVisRim = smoothstep( 0.22, 0.82, vHpAO.x );
      float rimBrush = 0.78 + 0.36 * hpBrushDab + hpStrokeVal * 0.12 * hpEff;
      vec3 coolRimCol = mix( vec3( 0.66, 0.82, 1.0 ), uShadowTintColor * 1.55 + vec3( 0.18 ), 0.45 );
      vec3 warmRimCol = mix( vec3( 1.0, 0.90, 0.68 ), uTerminatorColor * 1.25 + vec3( 0.25, 0.18, 0.05 ), 0.32 );
      vec3 rimCol = mix( coolRimCol, warmRimCol, smoothstep( 0.28, 0.76, sunSide ) );
      float rimMask = fresRim * upWeight * mix( 0.32, 1.0, backRim ) * aoVisRim * rimBrush;
      outgoingLight += rimCol * rimMask * uRimIntensity * 0.54;
    }
  }

  if ( uStylizedEnabled > 0.5 && uGlobalPainterly > 0.001 ) {
    // Perceptual OKLab hue-shifted gouache light ramp + Multi-Bounce Colored AO!
    float baseLum = max( dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) ), 0.04 );
    float nonMetal = max( 1.0 - metalnessFactor, 0.12 );
    float directL = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
    float litRaw = clamp( directL / max( baseLum * nonMetal * 0.46, 0.015 ), 0.0, 1.45 );
    float strokeWarp = ( hpBrushDab - 0.5 ) * 0.24 * ( 0.45 + 0.55 * uGlobalPainterlyBands ) + hpStrokeVal * 0.14 * hpEff;
    float litWarped = clamp( litRaw + strokeWarp, 0.0, 1.38 );

    // Softly stepped 3-band gouache light ramp (deep cool shadow -> rich midtone -> warm golden highlight)
    float bandScaled = clamp( litWarped, 0.0, 1.0 ) * 3.0;
    float bandStepped = ( floor( bandScaled ) + smoothstep( 0.22, 0.78, fract( bandScaled ) ) ) / 3.0;
    float litFinal = mix( litWarped, bandStepped, uGlobalPainterlyBands * 0.84 );

    float shadowMask = 1.0 - smoothstep( 0.05, 0.52, litFinal );
    float hiMask = smoothstep( 0.46, 0.90, litFinal );

    // Rich OKLab hue-shifted cool shadows + Jimenez Multi-Bounce Colored AO (NO chalky gray or flat wash!)
    vec3 baseLab = hpLinearToOklab( diffuseColor.rgb );
    vec3 shTargetLab = hpLinearToOklab( max( uGlobalPainterlyShadow, vec3( 0.05 ) ) );
    vec3 shOutLab = vec3( baseLab.x * 0.56, mix( baseLab.y, shTargetLab.y * 0.95, 0.52 ), mix( baseLab.z, shTargetLab.z * 0.95, 0.52 ) );
    vec3 shadowAlbedo = hpOklabToLinear( shOutLab ) * hpBounceAO + uGlobalPainterlyShadow * ( 0.045 + 0.075 * baseLum ) * hpBounceAO;

    // Vivid midtone with subtle warm/cool brushstroke variation & localized terminator chroma pop
    float midTermD = ( litFinal - 0.44 ) * 4.8;
    float midTerm = exp( -( midTermD * midTermD ) ) * smoothstep( 0.04, 0.22, baseLum );
    vec3 strokeChroma = mix( vec3( 0.95, 0.97, 1.05 ), vec3( 1.05, 1.02, 0.94 ), clamp( hpBrushDab * 0.65 + ( hpStrokeVal * 0.5 + 0.5 ) * 0.35, 0.0, 1.0 ) );
    vec3 midAlbedo = diffuseColor.rgb * strokeChroma * ( 0.94 + 0.14 * hpBrushDab ) + uTerminatorColor * diffuseColor.rgb * ( midTerm * uTerminatorWarmth * 0.26 );

    // Sunlit golden highlight with smooth chroma rolloff (avoids neon clipping!)
    vec3 hiLab = vec3( min( baseLab.x * 1.18 + 0.04, 0.96 ), baseLab.y * 0.88 + 0.008, baseLab.z * 0.90 + 0.028 );
    vec3 litAlbedo = hpOklabToLinear( hiLab );

    vec3 gouacheColor = mix( midAlbedo, shadowAlbedo, shadowMask );
    gouacheColor = mix( gouacheColor, litAlbedo, hiMask * 0.82 );

    // Roughness-gated graphic gouache specular patch (never blows out matte roofs!)
    float gSpecGate = clamp( ( 1.0 - roughnessFactor ) * 1.35 - 0.22 + metalnessFactor * 0.70, 0.0, 1.0 );
    float specLum = dot( reflectedLight.directSpecular, vec3( 0.299, 0.587, 0.114 ) );
    float specBand = smoothstep( 0.045, 0.22, specLum + ( hpBrushDab - 0.5 ) * 0.05 );
    float impastoSpec = specBand * ( 0.65 + 0.45 * hpBrushDab ) * gSpecGate;
    vec3 specTint = mix( vec3( 1.0, 0.95, 0.82 ), diffuseColor.rgb * 1.25 + vec3( 0.22 ), 0.34 );
    gouacheColor += specTint * impastoSpec * 0.52;

    vec3 painterlyOut =
      gouacheColor * mix( vec3( 1.0 ), hpBounceAO, 0.65 ) +
      reflectedLight.indirectDiffuse * 0.12 +
      reflectedLight.indirectSpecular * hpSpecAO * ( 0.28 + 0.72 * metalnessFactor ) +
      totalEmissiveRadiance;
    float gouacheMix = uGlobalPainterly * 0.84 * ( 1.0 - metalnessFactor * 0.62 );
    outgoingLight = mix( outgoingLight, painterlyOut, gouacheMix );
  }

  // 5-Stop Art-Directed Chromatic Oil Lighting Ramp (Multi-Bounce AO + Spec AO)
  if ( uOilRampStrength > 0.001 ) {
    float lumGate5 = smoothstep( 0.04, 0.22, baseLumT );
    float rampRaw = clamp( ( ndotl * 0.5 + 0.5 ) * mix( 0.52, 1.0, directShadowFactor ), 0.0, 1.0 );
    float rampT = smoothstep( 0.05, 0.94, rampRaw );
    vec3 stop0 = mix( vec3( 0.16, 0.20, 0.38 ), uGlobalPainterlyShadow * 0.78, 0.65 );
    vec3 stop1 = uOilRampBounceColor * 1.24;
    vec3 stop2 = mix( vec3( 0.96, 0.90, 0.84 ), uTerminatorColor * 1.48, 0.58 * lumGate5 );
    vec3 stop3 = vec3( 1.20, 1.08, 0.86 );
    vec3 stop4 = vec3( 1.38, 1.28, 1.02 );
    vec3 rampCol = rampT < 0.26 ? mix( stop0, stop1, rampT / 0.26 )
                 : rampT < 0.48 ? mix( stop1, stop2, ( rampT - 0.26 ) / 0.22 )
                 : rampT < 0.76 ? mix( stop2, stop3, ( rampT - 0.48 ) / 0.28 )
                 : mix( stop3, stop4, ( rampT - 0.76 ) / 0.24 );
    vec3 oilOut =
      diffuseColor.rgb * rampCol * mix( vec3( 1.0 ), hpBounceAO, 0.75 ) +
      reflectedLight.directSpecular * 0.82 +
      reflectedLight.indirectSpecular * hpSpecAO * ( 0.28 + 0.72 * metalnessFactor ) +
      totalEmissiveRadiance;
    outgoingLight = mix( outgoingLight, oilOut, clamp( uOilRampStrength, 0.0, 1.0 ) * ( 1.0 - metalnessFactor * 0.52 ) );
  }

  // Soft subsurface clay wrap-lighting
  if ( uStylizedEnabled > 0.5 && hpEffChiselSculpt > 0.001 ) {
    float wrapClay = clamp( ( ndotlRaw + 0.42 ) / 1.42, 0.0, 1.0 );
    float clayBand = smoothstep( 0.08, 0.56, wrapClay ) * ( 1.0 - smoothstep( 0.60, 0.94, wrapClay ) );
    outgoingLight += diffuseColor.rgb * vec3( 1.12, 0.95, 0.74 ) * clayBand * hpEffChiselSculpt * 0.28 * nonMetalT * hpBounceAO;
  }

  // 3-Tier Roughness/Metalness-Gated Anisotropic Painted Specular!
  // Matte roofs/plaster (roughness >= 0.78) NEVER turn white; satin wood/glaze & metallic brass catch crisp brush strokes!
  if ( uStylizedEnabled > 0.5 && hpEffPaintedSpec > 0.001 ) {
    float specTier = clamp( ( 1.0 - roughnessFactor ) * 1.48 - 0.32 + metalnessFactor * 0.78, 0.0, 1.0 );
    specTier = max( specTier, hpEdgeMask * 0.24 * ( 1.0 - roughnessFactor * 0.45 ) );
    if ( specTier > 0.005 ) {
      vec3 hpViewS = hpViewWAll;
      vec3 hpHalfS = normalize( hpSunW + hpViewS );
      vec3 hpFacetN = normalize( hpSafeWN + hpBrushCellTilt * ( 0.16 + 0.12 * hpEffBrushFacets ) );
      // Tangent-space frame aligned to brush stroke orientation for anisotropic GGX highlight!
      vec3 upRef = abs( hpFacetN.y ) < 0.94 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 );
      vec3 tBase = normalize( cross( upRef, hpFacetN ) );
      vec3 bBase = cross( hpFacetN, tBase );
      float ang = ( hpVorCellZ - 0.5 ) * 1.25;
      float csA = cos( ang );
      float snA = sin( ang );
      vec3 T = tBase * csA + bBase * snA;
      vec3 B = -tBase * snA + bBase * csA;
      float ndoth = max( dot( hpFacetN, hpHalfS ), 0.0 );
      float tdoth = dot( T, hpHalfS );
      float bdoth = dot( B, hpHalfS );
      float ax = clamp( roughnessFactor * 0.38, 0.07, 0.42 );
      float ay = clamp( roughnessFactor * 1.28, 0.24, 0.92 );
      float denom = ( tdoth * tdoth ) / ( ax * ax ) + ( bdoth * bdoth ) / ( ay * ay ) + ndoth * ndoth;
      float anisoLobe = ( ndoth > 0.0 ) ? clamp( 1.0 / max( denom * denom * 3.14159 * ax * ay * 0.65, 1e-4 ), 0.0, 4.0 ) : 0.0;
      // Graphic brushstroke shaping + Schlick Fresnel gate
      float vdoth = clamp( dot( hpViewS, hpHalfS ), 0.0, 1.0 );
      float f0 = mix( 0.04, 0.82, metalnessFactor );
      float vdothInv = max( 1.0 - vdoth, 1e-4 );
      float vdothInv2 = vdothInv * vdothInv;
      float schlickF = f0 + ( 1.0 - f0 ) * ( vdothInv2 * vdothInv2 * vdothInv );
      float brushSlash = smoothstep( 0.46, 0.78, anisoLobe * 0.55 + ( hpBrushDab - 0.5 ) * 0.22 );
      float litGateS = smoothstep( -0.08, 0.28, ndotlRaw ) * mix( 0.20, 1.0, directShadowFactor ) * hpSpecAO;
      vec3 specPalette = mix(
        vec3( 1.0, 0.95, 0.82 ),
        mix( diffuseColor.rgb * 1.35 + vec3( 0.25 ), vec3( 0.78, 0.96, 1.0 ), step( 0.62, hpVorCellZ ) * 0.5 ),
        metalnessFactor
      );
      float fresScale = mix( 0.48 + schlickF * 1.8, 1.15, metalnessFactor );
      outgoingLight += specPalette * brushSlash * litGateS * specTier * hpEffPaintedSpec * fresScale * 0.72;
    }
  }

  // 4-Gate Crisp Silhouette Rim (ZERO milky flat-wall washout!)
  if ( uBacklightHalo > 0.001 ) {
    vec3 hpViewB = hpViewWAll;
    float ndotvB = hpNdotVAll;
    float tightFres = pow( max( 1.0 - ndotvB, 1e-4 ), 3.6 );
    float sunWrap = smoothstep( -0.35, 0.65, ndotlRaw + 0.18 );
    float visGate = mix( 0.20, 1.0, directShadowFactor ) * smoothstep( 0.28, 0.84, vHpAO.x );
    float upEdgeGate = clamp( hpSafeWN.y * 0.36 + 0.64, 0.22, 1.0 );
    float brushHalo = 0.70 + 0.42 * hpBrushDab;
    vec3 haloCol = mix( vec3( 0.56, 0.86, 1.0 ), vec3( 1.0, 0.84, 0.46 ), sunWrap );
    outgoingLight += haloCol * tightFres * visGate * upEdgeGate * brushHalo * uBacklightHalo * 0.92;
  }

  // Apply backlit translucency (SSS) strictly from Layer 3 uTranslucency (no hidden global foliageTranslucency override!)
  float hpEffSSS = uStylizedEnabled * clamp( uTranslucency, 0.0, 1.0 );
  if ( hpEffSSS > 0.001 ) {
    vec3 hpViewW = hpViewWAll;
    float bsDot = clamp( dot( hpViewW, -hpSunW ), 1e-4, 1.0 );
    float backScatter = bsDot * bsDot;
    float wrapSun = smoothstep( -0.30, 0.72, dot( hpSafeWN, hpSunW ) );
    float crownThin = clamp( vHpAO.x * 0.72 + 0.28, 0.0, 1.0 );
    float sssMask = clamp( ( wrapSun * 0.72 + backScatter * 0.85 ) * crownThin, 0.0, 1.0 );
    vec3 sssTint = diffuseColor.rgb * vec3( 1.65, 1.42, 0.40 ) + vec3( 0.09, 0.065, 0.0 );
    outgoingLight += sssTint * sssMask * hpEffSSS * 0.48;
  }
}
if ( hpEff > 0.0005 ) {
  float directLum = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
  float shadowZone = smoothstep( 0.62, 0.08, directLum );
  float jointZone = smoothstep( 0.08, 0.68, hpPaintedCrevice );
  float inkZone = clamp( max( shadowZone * 0.88, jointZone * 1.10 ), 0.0, 1.0 );

  float mCombo = 1.0 - step( 0.5, uHandPaintStyle );
  float mHatch = step( 1.5, uHandPaintStyle ) * ( 1.0 - step( 2.5, uHandPaintStyle ) );
  float mHalftone = step( 2.5, uHandPaintStyle );

  // Cross-hatching (channel B): single strokes in mid-shadow, crisp cross-hatch in deep joints
  float hatchWeight = mCombo * 0.58 + mHatch * 1.05;
  if ( hatchWeight > 0.01 && inkZone > 0.02 ) {
    float hatchThresh = mix( 0.12, 0.92, inkZone );
    float hatchInk = 1.0 - smoothstep( hatchThresh - 0.14, hatchThresh + 0.06, hpPatternSample.b );
    float hStr = hatchInk * inkZone * hpEff * hatchWeight;
    vec3 hatchDark = outgoingLight * vec3( 0.42, 0.37, 0.52 );
    outgoingLight = mix( outgoingLight, hatchDark, clamp( hStr * 0.72, 0.0, 0.78 ) );
  }

  // Hand-drawn Halftone (channel A): dot radius grows smoothly inside joints & shadow sides!
  float halftoneWeight = mCombo * 0.48 + mHalftone * 1.05;
  if ( halftoneWeight > 0.01 && inkZone > 0.04 ) {
    float dotRadius = inkZone * 0.92;
    float dotMask = 1.0 - smoothstep( dotRadius - 0.12, dotRadius + 0.06, hpPatternSample.a );
    float htStr = dotMask * smoothstep( 0.06, 0.42, inkZone ) * hpEff * halftoneWeight;
    vec3 dotDark = outgoingLight * vec3( 0.48, 0.43, 0.60 );
    outgoingLight = mix( outgoingLight, dotDark, clamp( htStr * 0.68, 0.0, 0.74 ) );
  }

  float openCrevice = 1.0 - hpPaintedCrevice * 0.78;
  outgoingLight += diffuseColor.rgb * vec3( 0.045, 0.036, 0.080 ) * shadowZone * openCrevice * hpEff * 0.30;
}
if ( uHoverHighlight.w > 0.001 ) {
  vec3 hhView = normalize( vViewPosition );
  vec3 hhNorm = normalize( normal );
  float hhFres = pow( clamp( 1.0 - abs( dot( hhNorm, hhView ) ), 1e-4, 1.0 ), 1.9 );
  float hhMask = clamp( 0.28 + hhFres * 0.85, 0.0, 1.0 ) * uHoverHighlight.w;
  outgoingLight = mix( outgoingLight, uHoverHighlight.rgb, hhMask * 0.65 ) + uHoverHighlight.rgb * hhFres * uHoverHighlight.w * 0.35;
}
#include <opaque_fragment>`;

export const CRYSTAL_FRAGMENT_UNIFORMS_GLSL = `#include <common>
uniform float uStylizedEnabled;
uniform float uColorFillMode;
uniform vec3 uGradTopColor;
uniform vec3 uGradBottomColor;
uniform float uGradBias;
uniform float uGradContrast;
uniform float uPbrTintStrength;
uniform vec4 uHoverHighlight;
uniform float uMaterialHandPaintBlend;
uniform float uHandPaintStyle;
uniform sampler2D uHandPaintAtlas;
uniform vec2 uBuildingRotCS;
uniform float uBuildingHeight;
uniform float uEdgeWear;
uniform float uTopCover;
uniform vec3 uTopCoverColor;
uniform float uHeightGradStrength;
uniform float uTranslucency;
uniform vec3 uSunDirection;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vHpAO;`;

export const CRYSTAL_COLOR_FRAGMENT_GLSL = `#include <color_fragment>
vec3 cHpPos = vec3(
  vWorldPos.x * uBuildingRotCS.x - vWorldPos.z * uBuildingRotCS.y,
  vWorldPos.y,
  vWorldPos.x * uBuildingRotCS.y + vWorldPos.z * uBuildingRotCS.x
);
if ( uColorFillMode > 0.5 && uPbrTintStrength > 0.001 ) {
  float cRawT = 0.5;
  if ( uColorFillMode < 1.5 ) {
    cRawT = clamp( cHpPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 );
  } else {
    float cDist = length( vec3( vLocalPos.x, vLocalPos.y * 0.5, vLocalPos.z ) );
    cRawT = clamp( cDist / max( uBuildingHeight * 0.35, 0.75 ), 0.0, 1.0 );
  }
  float cGT = clamp( ( cRawT - 0.5 + uGradBias * 0.5 ) * uGradContrast + 0.5, 0.0, 1.0 );
  vec3 cGrad = mix( uGradBottomColor, uGradTopColor, cGT );
  diffuseColor.rgb *= mix( vec3( 1.0 ), cGrad, uPbrTintStrength );
}
vec3 cNrm = normalize( vWorldNormal );
// Crisp faceted jewel separation with rich saturated gem depth (zero milky desaturation under AgX!)
float facetKey = dot( cNrm, normalize( vec3( -0.52, 0.72, 0.46 ) ) );
float facetUp = clamp( cNrm.y * 0.5 + 0.5, 0.0, 1.0 );
float facetBright = smoothstep( -0.45, 0.85, facetKey * 0.72 + facetUp * 0.42 );
float facetStep = mix( facetBright, floor( facetBright * 4.5 + 0.35 ) / 4.5, 0.38 );
vec3 satBase = pow( max( diffuseColor.rgb, vec3( 0.001 ) ), vec3( 1.24 ) );
vec3 deepCore = pow( max( diffuseColor.rgb, vec3( 0.001 ) ), vec3( 1.85 ) ) * 0.58;
vec3 jewelMid = satBase * 1.18;
vec3 pastelCrown = mix( satBase * 1.38, vec3( 1.0, 0.94, 0.98 ), 0.22 );
vec3 facetColor = facetStep < 0.5
  ? mix( deepCore, jewelMid, facetStep * 2.0 )
  : mix( jewelMid, pastelCrown, ( facetStep - 0.5 ) * 2.0 );
float seatAO = mix( 0.64, 1.08, clamp( vHpAO.x, 0.0, 1.0 ) );
diffuseColor.rgb = facetColor * seatAO;
if ( uStylizedEnabled > 0.5 ) {
  float cHp = clamp( uMaterialHandPaintBlend, 0.0, 1.0 );
  if ( cHp > 0.001 ) {
    vec4 cAtlas = texture2D( uHandPaintAtlas, cHpPos.xy * 0.55 + cHpPos.zy * 0.35 );
    float mCombo = 1.0 - step( 0.5, uHandPaintStyle );
    float mBrush = step( 0.5, uHandPaintStyle ) * ( 1.0 - step( 1.5, uHandPaintStyle ) );
    float mHatch = step( 1.5, uHandPaintStyle ) * ( 1.0 - step( 2.5, uHandPaintStyle ) );
    float mHalftone = step( 2.5, uHandPaintStyle );
    float cBrush = ( cAtlas.r - 0.5 ) * 0.22;
    float cHatch = ( cAtlas.b - 1.0 ) * 0.32 * ( 1.0 - facetStep * 0.65 );
    float cDot = ( 1.0 - smoothstep( 0.15, 0.65, cAtlas.a ) ) * -0.24 * ( 1.0 - facetStep * 0.65 );
    float cDelta =
      mCombo * ( cBrush * 0.72 + cHatch * 0.48 + cDot * 0.38 ) +
      mBrush * cBrush +
      mHatch * cHatch +
      mHalftone * cDot;
    diffuseColor.rgb *= ( 1.0 + cDelta * cHp );
  }
  if ( uEdgeWear > 0.001 ) {
    float cEdge = clamp( vHpAO.y, 0.0, 1.0 ) * uEdgeWear;
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 1.0, 0.98, 1.0 ), cEdge * 0.45 );
  }
  if ( uTopCover > 0.001 ) {
    float cUpMask = smoothstep( mix( 0.85, 0.25, uTopCover ), 0.95, cNrm.y ) * smoothstep( 0.0, 0.18, uTopCover );
    diffuseColor.rgb = mix( diffuseColor.rgb, uTopCoverColor, cUpMask * 0.75 );
  }
  if ( uHeightGradStrength > 0.001 ) {
    float cHF = clamp( cHpPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 );
    diffuseColor.rgb *= mix( vec3( 1.0 ), mix( vec3( 0.78, 0.76, 0.88 ), vec3( 1.12, 1.10, 1.04 ), cHF ), uHeightGradStrength );
  }
}`;

export const CRYSTAL_OPAQUE_FRAGMENT_GLSL = `{
  vec3 cViewDir = normalize( vViewPosition );
  vec3 cViewNrm = normalize( normal );
  float ndotv = clamp( abs( dot( cViewNrm, cViewDir ) ), 0.0, 1.0 );
  float fresnel = pow( clamp( 1.0 - ndotv, 1e-4, 1.0 ), 2.5 );
  float crispEdge = smoothstep( 0.62, 0.96, 1.0 - ndotv );

  // Saturated jewel Fresnel rim glow keeping rich gem color
  vec3 rimGlow = mix( diffuseColor.rgb * 1.85, vec3( 1.0, 0.94, 0.99 ), 0.26 );
  outgoingLight += rimGlow * ( fresnel * 0.46 + crispEdge * 0.26 );

  if ( uStylizedEnabled > 0.5 && uTranslucency > 0.001 ) {
    vec3 cViewW = normalize( cameraPosition - vWorldPos );
    vec3 cSunW = normalize( uSunDirection );
    float cBack = pow( clamp( dot( cViewW, -cSunW ), 1e-4, 1.0 ), 2.0 );
    outgoingLight += diffuseColor.rgb * vec3( 1.45, 1.35, 1.55 ) * cBack * uTranslucency * 0.42;
  }

  // Crisp stylized diamond specular spark on sun-catching crown facets
  vec3 cKeyDir = normalize( ( viewMatrix * vec4( -0.58, 0.72, 0.44, 0.0 ) ).xyz );
  vec3 cHalf = normalize( cKeyDir + cViewDir );
  float spec = pow( max( dot( cViewNrm, cHalf ), 0.0 ), 72.0 );
  float sharpSpark = smoothstep( 0.42, 0.78, spec );
  outgoingLight += vec3( 1.0, 0.97, 1.0 ) * ( spec * 0.7 + sharpSpark * 0.62 );
}
if ( uHoverHighlight.w > 0.001 ) {
  vec3 hhView = normalize( vViewPosition );
  vec3 hhNorm = normalize( normal );
  float hhFres = pow( clamp( 1.0 - abs( dot( hhNorm, hhView ) ), 1e-4, 1.0 ), 1.9 );
  float hhMask = clamp( 0.28 + hhFres * 0.85, 0.0, 1.0 ) * uHoverHighlight.w;
  outgoingLight = mix( outgoingLight, uHoverHighlight.rgb, hhMask * 0.65 ) + uHoverHighlight.rgb * hhFres * uHoverHighlight.w * 0.35;
}
#include <opaque_fragment>`;
