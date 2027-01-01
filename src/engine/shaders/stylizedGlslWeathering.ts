/**
 * Procedural noise, triplanar surface & architectural weathering GLSL chunks:
 * - LUT-backed 3D Voronoi F1, simplex/fBM, triplanar weights & atlas sampling
 * - Seamless 3D/triplanar stylized surface evaluator (wood, stone, plaster, bark, shingle)
 * - Screen-space derivative bump mapping (hpPerturbNormal)
 * - Color fragment: Layer 1 gradient, Voronoi brush/chromatic splash/chisel sculpt,
 *   procedural surface, hand-paint brush/crevice/ridge, edge wear, chipped paint,
 *   Height-Lerp top cover moss/snow, ground dampness, grime drips, macro wash,
 *   building height gradient, foliage per-leaf HSV tone range & crown gradient
 * - Roughness & normal perturbation fragment chunks
 */

export const STYLIZED_NOISE_AND_SURFACE_GLSL = `// Fast LUT-backed 3D Voronoi F1 & value noise (2 texture taps instead of 27-cell hash loop + Ashima simplex)
vec4 hpVoronoi3D( vec3 p ) {
  vec4 sXY = texture2D( uNoiseLUT, p.xy * 0.1667 );
  vec4 sZY = texture2D( uNoiseLUT, p.zy * 0.1667 + vec2( 0.37, 0.71 ) );
  float f1 = mix( sXY.b, sZY.b, 0.48 );
  float rX = sXY.a;
  float rY = sZY.a;
  float rZ = fract( ( sXY.a + sZY.a ) * 1.6180339 );
  return vec4( max( f1, 1e-4 ), rX, rY, rZ );
}

float hpSimplex( vec2 v ) {
  vec2 s = texture2D( uNoiseLUT, v * 0.125 ).rg;
  return ( s.x * 0.65 + s.y * 0.35 ) * 2.0 - 1.0;
}

float hpFbm2( vec2 p ) {
  vec2 n1 = texture2D( uNoiseLUT, p * 0.085 ).rg;
  vec2 n2 = texture2D( uNoiseLUT, p * 0.195 + vec2( 0.31, 0.63 ) ).rg;
  float v = ( n1.x * 0.45 + n1.y * 0.27 + n2.x * 0.18 + n2.y * 0.10 );
  return v * 2.0 - 1.0;
}

vec3 hpTriplanarWeights( vec3 nrm ) {
  vec3 aw = abs( nrm );
  vec3 w = aw * aw;
  w = w * w;
  return w / max( w.x + w.y + w.z, 1e-4 );
}

float hpTriplanarFbmW( vec3 pos, vec3 w, float scale ) {
  float sx = hpFbm2( pos.zy * scale );
  float sy = hpFbm2( pos.xz * scale + vec2( 4.1, 7.3 ) );
  float sz = hpFbm2( pos.xy * scale + vec2( -3.7, 5.9 ) );
  return sx * w.x + sy * w.y + sz * w.z;
}

float hpTriplanarFbm( vec3 pos, vec3 nrm, float scale ) {
  return hpTriplanarFbmW( pos, hpTriplanarWeights( nrm ), scale );
}

// Evaluates seamless 3D/triplanar stylized surface pattern in building-local space.
// Returns vec3( albedoMultiplier, roughnessDelta, bumpHeight )
vec3 hpEvalSurfaceW( float kind, vec3 pos, vec3 w, float scale ) {
  float sc = max( scale, 0.25 );

  if ( kind < 1.5 ) {
    // 1: wood_grain — domain-warped timber fibers, organic knots & subtle plank courses
    vec2 uvX = vec2( pos.z * 0.62, pos.y * 3.8 ) * sc;
    vec2 uvY = vec2( pos.x * 0.62, pos.z * 3.8 ) * sc;
    vec2 uvZ = vec2( pos.x * 0.62, pos.y * 3.8 ) * sc;

    float wX = hpFbm2( uvX * vec2( 1.2, 0.45 ) );
    float wY = hpFbm2( uvY * vec2( 1.2, 0.45 ) + vec2( 3.1, 1.7 ) );
    float wZ = hpFbm2( uvZ * vec2( 1.2, 0.45 ) + vec2( 6.4, -2.3 ) );

    float fX = 0.5 + 0.5 * sin( ( uvX.y + wX * 2.1 ) * 3.4 );
    float fY = 0.5 + 0.5 * sin( ( uvY.y + wY * 2.1 ) * 3.4 );
    float fZ = 0.5 + 0.5 * sin( ( uvZ.y + wZ * 2.1 ) * 3.4 );
    float grain = fX * w.x + fY * w.y + fZ * w.z;

    float fine = hpTriplanarFbmW( pos * vec3( 0.85, 3.4, 0.85 ), w, sc * 2.2 ) * 0.5 + 0.5;
    float sX = 1.0 - smoothstep( 0.0, 0.08, abs( fract( pos.y * sc * 1.15 ) - 0.5 ) );
    float sY = 1.0 - smoothstep( 0.0, 0.08, abs( fract( pos.z * sc * 1.15 ) - 0.5 ) );
    float sZ = 1.0 - smoothstep( 0.0, 0.08, abs( fract( pos.y * sc * 1.15 ) - 0.5 ) );
    float seam = ( sX * w.x + sY * w.y + sZ * w.z ) * 0.65;

    float albedo = 0.90 + grain * 0.20 + ( fine - 0.5 ) * 0.14 - seam * 0.22;
    float roughD = ( 0.5 - grain ) * 0.10 + seam * 0.18;
    float height = grain * 0.52 + fine * 0.24 - seam * 0.48;
    return vec3( albedo, roughD, height );
  } else if ( kind < 2.5 ) {
    // 2: stone_moss — stratified mineral grain, fractured rock veins & chiseled specks
    float nLo = hpTriplanarFbmW( pos, w, sc * 1.45 );
    float nHi = hpTriplanarFbmW( pos + vec3( 5.3, -2.7, 3.1 ), w, sc * 4.4 );
    float strata = 0.5 + 0.5 * sin( pos.y * sc * 5.4 + nLo * 2.6 );
    float ridge = abs( hpTriplanarFbmW( pos + vec3( -1.9, 4.2, 2.7 ), w, sc * 2.15 ) );
    float cCrack = clamp( 1.0 - ridge * 2.35, 0.0, 1.0 );
    float crack = cCrack * cCrack * cCrack;

    float albedo = 0.92 + strata * 0.14 + nHi * 0.11 - crack * 0.28;
    float roughD = crack * 0.16 - strata * 0.05 + nHi * 0.06;
    float height = strata * 0.42 + nLo * 0.34 - crack * 0.58;
    return vec3( albedo, roughD, height );
  } else if ( kind < 3.5 ) {
    // 3: plaster_stucco — warm hand-troweled lime blotches & delicate plaster micro-pitting
    float blotch = hpTriplanarFbmW( pos, w, sc * 1.15 );
    vec3 warpPos = pos + vec3( blotch * 0.22, -blotch * 0.18, blotch * 0.16 );
    float trowel = hpTriplanarFbmW( warpPos, w, sc * 2.65 );
    float grit = hpTriplanarFbmW( pos + vec3( 2.4, 8.1, -4.2 ), w, sc * 8.2 );

    float albedo = 0.98 + blotch * 0.12 + trowel * 0.08 + grit * 0.04;
    float roughD = grit * 0.11 - blotch * 0.05;
    float height = trowel * 0.40 + grit * 0.22;
    return vec3( albedo, roughD, height );
  } else if ( kind < 4.5 ) {
    // 4: bark — deep vertical gnarled bark ridges & dark fissures wrapping smoothly around trunks
    vec2 bx = vec2( pos.z * 3.8, pos.y * 0.68 ) * sc;
    vec2 by = vec2( pos.x * 2.6, pos.z * 2.6 ) * sc;
    vec2 bz = vec2( pos.x * 3.8, pos.y * 0.68 ) * sc;

    float wx = hpSimplex( bx * 0.55 ) * 0.85;
    float wz = hpSimplex( bz * 0.55 + vec2( 4.2, -1.9 ) ) * 0.85;
    float rx = 1.0 - abs( hpSimplex( bx + vec2( wx, 0.0 ) ) );
    float ry = 1.0 - abs( hpSimplex( by + vec2( 2.7, -3.4 ) ) );
    float rz = 1.0 - abs( hpSimplex( bz + vec2( wz, 0.0 ) ) );
    float ridge = pow( clamp( rx * w.x + ry * w.y + rz * w.z, 1e-4, 1.0 ), 1.45 );
    float fissure = pow( clamp( 1.0 - ridge, 1e-4, 1.0 ), 2.2 );
    float rootShade = mix( 0.86, 1.0, smoothstep( 0.0, 0.55, pos.y ) );

    float albedo = ( 0.84 + ridge * 0.30 - fissure * 0.28 ) * rootShade;
    float roughD = fissure * 0.18 - ridge * 0.05;
    float height = ridge * 0.68 - fissure * 0.52;
    return vec3( albedo, roughD, height );
  } else {
    // 5: shingle_grain — weathered roof shingle streaks & subtle row-step tonal variation
    float streak = hpTriplanarFbmW( pos * vec3( 2.6, 0.65, 2.6 ), w, sc * 2.2 );
    float rowNoise = hpTriplanarFbmW( pos, w, sc * 0.95 ) * 0.18;
    float rowFrac = fract( pos.y * sc * 2.5 + rowNoise );
    float courseLip = smoothstep( 0.0, 0.14, rowFrac );
    float courseTone = 0.90 + rowFrac * 0.16;

    float albedo = ( courseTone + streak * 0.12 ) * ( 0.84 + 0.16 * courseLip );
    float roughD = ( 0.5 - rowFrac ) * 0.08 + streak * 0.08;
    float height = rowFrac * 0.52 + streak * 0.22 - ( 1.0 - courseLip ) * 0.35;
    return vec3( albedo, roughD, height );
  }
}

vec3 hpEvalSurface( float kind, vec3 pos, vec3 nrm, float scale ) {
  return hpEvalSurfaceW( kind, pos, hpTriplanarWeights( nrm ), scale );
}

// Self-contained pixel-size-independent screen-space bump mapping (no USE_BUMPMAP dependency)
vec3 hpPerturbNormal( vec3 surfPos, vec3 surfNorm, float dHdx, float dHdy, float strength ) {
  vec3 vSigmaX = dFdx( surfPos );
  vec3 vSigmaY = dFdy( surfPos );
  vec3 vN = normalize( surfNorm );
  vec3 R1 = cross( vSigmaY, vN );
  vec3 R2 = cross( vN, vSigmaX );
  float fDet = dot( vSigmaX, R1 );
  if ( abs( fDet ) < 1e-7 ) return vN;
  vec3 worldGrad = ( sign( fDet ) / max( abs( fDet ), 1e-7 ) ) * ( dHdx * R1 + dHdy * R2 );
  float gLen = length( worldGrad );
  if ( gLen > 2.5 ) worldGrad *= ( 2.5 / gLen );
  return normalize( vN - strength * worldGrad );
}

vec4 hpTriplanarAtlasW( vec3 pos, vec3 w, float scale ) {
  vec2 wX = vec2( hpSimplex( pos.zy * 1.4 ), hpSimplex( pos.zy * 1.4 + vec2( 5.2, 1.3 ) ) ) * 0.045;
  vec2 wY = vec2( hpSimplex( pos.xz * 1.4 ), hpSimplex( pos.xz * 1.4 + vec2( 3.7, 7.1 ) ) ) * 0.045;
  vec2 wZ = vec2( hpSimplex( pos.xy * 1.4 ), hpSimplex( pos.xy * 1.4 + vec2( 8.1, 2.9 ) ) ) * 0.045;

  vec4 sx = texture2D( uHandPaintAtlas, pos.zy * scale + wX );
  vec4 sy = texture2D( uHandPaintAtlas, pos.xz * scale + wY );
  vec4 sz = texture2D( uHandPaintAtlas, pos.xy * scale + wZ );
  return sx * w.x + sy * w.y + sz * w.z;
}

vec4 hpTriplanarAtlas( vec3 pos, vec3 nrm, float scale ) {
  return hpTriplanarAtlasW( pos, hpTriplanarWeights( nrm ), scale );
}

vec2 hpTriplanarBrushW( vec3 pos, vec3 w ) {
  vec4 aMain = hpTriplanarAtlasW( pos, w, 0.52 );
  vec4 aFine = hpTriplanarAtlasW( pos + vec3( 1.37, -0.83, 2.11 ), w, 1.15 );
  float longS = ( aMain.r - 0.5 ) * 2.0;
  float shortS = ( aFine.g - 0.5 ) * 2.0;
  float combined = clamp( longS * 0.62 + shortS * 0.52, -1.0, 1.0 );
  float poster = ( floor( ( combined * 0.5 + 0.5 ) * 5.0 ) + smoothstep( 0.22, 0.78, fract( ( combined * 0.5 + 0.5 ) * 5.0 ) ) ) / 5.0;
  float strokeVal = clamp( mix( combined, ( poster - 0.5 ) * 2.0, 0.42 ), -1.0, 1.0 );
  float roughMod = clamp( ( aFine.g - aMain.r ) * 1.6, -1.0, 1.0 );
  return vec2( strokeVal, roughMod );
}

vec2 hpTriplanarBrush( vec3 pos, vec3 nrm ) {
  return hpTriplanarBrushW( pos, hpTriplanarWeights( nrm ) );
}`;

