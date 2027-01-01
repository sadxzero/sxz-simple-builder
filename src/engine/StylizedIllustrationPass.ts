import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { BUILDING_DEFORM_GLSL_HELPERS } from './geometry/deformers';
import type { SharedBuildingDeformGlobals } from './StylizedMaterials';

export interface StylizedIllustrationParams {
  inkOutlineStrength: number;
  inkOutlineColor: string;
  ssgiBounceStrength: number;
  atmosphereStrength: number;
  atmosphereColor: string;
  sunDirectionWorld: THREE.Vector3;
  depthNear?: number;
  depthFar?: number;
  aoDebugMode: boolean;
  isExport?: boolean;
}

export function resolveIllustrationPassEnabled(
  inkOutlineStrength: number,
  ssgiBounceStrength: number,
  atmosphereStrength: number,
  aoDebugMode: boolean,
  isExport: boolean = false,
): boolean {
  if (aoDebugMode && !isExport) return false;
  const inkOn = Number.isFinite(inkOutlineStrength) && inkOutlineStrength > 0.001;
  const giOn = Number.isFinite(ssgiBounceStrength) && ssgiBounceStrength > 0.001;
  const atmoOn = Number.isFinite(atmosphereStrength) && atmosphereStrength > 0.001;
  return inkOn || giOn || atmoOn;
}

const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

/**
 * Lightweight full-res G-Buffer pass:
 *  - Supports USE_INSTANCING and the shared GPU whole-building Space Warp deformers
 *  - Outputs RGB = normalize(viewNormal) * 0.5 + 0.5
 *  - Outputs A   = deterministicPartId in [0.08, 0.96] (empty clear is (0.5, 0.5, 1.0, 0.0))
 */
const GBUFFER_VERTEX_SHADER = /* glsl */ `
uniform vec2 uBuildingRotCS;
${BUILDING_DEFORM_GLSL_HELPERS}

varying vec3 vViewNormal;
varying float vPartId;

void main() {
  vec4 mvPosition;
  vec3 viewN;
  mat4 idMat;

#ifdef USE_INSTANCING
  idMat = modelMatrix * instanceMatrix;
  vec4 worldPos = idMat * vec4( position, 1.0 );
  mvPosition = viewMatrix * worldPos;
  vec3 instN = mat3( idMat ) * normal;
  float iLen = length( instN );
  instN = iLen > 1e-5 ? ( instN / iLen ) : vec3( 0.0, 1.0, 0.0 );
  viewN = mat3( viewMatrix ) * instN;
#else
  idMat = modelMatrix;
  vec3 rawViewN = normalMatrix * normal;
  float nLen = length( rawViewN );
  viewN = nLen > 1e-5 ? ( rawViewN / nLen ) : vec3( 0.0, 0.0, 1.0 );
  if ( uDeformEnabled > 0.5 ) {
    vec4 bdWp = modelMatrix * vec4( position, 1.0 );
    vec3 bdBPos = bdWorldToBuilding( bdWp.xyz );
    vec3 bdBDef = bdEvaluateDeform( bdBPos );
    vec3 bdWDef = bdBuildingToWorld( bdBDef );
    vec3 worldN = vec3(
      dot( viewMatrix[0].xyz, viewN ),
      dot( viewMatrix[1].xyz, viewN ),
      dot( viewMatrix[2].xyz, viewN )
    );
    vec3 bdBNrm = bdWorldToBuilding( worldN );
    vec3 bdBDefNrm = bdTransformNormal( bdBPos, bdBDef, bdBNrm );
    vec3 defWorldN = bdBuildingToWorld( bdBDefNrm );
    float dLen = length( defWorldN );
    defWorldN = dLen > 1e-5 ? ( defWorldN / dLen ) : worldN;
    viewN = mat3( viewMatrix ) * defWorldN;
    mvPosition = viewMatrix * vec4( bdWDef, 1.0 );
  } else {
    mvPosition = modelViewMatrix * vec4( position, 1.0 );
  }
#endif

  float vLen = length( viewN );
  vViewNormal = vLen > 1e-5 ? ( viewN / vLen ) : vec3( 0.0, 0.0, 1.0 );

  vec3 idKey = idMat[3].xyz * 13.71 + vec3( idMat[0].x, idMat[1].y, idMat[2].z ) * 29.37;
  float h = fract( sin( dot( idKey, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
  vPartId = 0.08 + h * 0.88;

  gl_Position = projectionMatrix * mvPosition;
}
`;

const GBUFFER_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vViewNormal;
varying float vPartId;

void main() {
  vec3 n = vViewNormal;
  float len = length( n );
  n = len > 1e-5 ? ( n / len ) : vec3( 0.0, 0.0, 1.0 );
  if ( !gl_FrontFacing ) {
    n = -n;
  }
  gl_FragColor = vec4( n * 0.5 + 0.5, clamp( vPartId, 0.08, 0.96 ) );
}
`;

/**
 * Half-res Horizontal 9-tap wide blur (stride 2.5px) for Colored SSGI Bounce.
 * Snaps UV to exact full-res texel centers and masks out background taps (depth >= 0.9999)
 * with weight 0 so white-bg and black-bg renders during transparent PNG export produce
 * bit-identical bounce colors with zero backdrop bleed.
 */
const GI_BLUR_H_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform float uHasDepth;
uniform vec2 uFullResolution;
uniform vec2 uStep;
varying vec2 vUv;

void main() {
  const float w0 = 0.175;
  const float w1 = 0.155;
  const float w2 = 0.120;
  const float w3 = 0.085;
  const float w4 = 0.0525;

  vec2 invFull = 1.0 / max( uFullResolution, vec2( 1.0 ) );
  vec3 sumRgb = vec3( 0.0 );
  float sumW = 0.0;

  for ( int i = -4; i <= 4; i++ ) {
    float fi = float( i );
    float w = w0;
    if ( i == -1 || i == 1 ) w = w1;
    else if ( i == -2 || i == 2 ) w = w2;
    else if ( i == -3 || i == 3 ) w = w3;
    else if ( i == -4 || i == 4 ) w = w4;

    vec2 rawUv = clamp( vUv + uStep * fi, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 snapUv = ( floor( rawUv * uFullResolution ) + 0.5 ) * invFull;
    snapUv = clamp( snapUv, invFull * 0.5, vec2( 1.0 ) - invFull * 0.5 );

    bool isBg = uHasDepth > 0.5 && texture2D( tDepth, snapUv ).r >= 0.9999;
    if ( !isBg ) {
      sumRgb += texture2D( tDiffuse, snapUv ).rgb * w;
      sumW += w;
    }
  }

  if ( sumW > 1e-4 ) {
    gl_FragColor = vec4( clamp( sumRgb, vec3( 0.0 ), vec3( 1.0 ) ), clamp( sumW, 0.0, 1.0 ) );
  } else {
    gl_FragColor = vec4( 0.0, 0.0, 0.0, 0.0 );
  }
}
`;

