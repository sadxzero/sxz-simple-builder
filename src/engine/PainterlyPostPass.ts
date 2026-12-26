import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export function resolvePainterlyPassEnabled(
  kuwaharaStrength: number,
  aoDebugMode: boolean,
  isExport: boolean = false,
): boolean {
  if (aoDebugMode && !isExport) return false;
  return Number.isFinite(kuwaharaStrength) && kuwaharaStrength > 0.001;
}

const KUWAHARA_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const KUWAHARA_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform float uHasDepth;
uniform vec2 uResolution;
uniform float uStrength;
uniform float uRadius;
varying vec2 vUv;

float kuwLuma( vec3 c ) {
  return dot( c, vec3( 0.299, 0.587, 0.114 ) );
}

bool kuwIsBg( vec2 uv ) {
  return uHasDepth > 0.5 && texture2D( tDepth, uv ).r >= 0.9999;
}

void main() {
  vec4 center = texture2D( tDiffuse, vUv );
  if ( uStrength <= 0.001 ) {
    gl_FragColor = center;
    return;
  }

  // Exact depth-based background bypass: keeps sky, checkerboard backdrop, transparent water,
  // and depthWrite=false ground shadows untouched with zero bleed!
  if ( kuwIsBg( vUv ) ) {
    gl_FragColor = center;
    return;
  }

  vec2 invRes = 1.0 / max( uResolution, vec2( 1.0 ) );

  vec2 uvTL = clamp( vUv + vec2( -1.0,  1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvTC = clamp( vUv + vec2(  0.0,  1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvTR = clamp( vUv + vec2(  1.0,  1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvML = clamp( vUv + vec2( -1.0,  0.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvMR = clamp( vUv + vec2(  1.0,  0.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvBL = clamp( vUv + vec2( -1.0, -1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvBC = clamp( vUv + vec2(  0.0, -1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );
  vec2 uvBR = clamp( vUv + vec2(  1.0, -1.0 ) * invRes, vec2( 0.0 ), vec2( 1.0 ) );

  // Silhouette boundary bypass: preserve exact white/black difference-matting linearity
  // (C_white - C_black = (1 - alpha) * W) across every 1px silhouette & alpha-tested leaf edge!
  if ( uHasDepth > 0.5 ) {
    if (
      kuwIsBg( uvTL ) || kuwIsBg( uvTC ) || kuwIsBg( uvTR ) ||
      kuwIsBg( uvML ) || kuwIsBg( uvMR ) ||
      kuwIsBg( uvBL ) || kuwIsBg( uvBC ) || kuwIsBg( uvBR )
    ) {
      gl_FragColor = center;
      return;
    }
  }

  // 3x3 neighborhood Sobel structure tensor for contour-aligned brush orientation
  vec3 cTL = texture2D( tDiffuse, uvTL ).rgb;
  vec3 cTC = texture2D( tDiffuse, uvTC ).rgb;
  vec3 cTR = texture2D( tDiffuse, uvTR ).rgb;
  vec3 cML = texture2D( tDiffuse, uvML ).rgb;
  vec3 cMR = texture2D( tDiffuse, uvMR ).rgb;
  vec3 cBL = texture2D( tDiffuse, uvBL ).rgb;
  vec3 cBC = texture2D( tDiffuse, uvBC ).rgb;
  vec3 cBR = texture2D( tDiffuse, uvBR ).rgb;

  // Fallback flat-color bypass when depth texture is unavailable
  float localSpread = max(
    max( max( length( cTL - center.rgb ), length( cTC - center.rgb ) ),
         max( length( cTR - center.rgb ), length( cML - center.rgb ) ) ),
    max( max( length( cMR - center.rgb ), length( cBL - center.rgb ) ),
         max( length( cBC - center.rgb ), length( cBR - center.rgb ) ) )
  );
  if ( localSpread < 0.0025 ) {
    gl_FragColor = center;
    return;
  }

  float lTL = kuwLuma( cTL );
  float lTC = kuwLuma( cTC );
  float lTR = kuwLuma( cTR );
  float lML = kuwLuma( cML );
  float lMR = kuwLuma( cMR );
  float lBL = kuwLuma( cBL );
  float lBC = kuwLuma( cBC );
  float lBR = kuwLuma( cBR );

  float gx = ( -lTL - 2.0 * lML - lBL + lTR + 2.0 * lMR + lBR ) * 0.25;
  float gy = ( -lBL - 2.0 * lBC - lBR + lTL + 2.0 * lTC + lTR ) * 0.25;

  float gxx = gx * gx;
  float gyy = gy * gy;
  float gxy = gx * gy;

  float trace = gxx + gyy;
  float diff = gxx - gyy;
  // Modulate anisotropy smoothly by local gradient strength so flat faces stay round
  // while strong contours stretch strokes cleanly along the tangent
  float aniso = smoothstep( 0.015, 0.16, sqrt( max( trace, 0.0 ) ) );

  float phi = ( abs( diff ) + abs( gxy ) ) > 1e-6 ? 0.5 * atan( 2.0 * gxy, diff ) : 0.0;
  float cs = cos( phi );
  float sn = sin( phi );

  // Scale in local contour frame BEFORE rotating:
  // phi is the gradient normal angle, so compress along sx (across edge) and stretch along sy (tangent)
  float stretch = 1.0 + aniso * 0.55;
  float invStretch = 1.0 / stretch;

  int rad = int( clamp( floor( uRadius * 0.5 + 0.5 ), 2.0, 3.0 ) );
  float resScale = clamp( min( uResolution.x, uResolution.y ) / 1024.0, 0.5, 2.5 );
  float tapScale = ( uRadius * resScale ) / float( rad );

  vec3 m0 = vec3( 0.0 ); vec3 s0 = vec3( 0.0 ); float n0 = 0.0;
  vec3 m1 = vec3( 0.0 ); vec3 s1 = vec3( 0.0 ); float n1 = 0.0;
  vec3 m2 = vec3( 0.0 ); vec3 s2 = vec3( 0.0 ); float n2 = 0.0;
  vec3 m3 = vec3( 0.0 ); vec3 s3 = vec3( 0.0 ); float n3 = 0.0;

  // Half-resolution stepped anisotropic Kuwahara window (max 7x7 taps vs 13x13, ~3.5x faster on GPU)
  for ( int iy = -3; iy <= 3; iy++ ) {
    if ( iy < -rad || iy > rad ) continue;
    for ( int ix = -3; ix <= 3; ix++ ) {
      if ( ix < -rad || ix > rad ) continue;
      float fx = float( ix ) * tapScale;
      float fy = float( iy ) * tapScale;
      float sx = fx * invStretch;
      float sy = fy * stretch;
      vec2 rotOff = vec2(
        sx * cs - sy * sn,
        sx * sn + sy * cs
      );
      vec2 sampleUv = clamp( vUv + rotOff * invRes, vec2( 0.0 ), vec2( 1.0 ) );
      // Never bleed backdrop pixels into foreground brush strokes
      vec3 col = kuwIsBg( sampleUv ) ? center.rgb : texture2D( tDiffuse, sampleUv ).rgb;
      vec3 colSq = col * col;

      if ( ix <= 0 && iy <= 0 ) { m0 += col; s0 += colSq; n0 += 1.0; }
      if ( ix >= 0 && iy <= 0 ) { m1 += col; s1 += colSq; n1 += 1.0; }
      if ( ix <= 0 && iy >= 0 ) { m2 += col; s2 += colSq; n2 += 1.0; }
      if ( ix >= 0 && iy >= 0 ) { m3 += col; s3 += colSq; n3 += 1.0; }
    }
  }

  vec3 mean0 = m0 / max( n0, 1.0 );
  vec3 mean1 = m1 / max( n1, 1.0 );
  vec3 mean2 = m2 / max( n2, 1.0 );
  vec3 mean3 = m3 / max( n3, 1.0 );

  // Clamp scaled variance before 4th power to prevent mediump/half-float overflow on HDR highlights
  float v0 = min( max( dot( s0 / max( n0, 1.0 ) - mean0 * mean0, vec3( 0.3333 ) ), 0.0 ) * 620.0, 250.0 );
  float v1 = min( max( dot( s1 / max( n1, 1.0 ) - mean1 * mean1, vec3( 0.3333 ) ), 0.0 ) * 620.0, 250.0 );
  float v2 = min( max( dot( s2 / max( n2, 1.0 ) - mean2 * mean2, vec3( 0.3333 ) ), 0.0 ) * 620.0, 250.0 );
  float v3 = min( max( dot( s3 / max( n3, 1.0 ) - mean3 * mean3, vec3( 0.3333 ) ), 0.0 ) * 620.0, 250.0 );

  float w0 = 1.0 / ( 1.0 + v0 * v0 * v0 * v0 );
  float w1 = 1.0 / ( 1.0 + v1 * v1 * v1 * v1 );
  float w2 = 1.0 / ( 1.0 + v2 * v2 * v2 * v2 );
  float w3 = 1.0 / ( 1.0 + v3 * v3 * v3 * v3 );

  float wSum = max( w0 + w1 + w2 + w3, 1e-5 );
  vec3 kuwRgb = ( mean0 * w0 + mean1 * w1 + mean2 * w2 + mean3 * w3 ) / wSum;

  vec3 finalRgb = mix( center.rgb, kuwRgb, clamp( uStrength, 0.0, 1.0 ) );
  gl_FragColor = vec4( finalRgb, center.a );
}
`;

/**
 * Depth-masked, contour-aligned Anisotropic Kuwahara brushstroke post-processing pass.
 * Automatically disables itself when `strength <= 0.001` or during viewport `aoDebugMode`
 * (zero idle GPU overhead) and masks against the scene depth buffer so sky, checkerboard,
 * ground shadows, and silhouette boundaries preserve exact alpha-export linearity.
 */
export class PainterlyPostPass extends Pass {
  public readonly uniforms: {
    tDiffuse: { value: THREE.Texture | null };
    tDepth: { value: THREE.Texture | null };
    uHasDepth: { value: number };
    uResolution: { value: THREE.Vector2 };
    uStrength: { value: number };
    uRadius: { value: number };
  };
  public readonly fragmentShader: string = KUWAHARA_FRAGMENT_SHADER;

  private readonly material: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly getDepthTexture?: () => THREE.Texture | null;

  constructor(
    width: number,
    height: number,
    getDepthTexture?: () => THREE.Texture | null,
  ) {
    super();
    this.getDepthTexture = getDepthTexture;
    this.uniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uHasDepth: { value: 0 },
      uResolution: {
        value: new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
      },
      uStrength: { value: 0 },
      uRadius: { value: 3 },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: KUWAHARA_VERTEX_SHADER,
      fragmentShader: KUWAHARA_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this.enabled = false;
  }

  public setParams(
    strength: number,
    radius: number,
    aoDebugMode: boolean = false,
    isExport: boolean = false,
  ): void {
    const clampedStrength = Number.isFinite(strength)
      ? Math.max(0, Math.min(1, strength))
      : 0;
    const clampedRadius = Number.isFinite(radius)
      ? Math.max(2, Math.min(6, Math.round(radius)))
      : 3;

    this.uniforms.uStrength.value = clampedStrength;
    this.uniforms.uRadius.value = clampedRadius;
    this.enabled = resolvePainterlyPassEnabled(
      clampedStrength,
      aoDebugMode,
      isExport,
    );
  }

  public override setSize(width: number, height: number): void {
    this.uniforms.uResolution.value.set(
      Math.max(1, width),
      Math.max(1, height),
    );
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    this.uniforms.uResolution.value.set(
      Math.max(1, readBuffer.width),
      Math.max(1, readBuffer.height),
    );
    const depthTex = this.getDepthTexture?.() ?? null;
    this.uniforms.tDepth.value = depthTex;
    this.uniforms.uHasDepth.value = depthTex ? 1.0 : 0.0;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
    }
    this.fsQuad.render(renderer);
  }

  public override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}
