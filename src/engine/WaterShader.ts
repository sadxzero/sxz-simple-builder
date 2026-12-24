import * as THREE from 'three';

export interface StylizedWaterShaderOptions {
  shallowColor: string;
  deepColor: string;
  foamColor: string;
  opacity: number;
  foamWidth: number;
  waveScale: number;
  waveSpeed: number;
  causticsStrength: number;
  sparkleStrength: number;
  isWaterfall: boolean;
}

const WATER_VERTEX_SHADER = /* glsl */ `
  attribute float aEdgeMask;

  uniform float uTime;
  uniform float uWaveScale;
  uniform float uWaveSpeed;
  uniform float uIsWaterfall;

  varying vec2 vUv;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vEdgeMask;

  void main() {
    vUv = uv;
    vEdgeMask = aEdgeMask;

    vec3 pos = position;
    float t = uTime * uWaveSpeed;

    if (uIsWaterfall > 0.5) {
      // Gentle cascading ripple along waterfall flow direction
      float flowWave = sin(uv.y * 14.0 - t * 5.2 + uv.x * 5.0) * 0.014;
      float crossWave = cos(uv.x * 10.0 + t * 3.1) * 0.008;
      pos += normal * (flowWave + crossWave) * (1.0 - 0.5 * aEdgeMask);
    } else {
      // Soft pillowy surface bobbing, damped gently near the shoreline
      float w1 = sin(pos.x * uWaveScale * 2.2 + t * 2.4) * cos(pos.z * uWaveScale * 1.9 - t * 1.8);
      float w2 = sin((pos.x - pos.z) * uWaveScale * 3.1 + t * 3.0);
      float amp = (w1 * 0.016 + w2 * 0.009) * (1.0 - 0.65 * aEdgeMask);
      pos.y += amp;
    }

    vLocalPos = pos;
    vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);

    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uShallowColor;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;
  uniform float uOpacity;
  uniform float uFoamWidth;
  uniform float uWaveScale;
  uniform float uWaveSpeed;
  uniform float uCausticsStrength;
  uniform float uSparkleStrength;
  uniform float uIsWaterfall;
  uniform vec3 uSunDir;

  varying vec2 vUv;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vEdgeMask;

  vec2 hash22(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453123);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  // Smooth value noise for cute cartoon shoreline waviness
  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // Fast 2x2 cellular Voronoi distance for crisp stylized water caustics
  float voronoiCaustics(vec2 p, float t) {
    vec2 n = floor(p);
    vec2 f = fract(p);
    float md = 8.0;
    float md2 = 8.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 o = hash22(n + g);
        o = 0.5 + 0.42 * sin(t + 6.2831 * o);
        vec2 r = g + o - f;
        float d = dot(r, r);
        if (d < md) {
          md2 = md;
          md = d;
        } else if (d < md2) {
          md2 = d;
        }
      }
    }
    float edge = sqrt(md2) - sqrt(md);
    // Crisp bright web lines where Voronoi cells meet
    return 1.0 - smoothstep(0.02, 0.20, edge);
  }

  // Cute drifting 4-point star sparkles
  float sparkleField(vec2 p, float t) {
    vec2 cell = floor(p);
    vec2 f = fract(p) - 0.5;
    vec2 rnd = hash22(cell);
    vec2 offset = (rnd - 0.5) * 0.46;
    vec2 d = f - offset;
    float phase = sin(t * 2.6 + rnd.x * 6.2831 + rnd.y * 9.0);
    float twinkle = smoothstep(0.58, 0.98, phase);
    float crossStar = max(
      exp(-abs(d.x) * 34.0) * exp(-abs(d.y) * 9.0),
      exp(-abs(d.y) * 34.0) * exp(-abs(d.x) * 9.0)
    );
    float core = exp(-dot(d, d) * 140.0);
    return twinkle * clamp(crossStar * 0.75 + core, 0.0, 1.0);
  }

  void main() {
    float t = uTime * uWaveSpeed;
    vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float foam = 0.0;
    float caustics = 0.0;
    float depthFactor = 0.0;

    if (uIsWaterfall > 0.5) {
      // Flowing UV coordinates for waterfall cascade
      vec2 flowUv = vec2(vUv.x * 3.4 * uWaveScale, vUv.y * 4.5 - t * 2.1);
      float streak1 = valueNoise(vec2(vUv.x * 11.0, vUv.y * 3.6 - t * 3.2));
      float streak2 = valueNoise(vec2(vUv.x * 20.0 + 3.1, vUv.y * 5.2 - t * 4.1));
      float streaks = smoothstep(0.54, 0.86, streak1 * 0.65 + streak2 * 0.45);

      caustics = voronoiCaustics(flowUv * 1.15, t * 1.8) * 0.65;
      depthFactor = clamp(0.22 + 0.55 * (1.0 - vUv.y) + streaks * 0.25, 0.0, 1.0);

      // Crest foam (top) + splash foam (bottom) + rushing vertical foam ribbons
      float topCrest = smoothstep(0.76, 0.98, vUv.y + (streak1 - 0.5) * 0.14);
      float baseSplash = smoothstep(0.26, 0.0, vUv.y + (streak2 - 0.5) * 0.12);
      float sideEdges = smoothstep(1.0 - max(0.08, uFoamWidth * 0.7), 1.0, vEdgeMask + (streak1 - 0.5) * 0.12);
      foam = clamp(max(max(topCrest, baseSplash), max(sideEdges * 0.75, streaks * 0.62)), 0.0, 1.0);
    } else {
      // Pond / pool horizontal stylized water (anchored in local space so buildingRotationY rotates caustics cleanly)
      vec2 p = vLocalPos.xz * uWaveScale;
      float c1 = voronoiCaustics(p * 1.35 + vec2(t * 0.22, -t * 0.16), t * 1.1);
      float c2 = voronoiCaustics(p * 2.15 - vec2(t * 0.18, t * 0.24) + 3.7, t * 0.95);
      caustics = clamp(c1 * 0.68 + c2 * 0.45, 0.0, 1.0);

      // Soft stylized wave-height band tint
      float waveBand = valueNoise(p * 1.2 + vec2(t * 0.3, t * 0.22));
      depthFactor = clamp(vEdgeMask * 0.88 + waveBand * 0.20, 0.0, 1.0);

      // Bubbly scalloped shore foam ring
      float shoreNoise = valueNoise(p * 3.1 + vec2(t * 0.45, -t * 0.35));
      float innerBubble = valueNoise(p * 6.5 - vec2(t * 0.35, t * 0.5));
      float foamThreshold = 1.0 - uFoamWidth;
      float outerRing = smoothstep(foamThreshold - 0.06, foamThreshold + 0.05, vEdgeMask + (shoreNoise - 0.48) * 0.16);
      float secondRipple = smoothstep(
        foamThreshold - uFoamWidth * 0.72,
        foamThreshold - uFoamWidth * 0.52,
        vEdgeMask + sin(t * 2.2 - vEdgeMask * 12.0) * 0.045 + (innerBubble - 0.5) * 0.1
      ) * (1.0 - smoothstep(foamThreshold - uFoamWidth * 0.45, foamThreshold - uFoamWidth * 0.22, vEdgeMask));
      foam = clamp(max(outerRing, secondRipple * 0.62), 0.0, 1.0);
    }

    // Juicy stylized water base gradient
    vec3 waterCol = mix(uDeepColor, uShallowColor, smoothstep(0.08, 0.92, depthFactor));

    // Bright cartoon caustic highlights
    vec3 causticTint = mix(uShallowColor, uFoamColor, 0.68);
    waterCol = mix(waterCol, causticTint, caustics * uCausticsStrength * 0.55);

    // Subtle soft Fresnel sky bounce
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);
    waterCol = mix(waterCol, mix(uShallowColor, uFoamColor, 0.5), fresnel * 0.24);

    // Crisp sun directional specular highlight (toon-softened)
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float spec = smoothstep(0.92, 0.985, ndh + caustics * 0.04) * 0.52;
    waterCol += uFoamColor * spec;

    // Drifting cute star sparkles
    vec2 spCoord = uIsWaterfall > 0.5
      ? vec2(vUv.x * 6.0, vUv.y * 8.0 - t * 2.4)
      : vLocalPos.xz * (uWaveScale * 2.4) + vec2(t * 0.14, -t * 0.1);
    float sparkles = sparkleField(spCoord, t) * uSparkleStrength;
    waterCol = mix(waterCol, uFoamColor, clamp(sparkles * 0.85, 0.0, 0.9));

    // Stylized bubbly foam on top
    waterCol = mix(waterCol, uFoamColor, foam * 0.94);

    // Slightly brighter opacity on foam & shallow edge so transparent PNG exports stay crisp
    float alpha = clamp(mix(uOpacity, 0.97, foam * 0.85 + sparkles * 0.45), 0.15, 0.99);

    gl_FragColor = vec4(waterCol, alpha);
  }
`;