/**
 * Half-res Vertical 9-tap wide blur (stride 2.5px) for Colored SSGI Bounce.
 * Strictly depth-masked (depth < 0.9999) and normalized via premultiplied giTempRT.a.
 */
const GI_BLUR_V_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tGiTemp;
uniform sampler2D tDepth;
uniform float uHasDepth;
uniform vec2 uStep;
varying vec2 vUv;

void main() {
  const float w0 = 0.175;
  const float w1 = 0.155;
  const float w2 = 0.120;
  const float w3 = 0.085;
  const float w4 = 0.0525;

  vec3 sumRgb = vec3( 0.0 );
  float sumW = 0.0;

  for ( int i = -4; i <= 4; i++ ) {
    float fi = float( i );
    float w = w0;
    if ( i == -1 || i == 1 ) w = w1;
    else if ( i == -2 || i == 2 ) w = w2;
    else if ( i == -3 || i == 3 ) w = w3;
    else if ( i == -4 || i == 4 ) w = w4;

    vec2 tapUv = clamp( vUv + uStep * fi, vec2( 0.0 ), vec2( 1.0 ) );
    bool isBg = uHasDepth > 0.5 && texture2D( tDepth, tapUv ).r >= 0.9999;
    if ( !isBg ) {
      vec4 tap = texture2D( tGiTemp, tapUv );
      if ( tap.a > 1e-4 ) {
        sumRgb += tap.rgb * w;
        sumW += tap.a * w;
      }
    }
  }

  if ( sumW > 1e-4 ) {
    gl_FragColor = vec4( clamp( sumRgb / sumW, vec3( 0.0 ), vec3( 1.0 ) ), clamp( sumW * 1.4, 0.0, 1.0 ) );
  } else {
    gl_FragColor = vec4( 0.0, 0.0, 0.0, 0.0 );
  }
}
`;

/**
 * Full-res Post-AgX Stylized Illustration Composite Shader:
 *  1. Screen-Space Contact Shadows (6-tap sun-ray march) + Colored SSGI Bounce
 *  2. Broken Dry-Brush Ink Outlines + Warm Sunlit Gouache Ridge Catch
 *  3. Depth Atmospheric Aerial Perspective Mist
 *  4. Subtle Cold-Press Watercolor Paper Tooth
 *
 * Strictly bypasses background pixels (depth >= 0.9999) and preserves center.a untouched.
 * Zero pow() calls -> zero NaN hazards in WebGL2 GLSL.
 */
const ILLUSTRATION_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform sampler2D tNormalId;
uniform sampler2D tGiBlur;
uniform float uHasDepth;
uniform float uHasGBuffer;
uniform float uHasGiBlur;
uniform vec2 uResolution;
uniform float uInkOutlineStrength;
uniform vec3 uInkColor;
uniform float uSsgiBounceStrength;
uniform float uAtmosphereStrength;
uniform vec3 uAtmosphereColor;
uniform vec3 uSunDirView;
uniform vec2 uSunScreenDir;
uniform vec2 uDepthRange;
uniform float uCameraNear;
uniform float uCameraFar;
uniform float uIsOrtho;
uniform float uAlphaMatteMode;
uniform mat4 uInvViewProj;
varying vec2 vUv;

float illHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float illHash31( vec3 p ) {
  p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}

float illNoise3( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = illHash31( i );
  float n100 = illHash31( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = illHash31( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = illHash31( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = illHash31( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = illHash31( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = illHash31( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = illHash31( i + vec3( 1.0, 1.0, 1.0 ) );
  float nx00 = mix( n000, n100, f.x );
  float nx10 = mix( n010, n110, f.x );
  float nx01 = mix( n001, n101, f.x );
  float nx11 = mix( n011, n111, f.x );
  float nxy0 = mix( nx00, nx10, f.y );
  float nxy1 = mix( nx01, nx11, f.y );
  return mix( nxy0, nxy1, f.z );
}

float illNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( illHash21( i ), illHash21( i + vec2( 1.0, 0.0 ) ), f.x ),
    mix( illHash21( i + vec2( 0.0, 1.0 ) ), illHash21( i + vec2( 1.0, 1.0 ) ), f.x ),
    f.y
  );
}

vec3 illSafeNormalize( vec3 v ) {
  float l = length( v );
  return l > 1e-5 ? ( v / l ) : vec3( 0.0, 0.0, 1.0 );
}

// Fast exact IEC sRGB curve (max error < 0.0005, zero pow() NaN hazards)
vec3 illLinearToSRGB( vec3 c ) {
  vec3 cl = clamp( c, vec3( 0.0 ), vec3( 1.0 ) );
  vec3 s1 = sqrt( cl );
  vec3 s2 = sqrt( s1 );
  vec3 s3 = sqrt( s2 );
  return clamp(
    0.662002687 * s1 + 0.684122060 * s2 - 0.323583601 * s3 - 0.0225411470 * cl,
    vec3( 0.0 ),
    vec3( 1.0 )
  );
}

// Linearizes WebGL depth buffer into [0, 1] for both Orthographic and Perspective cameras
float illLinearDepth01( float rawDepth ) {
  if ( uIsOrtho > 0.5 ) {
    return rawDepth;
  }
  float ndcZ = rawDepth * 2.0 - 1.0;
  float denom = max( uCameraFar + uCameraNear - ndcZ * ( uCameraFar - uCameraNear ), 1e-4 );
  float viewZ = ( 2.0 * uCameraNear * uCameraFar ) / denom;
  return clamp( ( viewZ - uCameraNear ) / max( uCameraFar - uCameraNear, 1e-4 ), 0.0, 1.0 );
}

void main() {
  vec4 center = texture2D( tDiffuse, vUv );

  // Alpha-matte bypass: keep difference-matting white/black passes strictly linear
  // so silhouette ink, SSGI bounce, atmospheric mist, and paper tooth never corrupt
  // (W - B) / whiteRef on 1px MSAA silhouette pixels.
  if ( uAlphaMatteMode > 0.5 ) {
    gl_FragColor = center;
    return;
  }

  float rawCenterDepth = 0.0;
  float linCenterDepth = 0.0;
  if ( uHasDepth > 0.5 ) {
    rawCenterDepth = texture2D( tDepth, vUv ).r;
    if ( rawCenterDepth >= 0.9999 ) {
      gl_FragColor = center;
      return;
    }
    linCenterDepth = illLinearDepth01( rawCenterDepth );
  }

  float inkStrength = clamp( uInkOutlineStrength, 0.0, 1.0 );
  float giStrength = clamp( uSsgiBounceStrength, 0.0, 1.0 );
  float atmoStrength = clamp( uAtmosphereStrength, 0.0, 1.0 );

  if ( inkStrength <= 0.001 && giStrength <= 0.001 && atmoStrength <= 0.001 ) {
    gl_FragColor = center;
    return;
  }

  vec3 col = center.rgb;
  vec2 invRes = 1.0 / max( uResolution, vec2( 1.0 ) );
  vec2 pxCoord = vUv * uResolution;
  float resScale = clamp( min( uResolution.x, uResolution.y ) / 1024.0, 0.5, 2.0 );

  vec4 gCenter = uHasGBuffer > 0.5
    ? texture2D( tNormalId, vUv )
    : vec4( 0.5, 0.5, 1.0, 0.0 );
  bool hasSolidGBuffer = uHasGBuffer > 0.5 && gCenter.a > 0.02;
  vec3 viewN = hasSolidGBuffer
    ? illSafeNormalize( gCenter.rgb * 2.0 - 1.0 )
    : vec3( 0.0, 0.0, 1.0 );
  vec3 sunDirV = illSafeNormalize( uSunDirView );
  float rawNdotL = dot( viewN, sunDirV );

  // -------------------------------------------------------------------------
  // Feature 1: Screen-Space Contact Shadows + Colored SSGI Bounce
  // -------------------------------------------------------------------------
  if ( giStrength > 0.001 ) {
    // 1A. 6-tap directional Screen-Space Contact Shadows along sun screen ray
    if ( uHasDepth > 0.5 ) {
      float sLen = length( uSunScreenDir );
      vec2 sunRay = sLen > 1e-4 ? ( uSunScreenDir / sLen ) : vec2( 0.55, 0.83 );
      float jitter = ( illHash21( floor( pxCoord ) ) - 0.5 ) * 0.7;
      float contactOcc = 0.0;

      for ( int i = 0; i < 6; i++ ) {
        float t = float( i ) / 5.0;
        float distPx = ( mix( 1.5, 10.0, t ) + jitter ) * resScale;
        vec2 tapUv = clamp( vUv + sunRay * distPx * invRes, vec2( 0.0 ), vec2( 1.0 ) );
        float tapRaw = texture2D( tDepth, tapUv ).r;
        if ( tapRaw < 0.9999 ) {
          float tapLin = illLinearDepth01( tapRaw );
          float dz = linCenterDepth - tapLin;
          if ( dz > 0.0012 && dz < 0.022 ) {
            float wNear = smoothstep( 0.0012, 0.0028, dz );
            float wFar = 1.0 - smoothstep( 0.015, 0.022, dz );
            float distW = mix( 1.0, 0.48, t );
            contactOcc += wNear * wFar * distW;
          }
        }
      }

      contactOcc = clamp( contactOcc / 2.15, 0.0, 1.0 );
      col *= mix( vec3( 1.0 ), vec3( 0.50, 0.48, 0.72 ), contactOcc * giStrength * 0.66 );
    }

    // 1B. Vibrancy-gated Colored SSGI Bounce from quarter-res tGiBlur (rich color bleed, ZERO milky shadow wash!)
    if ( uHasGiBlur > 0.5 ) {
      vec4 giSample = texture2D( tGiBlur, vUv );
      vec3 giCol = giSample.rgb;
      float giValid = giSample.a;
      float giMax = max( giCol.r, max( giCol.g, giCol.b ) );
      float giMin = min( giCol.r, min( giCol.g, giCol.b ) );
      float giSat = ( giMax - giMin ) / max( giMax, 0.001 );
      float giLum = dot( giCol, vec3( 0.2126, 0.7152, 0.0722 ) );
      // Boost chromatic bounce purity so warm windows & vivid roofs cast tinted light rather than gray haze
      vec3 giChroma = clamp( mix( vec3( giLum ), giCol, 1.55 ), vec3( 0.0 ), vec3( 1.0 ) );
      float ndl = hasSolidGBuffer ? max( rawNdotL, 0.0 ) : 0.35;
      float shadeMod = 1.0 - ndl * 0.70;
      float satGate = smoothstep( 0.14, 0.52, giSat );
      float giPresence = smoothstep( 0.06, 0.24, giMax ) * giValid * satGate;
      vec3 bounceLight = giChroma * shadeMod * giPresence;
      col += bounceLight * giStrength * 0.19 * ( 1.0 - col * 0.62 );
      col = clamp( col, vec3( 0.0 ), vec3( 1.0 ) );
    }
  }

  // -------------------------------------------------------------------------
  // Feature 2: World-Anchored Smooth 3x3 Sobel Ink Outlines + Gouache Ridge
  // -------------------------------------------------------------------------
  // Reconstruct 3D world position so dry-brush modulation stays locked to
  // geometry when orbiting/zooming instead of swimming across screen space.
  vec3 worldPos = vec3( pxCoord * 0.01, 0.0 );
  if ( uHasDepth > 0.5 ) {
    vec4 ndcPos = vec4( vUv * 2.0 - 1.0, rawCenterDepth * 2.0 - 1.0, 1.0 );
    vec4 worldH = uInvViewProj * ndcPos;
    worldPos = worldH.xyz / max( abs( worldH.w ), 1e-5 );
  }

  if ( inkStrength > 0.001 ) {
    // Tight 1px isotropic 3x3 kernel eliminates 1.32px axial staircasing on angled edges
    vec2 stepUv = invRes * clamp( resScale * 0.92, 0.85, 1.35 );
    vec2 uvL  = clamp( vUv + vec2( -stepUv.x,       0.0 ), vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvR  = clamp( vUv + vec2(  stepUv.x,       0.0 ), vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvT  = clamp( vUv + vec2(       0.0,  stepUv.y ), vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvB  = clamp( vUv + vec2(       0.0, -stepUv.y ), vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvTL = clamp( vUv + vec2( -stepUv.x,  stepUv.y ), vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvTR = clamp( vUv + vec2(  stepUv.x,  stepUv.y ), vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvBL = clamp( vUv + vec2( -stepUv.x, -stepUv.y ), vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvBR = clamp( vUv + vec2(  stepUv.x, -stepUv.y ), vec2( 0.0 ), vec2( 1.0 ) );

    // World-space 2-octave dry-brush breakup (anchored to 3D geometry!)
    float nCoarse = illNoise3( worldPos * 4.2 + vec3( 1.7, 3.1, 2.3 ) );
    float nFine   = illNoise3( worldPos * 12.5 + vec3( 17.3, 9.1, 23.7 ) );
    float brushNoise = nCoarse * 0.65 + nFine * 0.35;
    float dryBrushCrease     = mix( 0.62, 1.0, smoothstep( 0.18, 0.82, brushNoise ) );
    float dryBrushSilhouette = mix( 0.78, 1.0, smoothstep( 0.15, 0.75, brushNoise ) );
    float dryBrushRidge      = mix( 0.58, 1.0, smoothstep( 0.20, 0.78, nCoarse * 0.55 + nFine * 0.45 ) );

    float outerContour = 0.0;
    float internalDepthEdge = 0.0;

    if ( uHasDepth > 0.5 ) {
      float dL  = texture2D( tDepth, uvL ).r;
      float dR  = texture2D( tDepth, uvR ).r;
      float dT  = texture2D( tDepth, uvT ).r;
      float dB  = texture2D( tDepth, uvB ).r;
      float dTL = texture2D( tDepth, uvTL ).r;
      float dTR = texture2D( tDepth, uvTR ).r;
      float dBL = texture2D( tDepth, uvBL ).r;
      float dBR = texture2D( tDepth, uvBR ).r;

      bool bgL  = dL  >= 0.9999;
      bool bgR  = dR  >= 0.9999;
      bool bgT  = dT  >= 0.9999;
      bool bgB  = dB  >= 0.9999;
      bool bgTL = dTL >= 0.9999;
      bool bgTR = dTR >= 0.9999;
      bool bgBL = dBL >= 0.9999;
      bool bgBR = dBR >= 0.9999;

      // Smooth 8-neighbor weighted background coverage (eliminates binary stair-stepping!)
      float bgWeight = ( bgL ? 2.0 : 0.0 ) + ( bgR ? 2.0 : 0.0 )
                     + ( bgT ? 2.0 : 0.0 ) + ( bgB ? 2.0 : 0.0 )
                     + ( bgTL ? 1.0 : 0.0 ) + ( bgTR ? 1.0 : 0.0 )
                     + ( bgBL ? 1.0 : 0.0 ) + ( bgBR ? 1.0 : 0.0 );
      outerContour = smoothstep( 0.06, 0.46, bgWeight / 12.0 );

      if ( hasSolidGBuffer ) {
        float lL  = bgL  ? linCenterDepth : illLinearDepth01( dL );
        float lR  = bgR  ? linCenterDepth : illLinearDepth01( dR );
        float lT  = bgT  ? linCenterDepth : illLinearDepth01( dT );
        float lB  = bgB  ? linCenterDepth : illLinearDepth01( dB );
        float lTL = bgTL ? linCenterDepth : illLinearDepth01( dTL );
        float lTR = bgTR ? linCenterDepth : illLinearDepth01( dTR );
        float lBL = bgBL ? linCenterDepth : illLinearDepth01( dBL );
        float lBR = bgBR ? linCenterDepth : illLinearDepth01( dBR );

        // Isotropic 4-axis 2nd-derivative Laplacian vanishes on flat/sloped planes (no grazing shimmer!)
        float lapH  = ( !bgL  && !bgR  ) ? abs( lL  + lR  - 2.0 * linCenterDepth ) : 0.0;
        float lapV  = ( !bgT  && !bgB  ) ? abs( lT  + lB  - 2.0 * linCenterDepth ) : 0.0;
        float lapD1 = ( !bgTL && !bgBR ) ? abs( lTL + lBR - 2.0 * linCenterDepth ) * 0.7071 : 0.0;
        float lapD2 = ( !bgTR && !bgBL ) ? abs( lTR + lBL - 2.0 * linCenterDepth ) * 0.7071 : 0.0;
        float isoLap = sqrt( lapH * lapH + lapV * lapV + 0.5 * ( lapD1 * lapD1 + lapD2 * lapD2 ) );

        // Occluding lip step with stronger grazing compensation so angled faces stay smooth
        float grazingComp = 1.0 + ( 1.0 - abs( viewN.z ) ) * 3.8;
        float maxStep = max(
          max( max( lL - linCenterDepth, lR - linCenterDepth ), max( lT - linCenterDepth, lB - linCenterDepth ) ),
          max( max( lTL - linCenterDepth, lTR - linCenterDepth ), max( lBL - linCenterDepth, lBR - linCenterDepth ) ) * 0.75
        );
        float stepEdge = smoothstep( 0.0036 * grazingComp, 0.0110 * grazingComp, max( maxStep, 0.0 ) );
        float lapEdge = smoothstep( 0.0026 * grazingComp, 0.0088 * grazingComp, isoLap );
        internalDepthEdge = max( lapEdge, stepEdge );
      }
    }

    vec3 inkBase = illLinearToSRGB( uInkColor );
    vec3 inkCol = clamp( col * inkBase * 0.92 + inkBase * 0.18, vec3( 0.0 ), vec3( 1.0 ) );

    if ( hasSolidGBuffer ) {
      vec4 gL  = texture2D( tNormalId, uvL );
      vec4 gR  = texture2D( tNormalId, uvR );
      vec4 gT  = texture2D( tNormalId, uvT );
      vec4 gB  = texture2D( tNormalId, uvB );
      vec4 gTL = texture2D( tNormalId, uvTL );
      vec4 gTR = texture2D( tNormalId, uvTR );
      vec4 gBL = texture2D( tNormalId, uvBL );
      vec4 gBR = texture2D( tNormalId, uvBR );

      vec3 nL  = gL.a  > 0.02 ? illSafeNormalize( gL.rgb  * 2.0 - 1.0 ) : viewN;
      vec3 nR  = gR.a  > 0.02 ? illSafeNormalize( gR.rgb  * 2.0 - 1.0 ) : viewN;
      vec3 nT  = gT.a  > 0.02 ? illSafeNormalize( gT.rgb  * 2.0 - 1.0 ) : viewN;
      vec3 nB  = gB.a  > 0.02 ? illSafeNormalize( gB.rgb  * 2.0 - 1.0 ) : viewN;
      vec3 nTL = gTL.a > 0.02 ? illSafeNormalize( gTL.rgb * 2.0 - 1.0 ) : viewN;
      vec3 nTR = gTR.a > 0.02 ? illSafeNormalize( gTR.rgb * 2.0 - 1.0 ) : viewN;
      vec3 nBL = gBL.a > 0.02 ? illSafeNormalize( gBL.rgb * 2.0 - 1.0 ) : viewN;
      vec3 nBR = gBR.a > 0.02 ? illSafeNormalize( gBR.rgb * 2.0 - 1.0 ) : viewN;

      // 3x3 Isotropic Sobel normal edge detector (smooth across arbitrary diagonal rotations!)
      vec3 gxN = ( nTR + 2.0 * nR + nBR ) - ( nTL + 2.0 * nL + nBL );
      vec3 gyN = ( nTL + 2.0 * nT + nTR ) - ( nBL + 2.0 * nB + nBR );
      float sobelNormal = sqrt( dot( gxN, gxN ) + dot( gyN, gyN ) ) * 0.25;
      float normalEdge = smoothstep( 0.26, 0.78, sobelNormal );

      // Smooth 3x3 signed convexity (>0 = convex bevel/ridge, <0 = concave crease)
      float convexity = ( dot( gxN, vec3( 1.0, 0.0, 0.0 ) ) + dot( gyN, vec3( 0.0, 1.0, 0.0 ) ) ) * 0.25;

      // Smooth 8-neighbor Part-ID discontinuity average (avoids 1px binary staircasing)
      float idSum = 0.0;
      if ( gL.a  > 0.02 && abs( gL.a  - gCenter.a ) > 0.02 ) idSum += 2.0;
      if ( gR.a  > 0.02 && abs( gR.a  - gCenter.a ) > 0.02 ) idSum += 2.0;
      if ( gT.a  > 0.02 && abs( gT.a  - gCenter.a ) > 0.02 ) idSum += 2.0;
      if ( gB.a  > 0.02 && abs( gB.a  - gCenter.a ) > 0.02 ) idSum += 2.0;
      if ( gTL.a > 0.02 && abs( gTL.a - gCenter.a ) > 0.02 ) idSum += 1.0;
      if ( gTR.a > 0.02 && abs( gTR.a - gCenter.a ) > 0.02 ) idSum += 1.0;
      if ( gBL.a > 0.02 && abs( gBL.a - gCenter.a ) > 0.02 ) idSum += 1.0;
      if ( gBR.a > 0.02 && abs( gBR.a - gCenter.a ) > 0.02 ) idSum += 1.0;
      float partIdEdge = smoothstep( 0.08, 0.45, idSum / 12.0 );

      // Sunlit convex gouache edge catch (painted bevel highlight)
      if ( convexity > 0.18 && rawNdotL > 0.10 ) {
        float ridgeFactor = smoothstep( 0.18, 0.65, convexity )
                          * smoothstep( 0.10, 0.48, rawNdotL );
        vec3 gouacheRidgeCol = mix(
          col * 1.28 + vec3( 0.06, 0.05, 0.02 ),
          vec3( 1.0, 0.96, 0.85 ),
          0.25
        );
        col = mix(
          col,
          clamp( gouacheRidgeCol, vec3( 0.0 ), vec3( 1.0 ) ),
          ridgeFactor * dryBrushRidge * inkStrength * 0.64
        );
      }

      // Light-aware ink weight: lighter on sunlit planes, richer in shadow & silhouettes
      float litFactor = smoothstep( 0.08, 0.80, max( rawNdotL, 0.0 ) );
      float lightWeight = mix( 1.0, 0.50, litFactor );

      // Concave creases receive stronger ink; sunlit convex bevels yield to gouache highlight
      float concaveBias = smoothstep( 0.25, -0.30, convexity );
      float creaseNormalInk = normalEdge * mix( mix( 0.38, 0.80, 1.0 - litFactor ), 1.0, concaveBias );

      float internalInk = max(
        internalDepthEdge * 0.92,
        max( creaseNormalInk * 0.86, partIdEdge * 0.44 )
      ) * dryBrushCrease * lightWeight;

      float silhouetteInk = outerContour * 0.90 * dryBrushSilhouette * mix( 1.0, 0.78, litFactor );
      float finalInk = clamp( max( internalInk, silhouetteInk ) * inkStrength, 0.0, 0.90 );

      col = mix( col, inkCol, finalInk );
    } else if ( outerContour > 0.05 ) {
      // Gentle soft exterior contour for non-outlined foreground cards (e.g. foliage silhouettes)
      float softOuter = outerContour * 0.32 * dryBrushSilhouette * inkStrength;
      col = mix( col, inkCol, clamp( softOuter, 0.0, 0.45 ) );
    }
  }

  // -------------------------------------------------------------------------
  // Feature 3: Depth Atmospheric Aerial Perspective
  // -------------------------------------------------------------------------
  if ( atmoStrength > 0.001 && uHasDepth > 0.5 ) {
    float depthSpan = max( uDepthRange.y - uDepthRange.x, 1e-4 );
    float depthT = clamp( ( linCenterDepth - uDepthRange.x ) / depthSpan, 0.0, 1.0 );
    vec3 atmoRgb = illLinearToSRGB( uAtmosphereColor );
    float mistAmt = smoothstep( 0.38, 1.0, depthT ) * atmoStrength * 0.44;
    float lum = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
    float shadowLift = ( 1.0 - smoothstep( 0.0, 0.30, lum ) )
                     * smoothstep( 0.28, 1.0, depthT )
                     * atmoStrength * 0.042;
    col = mix( col, atmoRgb, clamp( mistAmt, 0.0, 0.65 ) ) + atmoRgb * shadowLift;
    col = clamp( col, vec3( 0.0 ), vec3( 1.0 ) );
  }

  // -------------------------------------------------------------------------
  // Feature 4: Subtle World-Anchored Illustration Paper Tooth
  // -------------------------------------------------------------------------
  if ( inkStrength > 0.001 || atmoStrength > 0.001 ) {
    float grain = illNoise3( worldPos * 16.0 ) * 0.65
                + illNoise3( worldPos * 34.0 + vec3( 11.3, 27.9, 7.1 ) ) * 0.35;
    float tooth = ( grain - 0.5 ) * 2.0;
    float lum = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
    float midtoneMask = smoothstep( 0.02, 0.20, lum ) * ( 1.0 - smoothstep( 0.82, 0.99, lum ) );
    float paperStrength = clamp( max( inkStrength, atmoStrength ), 0.0, 1.0 );
    col *= 1.0 + tooth * 0.014 * midtoneMask * paperStrength;
    col = clamp( col, vec3( 0.0 ), vec3( 1.0 ) );
  }

  gl_FragColor = vec4( col, center.a );
}
`;

