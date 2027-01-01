import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export function resolvePainterlyPassEnabled(
  kuwaharaStrength: number,
  aoDebugMode: boolean,
  isExport: boolean = false,
  brushEdgeBreakup: number = 0,
): boolean {
  if (aoDebugMode && !isExport) return false;
  const kOn = Number.isFinite(kuwaharaStrength) && kuwaharaStrength > 0.001;
  const bOn = Number.isFinite(brushEdgeBreakup) && brushEdgeBreakup > 0.001;
  return kOn || bOn;
}

const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

/**
 * Subpass 1 (Half-res): RGB Di Zenzo Structure Tensor (E, G, F) via 3x3 Scharr derivatives
 * in perceptual post-AgX display space. Background pixels output zero tensor and foreground
 * pixels substitute background taps with center + constant silhouette mask gradient so alpha
 * difference-matting (white vs black background) produces 100% identical flow fields.
 */
const TENSOR_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform float uHasDepth;
uniform vec2 uTexelSize;
uniform float uEncodeTensor;
varying vec2 vUv;

bool tenIsBg( vec2 uv ) {
  return uHasDepth > 0.5 && texture2D( tDepth, uv ).r >= 0.9999;
}

void main() {
  if ( tenIsBg( vUv ) ) {
    gl_FragColor = uEncodeTensor > 0.5
      ? vec4( 0.0, 0.0, 0.5, 1.0 )
      : vec4( 0.0, 0.0, 0.0, 1.0 );
    return;
  }

  vec3 cC = texture2D( tDiffuse, vUv ).rgb;

  vec2 uvTL = clamp( vUv + vec2( -1.0,  1.0 ) * uTexelSize, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvTC = clamp( vUv + vec2(  0.0,  1.0 ) * uTexelSize, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvTR = clamp( vUv + vec2(  1.0,  1.0 ) * uTexelSize, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvML = clamp( vUv + vec2( -1.0,  0.0 ) * uTexelSize, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvMR = clamp( vUv + vec2(  1.0,  0.0 ) * uTexelSize, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvBL = clamp( vUv + vec2( -1.0, -1.0 ) * uTexelSize, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvBC = clamp( vUv + vec2(  0.0, -1.0 ) * uTexelSize, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvBR = clamp( vUv + vec2(  1.0, -1.0 ) * uTexelSize, vec2( 0.0 ), vec2( 1.0 ) );

  bool bTL = tenIsBg( uvTL );
  bool bTC = tenIsBg( uvTC );
  bool bTR = tenIsBg( uvTR );
  bool bML = tenIsBg( uvML );
  bool bMR = tenIsBg( uvMR );
  bool bBL = tenIsBg( uvBL );
  bool bBC = tenIsBg( uvBC );
  bool bBR = tenIsBg( uvBR );

  vec3 cTL = bTL ? cC : texture2D( tDiffuse, uvTL ).rgb;
  vec3 cTC = bTC ? cC : texture2D( tDiffuse, uvTC ).rgb;
  vec3 cTR = bTR ? cC : texture2D( tDiffuse, uvTR ).rgb;
  vec3 cML = bML ? cC : texture2D( tDiffuse, uvML ).rgb;
  vec3 cMR = bMR ? cC : texture2D( tDiffuse, uvMR ).rgb;
  vec3 cBL = bBL ? cC : texture2D( tDiffuse, uvBL ).rgb;
  vec3 cBC = bBC ? cC : texture2D( tDiffuse, uvBC ).rgb;
  vec3 cBR = bBR ? cC : texture2D( tDiffuse, uvBR ).rgb;

  // Normalized 3x3 Scharr derivatives (each RGB component in [-1, 1] for LDR [0, 1] input)
  vec3 gx = (
    -3.0 * cTL - 10.0 * cML - 3.0 * cBL +
     3.0 * cTR + 10.0 * cMR + 3.0 * cBR
  ) * 0.0625;
  vec3 gy = (
    -3.0 * cBL - 10.0 * cBC - 3.0 * cBR +
     3.0 * cTL + 10.0 * cTC + 3.0 * cTR
  ) * 0.0625;

  // Background-color-invariant silhouette mask Scharr contribution so exterior contours
  // align brushstrokes cleanly regardless of white/black/checkerboard backdrop
  float mTL = bTL ? 1.0 : 0.0;
  float mTC = bTC ? 1.0 : 0.0;
  float mTR = bTR ? 1.0 : 0.0;
  float mML = bML ? 1.0 : 0.0;
  float mMR = bMR ? 1.0 : 0.0;
  float mBL = bBL ? 1.0 : 0.0;
  float mBC = bBC ? 1.0 : 0.0;
  float mBR = bBR ? 1.0 : 0.0;

  float mx = ( -3.0 * mTL - 10.0 * mML - 3.0 * mBL + 3.0 * mTR + 10.0 * mMR + 3.0 * mBR ) * 0.0625;
  float my = ( -3.0 * mBL - 10.0 * mBC - 3.0 * mBR + 3.0 * mTL + 10.0 * mTC + 3.0 * mTR ) * 0.0625;

  // Di Zenzo RGB Structure Tensor
  float E = dot( gx, gx ) + mx * mx * 0.12;
  float G = dot( gy, gy ) + my * my * 0.12;
  float F = dot( gx, gy ) + mx * my * 0.12;

  if ( uEncodeTensor > 0.5 ) {
    // UnsignedByteType fallback: uniformly cap tensor norm to preserve exact angle & anisotropy
    float maxComp = max( max( E, G ), abs( F ) );
    if ( maxComp > 1.5 ) {
      float normScale = 1.5 / maxComp;
      E *= normScale;
      G *= normScale;
      F *= normScale;
    }
    gl_FragColor = vec4(
      clamp( E / 1.5, 0.0, 1.0 ),
      clamp( G / 1.5, 0.0, 1.0 ),
      clamp( F / 3.0 + 0.5, 0.0, 1.0 ),
      1.0
    );
  } else {
    gl_FragColor = vec4( E, G, F, 1.0 );
  }
}
`;

/**
 * Subpass 2A (Half-res): Horizontal 9-tap separable Gaussian blur (sigma = 2.2).
 */
const TENSOR_BLUR_H_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tTensor;
uniform vec2 uStep;
varying vec2 vUv;

void main() {
  // Normalized 9-tap Gaussian weights for sigma = 2.2 (sum = 1.0)
  const float w0 = 0.188714;
  const float w1 = 0.170193;
  const float w2 = 0.124837;
  const float w3 = 0.074476;
  const float w4 = 0.036137;

  vec3 acc = texture2D( tTensor, vUv ).rgb * w0;
  acc += ( texture2D( tTensor, clamp( vUv + uStep * 1.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb
         + texture2D( tTensor, clamp( vUv - uStep * 1.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb ) * w1;
  acc += ( texture2D( tTensor, clamp( vUv + uStep * 2.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb
         + texture2D( tTensor, clamp( vUv - uStep * 2.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb ) * w2;
  acc += ( texture2D( tTensor, clamp( vUv + uStep * 3.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb
         + texture2D( tTensor, clamp( vUv - uStep * 3.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb ) * w3;
  acc += ( texture2D( tTensor, clamp( vUv + uStep * 4.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb
         + texture2D( tTensor, clamp( vUv - uStep * 4.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb ) * w4;

  gl_FragColor = vec4( acc, 1.0 );
}
`;

/**
 * Subpass 2B (Half-res): Vertical 9-tap Gaussian blur (sigma = 2.2) + exact 2x2 structure
 * tensor eigendecomposition packed into Tangent Flow Map (t.x*0.5+0.5, t.y*0.5+0.5, A, gradMag).
 */
const TENSOR_BLUR_V_TFM_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tTensor;
uniform vec2 uStep;
uniform float uEncodeTensor;
varying vec2 vUv;

void main() {
  const float w0 = 0.188714;
  const float w1 = 0.170193;
  const float w2 = 0.124837;
  const float w3 = 0.074476;
  const float w4 = 0.036137;

  vec3 acc = texture2D( tTensor, vUv ).rgb * w0;
  acc += ( texture2D( tTensor, clamp( vUv + uStep * 1.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb
         + texture2D( tTensor, clamp( vUv - uStep * 1.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb ) * w1;
  acc += ( texture2D( tTensor, clamp( vUv + uStep * 2.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb
         + texture2D( tTensor, clamp( vUv - uStep * 2.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb ) * w2;
  acc += ( texture2D( tTensor, clamp( vUv + uStep * 3.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb
         + texture2D( tTensor, clamp( vUv - uStep * 3.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb ) * w3;
  acc += ( texture2D( tTensor, clamp( vUv + uStep * 4.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb
         + texture2D( tTensor, clamp( vUv - uStep * 4.0, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb ) * w4;

  float E = acc.r;
  float G = acc.g;
  float F = acc.b;
  if ( uEncodeTensor > 0.5 ) {
    E = acc.r * 1.5;
    G = acc.g * 1.5;
    F = ( acc.b - 0.5 ) * 3.0;
  }
  E = max( E, 0.0 );
  G = max( G, 0.0 );

  float diff = E - G;
  float disc = sqrt( max( diff * diff + 4.0 * F * F, 0.0 ) );
  float lambda1 = 0.5 * ( E + G + disc );
  float lambda2 = max( 0.5 * ( E + G - disc ), 0.0 );

  // Well-conditioned continuous tangent eigenvector in right half-plane (zero degeneracy on
  // vertical E>G,F=0 or horizontal E<G,F=0 edges)
  vec2 tRaw = ( E <= G )
    ? vec2( lambda1 - E, -F )
    : ( F > 0.0 ? vec2( F, G - lambda1 ) : vec2( -F, lambda1 - G ) );
  float tLen = length( tRaw );
  vec2 t = tLen > 1e-5 ? ( tRaw / tLen ) : vec2( 1.0, 0.0 );

  float A = clamp( ( lambda1 - lambda2 ) / ( lambda1 + lambda2 + 1e-4 ), 0.0, 1.0 );
  float gradMag = clamp( sqrt( max( lambda1, 0.0 ) ) * 1.5, 0.0, 1.0 );

  gl_FragColor = vec4( t * 0.5 + 0.5, A, gradMag );
}
`;

/**
 * Subpass 3 (Full-res): Post-AgX 8-Sector Polynomial Anisotropic Kuwahara (Kyprianidis et al. 2010)
 * with antipodal symmetry, depth-bilateral tap gating, exact silhouette bypass for alpha export,
 * and flow-aligned directional brush edge breakup.
 */
const KUWAHARA_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform sampler2D tTFM;
uniform float uHasDepth;
uniform vec2 uResolution;
uniform float uStrength;
uniform float uRadius;
uniform float uBrushEdgeBreakup;
varying vec2 vUv;

float kuwHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float kuwNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( kuwHash21( i ), kuwHash21( i + vec2( 1.0, 0.0 ) ), f.x ),
    mix( kuwHash21( i + vec2( 0.0, 1.0 ) ), kuwHash21( i + vec2( 1.0, 1.0 ) ), f.x ),
    f.y
  );
}

bool kuwIsBg( vec2 uv ) {
  return uHasDepth > 0.5 && texture2D( tDepth, uv ).r >= 0.9999;
}

void main() {
  vec4 center = texture2D( tDiffuse, vUv );
  if ( uStrength <= 0.001 && uBrushEdgeBreakup <= 0.001 ) {
    gl_FragColor = center;
    return;
  }

  float centerDepth = 0.0;
  vec2 invRes = 1.0 / max( uResolution, vec2( 1.0 ) );

  // Exact depth-based background & 3x3 silhouette boundary bypass: keeps sky, checkerboard
  // backdrop, transparent water, ground shadows, and white/black difference-matting linearity
  // (C_white - C_black = (1 - alpha) * W) 100% exact on every 1px silhouette & leaf edge!
  if ( uHasDepth > 0.5 ) {
    centerDepth = texture2D( tDepth, vUv ).r;
    if ( centerDepth >= 0.9999 ) {
      gl_FragColor = center;
      return;
    }

    vec2 uvTL = clamp( vUv + vec2( -1.0,  1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvTC = clamp( vUv + vec2(  0.0,  1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvTR = clamp( vUv + vec2(  1.0,  1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvML = clamp( vUv + vec2( -1.0,  0.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvMR = clamp( vUv + vec2(  1.0,  0.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvBL = clamp( vUv + vec2( -1.0, -1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvBC = clamp( vUv + vec2(  0.0, -1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 uvBR = clamp( vUv + vec2(  1.0, -1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );

    if (
      kuwIsBg( uvTL ) || kuwIsBg( uvTC ) || kuwIsBg( uvTR ) ||
      kuwIsBg( uvML ) || kuwIsBg( uvMR ) ||
      kuwIsBg( uvBL ) || kuwIsBg( uvBC ) || kuwIsBg( uvBR )
    ) {
      gl_FragColor = center;
      return;
    }
  }

  // Decode smoothed Tangent Flow Map (t, A, gradMag) from half-res Subpass 2B
  vec4 tfm = texture2D( tTFM, vUv );
  vec2 tRaw = tfm.xy * 2.0 - 1.0;
  float tLen = length( tRaw );
  // In the right half-plane, only opposing vertical tangents (0,+1)/(0,-1) can cancel at a seam
  vec2 t = tLen > 1e-3 ? ( tRaw / tLen ) : vec2( 0.0, 1.0 );
  float A = clamp( tfm.z, 0.0, 1.0 );
  float gradMag = clamp( tfm.w, 0.0, 1.0 );

  // Flat-background fallback bypass when depth texture is unavailable
  if ( uHasDepth < 0.5 && gradMag < 0.0015 && uBrushEdgeBreakup <= 0.001 ) {
    gl_FragColor = center;
    return;
  }

  // Smoothly suppress anisotropy on flat noise planes while preserving full elongation on edges
  float aniso = A * smoothstep( 0.015, 0.12, gradMag );
  float resScale = clamp( min( uResolution.x, uResolution.y ) / 1024.0, 0.5, 2.0 );

  vec3 finalRgb = center.rgb;

  if ( uStrength > 0.001 ) {
    // Kyprianidis 2010 ellipse semi-axis stretch (alpha = 1.0 -> up to 4:1 aspect ratio along flow)
    const float alpha = 1.0;
    float stretch = ( alpha + aniso ) / alpha;
    float invStretch = alpha / ( alpha + aniso );

    float effR = clamp( uRadius * resScale, 1.5, 8.0 );
    int maxR = int( clamp( ceil( effR ), 2.0, 5.0 ) );
    float fMaxR = float( maxR );
    float tapScale = effR / fMaxR;

    // 8-sector polynomial overlap parameters: eta = (zeta + cos(PI/8)) / sin^2(PI/8)
    float zeta = clamp( 2.0 / max( effR, 2.5 ), 0.25, 0.8 );
    float eta = ( zeta + 0.92387953 ) / 0.14644661;

    vec4 m[8];
    vec3 s[8];
    vec3 c0Sq = center.rgb * center.rgb;
    for ( int k = 0; k < 8; k++ ) {
      m[k] = vec4( center.rgb * 0.125, 0.125 );
      s[k] = c0Sq * 0.125;
    }

    // Antipodal half-disk loop (r <= 5 cap): each iteration evaluates +offset and -offset
    for ( int iy = 0; iy <= 5; iy++ ) {
      if ( iy > maxR ) break;
      for ( int ix = -5; ix <= 5; ix++ ) {
        if ( ix < -maxR || ix > maxR ) continue;
        if ( iy == 0 && ix <= 0 ) continue;

        vec2 v = vec2( float( ix ), float( iy ) ) / fMaxR;
        float r2 = dot( v, v );
        if ( r2 > 1.0 ) continue;

        // 4 cardinal polynomial sector weights (+y, +x, -y, -x)
        float vxx = zeta - eta * v.x * v.x;
        float vyy = zeta - eta * v.y * v.y;
        float z0 = max( 0.0,  v.y + vxx ); float w0 = z0 * z0;
        float z2 = max( 0.0,  v.x + vyy ); float w2 = z2 * z2;
        float z4 = max( 0.0, -v.y + vxx ); float w4 = z4 * z4;
        float z6 = max( 0.0, -v.x + vyy ); float w6 = z6 * z6;

        // 4 diagonal polynomial sector weights (rotated 45 deg)
        vec2 rv = vec2( v.x - v.y, v.x + v.y ) * 0.70710678;
        float rvxx = zeta - eta * rv.x * rv.x;
        float rvyy = zeta - eta * rv.y * rv.y;
        float z1 = max( 0.0,  rv.y + rvxx ); float w1 = z1 * z1;
        float z3 = max( 0.0,  rv.x + rvyy ); float w3 = z3 * z3;
        float z5 = max( 0.0, -rv.y + rvxx ); float w5 = z5 * z5;
        float z7 = max( 0.0, -rv.x + rvyy ); float w7 = z7 * z7;

        float wSum = w0 + w1 + w2 + w3 + w4 + w5 + w6 + w7;
        if ( wSum <= 1e-5 ) continue;
        float g = exp( -3.125 * r2 ) / wSum;
        w0 *= g; w1 *= g; w2 *= g; w3 *= g;
        w4 *= g; w5 *= g; w6 *= g; w7 *= g;

        // Scale in local contour frame BEFORE rotating: compress across edge (normal), stretch along tangent
        float fx = float( ix ) * tapScale;
        float fy = float( iy ) * tapScale;
        float sx = fx * invStretch;
        float sy = fy * stretch;
        vec2 offsetPx = vec2(
           t.y * sx + t.x * sy,
          -t.x * sx + t.y * sy
        );
        vec2 uvOff = offsetPx * invRes;
        vec2 uvA = clamp( vUv + uvOff, vec2( 0.0 ), vec2( 1.0 ) );
        vec2 uvB = clamp( vUv - uvOff, vec2( 0.0 ), vec2( 1.0 ) );

        // Depth bilateral tap gate: prevents brushstrokes from bleeding across depth discontinuities or sky
        float gateA = 1.0;
        float gateB = 1.0;
        if ( uHasDepth > 0.5 ) {
          float dA = texture2D( tDepth, uvA ).r;
          float dB = texture2D( tDepth, uvB ).r;
          gateA = dA >= 0.9999 ? 0.0 : exp( -abs( dA - centerDepth ) * 60.0 );
          gateB = dB >= 0.9999 ? 0.0 : exp( -abs( dB - centerDepth ) * 60.0 );
        }

        if ( gateA > 1e-4 ) {
          vec3 colA = texture2D( tDiffuse, uvA ).rgb;
          vec3 colASq = colA * colA;
          float a0 = w0 * gateA; m[0] += vec4( colA * a0, a0 ); s[0] += colASq * a0;
          float a1 = w1 * gateA; m[1] += vec4( colA * a1, a1 ); s[1] += colASq * a1;
          float a2 = w2 * gateA; m[2] += vec4( colA * a2, a2 ); s[2] += colASq * a2;
          float a3 = w3 * gateA; m[3] += vec4( colA * a3, a3 ); s[3] += colASq * a3;
          float a4 = w4 * gateA; m[4] += vec4( colA * a4, a4 ); s[4] += colASq * a4;
          float a5 = w5 * gateA; m[5] += vec4( colA * a5, a5 ); s[5] += colASq * a5;
          float a6 = w6 * gateA; m[6] += vec4( colA * a6, a6 ); s[6] += colASq * a6;
          float a7 = w7 * gateA; m[7] += vec4( colA * a7, a7 ); s[7] += colASq * a7;
        }

        if ( gateB > 1e-4 ) {
          vec3 colB = texture2D( tDiffuse, uvB ).rgb;
          vec3 colBSq = colB * colB;
          // Antipodal symmetry: sector k at -v equals sector (k + 4) mod 8 at +v
          float b0 = w4 * gateB; m[0] += vec4( colB * b0, b0 ); s[0] += colBSq * b0;
          float b1 = w5 * gateB; m[1] += vec4( colB * b1, b1 ); s[1] += colBSq * b1;
          float b2 = w6 * gateB; m[2] += vec4( colB * b2, b2 ); s[2] += colBSq * b2;
          float b3 = w7 * gateB; m[3] += vec4( colB * b3, b3 ); s[3] += colBSq * b3;
          float b4 = w0 * gateB; m[4] += vec4( colB * b4, b4 ); s[4] += colBSq * b4;
          float b5 = w1 * gateB; m[5] += vec4( colB * b5, b5 ); s[5] += colBSq * b5;
          float b6 = w2 * gateB; m[6] += vec4( colB * b6, b6 ); s[6] += colBSq * b6;
          float b7 = w3 * gateB; m[7] += vec4( colB * b7, b7 ); s[7] += colBSq * b7;
        }
      }
    }

    vec3 kuwSum = vec3( 0.0 );
    float kuwW = 0.0;
    for ( int k = 0; k < 8; k++ ) {
      float wTot = max( m[k].a, 1e-5 );
      vec3 mean = m[k].rgb / wTot;
      vec3 varRgb = max( s[k] / wTot - mean * mean, vec3( 0.0 ) );
      float sigma2 = dot( varRgb, vec3( 0.3333333 ) );
      // q = 8.0 => 0.5 * q = 4.0: exact algebraic 4th power (zero pow() NaN hazard)
      float vScaled = min( sigma2 * 1000.0, 250.0 );
      float v2 = vScaled * vScaled;
      float v4 = v2 * v2;
      // Prefer well-supported same-depth sectors over depth-gated-out boundary sectors
      float coverage = max( smoothstep( 0.13, 0.45, m[k].a ), 0.02 );
      float wk = coverage / ( 1.0 + v4 );
      kuwSum += mean * wk;
      kuwW += wk;
    }

    vec3 kuwRgb = kuwSum / max( kuwW, 1e-5 );
    // Preserve crisp micro-highlights & architectural ink contrast on strong edges
    vec3 crispKuw = clamp( kuwRgb + ( center.rgb - kuwRgb ) * ( gradMag * 0.14 ), vec3( 0.0 ), vec3( 1.0 ) );
    float effStrength = clamp( uStrength, 0.0, 1.0 ) * mix( 1.0, 0.88, gradMag );
    finalRgb = mix( center.rgb, crispKuw, effStrength );
  }

  // Flow-aligned directional brush-dab breakup on internal contours & cast shadow edges
  // Strictly depth-gated to interior same-depth foreground pixels (zero silhouette bleed)
  if ( uBrushEdgeBreakup > 0.001 ) {
    float dabN1 = kuwNoise2( vUv * uResolution * 0.028 );
    float dabN2 = kuwNoise2( vUv * uResolution * 0.075 + vec2( 17.3, 9.1 ) );
    float dabAng = dabN1 * 6.28318;
    vec2 crossDir = vec2( t.y, -t.x );
    vec2 rawDir = mix( vec2( cos( dabAng ), sin( dabAng ) ), t, 0.55 ) + crossDir * ( dabN2 - 0.5 ) * 0.75;
    vec2 jitterDir = length( rawDir ) > 1e-4 ? normalize( rawDir ) : t;
    float dabAmp = ( 2.8 + 4.0 * aniso ) * resScale * clamp( uBrushEdgeBreakup, 0.0, 1.0 );
    vec2 dabUvA = clamp( vUv + jitterDir * dabAmp * invRes, vec2( 0.0 ), vec2( 1.0 ) );
    vec2 dabUvB = clamp( vUv - jitterDir * ( dabAmp * 0.65 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );

    bool okA = true;
    bool okB = true;
    if ( uHasDepth > 0.5 ) {
      float dA = texture2D( tDepth, dabUvA ).r;
      float dB = texture2D( tDepth, dabUvB ).r;
      okA = dA < 0.9999 && abs( dA - centerDepth ) < 0.015;
      okB = dB < 0.9999 && abs( dB - centerDepth ) < 0.015;
    }

    vec3 dabColA = okA ? texture2D( tDiffuse, dabUvA ).rgb : finalRgb;
    vec3 dabColB = okB ? texture2D( tDiffuse, dabUvB ).rgb : finalRgb;
    vec3 dabCol = dabN2 > 0.5 ? dabColA : dabColB;
    float edgeFocus = clamp( 0.40 + 0.60 * max( aniso, gradMag ), 0.0, 1.0 );
    finalRgb = mix( finalRgb, dabCol, clamp( uBrushEdgeBreakup * 0.80 * edgeFocus, 0.0, 0.85 ) );
  }

  gl_FragColor = vec4( finalRgb, center.a );
}
`;

/**
 * 3-Subpass Post-AgX 8-Sector Polynomial Anisotropic Kuwahara brushstroke pass
 * (Kyprianidis et al. 2010):
 *  - Subpass 1 (half-res): RGB Di Zenzo Structure Tensor via 3x3 Scharr derivatives
 *  - Subpass 2A & 2B (half-res): Separable 9-tap Gaussian blur (sigma = 2.2) + eigendecomposition -> TFM
 *  - Subpass 3 (full-res): 8-Sector polynomial Anisotropic Kuwahara with depth-bilateral tap gating
 *    and flow-aligned brush edge breakup.
 *
 * Uses HalfFloatType tensor targets when EXT_color_buffer_float / EXT_color_buffer_half_float
 * is available and automatically falls back to scale-encoded UnsignedByteType for 100% WebGL2 /
 * SwiftShader compatibility. Preserves exact alpha-export difference-matting linearity at silhouettes.
 */
export class PainterlyPostPass extends Pass {
  public readonly uniforms: {
    tDiffuse: { value: THREE.Texture | null };
    tDepth: { value: THREE.Texture | null };
    tTFM: { value: THREE.Texture | null };
    uHasDepth: { value: number };
    uResolution: { value: THREE.Vector2 };
    uStrength: { value: number };
    uRadius: { value: number };
    uBrushEdgeBreakup: { value: number };
  };
  public readonly fragmentShader: string = KUWAHARA_FRAGMENT_SHADER;
  public readonly tensorFragmentShader: string = TENSOR_FRAGMENT_SHADER;
  public readonly blurHFragmentShader: string = TENSOR_BLUR_H_FRAGMENT_SHADER;
  public readonly blurVFragmentShader: string = TENSOR_BLUR_V_TFM_FRAGMENT_SHADER;
  public readonly material: THREE.ShaderMaterial;

  private readonly tensorUniforms: {
    tDiffuse: { value: THREE.Texture | null };
    tDepth: { value: THREE.Texture | null };
    uHasDepth: { value: number };
    uTexelSize: { value: THREE.Vector2 };
    uEncodeTensor: { value: number };
  };
  private readonly blurHUniforms: {
    tTensor: { value: THREE.Texture | null };
    uStep: { value: THREE.Vector2 };
  };
  private readonly blurVUniforms: {
    tTensor: { value: THREE.Texture | null };
    uStep: { value: THREE.Vector2 };
    uEncodeTensor: { value: number };
  };

  private readonly tensorMaterial: THREE.ShaderMaterial;
  private readonly blurHMaterial: THREE.ShaderMaterial;
  private readonly blurVMaterial: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly getDepthTexture?: () => THREE.Texture | null;
  private explicitDepthTexture: THREE.Texture | null = null;

  private tensorRT: THREE.WebGLRenderTarget | null = null;
  private blurTempRT: THREE.WebGLRenderTarget | null = null;
  private tfmRT: THREE.WebGLRenderTarget | null = null;
  private halfWidth = 0;
  private halfHeight = 0;
  private targetsInitialized = false;
  private supportsHalfFloatRT = false;

  constructor(
    width: number,
    height: number,
    getDepthTexture?: () => THREE.Texture | null,
  ) {
    super();
    this.getDepthTexture = getDepthTexture;

    const w = Math.max(1, width);
    const h = Math.max(1, height);

    this.tensorUniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uHasDepth: { value: 0 },
      uTexelSize: { value: new THREE.Vector2(1 / w, 1 / h) },
      uEncodeTensor: { value: 0 },
    };
    this.blurHUniforms = {
      tTensor: { value: null },
      uStep: { value: new THREE.Vector2(1 / Math.max(1, Math.ceil(w * 0.5)), 0) },
    };
    this.blurVUniforms = {
      tTensor: { value: null },
      uStep: { value: new THREE.Vector2(0, 1 / Math.max(1, Math.ceil(h * 0.5))) },
      uEncodeTensor: { value: 0 },
    };
    this.uniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tTFM: { value: null },
      uHasDepth: { value: 0 },
      uResolution: { value: new THREE.Vector2(w, h) },
      uStrength: { value: 0 },
      uRadius: { value: 3 },
      uBrushEdgeBreakup: { value: 0 },
    };

    this.tensorMaterial = new THREE.ShaderMaterial({
      uniforms: this.tensorUniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: TENSOR_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });
    this.blurHMaterial = new THREE.ShaderMaterial({
      uniforms: this.blurHUniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: TENSOR_BLUR_H_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });
    this.blurVMaterial = new THREE.ShaderMaterial({
      uniforms: this.blurVUniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: TENSOR_BLUR_V_TFM_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: KUWAHARA_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });

    this.fsQuad = new FullScreenQuad(this.material);
    this.enabled = false;
  }

  public setDepthTexture(depthTex: THREE.Texture | null): void {
    this.explicitDepthTexture = depthTex;
    this.uniforms.tDepth.value = depthTex;
    this.uniforms.uHasDepth.value = depthTex ? 1.0 : 0.0;
  }

  public setParams(
    strength: number,
    radius: number,
    aoDebugMode: boolean = false,
    isExport: boolean = false,
    brushEdgeBreakup: number = 0,
  ): void {
    const clampedStrength = Number.isFinite(strength)
      ? Math.max(0, Math.min(1, strength))
      : 0;
    const clampedRadius = Number.isFinite(radius)
      ? Math.max(2, Math.min(6, Math.round(radius)))
      : 3;
    const clampedBreakup = Number.isFinite(brushEdgeBreakup)
      ? Math.max(0, Math.min(1, brushEdgeBreakup))
      : 0;

    this.uniforms.uStrength.value = clampedStrength;
    this.uniforms.uRadius.value = clampedRadius;
    this.uniforms.uBrushEdgeBreakup.value = clampedBreakup;
    this.enabled = resolvePainterlyPassEnabled(
      clampedStrength,
      aoDebugMode,
      isExport,
      clampedBreakup,
    );
  }

  public override setSize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.uniforms.uResolution.value.set(w, h);
    if (this.targetsInitialized) {
      const halfW = Math.max(1, Math.ceil(w * 0.5));
      const halfH = Math.max(1, Math.ceil(h * 0.5));
      if (halfW !== this.halfWidth || halfH !== this.halfHeight) {
        this.tensorRT?.setSize(halfW, halfH);
        this.blurTempRT?.setSize(halfW, halfH);
        this.tfmRT?.setSize(halfW, halfH);
        this.halfWidth = halfW;
        this.halfHeight = halfH;
      }
    }
  }

  private ensureTargets(
    renderer: THREE.WebGLRenderer,
    width: number,
    height: number,
  ): {
    tensorRT: THREE.WebGLRenderTarget;
    blurTempRT: THREE.WebGLRenderTarget;
    tfmRT: THREE.WebGLRenderTarget;
    halfW: number;
    halfH: number;
  } {
    const halfW = Math.max(1, Math.ceil(width * 0.5));
    const halfH = Math.max(1, Math.ceil(height * 0.5));

    if (!this.targetsInitialized) {
      this.supportsHalfFloatRT = Boolean(
        renderer.extensions?.has?.('EXT_color_buffer_float') ||
          renderer.extensions?.has?.('EXT_color_buffer_half_float'),
      );
      const tensorType = this.supportsHalfFloatRT
        ? THREE.HalfFloatType
        : THREE.UnsignedByteType;
      const tensorOpts: THREE.RenderTargetOptions = {
        type: tensorType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
      };
      const tfmOpts: THREE.RenderTargetOptions = {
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

      this.tensorRT = new THREE.WebGLRenderTarget(halfW, halfH, tensorOpts);
      this.blurTempRT = new THREE.WebGLRenderTarget(halfW, halfH, tensorOpts);
      this.tfmRT = new THREE.WebGLRenderTarget(halfW, halfH, tfmOpts);
      this.halfWidth = halfW;
      this.halfHeight = halfH;
      this.targetsInitialized = true;
    } else if (halfW !== this.halfWidth || halfH !== this.halfHeight) {
      this.tensorRT!.setSize(halfW, halfH);
      this.blurTempRT!.setSize(halfW, halfH);
      this.tfmRT!.setSize(halfW, halfH);
      this.halfWidth = halfW;
      this.halfHeight = halfH;
    }

    return {
      tensorRT: this.tensorRT!,
      blurTempRT: this.blurTempRT!,
      tfmRT: this.tfmRT!,
      halfW: this.halfWidth,
      halfH: this.halfHeight,
    };
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const fullW = Math.max(1, readBuffer.width);
    const fullH = Math.max(1, readBuffer.height);
    const targets = this.ensureTargets(renderer, fullW, fullH);

    const depthTex =
      this.explicitDepthTexture ?? this.getDepthTexture?.() ?? null;
    const hasDepth = depthTex ? 1.0 : 0.0;
    const encodeTensor = this.supportsHalfFloatRT ? 0.0 : 1.0;

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // Subpass 1: Half-res RGB Di Zenzo Structure Tensor (E, G, F) -> tensorRT
    this.tensorUniforms.tDiffuse.value = readBuffer.texture;
    this.tensorUniforms.tDepth.value = depthTex;
    this.tensorUniforms.uHasDepth.value = hasDepth;
    this.tensorUniforms.uTexelSize.value.set(1 / fullW, 1 / fullH);
    this.tensorUniforms.uEncodeTensor.value = encodeTensor;
    this.fsQuad.material = this.tensorMaterial;
    renderer.setRenderTarget(targets.tensorRT);
    this.fsQuad.render(renderer);

    // Subpass 2A: Half-res Horizontal 9-tap Gaussian Blur -> blurTempRT
    this.blurHUniforms.tTensor.value = targets.tensorRT.texture;
    this.blurHUniforms.uStep.value.set(1 / targets.halfW, 0);
    this.fsQuad.material = this.blurHMaterial;
    renderer.setRenderTarget(targets.blurTempRT);
    this.fsQuad.render(renderer);

    // Subpass 2B: Half-res Vertical 9-tap Gaussian Blur + Eigendecomposition -> tfmRT
    this.blurVUniforms.tTensor.value = targets.blurTempRT.texture;
    this.blurVUniforms.uStep.value.set(0, 1 / targets.halfH);
    this.blurVUniforms.uEncodeTensor.value = encodeTensor;
    this.fsQuad.material = this.blurVMaterial;
    renderer.setRenderTarget(targets.tfmRT);
    this.fsQuad.render(renderer);

    // Subpass 3: Full-res 8-Sector Polynomial Anisotropic Kuwahara + Flow-Aligned Edge Breakup
    this.uniforms.tDiffuse.value = readBuffer.texture;
    this.uniforms.tDepth.value = depthTex;
    this.uniforms.tTFM.value = targets.tfmRT.texture;
    this.uniforms.uHasDepth.value = hasDepth;
    this.uniforms.uResolution.value.set(fullW, fullH);
    this.fsQuad.material = this.material;

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
    }
    this.fsQuad.render(renderer);

    renderer.autoClear = prevAutoClear;
  }

  public override dispose(): void {
    this.tensorMaterial.dispose();
    this.blurHMaterial.dispose();
    this.blurVMaterial.dispose();
    this.material.dispose();
    this.fsQuad.dispose();
    this.tensorRT?.dispose();
    this.blurTempRT?.dispose();
    this.tfmRT?.dispose();
    this.tensorRT = null;
    this.blurTempRT = null;
    this.tfmRT = null;
    this.targetsInitialized = false;
  }
}