export const HAND_PAINT_COLOR_FRAGMENT_GLSL = `#include <color_fragment>
// Building-local rotation-invariant coordinates shared by Layer 1 gradients and Layer 3 stylized shaders
vec3 hpPos = vec3(
  vWorldPos.x * uBuildingRotCS.x - vWorldPos.z * uBuildingRotCS.y,
  vWorldPos.y,
  vWorldPos.x * uBuildingRotCS.y + vWorldPos.z * uBuildingRotCS.x
);
float hpNLen = length( vWorldNormal );
vec3 hpSafeWN = hpNLen > 1e-5 ? ( vWorldNormal / hpNLen ) : vec3( 0.0, 1.0, 0.0 );
vec3 hpNrm = normalize( vec3(
  hpSafeWN.x * uBuildingRotCS.x - hpSafeWN.z * uBuildingRotCS.y,
  hpSafeWN.y,
  hpSafeWN.x * uBuildingRotCS.y + hpSafeWN.z * uBuildingRotCS.x
) );
vec3 hpTriW = hpTriplanarWeights( hpNrm );

// Layer 1: Independent vertical / radial color gradient (runs solo cleanly even when Layer 2/3 are off!)
if ( uColorFillMode > 0.5 && uPbrTintStrength > 0.001 ) {
  vec3 layer1Grad = hpEvalLayer1Gradient( vLocalPos, hpPos );
  diffuseColor.rgb *= mix( vec3( 1.0 ), layer1Grad, uPbrTintStrength );
}

// Layer 3: Single Hand-Paint source strictly gated by uStylizedEnabled (no hidden global multiplier!)
float hpRawEff = uStylizedEnabled * clamp( uMaterialHandPaintBlend, 0.0, 1.0 );
float hpEff = hpRawEff <= 0.0005 ? 0.0 : clamp( pow( hpRawEff, 0.72 ) * 1.16, 0.0, 1.0 );
float hpBrushRoughDelta = 0.0;
float hpPaintedCrevice = 0.0;
vec4 hpPatternSample = vec4( 0.5, 0.5, 1.0, 1.0 );
float hpSurfHeight = 0.0;
float hpSurfRoughDelta = 0.0;
float hpEdgeMask = 0.0;
float hpTopMask = 0.0;
float hpDampMask = 0.0;
float hpTileH = 0.5;
#ifdef USE_BUMPMAP
  hpTileH = texture2D( bumpMap, vBumpMapUv ).x;
#endif
float hpBrushHeight = 0.0;
float hpBrushDab = 0.5;
float hpStrokeVal = 0.0;
float hpVorCellZ = 0.5;
vec3 hpBrushCellTilt = vec3( 0.0 );
vec3 hpChiselCellTilt = vec3( 0.0 );
float hpCurvGeo = clamp( length( fwidth( vWorldNormal ) ) / max( length( fwidth( vWorldPos ) ), 1e-4 ), 0.0, 6.0 );
vec3 hpSunWPre = normalize( uSunDirection );
float hpNdotlPre = dot( hpSafeWN, hpSunWPre );
float hpTermD = ( hpNdotlPre - uTerminatorShift ) / 0.30;
float hpTermBell = exp( -min( hpTermD * hpTermD, 16.0 ) );
// 70/20/10 visual calm weight: quiet broad planes (70%), expressive detail concentrated on transitions/bevels/crevices (20%+10%)
float hpRestZone = clamp( 0.16 + hpTermBell * 0.72 + smoothstep( 0.65, 2.4, hpCurvGeo ) * 0.65 + ( 1.0 - vHpAO.x ) * 0.58, 0.0, 1.0 );
// Brush relief & facets are strictly driven by Layer 3 user sliders (no hidden global painterly auto-injection!)
float hpEffBrushNormal = uStylizedEnabled * clamp( uBrushNormalStrength, 0.0, 1.0 );
float hpEffBrushFacets = uStylizedEnabled * clamp( uBrushFacets, 0.0, 1.0 );
float hpEffPaintedSpec = uStylizedEnabled * clamp( uPaintedSpecular, 0.0, 1.0 );
float hpEffChromaSplash = uStylizedEnabled * clamp( uChromaticSplash, 0.0, 1.0 );
float hpEffChiselSculpt = uStylizedEnabled * clamp( uChiselSculpt, 0.0, 1.0 );
float hpEffChippedPaint = uStylizedEnabled * clamp( uChippedPaint, 0.0, 1.0 );
float hpEffGroundDamp = uStylizedEnabled * clamp( uGroundDampness, 0.0, 1.0 );
float hpEffGrimeDrips = uStylizedEnabled * clamp( uGrimeDrips, 0.0, 1.0 );
float hpEffMacroWash = uStylizedEnabled * clamp( uMacroWash, 0.0, 1.0 );

// A0. 3D Voronoi F1 + fBM Painted Normals & Flat-Brush Stroke Cells (shared lookup)
if (
  ( uStylizedEnabled > 0.5 && ( hpEffBrushNormal > 0.001 || hpEffBrushFacets > 0.001 || hpEffPaintedSpec > 0.001 || hpEffChromaSplash > 0.001 || hpEffChiselSculpt > 0.001 || uGlobalPainterly > 0.001 ) ) ||
  uOilRampStrength > 0.001 ||
  uBacklightHalo > 0.001
) {
  float bScale = max( uBrushNormalScale, 0.25 );
  float fbmWarp = hpTriplanarFbmW( hpPos, hpTriW, bScale * 0.42 );
  vec3 brushCoord = ( hpPos + vec3( fbmWarp * 0.22, -fbmWarp * 0.16, fbmWarp * 0.20 ) ) * vec3( 1.0, 1.38, 1.0 ) * ( bScale * 0.62 );
  vec4 vor = hpVoronoi3D( brushCoord );
  float bristle = hpTriplanarFbmW( hpPos * vec3( 1.0, 1.85, 1.0 ), hpTriW, bScale * 1.05 );
  float ridgeEdge = smoothstep( 0.0, 0.28, vor.x );
  hpBrushHeight = ( 1.0 - clamp( vor.x, 0.0, 1.2 ) ) * 0.58 + ridgeEdge * 0.24 + bristle * 0.18;
  hpBrushDab = clamp( vor.y * 0.68 + ( bristle * 0.5 + 0.5 ) * 0.32, 0.0, 1.0 );
  hpVorCellZ = vor.z;
  hpBrushCellTilt = ( vor.yzw - 0.5 ) * 2.0;

  // Painterly warm/cool gouache pigment variation per broad brush dab (70/20/10 restrained on calm planes!)
  float pigAmp = max( hpEffBrushNormal, hpEffBrushFacets ) * 0.12 * ( 0.45 + 0.55 * hpRestZone );
  if ( pigAmp > 0.0005 ) {
    vec3 dabLab = hpLinearToOklab( diffuseColor.rgb );
    float tempSign = ( vor.z - 0.5 ) * 2.0;
    dabLab.x = clamp( dabLab.x * ( 1.0 + ( hpBrushDab - 0.5 ) * pigAmp * 0.72 ), 0.0, 1.0 );
    dabLab.y += tempSign * pigAmp * 0.16;
    dabLab.z += tempSign * pigAmp * 0.24;
    diffuseColor.rgb = hpOklabToLinear( dabLab );
  }

  // Graphic Brush: OKLab perceptual warm/cool & violet-teal strokes focused on 20/10 transitions!
  if ( hpEffChromaSplash > 0.001 ) {
    vec3 spLab = hpLinearToOklab( diffuseColor.rgb );
    float spW = hpEffChromaSplash * hpRestZone * smoothstep( 0.05, 0.22, spLab.x );
    float warmCool = ( vor.y - 0.5 ) * 2.0;
    float magAccent = smoothstep( 0.68, 0.90, vor.z );
    float tealAccent = smoothstep( 0.32, 0.10, vor.z );
    vec2 abDelta = vec2( warmCool * 0.022, warmCool * 0.036 )
      + vec2( 0.038, -0.026 ) * magAccent
      + vec2( -0.032, -0.014 ) * tealAccent;
    spLab.yz += abDelta * spW;
    spLab.x = clamp( spLab.x * ( 1.0 + ( hpBrushDab - 0.5 ) * 0.10 * spW ), 0.0, 1.0 );
    diffuseColor.rgb = hpOklabToLinear( spLab );
  }

  // Sculpted Clay: Tactile macro hand-carved chisel facets with restrained contrast
  if ( hpEffChiselSculpt > 0.001 ) {
    vec4 chiselVor = hpVoronoi3D( hpPos * ( bScale * 1.95 ) + vec3( 2.3, -1.7, 3.1 ) );
    hpChiselCellTilt = ( chiselVor.yzw - 0.5 ) * 2.0;
    float gougeRidge = smoothstep( 0.10, 0.72, chiselVor.x );
    float clayAmp = hpEffChiselSculpt * ( 0.42 + 0.58 * hpRestZone );
    float gougeShade = 0.88 + gougeRidge * 0.20 + ( chiselVor.y - 0.5 ) * 0.10;
    diffuseColor.rgb *= mix( 1.0, gougeShade, clayAmp );
  }
}

// A. Seamless 3D Triplanar Procedural Surface Pattern (0=none, 1=wood, 2=stone, 3=plaster, 4=bark, 5=shingle)
if ( uStylizedEnabled > 0.5 && uProcSurfaceKind > 0.5 && uProcSurfaceStrength > 0.001 ) {
  vec3 hpSurf = hpEvalSurfaceW( uProcSurfaceKind, hpPos, hpTriW, uProcSurfaceScale );
  diffuseColor.rgb *= mix( 1.0, hpSurf.x, uProcSurfaceStrength );
  hpSurfRoughDelta = hpSurf.y * uProcSurfaceStrength;
  hpSurfHeight = hpSurf.z;
}

// B. Hand-Paint Brush/Crevice/Ridge Stylization (warm gouache highlights + cool crevice ink)
if ( hpEff > 0.0005 ) {
  vec2 hpBrush = hpTriplanarBrushW( hpPos, hpTriW );
  hpPatternSample = hpTriplanarAtlasW( hpPos, hpTriW, 0.92 );
  float strokeVal = hpBrush.x;
  hpStrokeVal = strokeVal;
  hpBrushRoughDelta = hpBrush.y;

  // Mode masks: 0=combo, 1=brush, 2=hatch, 3=halftone
  float mCombo = 1.0 - step( 0.5, uHandPaintStyle );
  float mBrushOnly = step( 0.5, uHandPaintStyle ) * ( 1.0 - step( 1.5, uHandPaintStyle ) );
  float brushWeight = clamp( mCombo * 0.95 + mBrushOnly * 1.18 + ( 1.0 - mCombo - mBrushOnly ) * 0.35, 0.0, 1.18 );

  // 1. Textured crevice/joint brush darkening with rich violet-indigo pigment shift (never muddy gray!)
  float rawCrevice = clamp( 1.0 - vHpAO.x, 0.0, 1.0 );
  float strokeEdge = strokeVal * 0.26 * smoothstep( 0.03, 0.48, rawCrevice );
  hpPaintedCrevice = clamp( rawCrevice + strokeEdge, 0.0, 1.0 );
  float creviceCurve = pow( max( hpPaintedCrevice, 1e-4 ), 0.82 );
  float aoDarken = mix( 1.0, mix( 1.0, 0.40, creviceCurve ), hpEff * ( 0.72 + 0.28 * brushWeight ) );
  vec3 crevicePigment = mix( vec3( 1.0 ), vec3( 0.80, 0.74, 0.98 ), hpPaintedCrevice * hpEff * 0.82 );

  // 2. Expressive flat-head gouache brush strokes with warm/cool pigment shift
  float dabAmp = 0.26 * hpEff * brushWeight * ( 1.0 - 0.14 * hpPaintedCrevice );
  float dabVal = 1.0 + strokeVal * dabAmp;
  vec3 dabTemp = mix(
    vec3( 0.90, 0.935, 1.095 ),
    vec3( 1.085, 1.028, 0.90 ),
    strokeVal * 0.5 + 0.5
  );
  vec3 dabTint = mix( vec3( 1.0 ), dabTemp, hpEff * min( 1.0, brushWeight ) ) * dabVal;

  // 3. Exposed upper-edge / ridge dry-brush crisp warm highlight
  float ridgeMask = clamp( vHpAO.y, 0.0, 1.0 ) * ( 0.58 + 0.48 * ( strokeVal * 0.5 + 0.5 ) );
  vec3 ridgeLift = mix( vec3( 1.0 ), vec3( 1.24, 1.18, 1.05 ), ridgeMask * hpEff );

  // 4. Vertical warm-crown / cool-base painterly value gradient
  float hNorm = clamp( hpPos.y / 6.0, 0.0, 1.0 );
  float upFace = smoothstep( -0.25, 0.85, hpNrm.y );
  float warmMask = clamp( hNorm * 0.55 + upFace * 0.45, 0.0, 1.0 );
  vec3 warmTint = mix( vec3( 1.0 ), vec3( 1.07, 1.03, 0.94 ), warmMask * uGradientTop * hpEff * 1.55 );
  vec3 coolTint = mix( vec3( 1.0 ), vec3( 0.89, 0.88, 1.00 ), ( 1.0 - warmMask ) * uGradientBottom * hpEff * 1.25 );

  diffuseColor.rgb *= ( vec3( aoDarken ) * crevicePigment ) * dabTint * ridgeLift * warmTint * coolTint;
}

// C. Dry-Brush Broken Stylized Curvature Edge Wear / Rim Highlight & Shader #6 Chipped Paint
if ( uStylizedEnabled > 0.5 && ( uEdgeWear > 0.001 || hpEffChippedPaint > 0.001 ) ) {
  float hpCurv = clamp( length( fwidth( vWorldNormal ) ) / max( length( fwidth( vWorldPos ) ), 1e-4 ), 0.0, 6.0 );
  float hpGeoEdge = smoothstep( 1.05, 3.8, hpCurv );
  float hpRidgeEdge = clamp( vHpAO.y, 0.0, 1.0 );

  if ( uEdgeWear > 0.001 ) {
    float hpDryBrush = clamp( 0.60 + 0.48 * ( hpStrokeVal * 0.5 + 0.5 ) + ( hpBrushDab - 0.5 ) * 0.36, 0.22, 1.25 );
    hpEdgeMask = clamp( max( hpGeoEdge * 0.82, hpRidgeEdge * 0.88 ) * hpDryBrush, 0.0, 1.0 ) * uEdgeWear;
    vec3 hpEdgeWarm = mix( diffuseColor.rgb * 1.32 + vec3( 0.06, 0.048, 0.022 ), vec3( 1.0, 0.96, 0.86 ), 0.22 );
    vec3 hpEdgeCool = mix( diffuseColor.rgb * 1.18 + vec3( 0.02, 0.032, 0.06 ), vec3( 0.86, 0.92, 1.0 ), 0.16 );
    vec3 hpEdgeTint = mix( hpEdgeCool, hpEdgeWarm, smoothstep( -0.35, 0.55, hpNrm.y ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, hpEdgeTint, hpEdgeMask * 0.78 );
  }

  // Chipped Paint: Edge-anchored peeled-paint islands exposing undercoat + crisp lip!
  if ( hpEffChippedPaint > 0.001 ) {
    float hpBroadEdge = smoothstep( 0.48, 2.2, hpCurv );
    float chipMacro = hpTriplanarFbmW( hpPos, hpTriW, max( uBrushNormalScale, 0.5 ) * 1.15 ) * 0.5 + 0.5;
    float chipFine = hpTriplanarFbmW( hpPos + vec3( 4.1, -2.3, 1.7 ), hpTriW, max( uBrushNormalScale, 0.5 ) * 3.1 ) * 0.5 + 0.5;
    float edgeBias = max( hpBroadEdge * 0.85, hpRidgeEdge * 0.80 );
    float peelField = chipMacro * 0.46 + chipFine * 0.18 + edgeBias * 0.58 + ( 1.0 - hpTileH ) * 0.14;
    float peelThresh = mix( 1.06, 0.56, hpEffChippedPaint );
    float chipMask = smoothstep( peelThresh - 0.035, peelThresh + 0.035, peelField );
    float chipLip = smoothstep( peelThresh - 0.095, peelThresh - 0.025, peelField ) * ( 1.0 - chipMask );
    float chipInnerSh = smoothstep( peelThresh + 0.01, peelThresh + 0.08, peelField ) * ( 1.0 - smoothstep( peelThresh + 0.08, peelThresh + 0.16, peelField ) );
    vec3 underCol = uChippedUndercoat * ( 0.82 + chipFine * 0.30 ) * ( 1.0 - chipInnerSh * 0.28 );
    diffuseColor.rgb = mix( diffuseColor.rgb, underCol, chipMask * 0.92 );
    diffuseColor.rgb += vec3( 0.16, 0.14, 0.10 ) * chipLip * hpEffChippedPaint;
  }
}

// D. Height-Lerp Upward-Normal Top Cover (Organic Moss / Snow / Dust filling mortar seams FIRST!)
if ( uStylizedEnabled > 0.5 && uTopCover > 0.001 ) {
  float hpCoverNoise = hpTriplanarFbmW( hpPos, hpTriW, 1.85 ) * 0.5 + 0.5;
  float hpUpRaw = smoothstep( mix( 0.84, 0.22, uTopCover ), mix( 0.96, 0.58, uTopCover ), hpNrm.y + ( hpCoverNoise - 0.5 ) * 0.30 + ( 1.0 - vHpAO.x ) * 0.18 );
  float hpTileHeightEff = clamp( hpTileH + hpSurfHeight * 0.28, 0.0, 1.0 );
  hpTopMask = hpHeightLerpMask( hpUpRaw, hpTileHeightEff, 0.34, true ) * smoothstep( 0.0, 0.18, uTopCover );
  vec3 hpCovVar = uTopCoverColor * ( 0.88 + hpCoverNoise * 0.24 );
  diffuseColor.rgb = mix( diffuseColor.rgb, hpCovVar, clamp( hpTopMask * 0.92, 0.0, 0.94 ) );
}

// D2. Height-Lerp Architectural Ground Dampness (capillary moisture rising 0..1.45m up plinth mortar first!)
if ( hpEffGroundDamp > 0.001 ) {
  float dampNoise = hpTriplanarFbmW( hpPos, hpTriW, 1.1 ) * 0.5 + 0.5;
  float heightSpan = mix( 0.55, 1.55, hpEffGroundDamp );
  float rawRise = clamp( 1.0 - hpPos.y / max( heightSpan, 0.25 ) + ( dampNoise - 0.5 ) * 0.32 + ( 1.0 - vHpAO.x ) * 0.24, 0.0, 1.0 );
  float tileHEff = clamp( hpTileH + hpSurfHeight * 0.25, 0.0, 1.0 );
  hpDampMask = hpHeightLerpMask( rawRise * ( 0.45 + 0.55 * hpEffGroundDamp ), tileHEff, 0.36, true ) * hpEffGroundDamp;
  vec3 dampLab = hpLinearToOklab( diffuseColor.rgb );
  dampLab.x *= mix( 1.0, 0.62, hpDampMask );
  dampLab.y = mix( dampLab.y, dampLab.y - 0.012, hpDampMask );
  dampLab.z = mix( dampLab.z, dampLab.z - 0.008, hpDampMask );
  diffuseColor.rgb = hpOklabToLinear( dampLab );
}

// D3. Architectural Vertical Grime / Rain Drips below eaves & ledges (world-space vertical streaks)
if ( hpEffGrimeDrips > 0.001 ) {
  float vertWall = 1.0 - smoothstep( 0.42, 0.78, abs( hpNrm.y ) );
  float dripStreak = hpTriplanarFbmW( vec3( hpPos.x * 3.4, hpPos.y * 0.48, hpPos.z * 3.4 ), hpTriW, 1.0 ) * 0.5 + 0.5;
  float dripAnchor = clamp( ( 1.0 - vHpAO.x ) * 1.15 + smoothstep( 0.35, 0.95, hpPos.y / max( uBuildingHeight, 1.0 ) ) * 0.45, 0.0, 1.0 );
  float dripMask = smoothstep( 0.42, 0.82, dripStreak ) * dripAnchor * vertWall * hpEffGrimeDrips;
  diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.64, 0.62, 0.66 ), dripMask * 0.72 );
}

// D4. World-Space Macro Painterly Wash (kills UV tiling across large roofs/walls via OKLab warm/cool wash!)
if ( hpEffMacroWash > 0.001 ) {
  float washLo = hpTriplanarFbmW( hpPos, hpTriW, 0.24 );
  float washMid = hpTriplanarFbmW( hpPos + vec3( 7.1, -3.4, 5.2 ), hpTriW, 0.56 );
  float wVal = washLo * 0.65 + washMid * 0.35;
  vec3 washLab = hpLinearToOklab( diffuseColor.rgb );
  washLab.x = clamp( washLab.x * ( 1.0 + wVal * 0.085 * hpEffMacroWash ), 0.0, 1.0 );
  washLab.y += wVal * 0.016 * hpEffMacroWash;
  washLab.z += ( washLo * 0.024 - washMid * 0.012 ) * hpEffMacroWash;
  diffuseColor.rgb = hpOklabToLinear( washLab );
}

// E. Building-Scale Ground-to-Crown Height Gradient
if ( uStylizedEnabled > 0.5 && uHeightGradStrength > 0.001 ) {
  float hpHFrac = clamp( hpPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 );
  vec3 hpGroundTint = vec3( 0.74, 0.73, 0.82 );
  vec3 hpCrownTint = vec3( 1.12, 1.09, 1.02 );
  vec3 hpHeightTint = hpHFrac < 0.42
    ? mix( hpGroundTint, vec3( 1.0 ), smoothstep( 0.0, 0.42, hpHFrac ) )
    : mix( vec3( 1.0 ), hpCrownTint, smoothstep( 0.42, 1.0, hpHFrac ) );
  diffuseColor.rgb *= mix( vec3( 1.0 ), hpHeightTint, uHeightGradStrength );
}

// F. Foliage Per-Leaf / Per-Cluster HSV Tone Range & Crown Gradient (Layer 3 only)
if ( uIsFoliageSlot > 0.5 && uStylizedEnabled > 0.5 ) {
  float fSpread = uFoliageHueRange + uFoliageSatRange + uFoliageValRange + uFoliageCrownGradient;
  if ( fSpread > 0.0005 ) {
    vec3 fHsv = hpRgbToHsv( max( diffuseColor.rgb, vec3( 0.0 ) ) );
    float leafJ = ( vLeafSeed.x - 0.5 ) * 2.0;
    float lobeJ = ( vLeafSeed.y - 0.5 ) * 2.0;
    float crownT = clamp( vLeafSeed.z, 0.0, 1.0 );
    float crownSigned = ( crownT - 0.45 ) * 2.0;

    float hueShift = ( leafJ * 0.55 + lobeJ * 0.45 ) * uFoliageHueRange - crownSigned * uFoliageCrownGradient * 0.045;
    float satShift = ( leafJ * 0.45 + lobeJ * 0.55 ) * uFoliageSatRange + ( crownT - 0.5 ) * uFoliageCrownGradient * 0.14;
    float valShift = ( leafJ * 0.50 + lobeJ * 0.50 ) * uFoliageValRange + crownSigned * uFoliageCrownGradient * 0.24;

    fHsv.x = fract( fHsv.x + hueShift + 1.0 );
    fHsv.y = clamp( fHsv.y + satShift, 0.0, 1.0 );
    fHsv.z = clamp( fHsv.z * ( 1.0 + valShift ), 0.02, 2.0 );
    diffuseColor.rgb = hpHsvToRgb( fHsv );
  }
}`;