function isExcludedGBufferMaterial(mat: THREE.Material | null | undefined): boolean {
  if (!mat) return true;
  if (mat.transparent === true) return true;
  if (typeof mat.alphaTest === 'number' && mat.alphaTest > 0) return true;
  const withAlphaMap = mat as THREE.Material & { alphaMap?: THREE.Texture | null };
  if (withAlphaMap.alphaMap != null) return true;
  return false;
}

function shouldHideForGBuffer(obj: THREE.Object3D): boolean {
  const ud = obj.userData;
  if (ud?.isHelper === true || ud?.isShadowCatcher === true || ud?.isVfx === true) {
    return true;
  }
  const typed = obj as THREE.Object3D & {
    isSprite?: boolean;
    isPoints?: boolean;
    isLine?: boolean;
    isMesh?: boolean;
    material?: THREE.Material | THREE.Material[];
  };
  if (typed.isSprite || typed.isPoints || typed.isLine) {
    return true;
  }
  if (typed.isMesh) {
    const mat = typed.material;
    if (Array.isArray(mat)) {
      return mat.length === 0 || mat.every((m) => isExcludedGBufferMaterial(m));
    }
    return isExcludedGBufferMaterial(mat);
  }
  return false;
}

function safeSetColor(target: THREE.Color, value: string, fallbackHex: string): void {
  if (typeof value === 'string' && value.trim().length > 0) {
    try {
      target.set(value);
      return;
    } catch {
      // fall through to fallback
    }
  }
  target.set(fallbackHex);
}