/**
 * Creates a fast, single-draw-call stylized water `ShaderMaterial` tailored
 * for casual mobile game dioramas (dual-layer cellular caustics, shallow-deep
 * aqua gradient, bubbly cartoon shoreline/waterfall foam, and animated sparkles).
 */
export function createStylizedWaterMaterial(options: StylizedWaterShaderOptions): {
  material: THREE.ShaderMaterial;
  updateTime: (timeSec: number) => void;
} {
  const uniforms = {
    uTime: { value: 0 },
    uShallowColor: { value: new THREE.Color(options.shallowColor) },
    uDeepColor: { value: new THREE.Color(options.deepColor) },
    uFoamColor: { value: new THREE.Color(options.foamColor) },
    uOpacity: { value: Math.max(0.15, Math.min(1, options.opacity)) },
    uFoamWidth: { value: Math.max(0, Math.min(0.5, options.foamWidth)) },
    uWaveScale: { value: Math.max(0.3, Math.min(6, options.waveScale)) },
    uWaveSpeed: { value: Math.max(0, Math.min(4, options.waveSpeed)) },
    uCausticsStrength: { value: Math.max(0, Math.min(1.5, options.causticsStrength)) },
    uSparkleStrength: { value: Math.max(0, Math.min(1.5, options.sparkleStrength)) },
    uIsWaterfall: { value: options.isWaterfall ? 1.0 : 0.0 },
    uSunDir: { value: new THREE.Vector3(-0.55, 0.72, 0.42).normalize() },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  material.userData.disposeWithObject = true;

  const updateTime = (timeSec: number) => {
    uniforms.uTime.value = timeSec;
  };

  return { material, updateTime };
}