export const HAND_PAINT_ROUGHNESS_FRAGMENT_GLSL = `#include <roughnessmap_fragment>
if ( uStylizedEnabled > 0.5 && uProcSurfaceKind > 0.5 && uProcSurfaceStrength > 0.001 ) {
  roughnessFactor = clamp( roughnessFactor + hpSurfRoughDelta, 0.06, 1.0 );
}
if ( hpEff > 0.0005 ) {
  roughnessFactor = clamp( roughnessFactor + hpBrushRoughDelta * 0.13 * hpEff + hpPaintedCrevice * 0.09 * hpEff, 0.06, 1.0 );
}
if ( uStylizedEnabled > 0.5 && hpEdgeMask > 0.001 ) {
  roughnessFactor = clamp( roughnessFactor - hpEdgeMask * 0.14, 0.06, 1.0 );
}
if ( uStylizedEnabled > 0.5 && hpTopMask > 0.001 ) {
  float hpCovLum = dot( uTopCoverColor, vec3( 0.299, 0.587, 0.114 ) );
  float hpTargetCoverRough = mix( 0.90, 0.62, smoothstep( 0.45, 0.88, hpCovLum ) );
  roughnessFactor = mix( roughnessFactor, hpTargetCoverRough, hpTopMask * 0.78 );
}
if ( hpDampMask > 0.001 ) {
  // Wet capillary stone/mortar turns glossy & catches crisp sky reflections!
  roughnessFactor = mix( roughnessFactor, 0.24, clamp( hpDampMask * 0.72, 0.0, 0.82 ) );
}`;