/**
 * Post-AgX G-Buffer + Stylized Illustration Post-Pass:
 *  - Subpass 1 (full-res, conditional): Solid-mesh View-Normal + Part-ID G-Buffer (normalIdRT)
 *    with instancing + shared GPU Building Deform support.
 *  - Subpass 2A/2B (half-res, conditional): Depth-masked separable 9-tap wide blur (giTempRT -> giBlurRT)
 *    guaranteeing white-bg / black-bg invariance during transparent PNG export.
 *  - Subpass 3 (full-res): Contact shadows, colored SSGI bounce, broken dry-brush ink outlines,
 *    sunlit convex gouache bevel highlights, depth atmospheric aerial perspective, and paper tooth.
 */
export class StylizedIllustrationPass extends Pass {
  public readonly uniforms: {
    tDiffuse: { value: THREE.Texture | null };
    tDepth: { value: THREE.Texture | null };
    tNormalId: { value: THREE.Texture | null };
    tGiBlur: { value: THREE.Texture | null };
    uHasDepth: { value: number };
    uHasGBuffer: { value: number };
    uHasGiBlur: { value: number };
    uResolution: { value: THREE.Vector2 };
    uInkOutlineStrength: { value: number };
    uInkColor: { value: THREE.Color };
    uSsgiBounceStrength: { value: number };
    uAtmosphereStrength: { value: number };
    uAtmosphereColor: { value: THREE.Color };
    uSunDirView: { value: THREE.Vector3 };
    uSunScreenDir: { value: THREE.Vector2 };
    uDepthRange: { value: THREE.Vector2 };
    uCameraNear: { value: number };
    uCameraFar: { value: number };
    uIsOrtho: { value: number };
    uAlphaMatteMode: { value: number };
    uInvViewProj: { value: THREE.Matrix4 };
  };

