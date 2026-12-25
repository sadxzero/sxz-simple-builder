import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export function resolvePainterlyPassEnabled(
  kuwaharaStrength: number,
  aoDebugMode: boolean,
): boolean {
  if (aoDebugMode) return false;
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
uniform vec2 uResolution;
uniform float uStrength;
uniform float uRadius;
varying vec2 vUv;

float kuwLuma( vec3 c ) {
  return dot( c, vec3( 0.299, 0.587, 0.114 ) );
}

void main() {
  vec4 center = texture2D( tDiffuse, vUv );
  if ( uStrength <= 0.001 ) {
    gl_FragColor = center;
    return;
  }

  vec2 invRes = 1.0 / max( uResolution, vec2( 1.0 ) );

  // 3x3 neighborhood Sobel structure tensor for contour-aligned brush orientation
  vec3 cTL = texture2D( tDiffuse, vUv + vec2( -1.0,  1.0 ) * invRes ).rgb;
  vec3 cTC = texture2D( tDiffuse, vUv + vec2(  0.0,  1.0 ) * invRes ).rgb;
  vec3 cTR = texture2D( tDiffuse, vUv + vec2(  1.0,  1.0 ) * invRes ).rgb;
  vec3 cML = texture2D( tDiffuse, vUv + vec2( -1.0,  0.0 ) * invRes ).rgb;
  vec3 cMR = texture2D( tDiffuse, vUv + vec2(  1.0,  0.0 ) * invRes ).rgb;
  vec3 cBL = texture2D( tDiffuse, vUv + vec2( -1.0, -1.0 ) * invRes ).rgb;
  vec3 cBC = texture2D( tDiffuse, vUv + vec2(  0.0, -1.0 ) * invRes ).rgb;
  vec3 cBR = texture2D( tDiffuse, vUv + vec2(  1.0, -1.0 ) * invRes ).rgb;

  // Flat uniform background bypass: guarantees zero halo & exact alpha=0 on difference-matted PNG exports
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
  float disc = sqrt( max( diff * diff + 4.0 * gxy * gxy, 0.0 ) );
  float aniso = clamp( disc / max( trace, 1e-5 ), 0.0, 1.0 );

  float phi = ( abs( diff ) + abs( gxy ) ) > 1e-6 ? 0.5 * atan( 2.0 * gxy, diff ) : 0.0;
  float cs = cos( phi );
  float sn = sin( phi );

  // Stretch brush kernel smoothly along local contour tangent, compress across edge
  float stretch = 1.0 + aniso * 0.55;
  float invStretch = 1.0 / stretch;

  int rad = int( clamp( floor( uRadius + 0.5 ), 2.0, 6.0 ) );

  vec3 m0 = vec3( 0.0 ); vec3 s0 = vec3( 0.0 ); float n0 = 0.0;
  vec3 m1 = vec3( 0.0 ); vec3 s1 = vec3( 0.0 ); float n1 = 0.0;
  vec3 m2 = vec3( 0.0 ); vec3 s2 = vec3( 0.0 ); float n2 = 0.0;
  vec3 m3 = vec3( 0.0 ); vec3 s3 = vec3( 0.0 ); float n3 = 0.0;

  for ( int iy = -6; iy <= 6; iy++ ) {
    if ( iy < -rad || iy > rad ) continue;
    for ( int ix = -6; ix <= 6; ix++ ) {
      if ( ix < -rad || ix > rad ) continue;
      float fx = float( ix );
      float fy = float( iy );
      vec2 rotOff = vec2(
        ( fx * cs - fy * sn ) * stretch,
        ( fx * sn + fy * cs ) * invStretch
      );
      vec3 col = texture2D( tDiffuse, clamp( vUv + rotOff * invRes, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb;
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

  float v0 = max( dot( s0 / max( n0, 1.0 ) - mean0 * mean0, vec3( 0.3333 ) ), 0.0 ) * 620.0;
  float v1 = max( dot( s1 / max( n1, 1.0 ) - mean1 * mean1, vec3( 0.3333 ) ), 0.0 ) * 620.0;
  float v2 = max( dot( s2 / max( n2, 1.0 ) - mean2 * mean2, vec3( 0.3333 ) ), 0.0 ) * 620.0;
  float v3 = max( dot( s3 / max( n3, 1.0 ) - mean3 * mean3, vec3( 0.3333 ) ), 0.0 ) * 620.0;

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
 * Edge-preserving contour-aligned Anisotropic Kuwahara brushstroke post-processing pass.
 * Automatically disables itself when `strength <= 0.001` or during `aoDebugMode`
 * (zero idle GPU overhead) and skips uniform background pixels so difference-matted
 * transparent PNG exports stay halo-free.
 */
export class PainterlyPostPass extends Pass {
  public readonly uniforms: {
    tDiffuse: { value: THREE.Texture | null };
    uResolution: { value: THREE.Vector2 };
    uStrength: { value: number };
    uRadius: { value: number };
  };
  public readonly fragmentShader: string = KUWAHARA_FRAGMENT_SHADER;

  private readonly material: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;

  constructor(width: number, height: number) {
    super();
    this.uniforms = {
      tDiffuse: { value: null },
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
  ): void {
    const clampedStrength = Number.isFinite(strength)
      ? Math.max(0, Math.min(1, strength))
      : 0;
    const clampedRadius = Number.isFinite(radius)
      ? Math.max(2, Math.min(6, Math.round(radius)))
      : 3;

    this.uniforms.uStrength.value = clampedStrength;
    this.uniforms.uRadius.value = clampedRadius;
    this.enabled = resolvePainterlyPassEnabled(clampedStrength, aoDebugMode);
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
