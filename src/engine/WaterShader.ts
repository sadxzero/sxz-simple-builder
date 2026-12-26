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
      // Gentle cascading ripple along waterfall flow direction (vUv.y = 1 top -> 0 bottom)
      float flowWave = sin(uv.y * 14.0 + t * 5.2 + uv.x * 5.0) * 0.014;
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

  // Cellular Voronoi returning vec3(f1Dist, edgeDist, cellId) for stepped painterly water islands + bright caustic webs
  vec3 voronoiCellPatch(vec2 p, float t) {
    vec2 n = floor(p);
    vec2 f = fract(p);
    float md = 8.0;
    float md2 = 8.0;
    float bestId = 0.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 o = hash22(n + g);
        vec2 animO = 0.5 + 0.42 * sin(t + 6.2831 * o);
        vec2 r = g + animO - f;
        float d = dot(r, r);
        if (d < md) {
          md2 = md;
          md = d;
          bestId = o.x;
        } else if (d < md2) {
          md2 = d;
        }
      }
    }
    float f1 = sqrt(max(md, 1e-6));
    float edge = sqrt(max(md2, 1e-6)) - f1;
    return vec3(f1, edge, bestId);
  }

  // Cute drifting 4-point star sparkles
  float sparkleField(vec2 p, float t) {
    vec2 cell = floor(p);
    vec2 f = fract(p) - 0.5;
    vec2 rnd = hash22(cell);
    vec2 offset = (rnd - 0.5) * 0.46;
    vec2 d = f - offset;
    float phase = sin(t * 2.6 + rnd.x * 6.2831 + rnd.y * 9.0);
    float twinkle = smoothstep(0.56, 0.96, phase);
    float crossStar = max(
      exp(-abs(d.x) * 34.0) * exp(-abs(d.y) * 9.0),
      exp(-abs(d.y) * 34.0) * exp(-abs(d.x) * 9.0)
    );
    float core = exp(-dot(d, d) * 140.0);
    return twinkle * clamp(crossStar * 0.85 + core, 0.0, 1.0);
  }

  void main() {
    float t = uTime * uWaveSpeed;
    vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float foam = 0.0;
    float caustics = 0.0;
    float causticHalo = 0.0;
    float depthFactor = 0.0;
    float patchStep = 0.5;

    if (uIsWaterfall > 0.5) {
      // Flowing UV coordinates for stepped painterly waterfall ribbons (top-to-bottom: vUv.y = 1 -> 0)
      vec2 flowUv = vec2(vUv.x * 3.4 * uWaveScale, vUv.y * 4.5 + t * 2.1);
      float streak1 = valueNoise(vec2(vUv.x * 11.0, vUv.y * 3.6 + t * 3.2));
      float streak2 = valueNoise(vec2(vUv.x * 20.0 + 3.1, vUv.y * 5.2 + t * 4.1));
      float rawStreaks = streak1 * 0.65 + streak2 * 0.45;
      float streaks = smoothstep(0.50, 0.58, rawStreaks) * 0.72 + smoothstep(0.74, 0.80, rawStreaks) * 0.28;

      vec3 wfCell = voronoiCellPatch(flowUv * 1.15, t * 1.8);
      caustics = (1.0 - smoothstep(0.02, 0.14, wfCell.y)) * 0.78;
      causticHalo = (1.0 - smoothstep(0.06, 0.34, wfCell.y)) * 0.42;
      patchStep = floor(clamp(wfCell.z * 3.0, 0.0, 2.99)) / 3.0;
      depthFactor = clamp(0.24 + 0.52 * (1.0 - vUv.y) + streaks * 0.26, 0.0, 1.0);

      // Crest foam (top) + splash foam (bottom) + rushing vertical cel-foam ribbons
      float topCrest = smoothstep(0.76, 0.94, vUv.y + (streak1 - 0.5) * 0.14);
      float baseSplash = smoothstep(0.25, 0.02, vUv.y + (streak2 - 0.5) * 0.12);
      float sideEdges = smoothstep(1.0 - max(0.08, uFoamWidth * 0.7), 0.98, vEdgeMask + (streak1 - 0.5) * 0.12);
      foam = clamp(max(max(topCrest, baseSplash), max(sideEdges * 0.78, streaks * 0.66)), 0.0, 1.0);
    } else {
      // Pond / pool horizontal painterly water (anchored in local space for buildingRotationY invariance)
      vec2 p = vLocalPos.xz * uWaveScale;
      vec2 warp = vec2(
        valueNoise(p * 1.6 + vec2(t * 0.22, -t * 0.18)) - 0.5,
        valueNoise(p * 1.6 + vec2(-t * 0.16, t * 0.24) + 5.1) - 0.5
      ) * 0.34;

      vec3 v1 = voronoiCellPatch((p + warp) * 1.35 + vec2(t * 0.20, -t * 0.14), t * 1.05);
      vec3 v2 = voronoiCellPatch((p - warp * 0.6) * 2.25 - vec2(t * 0.16, t * 0.22) + 3.7, t * 0.9);

      // Stepped painterly cellular water patches (3 crisp watercolor pools like stylized pond art!)
      float rawPatch = clamp(v1.x * 0.65 + v2.x * 0.35, 0.0, 1.0);
      float tierA = smoothstep(0.32, 0.37, rawPatch);
      float tierB = smoothstep(0.58, 0.63, rawPatch);
      patchStep = tierA * 0.55 + tierB * 0.45;

      // Crisp bright electric caustic veins + soft glowing cyan halo around intersections
      float line1 = 1.0 - smoothstep(0.015, 0.095, v1.y);
      float line2 = 1.0 - smoothstep(0.018, 0.12, v2.y);
      caustics = clamp(line1 * 0.85 + line2 * 0.52, 0.0, 1.0);
      causticHalo = clamp((1.0 - smoothstep(0.04, 0.28, v1.y)) * 0.65 + (1.0 - smoothstep(0.05, 0.30, v2.y)) * 0.35, 0.0, 1.0);

      depthFactor = clamp(vEdgeMask * 0.56 + patchStep * 0.44, 0.0, 1.0);

      // Crisp concentric stylized shoreline & ripple rings (hand-drawn contour feel!)
      float shoreNoise = valueNoise(p * 3.2 + vec2(t * 0.42, -t * 0.32));
      float foamThreshold = 1.0 - uFoamWidth;
      float outerRing = smoothstep(
        foamThreshold - 0.03,
        foamThreshold + 0.025,
        vEdgeMask + (shoreNoise - 0.48) * 0.15
      );

      // Animated crisp double concentric ripple bands echoing inward from shore
      float ripplePhase = (1.0 - vEdgeMask) * 14.0 - t * 2.4 + (shoreNoise - 0.5) * 1.6;
      float rippleWave = abs(fract(ripplePhase * 0.18) - 0.5);
      float ringBand = (1.0 - smoothstep(0.04, 0.09, rippleWave)) * smoothstep(0.32, 0.86, vEdgeMask) * (1.0 - smoothstep(foamThreshold - 0.02, foamThreshold + 0.04, vEdgeMask));
      float concentricRipples = ringBand * 0.84;

      foam = clamp(max(outerRing, concentricRipples), 0.0, 1.0);
    }

    // Painterly 3-step deep -> mid -> shallow aqua palette (crisp cel-watercolor islands!)
    vec3 deepPool = uDeepColor * 0.82;
    vec3 midAqua = mix(uDeepColor, uShallowColor, 0.48);
    vec3 waterCol = mix(deepPool, midAqua, smoothstep(0.24, 0.36, patchStep));
    waterCol = mix(waterCol, uShallowColor, smoothstep(0.56, 0.82, depthFactor));

    // Luminous cyan caustic glow halo + crisp bright electric caustic veins
    vec3 haloColor = mix(uShallowColor, uFoamColor, 0.48);
    vec3 veinColor = mix(uShallowColor, uFoamColor, 0.88);
    waterCol = mix(waterCol, haloColor, causticHalo * uCausticsStrength * 0.36);
    waterCol = mix(waterCol, veinColor, caustics * uCausticsStrength * 0.72);

    // Guarded Fresnel sky sheen (NaN-safe pow base >= 1e-4)
    float fresnelBase = max(1.0 - max(dot(N, V), 0.0), 1e-4);
    float fresnel = pow(fresnelBase, 2.4);
    waterCol = mix(waterCol, mix(uShallowColor, uFoamColor, 0.58), fresnel * 0.26);

    // Crisp cel-stepped sun specular highlight
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float spec = smoothstep(0.91, 0.96, ndh + caustics * 0.06) * 0.58;
    waterCol += uFoamColor * spec;

    // Drifting cute 4-point star sparkles
    vec2 spCoord = uIsWaterfall > 0.5
      ? vec2(vUv.x * 6.0, vUv.y * 8.0 + t * 2.4)
      : vLocalPos.xz * (uWaveScale * 2.4) + vec2(t * 0.14, -t * 0.1);
    float sparkles = sparkleField(spCoord, t) * uSparkleStrength;
    waterCol = mix(waterCol, uFoamColor, clamp(sparkles * 0.90, 0.0, 0.95));

    // Crisp painterly foam & concentric ripples on top
    waterCol = mix(waterCol, uFoamColor, foam * 0.95);

    // Crisp opacity on foam, caustics & sparkles so transparent PNG exports stay clean
    float alpha = clamp(mix(uOpacity, 0.98, foam * 0.88 + caustics * 0.25 + sparkles * 0.45), 0.15, 0.99);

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