  public readonly fragmentShader: string = ILLUSTRATION_FRAGMENT_SHADER;
  public readonly gBufferVertexShader: string = GBUFFER_VERTEX_SHADER;
  public readonly gBufferFragmentShader: string = GBUFFER_FRAGMENT_SHADER;
  public readonly giBlurHFragmentShader: string = GI_BLUR_H_FRAGMENT_SHADER;
  public readonly giBlurVFragmentShader: string = GI_BLUR_V_FRAGMENT_SHADER;

  public readonly material: THREE.ShaderMaterial;
  public readonly gBufferMaterial: THREE.ShaderMaterial;

  private readonly giBlurHUniforms: {
    tDiffuse: { value: THREE.Texture | null };
    tDepth: { value: THREE.Texture | null };
    uHasDepth: { value: number };
    uFullResolution: { value: THREE.Vector2 };
    uStep: { value: THREE.Vector2 };
  };
  private readonly giBlurVUniforms: {
    tGiTemp: { value: THREE.Texture | null };
    tDepth: { value: THREE.Texture | null };
    uHasDepth: { value: number };
    uStep: { value: THREE.Vector2 };
  };

  private readonly giBlurHMaterial: THREE.ShaderMaterial;
  private readonly giBlurVMaterial: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly getDepthTexture: () => THREE.Texture | null;