export const HAND_PAINT_NORMAL_FRAGMENT_GLSL = `#include <normal_fragment_maps>
// Foliage leaf-dab & vine cards carry pre-transferred spherical canopy-outward vertex normals;
// undo Three.js's DOUBLE_SIDED back-face flip so back-facing crossed cards stay sunlit with the canopy cloud!
#ifdef DOUBLE_SIDED
if ( uIsFoliageSlot > 0.5 ) {
  normal *= faceDirection;
}
#endif
if ( uStylizedEnabled > 0.5 && uProcSurfaceKind > 0.5 && uProcSurfaceStrength > 0.001 ) {
  normal = hpPerturbNormal( -vViewPosition, normal, dFdx( hpSurfHeight ), dFdy( hpSurfHeight ), uProcSurfaceStrength * 0.14 );
}
float hpNormRoughGate = mix( 1.0, smoothstep( 0.20, 0.50, roughnessFactor ), step( max( uBrushNormalStrength, uBrushFacets ), 0.001 ) );
// Dual-Normal Routing: peak brush relief along the terminator & bevel transitions, calm deep shadows ("lost edges")!
float hpDualNormGate = mix( 1.0, clamp( 0.26 + hpTermBell * 0.74 + smoothstep( -0.05, 0.55, hpNdotlPre ) * 0.22, 0.18, 1.0 ), clamp( max( uTerminatorSharpness, uGlobalPainterly ), 0.0, 1.0 ) );
if ( uStylizedEnabled > 0.5 && hpEffBrushNormal * hpNormRoughGate > 0.001 ) {
  normal = hpPerturbNormal( -vViewPosition, normal, dFdx( hpBrushHeight ), dFdy( hpBrushHeight ), hpEffBrushNormal * hpNormRoughGate * hpDualNormGate * 0.24 );
}
if ( uStylizedEnabled > 0.5 && hpEffBrushFacets * hpNormRoughGate > 0.001 ) {
  vec3 worldTilt = vec3(
    hpBrushCellTilt.x * uBuildingRotCS.x + hpBrushCellTilt.z * uBuildingRotCS.y,
    hpBrushCellTilt.y,
    -hpBrushCellTilt.x * uBuildingRotCS.y + hpBrushCellTilt.z * uBuildingRotCS.x
  );
  vec3 viewTilt = normalize( mat3( viewMatrix ) * worldTilt + vec3( 0.0, 0.0, 1e-5 ) );
  normal = normalize( normal + viewTilt * ( hpEffBrushFacets * hpNormRoughGate * hpDualNormGate * 0.52 ) );
}
if ( uStylizedEnabled > 0.5 && hpEffChiselSculpt > 0.001 ) {
  vec3 cWorldTilt = vec3(
    hpChiselCellTilt.x * uBuildingRotCS.x + hpChiselCellTilt.z * uBuildingRotCS.y,
    hpChiselCellTilt.y,
    -hpChiselCellTilt.x * uBuildingRotCS.y + hpChiselCellTilt.z * uBuildingRotCS.x
  );
  vec3 cViewTilt = normalize( mat3( viewMatrix ) * cWorldTilt + vec3( 0.0, 0.0, 1e-5 ) );
  normal = normalize( normal + cViewTilt * ( hpEffChiselSculpt * ( 0.45 + 0.55 * hpDualNormGate ) * 0.68 ) );
}`;
