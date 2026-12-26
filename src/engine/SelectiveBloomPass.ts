import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export function resolveSelectiveBloomEnabled(
  bloomEnabled: boolean,
  bloomStrength: number,
  aoDebugMode: boolean = false,
  isExport: boolean = false,
): boolean {
  if (aoDebugMode && !isExport) return false;
  return Boolean(bloomEnabled) && Number.isFinite(bloomStrength) && bloomStrength > 0.001;
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const THRESHOLD_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform float uHasDepth;
uniform vec2 uFullTexelSize;
uniform vec3 uBackdropColor;
uniform float uHasLightBackdrop;
uniform float uThreshold;
varying vec2 vUv;

// Sample a full-resolution pixel with exact per-tap depth-based backdrop masking so
// half-res downsampling NEVER bleeds HDR white/cream sky onto building silhouette pixels!
vec3 bloomSampleMaskedTap( vec2 uv ) {
  vec2 clampedUv = clamp( uv, vec2( 0.0 ), vec2( 1.0 ) );
  vec3 tap = texture2D( tDiffuse, clampedUv ).rgb;
  if ( uHasDepth > 0.5 && uHasLightBackdrop > 0.5 ) {
    float d = texture2D( tDepth, clampedUv ).r;
    if ( d >= 0.9999 ) {
      vec3 excess = max( tap - uBackdropColor, vec3( 0.0 ) );
      float excessMax = max( excess.r, max( excess.g, excess.b ) );
      if ( excessMax < 0.06 ) {
        return vec3( 0.0 );
      }
      return excess;
    }
  }
  return tap;
}

void main() {
  vec2 halfOff = uFullTexelSize * 0.5;
  vec3 col = 0.25 * (
    bloomSampleMaskedTap( vUv + vec2( -halfOff.x, -halfOff.y ) ) +
    bloomSampleMaskedTap( vUv + vec2(  halfOff.x, -halfOff.y ) ) +
    bloomSampleMaskedTap( vUv + vec2( -halfOff.x,  halfOff.y ) ) +
    bloomSampleMaskedTap( vUv + vec2(  halfOff.x,  halfOff.y ) )
  );

  float lum = max( max( col.r, max( col.g, col.b ) ), dot( col, vec3( 0.2126, 0.7152, 0.0722 ) ) );
  float knee = max( uThreshold * 0.28, 0.08 );
  float soft = clamp( lum - uThreshold + knee, 0.0, 2.0 * knee );
  soft = ( soft * soft ) / max( 4.0 * knee, 1e-4 );
  float contrib = max( soft, lum - uThreshold ) / max( lum, 1e-4 );
  vec3 extracted = col * clamp( contrib, 0.0, 4.0 );
  gl_FragColor = vec4( max( extracted, vec3( 0.0 ) ), 1.0 );
}
`;

// Dual Kawase Downsample (5-tap pyramid filter, fast & artifact-free)
const KAWASE_DOWN_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uHalfPixel;
uniform float uOffset;
varying vec2 vUv;

void main() {
  vec2 off = uHalfPixel * uOffset;
  vec3 sum = texture2D( tDiffuse, vUv ).rgb * 4.0;
  sum += texture2D( tDiffuse, vUv - off ).rgb;
  sum += texture2D( tDiffuse, vUv + off ).rgb;
  sum += texture2D( tDiffuse, vUv + vec2( off.x, -off.y ) ).rgb;
  sum += texture2D( tDiffuse, vUv + vec2( -off.x, off.y ) ).rgb;
  gl_FragColor = vec4( sum * 0.125, 1.0 );
}
`;

// Dual Kawase Upsample (8-tap tent filter for wide silky studio bloom)
const KAWASE_UP_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uHalfPixel;
uniform float uOffset;
varying vec2 vUv;

void main() {
  vec2 off = uHalfPixel * uOffset;
  vec3 sum = vec3( 0.0 );
  sum += texture2D( tDiffuse, vUv + vec2( -off.x * 2.0, 0.0 ) ).rgb;
  sum += texture2D( tDiffuse, vUv + vec2( -off.x, off.y ) ).rgb * 2.0;
  sum += texture2D( tDiffuse, vUv + vec2( 0.0, off.y * 2.0 ) ).rgb;
  sum += texture2D( tDiffuse, vUv + vec2( off.x, off.y ) ).rgb * 2.0;
  sum += texture2D( tDiffuse, vUv + vec2( off.x * 2.0, 0.0 ) ).rgb;
  sum += texture2D( tDiffuse, vUv + vec2( off.x, -off.y ) ).rgb * 2.0;
  sum += texture2D( tDiffuse, vUv + vec2( 0.0, -off.y * 2.0 ) ).rgb;
  sum += texture2D( tDiffuse, vUv + vec2( -off.x, -off.y ) ).rgb * 2.0;
  gl_FragColor = vec4( sum / 12.0, 1.0 );
}
`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tBase;
uniform sampler2D tBloom;
uniform float uStrength;
uniform float uBloomOnly;
varying vec2 vUv;

void main() {
  vec4 base = texture2D( tBase, vUv );
  vec3 bloom = texture2D( tBloom, vUv ).rgb * uStrength;
  if ( uBloomOnly > 0.5 ) {
    gl_FragColor = vec4( max( bloom, vec3( 0.0 ) ), 1.0 );
    return;
  }
  gl_FragColor = vec4( base.rgb + max( bloom, vec3( 0.0 ) ), base.a );
}
`;

function createBloomTarget(width: number, height: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    type: THREE.HalfFloatType,
    depthBuffer: false,
    stencilBuffer: false,
  });
}