  private normalIdRT: THREE.WebGLRenderTarget | null = null;
  private giTempRT: THREE.WebGLRenderTarget | null = null;
  private giBlurRT: THREE.WebGLRenderTarget | null = null;
  private fullWidth = 0;
  private fullHeight = 0;
  private halfWidth = 0;
  private halfHeight = 0;
  private _alphaMatteMode = false;
  private _enabledBeforeAlphaMatte = false;

  private readonly sunDirectionWorld = new THREE.Vector3(0.45, 0.72, 0.53).normalize();
  private readonly _viewRotMat3 = new THREE.Matrix3();
  private readonly _sunDirViewTmp = new THREE.Vector3();
  private readonly _savedClearColor = new THREE.Color();
  private readonly _gBufferClearColor = new THREE.Color().setRGB(
    0.5,
    0.5,
    1.0,
    THREE.LinearSRGBColorSpace,
  );
  private readonly _hiddenObjects: THREE.Object3D[] = [];

  constructor(
    width: number,
    height: number,
    scene: THREE.Scene,
    camera: THREE.Camera,
    getDepthTexture: () => THREE.Texture | null,
    buildingRotCS: { value: THREE.Vector2 },
    deformGlobals: SharedBuildingDeformGlobals,
  ) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.getDepthTexture = getDepthTexture;

    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const halfW = Math.max(1, Math.ceil(w * 0.25));
    const halfH = Math.max(1, Math.ceil(h * 0.25));

