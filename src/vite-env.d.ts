/// <reference types="vite/client" />

declare const __PORTABLE_BUILD__: boolean | undefined;

declare module 'n8ao' {
  import type * as THREE from 'three';
  import type { Pass as ThreePass } from 'three/examples/jsm/postprocessing/Pass.js';
  import type { Pass as PostprocessingPass } from 'postprocessing';

  export const DepthType: {
    readonly Default: 1;
    readonly Log: 2;
    readonly Reverse: 3;
  };

  export interface N8AOConfiguration {
    aoSamples: number;
    aoRadius: number;
    aoTones: number;
    denoiseSamples: number;
    denoiseRadius: number;
    distanceFalloff: number;
    intensity: number;
    denoiseIterations: number;
    renderMode: 0 | 1 | 2 | 3 | 4;
    biasOffset: number;
    biasMultiplier: number;
    color: THREE.Color;
    gammaCorrection: boolean;
    depthBufferType: 1 | 2 | 3;
    screenSpaceRadius: boolean;
    halfRes: boolean;
    depthAwareUpsampling: boolean;
    autoRenderBeauty: boolean;
    colorMultiply: boolean;
    transparencyAware: boolean;
    stencil: boolean;
    accumulate: boolean;
    neuralDenoise: boolean;
    depthMips: boolean;
  }

  export type N8AOQualityMode =
    | 'Performance'
    | 'Low'
    | 'Medium'
    | 'High'
    | 'Ultra'
    | 'Neural-Performance'
    | 'Neural-Low'
    | 'Neural-Medium'
    | 'Neural-High';

  export type N8AODisplayMode = 'Combined' | 'AO' | 'No AO' | 'Split' | 'Split AO';

  export class N8AOPass extends ThreePass {
    scene: THREE.Scene;
    camera: THREE.Camera;
    width: number;
    height: number;
    configuration: N8AOConfiguration;
    constructor(scene: THREE.Scene, camera: THREE.Camera, width?: number, height?: number);
    setQualityMode(mode: N8AOQualityMode): void;
    setDisplayMode(mode: N8AODisplayMode): void;
    enableDebugMode(): void;
    disableDebugMode(): void;
    setSize(width: number, height: number): void;
    dispose(): void;
  }

  export class N8AOPostPass extends PostprocessingPass {
    scene: THREE.Scene;
    camera: THREE.Camera;
    width: number;
    height: number;
    configuration: N8AOConfiguration;
    constructor(scene: THREE.Scene, camera: THREE.Camera, width?: number, height?: number);
    setQualityMode(mode: N8AOQualityMode): void;
    setDisplayMode(mode: N8AODisplayMode): void;
    enableDebugMode(): void;
    disableDebugMode(): void;
    setSize(width: number, height: number): void;
    dispose(): void;
  }
}