/**
 * Custom fast HDR Selective Bloom Pass using half-resolution luminance threshold
 * extraction + 3-step Dual Kawase Blur pyramid + additive composite.
 * Automatically bypasses with zero GPU cost when disabled or in `aoDebugMode`,
 * and supports `bloomOnly` mode for alpha-safe transparent PNG export compositing.
 */
export class SelectiveBloomPass extends Pass {
  public bloomOnly: boolean = false;

  public readonly thresholdUniforms: {
    tDiffuse: { value: THREE.Texture | null };
    tDepth: { value: THREE.Texture | null };
    uHasDepth: { value: number };
    uFullTexelSize: { value: THREE.Vector2 };
    uBackdropColor: { value: THREE.Color };
    uHasLightBackdrop: { value: number };
    uThreshold: { value: number };
  };
  public readonly downUniforms: {
    tDiffuse: { value: THREE.Texture | null };
    uHalfPixel: { value: THREE.Vector2 };
    uOffset: { value: number };
  };
  public readonly upUniforms: {
    tDiffuse: { value: THREE.Texture | null };
    uHalfPixel: { value: THREE.Vector2 };
    uOffset: { value: number };
  };
  public readonly compositeUniforms: {
    tBase: { value: THREE.Texture | null };
    tBloom: { value: THREE.Texture | null };
    uStrength: { value: number };
    uBloomOnly: { value: number };
  };

  public readonly thresholdShader: string = THRESHOLD_FRAG;
  public readonly compositeShader: string = COMPOSITE_FRAG;

  private readonly thresholdMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;

  private readonly thresholdQuad: FullScreenQuad;
  private readonly downQuad: FullScreenQuad;
  private readonly upQuad: FullScreenQuad;
  private readonly compositeQuad: FullScreenQuad;

  private readonly rtHalf: THREE.WebGLRenderTarget;
  private readonly rtQuarter: THREE.WebGLRenderTarget;
  private readonly rtEighth: THREE.WebGLRenderTarget;
  private readonly rtUpQuarter: THREE.WebGLRenderTarget;
  private readonly rtUpHalf: THREE.WebGLRenderTarget;

  private radius: number = 1.0;
  private readonly getDepthTexture?: () => THREE.Texture | null;