    this.gBufferMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uBuildingRotCS: buildingRotCS,
        uDeformEnabled: deformGlobals.enabled,
        uDeformBoundsMin: deformGlobals.boundsMin,
        uDeformBoundsMax: deformGlobals.boundsMax,
        uDeformParamsA: deformGlobals.paramsA,
        uDeformParamsB: deformGlobals.paramsB,
        uDeformParamsC: deformGlobals.paramsC,
      },
      vertexShader: GBUFFER_VERTEX_SHADER,
      fragmentShader: GBUFFER_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
      transparent: false,
    });

    this.giBlurHUniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uHasDepth: { value: 0 },
      uFullResolution: { value: new THREE.Vector2(w, h) },
      uStep: { value: new THREE.Vector2(2.5 / halfW, 0) },
    };

    this.giBlurVUniforms = {
      tGiTemp: { value: null },
      tDepth: { value: null },
      uHasDepth: { value: 0 },
      uStep: { value: new THREE.Vector2(0, 2.5 / halfH) },
    };

    this.uniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tNormalId: { value: null },
      tGiBlur: { value: null },
      uHasDepth: { value: 0 },
      uHasGBuffer: { value: 0 },
      uHasGiBlur: { value: 0 },
      uResolution: { value: new THREE.Vector2(w, h) },
      uInkOutlineStrength: { value: 0 },
      uInkColor: { value: new THREE.Color('#231b2e') },
      uSsgiBounceStrength: { value: 0 },
      uAtmosphereStrength: { value: 0 },
      uAtmosphereColor: { value: new THREE.Color('#8fa8d4') },
      uSunDirView: { value: new THREE.Vector3(0.45, 0.72, 0.53).normalize() },
      uSunScreenDir: { value: new THREE.Vector2(0.53, 0.85) },
      uDepthRange: { value: new THREE.Vector2(0.32, 0.68) },
      uCameraNear: { value: 0.1 },
      uCameraFar: { value: 500 },
      uIsOrtho: { value: 1 },
      uAlphaMatteMode: { value: 0 },
      uInvViewProj: { value: new THREE.Matrix4() },
    };

    this.giBlurHMaterial = new THREE.ShaderMaterial({
      uniforms: this.giBlurHUniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: GI_BLUR_H_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });

    this.giBlurVMaterial = new THREE.ShaderMaterial({
      uniforms: this.giBlurVUniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: GI_BLUR_V_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: ILLUSTRATION_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });

    this.fsQuad = new FullScreenQuad(this.material);
    this.syncCameraAndSunUniforms();
    this.enabled = false;
  }

  public setParams(params: StylizedIllustrationParams): void {
    const inkStrength = Number.isFinite(params.inkOutlineStrength)
      ? Math.max(0, Math.min(1, params.inkOutlineStrength))
      : 0;
    const giStrength = Number.isFinite(params.ssgiBounceStrength)
      ? Math.max(0, Math.min(1, params.ssgiBounceStrength))
      : 0;
    const atmoStrength = Number.isFinite(params.atmosphereStrength)
      ? Math.max(0, Math.min(1, params.atmosphereStrength))
      : 0;

    this.uniforms.uInkOutlineStrength.value = inkStrength;
    safeSetColor(this.uniforms.uInkColor.value, params.inkOutlineColor, '#231b2e');

    this.uniforms.uSsgiBounceStrength.value = giStrength;
    this.uniforms.uAtmosphereStrength.value = atmoStrength;
    safeSetColor(this.uniforms.uAtmosphereColor.value, params.atmosphereColor, '#8fa8d4');

    if (
      params.sunDirectionWorld &&
      Number.isFinite(params.sunDirectionWorld.x) &&
      Number.isFinite(params.sunDirectionWorld.y) &&
      Number.isFinite(params.sunDirectionWorld.z) &&
      params.sunDirectionWorld.lengthSq() > 1e-8
    ) {
      this.sunDirectionWorld.copy(params.sunDirectionWorld).normalize();
    }

    if (
      typeof params.depthNear === 'number' &&
      typeof params.depthFar === 'number' &&
      Number.isFinite(params.depthNear) &&
      Number.isFinite(params.depthFar) &&
      params.depthFar > params.depthNear + 1e-4
    ) {
      this.uniforms.uDepthRange.value.set(params.depthNear, params.depthFar);
    } else {
      this.uniforms.uDepthRange.value.set(0.32, 0.68);
    }

    this.syncCameraAndSunUniforms();

    const nextEnabled = resolveIllustrationPassEnabled(
      inkStrength,
      giStrength,
      atmoStrength,
      params.aoDebugMode,
      params.isExport ?? false,
    );
    if (this._alphaMatteMode) {
      this._enabledBeforeAlphaMatte = nextEnabled;
      this.enabled = false;
    } else {
      this.enabled = nextEnabled;
    }
  }

  public get alphaMatteMode(): boolean {
    return this._alphaMatteMode;
  }

  /**
   * Toggles alpha-matte bypass mode for transparent PNG difference matting.
   * When enabled, disables the pass in EffectComposer (and bypasses G-Buffer,
   * GI blur, ink outlines, SSGI, atmosphere, and paper tooth even if `render()`
   * is invoked directly) so `(W - B) / whiteRef` stays exact on 1px MSAA edges.
   */
  public setAlphaMatteMode(enabled: boolean): void {
    const next = Boolean(enabled);
    if (next === this._alphaMatteMode) return;
    this._alphaMatteMode = next;
    this.uniforms.uAlphaMatteMode.value = next ? 1.0 : 0.0;
    if (next) {
      this._enabledBeforeAlphaMatte = this.enabled;
      this.enabled = false;
    } else {
      this.enabled = this._enabledBeforeAlphaMatte;
    }
  }

  public override setSize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.uniforms.uResolution.value.set(w, h);

    if (this.normalIdRT && (w !== this.fullWidth || h !== this.fullHeight)) {
      this.normalIdRT.setSize(w, h);
      this.fullWidth = w;
      this.fullHeight = h;
    }

    const halfW = Math.max(1, Math.ceil(w * 0.25));
    const halfH = Math.max(1, Math.ceil(h * 0.25));
    if (this.giTempRT && this.giBlurRT && (halfW !== this.halfWidth || halfH !== this.halfHeight)) {
      this.giTempRT.setSize(halfW, halfH);
      this.giBlurRT.setSize(halfW, halfH);
      this.halfWidth = halfW;
      this.halfHeight = halfH;
    }
  }

  private syncCameraAndSunUniforms(): void {
    const cam = this.camera as THREE.Camera & {
      near?: number;
      far?: number;
      isOrthographicCamera?: boolean;
    };
    this.uniforms.uCameraNear.value =
      typeof cam.near === 'number' && Number.isFinite(cam.near) ? cam.near : 0.1;
    this.uniforms.uCameraFar.value =
      typeof cam.far === 'number' && Number.isFinite(cam.far) ? cam.far : 500;
    this.uniforms.uIsOrtho.value = cam.isOrthographicCamera ? 1.0 : 0.0;

    this.camera.updateMatrixWorld(false);
    // Compute world-space reconstruction matrix: worldPos = matrixWorld * projectionMatrixInverse * ndc
    this.uniforms.uInvViewProj.value.multiplyMatrices(
      this.camera.matrixWorld,
      this.camera.projectionMatrixInverse,
    );
    this._viewRotMat3.setFromMatrix4(this.camera.matrixWorldInverse);
    this._sunDirViewTmp.copy(this.sunDirectionWorld).applyMatrix3(this._viewRotMat3);
    if (this._sunDirViewTmp.lengthSq() > 1e-8) {
      this._sunDirViewTmp.normalize();
    } else {
      this._sunDirViewTmp.set(0.45, 0.72, 0.53).normalize();
    }
    this.uniforms.uSunDirView.value.copy(this._sunDirViewTmp);

    const sx = this._sunDirViewTmp.x;
    const sy = this._sunDirViewTmp.y;
    const len2d = Math.hypot(sx, sy);
    if (len2d > 1e-4) {
      this.uniforms.uSunScreenDir.value.set(sx / len2d, sy / len2d);
    } else {
      this.uniforms.uSunScreenDir.value.set(0.55, 0.835);
    }
  }

  private ensureNormalIdTarget(width: number, height: number): THREE.WebGLRenderTarget {
    if (!this.normalIdRT) {
      this.normalIdRT = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        depthBuffer: true,
        stencilBuffer: false,
        generateMipmaps: false,
      });
      this.fullWidth = width;
      this.fullHeight = height;
    } else if (width !== this.fullWidth || height !== this.fullHeight) {
      this.normalIdRT.setSize(width, height);
      this.fullWidth = width;
      this.fullHeight = height;
    }
    return this.normalIdRT;
  }

  private ensureGiTargets(
    width: number,
    height: number,
  ): {
    giTempRT: THREE.WebGLRenderTarget;
    giBlurRT: THREE.WebGLRenderTarget;
    halfW: number;
    halfH: number;
  } {
    const halfW = Math.max(1, Math.ceil(width * 0.25));
    const halfH = Math.max(1, Math.ceil(height * 0.25));

    if (!this.giTempRT || !this.giBlurRT) {
      const giOpts: THREE.RenderTargetOptions = {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
      };
      this.giTempRT = new THREE.WebGLRenderTarget(halfW, halfH, giOpts);
      this.giBlurRT = new THREE.WebGLRenderTarget(halfW, halfH, giOpts);
      this.halfWidth = halfW;
      this.halfHeight = halfH;
    } else if (halfW !== this.halfWidth || halfH !== this.halfHeight) {
      this.giTempRT.setSize(halfW, halfH);
      this.giBlurRT.setSize(halfW, halfH);
      this.halfWidth = halfW;
      this.halfHeight = halfH;
    }

    return {
      giTempRT: this.giTempRT,
      giBlurRT: this.giBlurRT,
      halfW: this.halfWidth,
      halfH: this.halfHeight,
    };
  }

  private renderGBuffer(
    renderer: THREE.WebGLRenderer,
    width: number,
    height: number,
  ): THREE.WebGLRenderTarget {
    const target = this.ensureNormalIdTarget(width, height);

    const prevOverride = this.scene.overrideMaterial;
    const prevBackground = this.scene.background;
    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(this._savedClearColor);
    const prevClearAlpha = renderer.getClearAlpha();

    this._hiddenObjects.length = 0;
    this.scene.traverse((obj) => {
      if (obj.visible && shouldHideForGBuffer(obj)) {
        obj.visible = false;
        this._hiddenObjects.push(obj);
      }
    });

    try {
      this.scene.overrideMaterial = this.gBufferMaterial;
      this.scene.background = null;
      renderer.autoClear = false;
      renderer.setRenderTarget(target);
      renderer.setClearColor(this._gBufferClearColor, 0.0);
      renderer.clear(true, true, false);
      renderer.render(this.scene, this.camera);
    } finally {
      for (let i = 0; i < this._hiddenObjects.length; i++) {
        this._hiddenObjects[i].visible = true;
      }
      this._hiddenObjects.length = 0;
      this.scene.overrideMaterial = prevOverride;
      this.scene.background = prevBackground;
      renderer.setClearColor(this._savedClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
    }

    return target;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const fullW = Math.max(1, readBuffer.width);
    const fullH = Math.max(1, readBuffer.height);

    const depthTex = this.getDepthTexture?.() ?? null;
    const hasDepth = depthTex ? 1.0 : 0.0;

    this.syncCameraAndSunUniforms();

    const alphaMatte = this._alphaMatteMode;
    const inkStrength = alphaMatte ? 0 : this.uniforms.uInkOutlineStrength.value;
    const giStrength = alphaMatte ? 0 : this.uniforms.uSsgiBounceStrength.value;
    const needGBuffer = !alphaMatte && (inkStrength > 0.001 || giStrength > 0.001);
    const needGiBlur = !alphaMatte && giStrength > 0.001;

    let normalIdTex: THREE.Texture | null = null;
    if (needGBuffer) {
      normalIdTex = this.renderGBuffer(renderer, fullW, fullH).texture;
    }

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    try {
      let giBlurTex: THREE.Texture | null = null;
      if (needGiBlur) {
        const { giTempRT, giBlurRT, halfW, halfH } = this.ensureGiTargets(fullW, fullH);

        // Subpass 2A: Half-res Horizontal 9-tap depth-masked wide blur -> giTempRT
        this.giBlurHUniforms.tDiffuse.value = readBuffer.texture;
        this.giBlurHUniforms.tDepth.value = depthTex;
        this.giBlurHUniforms.uHasDepth.value = hasDepth;
        this.giBlurHUniforms.uFullResolution.value.set(fullW, fullH);
        this.giBlurHUniforms.uStep.value.set(2.5 / halfW, 0);
        this.fsQuad.material = this.giBlurHMaterial;
        renderer.setRenderTarget(giTempRT);
        this.fsQuad.render(renderer);

        // Subpass 2B: Half-res Vertical 9-tap depth-masked wide blur -> giBlurRT
        this.giBlurVUniforms.tGiTemp.value = giTempRT.texture;
        this.giBlurVUniforms.tDepth.value = depthTex;
        this.giBlurVUniforms.uHasDepth.value = hasDepth;
        this.giBlurVUniforms.uStep.value.set(0, 2.5 / halfH);
        this.fsQuad.material = this.giBlurVMaterial;
        renderer.setRenderTarget(giBlurRT);
        this.fsQuad.render(renderer);

        giBlurTex = giBlurRT.texture;
      }

      // Subpass 3: Full-res Stylized Illustration Composite
      this.uniforms.tDiffuse.value = readBuffer.texture;
      this.uniforms.tDepth.value = depthTex;
      this.uniforms.tNormalId.value = normalIdTex;
      this.uniforms.tGiBlur.value = giBlurTex;
      this.uniforms.uHasDepth.value = hasDepth;
      this.uniforms.uHasGBuffer.value = normalIdTex ? 1.0 : 0.0;
      this.uniforms.uHasGiBlur.value = giBlurTex ? 1.0 : 0.0;
      this.uniforms.uAlphaMatteMode.value = alphaMatte ? 1.0 : 0.0;
      this.uniforms.uResolution.value.set(fullW, fullH);
      this.fsQuad.material = this.material;

      if (this.renderToScreen) {
        renderer.setRenderTarget(null);
      } else {
        renderer.setRenderTarget(writeBuffer);
        if (this.clear) renderer.clear();
      }
      this.fsQuad.render(renderer);
    } finally {
      renderer.autoClear = prevAutoClear;
    }
  }

  public override dispose(): void {
    this.gBufferMaterial.dispose();
    this.giBlurHMaterial.dispose();
    this.giBlurVMaterial.dispose();
    this.material.dispose();
    this.fsQuad.dispose();
    this.normalIdRT?.dispose();
    this.normalIdRT = null;
    this.giTempRT?.dispose();
    this.giTempRT = null;
    this.giBlurRT?.dispose();
    this.giBlurRT = null;
  }
}