  constructor(
    width: number,
    height: number,
    getDepthTexture?: () => THREE.Texture | null,
  ) {
    super();
    this.getDepthTexture = getDepthTexture;

    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));

    const halfW = Math.max(1, Math.floor(w / 2));
    const halfH = Math.max(1, Math.floor(h / 2));
    const quarterW = Math.max(1, Math.floor(halfW / 2));
    const quarterH = Math.max(1, Math.floor(halfH / 2));
    const eighthW = Math.max(1, Math.floor(quarterW / 2));
    const eighthH = Math.max(1, Math.floor(quarterH / 2));

    this.rtHalf = createBloomTarget(halfW, halfH);
    this.rtQuarter = createBloomTarget(quarterW, quarterH);
    this.rtEighth = createBloomTarget(eighthW, eighthH);
    this.rtUpQuarter = createBloomTarget(quarterW, quarterH);
    this.rtUpHalf = createBloomTarget(halfW, halfH);

    this.thresholdUniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uHasDepth: { value: 0 },
      uFullTexelSize: { value: new THREE.Vector2(1 / w, 1 / h) },
      uBackdropColor: { value: new THREE.Color(0, 0, 0) },
      uHasLightBackdrop: { value: 0 },
      uThreshold: { value: 0.92 },
    };
    this.downUniforms = {
      tDiffuse: { value: null },
      uHalfPixel: { value: new THREE.Vector2(0.5 / halfW, 0.5 / halfH) },
      uOffset: { value: 1.0 },
    };
    this.upUniforms = {
      tDiffuse: { value: null },
      uHalfPixel: { value: new THREE.Vector2(0.5 / quarterW, 0.5 / quarterH) },
      uOffset: { value: 1.0 },
    };
    this.compositeUniforms = {
      tBase: { value: null },
      tBloom: { value: null },
      uStrength: { value: 0.45 },
      uBloomOnly: { value: 0 },
    };

    this.thresholdMat = new THREE.ShaderMaterial({
      uniforms: this.thresholdUniforms,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: THRESHOLD_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.downMat = new THREE.ShaderMaterial({
      uniforms: this.downUniforms,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: KAWASE_DOWN_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.upMat = new THREE.ShaderMaterial({
      uniforms: this.upUniforms,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: KAWASE_UP_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: this.compositeUniforms,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.thresholdQuad = new FullScreenQuad(this.thresholdMat);
    this.downQuad = new FullScreenQuad(this.downMat);
    this.upQuad = new FullScreenQuad(this.upMat);
    this.compositeQuad = new FullScreenQuad(this.compositeMat);

    this.enabled = true;
  }

  public setParams(
    bloomEnabled: boolean,
    strength: number,
    threshold: number,
    radius: number,
    aoDebugMode: boolean = false,
    isExport: boolean = false,
  ): void {
    const safeStrength = Number.isFinite(strength) ? Math.max(0, Math.min(2, strength)) : 0;
    const safeThreshold = Number.isFinite(threshold)
      ? Math.max(0.3, Math.min(2.5, threshold))
      : 0.92;
    const safeRadius = Number.isFinite(radius) ? Math.max(0.2, Math.min(2.5, radius)) : 1.0;

    this.compositeUniforms.uStrength.value = safeStrength;
    this.thresholdUniforms.uThreshold.value = safeThreshold;
    this.radius = safeRadius;
    this.enabled = resolveSelectiveBloomEnabled(
      bloomEnabled,
      safeStrength,
      aoDebugMode,
      isExport,
    );
  }

  /**
   * Passes the current studio backdrop color (e.g. HDR white/cream) so empty sky
   * pixels don't trigger false bloom while additive VFX over sky still blooms cleanly.
   * Pass `null` for black/dark/alpha-export backgrounds.
   */
  public setBackdropColor(color: THREE.Color | null): void {
    if (color && Math.max(color.r, color.g, color.b) > 0.25) {
      this.thresholdUniforms.uBackdropColor.value.copy(color);
      this.thresholdUniforms.uHasLightBackdrop.value = 1.0;
    } else {
      this.thresholdUniforms.uBackdropColor.value.setRGB(0, 0, 0);
      this.thresholdUniforms.uHasLightBackdrop.value = 0.0;
    }
  }

  public getBackdropColor(): THREE.Color | null {
    return this.thresholdUniforms.uHasLightBackdrop.value > 0.5
      ? this.thresholdUniforms.uBackdropColor.value.clone()
      : null;
  }

  public getBloomTexture(): THREE.Texture {
    return this.rtUpHalf.texture;
  }

  public override setSize(width: number, height: number): void {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));

    this.thresholdUniforms.uFullTexelSize.value.set(1 / w, 1 / h);

    const halfW = Math.max(1, Math.floor(w / 2));
    const halfH = Math.max(1, Math.floor(h / 2));
    const quarterW = Math.max(1, Math.floor(halfW / 2));
    const quarterH = Math.max(1, Math.floor(halfH / 2));
    const eighthW = Math.max(1, Math.floor(quarterW / 2));
    const eighthH = Math.max(1, Math.floor(quarterH / 2));

    this.rtHalf.setSize(halfW, halfH);
    this.rtQuarter.setSize(quarterW, quarterH);
    this.rtEighth.setSize(eighthW, eighthH);
    this.rtUpQuarter.setSize(quarterW, quarterH);
    this.rtUpHalf.setSize(halfW, halfH);
  }

  /**
   * Runs the half-res threshold extract + 3-step Dual Kawase downsample/upsample pyramid
   * into `this.rtUpHalf` and returns its bloom texture.
   */
  public renderBloomPyramid(
    renderer: THREE.WebGLRenderer,
    readBuffer: THREE.WebGLRenderTarget,
  ): THREE.Texture {
    const depthTex = this.getDepthTexture?.() ?? null;
    this.thresholdUniforms.tDiffuse.value = readBuffer.texture;
    this.thresholdUniforms.tDepth.value = depthTex;
    this.thresholdUniforms.uHasDepth.value = depthTex ? 1.0 : 0.0;
    this.thresholdUniforms.uFullTexelSize.value.set(
      1 / Math.max(1, readBuffer.width),
      1 / Math.max(1, readBuffer.height),
    );

    // 1. Half-resolution threshold extraction
    renderer.setRenderTarget(this.rtHalf);
    this.thresholdQuad.render(renderer);

    // Resolution-normalized blur spread so viewport and 512/1024/2048 exports have identical halo radius
    const refScale = Math.max(
      0.5,
      Math.min(2.5, Math.min(readBuffer.width, readBuffer.height) / 1024),
    );
    const spread = Math.max(0.25, this.radius * refScale);

    // 2. Dual Kawase Downsample: Half -> Quarter -> Eighth
    this.downUniforms.tDiffuse.value = this.rtHalf.texture;
    this.downUniforms.uHalfPixel.value.set(
      0.5 / Math.max(1, this.rtHalf.width),
      0.5 / Math.max(1, this.rtHalf.height),
    );
    this.downUniforms.uOffset.value = spread;
    renderer.setRenderTarget(this.rtQuarter);
    this.downQuad.render(renderer);

    this.downUniforms.tDiffuse.value = this.rtQuarter.texture;
    this.downUniforms.uHalfPixel.value.set(
      0.5 / Math.max(1, this.rtQuarter.width),
      0.5 / Math.max(1, this.rtQuarter.height),
    );
    this.downUniforms.uOffset.value = spread * 1.15;
    renderer.setRenderTarget(this.rtEighth);
    this.downQuad.render(renderer);

    // 3. Dual Kawase Upsample: Eighth -> Quarter -> Half
    this.upUniforms.tDiffuse.value = this.rtEighth.texture;
    this.upUniforms.uHalfPixel.value.set(
      0.5 / Math.max(1, this.rtEighth.width),
      0.5 / Math.max(1, this.rtEighth.height),
    );
    this.upUniforms.uOffset.value = spread * 1.15;
    renderer.setRenderTarget(this.rtUpQuarter);
    this.upQuad.render(renderer);

    this.upUniforms.tDiffuse.value = this.rtUpQuarter.texture;
    this.upUniforms.uHalfPixel.value.set(
      0.5 / Math.max(1, this.rtUpQuarter.width),
      0.5 / Math.max(1, this.rtUpQuarter.height),
    );
    this.upUniforms.uOffset.value = spread;
    renderer.setRenderTarget(this.rtUpHalf);
    this.upQuad.render(renderer);

    return this.rtUpHalf.texture;
  }

  /**
   * Renders ONLY the bloom RGB (no base image) into `writeBuffer` (or screen when null)
   * for alpha-safe transparent PNG export compositing.
   */
  public renderBloomOnly(
    renderer: THREE.WebGLRenderer,
    readBuffer: THREE.WebGLRenderTarget,
    writeBuffer: THREE.WebGLRenderTarget | null = null,
  ): void {
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    const bloomTex = this.renderBloomPyramid(renderer, readBuffer);

    this.compositeUniforms.tBase.value = readBuffer.texture;
    this.compositeUniforms.tBloom.value = bloomTex;
    this.compositeUniforms.uBloomOnly.value = 1.0;

    renderer.setRenderTarget(writeBuffer);
    renderer.clear();
    this.compositeQuad.render(renderer);
    renderer.autoClear = prevAutoClear;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    const bloomTex = this.renderBloomPyramid(renderer, readBuffer);

    this.compositeUniforms.tBase.value = readBuffer.texture;
    this.compositeUniforms.tBloom.value = bloomTex;
    this.compositeUniforms.uBloomOnly.value = this.bloomOnly ? 1.0 : 0.0;

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
    }
    this.compositeQuad.render(renderer);
    renderer.autoClear = prevAutoClear;
  }

  public override dispose(): void {
    this.rtHalf.dispose();
    this.rtQuarter.dispose();
    this.rtEighth.dispose();
    this.rtUpQuarter.dispose();
    this.rtUpHalf.dispose();
    this.thresholdMat.dispose();
    this.downMat.dispose();
    this.upMat.dispose();
    this.compositeMat.dispose();
    this.thresholdQuad.dispose();
    this.downQuad.dispose();
    this.upQuad.dispose();
    this.compositeQuad.dispose();
  }
}
