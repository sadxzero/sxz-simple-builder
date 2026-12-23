import * as THREE from 'three';
import type { EnergyVfxParams } from '../../types/blueprint';
import type { BuildableElement, GeometryBuildContext } from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface BoltSegment {
  points: THREE.Vector3[];
  thickness: number;
}

/**
 * Recursive midpoint displacement generating crisp, organic, hand-painted-looking
 * lightning polylines with optional secondary branches.
 */
function subdivideBolt(
  start: THREE.Vector3,
  end: THREE.Vector3,
  jitter: number,
  generations: number,
  rng: () => number,
): THREE.Vector3[] {
  let pts = [start.clone(), end.clone()];
  let amp = jitter;

  for (let g = 0; g < generations; g++) {
    const next: THREE.Vector3[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      if (len < 1e-4) {
        next.push(b);
        continue;
      }
      dir.divideScalar(len);

      // Build stable perpendicular basis
      const ref = Math.abs(dir.y) > 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const side = new THREE.Vector3().crossVectors(dir, ref).normalize();
      const up = new THREE.Vector3().crossVectors(side, dir).normalize();

      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const ox = (rng() * 2 - 1) * amp;
      const oy = (rng() * 2 - 1) * amp;
      mid.addScaledVector(side, ox).addScaledVector(up, oy);
      next.push(mid, b);
    }
    pts = next;
    amp *= 0.56;
  }

  return pts;
}

function buildBranchingBolts(
  start: THREE.Vector3,
  end: THREE.Vector3,
  baseThickness: number,
  jitter: number,
  branchCount: number,
  rng: () => number,
): BoltSegment[] {
  const out: BoltSegment[] = [];
  const main = subdivideBolt(start, end, jitter, 3, rng);
  out.push({ points: main, thickness: baseThickness });

  for (let b = 0; b < branchCount; b++) {
    const idx = Math.max(1, Math.min(main.length - 2, Math.floor(rng() * (main.length - 2)) + 1));
    const origin = main[idx];
    const forward = new THREE.Vector3().subVectors(main[Math.min(main.length - 1, idx + 1)], main[Math.max(0, idx - 1)]).normalize();
    const randDir = new THREE.Vector3(rng() * 2 - 1, rng() * 1.4 - 0.5, rng() * 2 - 1).normalize();
    const branchDir = forward.multiplyScalar(0.45).add(randDir.multiplyScalar(0.85)).normalize();
    const totalLen = start.distanceTo(end);
    const branchLen = totalLen * (0.28 + rng() * 0.28);
    const tip = origin.clone().addScaledVector(branchDir, branchLen);
    const branchPts = subdivideBolt(origin, tip, jitter * 0.55, 2, rng);
    out.push({ points: branchPts, thickness: baseThickness * 0.58 });
  }

  return out;
}

/** Builds a smooth tapered ribbon/tube mesh around a polyline */
function createBoltTubeGeometry(points: THREE.Vector3[], radius: number, radialSegs: number = 6): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.12);
  const tubularSegs = Math.max(6, (points.length - 1) * 2);
  const geo = new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, false);

  // Taper radius slightly near bolt endpoints for sharp electrical wisps
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const center = new THREE.Vector3();
  const v = new THREE.Vector3();
  const ringStride = radialSegs + 1;

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const taper = Math.sin(Math.pow(t, 0.85) * Math.PI);
    const scale = 0.22 + 0.78 * taper;
    curve.getPointAt(t, center);
    for (let j = 0; j < ringStride; j++) {
      const idx = i * ringStride + j;
      v.fromBufferAttribute(pos, idx);
      v.sub(center).multiplyScalar(scale).add(center);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createPlasmaAuraMaterial(colorHex: string, opacity: number): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 1.7 },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec3 viewDir = normalize(vViewPos);
        float ndv = abs(dot(normalize(vNormalView), viewDir));

        // Soft vertical fade so plasma never clips with hard cylinder edges
        float vFade = smoothstep(0.0, 0.34, vUv.y) * smoothstep(1.0, 0.62, vUv.y);

        // Swirling dual-layer electric plasma filaments
        vec2 uvA = vec2(vUv.x * 8.0 + uTime * 0.45, vUv.y * 4.5 - uTime * 0.65);
        vec2 uvB = vec2(vUv.x * 13.0 - uTime * 0.72, vUv.y * 6.0 + uTime * 0.38);
        float n1 = noise(uvA);
        float n2 = noise(uvB);
        float ridge = 1.0 - abs(n1 * 2.0 - 1.0);
        float arc = pow(clamp(ridge * 0.7 + n2 * 0.45, 0.0, 1.0), 2.4);

        // Soft radial falloff: bright inside the energy core, dissolving cleanly to ZERO at silhouette edges (no soap-bubble rim!)
        float softEdge = pow(ndv, 2.15);
        float alpha = clamp((0.28 + arc * 0.92) * vFade * softEdge * uOpacity, 0.0, 0.88);

        vec3 col = mix(uColor, vec3(0.86, 0.98, 1.0), clamp(arc * 0.85, 0.0, 0.9));
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  mat.userData.disposeWithObject = true;
  return mat;
}

function createBoltHaloMaterial(colorHex: string, opacity: number): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float ndv = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        // Soft round center-bright electrical glow that melts cleanly into transparent alpha!
        float falloff = pow(ndv, 1.85);
        gl_FragColor = vec4(uColor, falloff * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  mat.userData.disposeWithObject = true;
  return mat;
}

function createBoltShellMaterial(colorHex: string, opacity: number): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(colorHex),
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
  });
  mat.userData.disposeWithObject = true;
  return mat;
}

function createBoltCoreMaterial(coreHex: string): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(coreHex),
    transparent: true,
    opacity: 0.98,
    depthWrite: false,
    toneMapped: false,
  });
  mat.userData.disposeWithObject = true;
  return mat;
}

function markAsVfx(obj: THREE.Object3D, renderOrder: number): void {
  obj.userData.isVfx = true;
  obj.castShadow = false;
  obj.receiveShadow = false;
  if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
    obj.renderOrder = renderOrder;
  }
}

/** Creates a procedural radial soft-glow sprite texture for electric sparks / aura puffs */
function createGlowDiscTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(130, 224, 255, 0.85)');
  grad.addColorStop(0.65, 'rgba(40, 165, 255, 0.25)');
  grad.addColorStop(1.0, 'rgba(0, 120, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function buildLightningFrameGroup(
  p: EnergyVfxParams,
  frameSeed: number,
  haloMat: THREE.Material,
  shellMat: THREE.Material,
  coreMat: THREE.Material,
): THREE.Group {
  const frameGroup = new THREE.Group();
  frameGroup.name = `vfx_bolts_${frameSeed}`;
  const rng = mulberry32(frameSeed);

  const rIn = p.radius;
  const rOut = p.outerRadius ?? rIn * 1.48;
  const h = p.height;
  const bolts: BoltSegment[] = [];

  if (p.style === 'lightning_ring') {
    for (let i = 0; i < p.boltCount; i++) {
      const a0 = (i / p.boltCount) * Math.PI * 2 + (rng() - 0.5) * 0.24;
      const mode = i % 3;
      let start: THREE.Vector3;
      let end: THREE.Vector3;
      if (mode === 0) {
        // Arc sweeping around the perimeter between rafters
        const a1 = a0 + (Math.PI * 2) / p.boltCount * (0.95 + rng() * 0.55);
        const y0 = h * (0.14 + rng() * 0.42);
        const y1 = h * (0.35 + rng() * 0.52);
        start = new THREE.Vector3(Math.sin(a0) * rIn * 1.02, y0, Math.cos(a0) * rIn * 1.02);
        end = new THREE.Vector3(Math.sin(a1) * rIn * 1.08, y1, Math.cos(a1) * rIn * 1.08);
      } else if (mode === 1) {
        // Burst shooting outward from inner plasma core under the upper roof overhang!
        const a1 = a0 + (rng() - 0.5) * 0.48;
        start = new THREE.Vector3(Math.sin(a0) * rIn * 0.72, h * (0.20 + rng() * 0.35), Math.cos(a0) * rIn * 0.72);
        end = new THREE.Vector3(Math.sin(a1) * rOut, h * (0.58 + rng() * 0.46), Math.cos(a1) * rOut);
      } else {
        // Dramatic diagonal bolt jumping from lower collar to upper eave rim
        const a1 = a0 + (rng() > 0.5 ? 1 : -1) * (0.28 + rng() * 0.36);
        start = new THREE.Vector3(Math.sin(a0) * rIn * 1.12, h * 0.04, Math.cos(a0) * rIn * 1.12);
        end = new THREE.Vector3(Math.sin(a1) * rOut * 0.94, h * (0.92 + rng() * 0.14), Math.cos(a1) * rOut * 0.94);
      }
      bolts.push(...buildBranchingBolts(start, end, p.thickness, 0.14, p.branches, rng));
    }
  } else if (p.style === 'lightning_arcs') {
    // Arching bolts crawling from apex mast out & downward over a conical roof (exact details.png!)
    for (let i = 0; i < p.boltCount; i++) {
      const a0 = (i / p.boltCount) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      const aMid = a0 + (rng() - 0.5) * 0.25;
      const start = new THREE.Vector3(Math.sin(a0) * rIn * 0.16, h * 0.92, Math.cos(a0) * rIn * 0.16);
      const peak = new THREE.Vector3(Math.sin(aMid) * rOut * 0.58, h * (1.02 + rng() * 0.22), Math.cos(aMid) * rOut * 0.58);
      const end = new THREE.Vector3(Math.sin(aMid) * rOut * 1.04, h * (0.04 + rng() * 0.22), Math.cos(aMid) * rOut * 1.04);

      const segA = subdivideBolt(start, peak, 0.08, 2, rng);
      const segB = subdivideBolt(peak, end, 0.09, 2, rng);
      segA.pop();
      bolts.push({ points: [...segA, ...segB], thickness: p.thickness });

      if (p.branches > 0) {
        const bTip = peak.clone().add(
          new THREE.Vector3(Math.sin(aMid + 0.5) * rOut * 0.35, -h * 0.28, Math.cos(aMid + 0.5) * rOut * 0.35),
        );
        bolts.push({ points: subdivideBolt(peak, bTip, 0.06, 2, rng), thickness: p.thickness * 0.56 });
      }
    }
  }

  for (let i = 0; i < bolts.length; i++) {
    const b = bolts[i];
    if (b.points.length < 2) continue;

    // 1. Wide soft additive glow halo (rich blue bleed, zero harsh outline)
    const haloGeo = createBoltTubeGeometry(b.points, b.thickness * 3.8, 6);
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    markAsVfx(haloMesh, 8);
    frameGroup.add(haloMesh);

    // 2. Saturated electric cyan neon shell (reads crisply even against white/alpha!)
    const shellGeo = createBoltTubeGeometry(b.points, b.thickness * 1.4, 6);
    const shellMesh = new THREE.Mesh(shellGeo, shellMat);
    markAsVfx(shellMesh, 9);
    frameGroup.add(shellMesh);

    // 3. Hot icy-white inner lightning core
    const coreGeo = createBoltTubeGeometry(b.points, b.thickness * 0.58, 5);
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    markAsVfx(coreMesh, 10);
    frameGroup.add(coreMesh);
  }

  return frameGroup;
}

/**
 * Generates a stylized procedural energy / lightning VFX element (`energy_vfx`):
 * - Multi-layered GLSL plasma aura shell (animated filaments + smooth Fresnel falloff)
 * - 3-layer recursive midpoint-displacement branching lightning bolts (additive halo + neon shell + white core)
 * - Soft radial glow puffs / floating electrical sparks
 * - Real dynamic PointLight illuminating nearby rafters, horns, and masonry!
 * - Deterministic frame 0 for clean alpha difference-matting PNG export + 60 FPS crackling animation in Studio UI.
 */
export function buildEnergyVfx(
  element: BuildableElement,
  _ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as EnergyVfxParams;
  const group = new THREE.Group();
  group.name = element.name || 'energy_vfx';
  group.userData.isVfx = true;

  const baseColor = element.customMaterial?.color ?? p.color ?? element.colorOverride ?? '#3dbbff';
  const coreColor = p.coreColor ?? '#eefcff';

  // 1. Volumetric glowing plasma core shell (soft edge falloff — ONLY inside lightning_ring & plasma_aura;
  //    lightning_arcs sits bare over roofs/masts so no bubble ever wraps the apex!)
  const plasmaMat = createPlasmaAuraMaterial(baseColor, p.glowOpacity);
  let plasmaMesh: THREE.Mesh | null = null;
  if (p.style !== 'lightning_arcs') {
    const plasmaR = p.radius * 0.92;
    const plasmaH = p.height * 1.02;
    const plasmaGeo =
      p.style === 'plasma_aura'
        ? new THREE.SphereGeometry(plasmaR, 20, 14)
        : new THREE.CylinderGeometry(plasmaR * 0.98, plasmaR * 0.92, plasmaH, 22, 1, true);
    plasmaMesh = new THREE.Mesh(plasmaGeo, plasmaMat);
    plasmaMesh.position.y = p.height * 0.5;
    markAsVfx(plasmaMesh, 6);
    group.add(plasmaMesh);
  }

  // Soft outer mist glow strictly for `lightning_ring` using smooth zero-edge radial falloff
  if (p.style === 'lightning_ring') {
    const outerMistMat = createPlasmaAuraMaterial(baseColor, p.glowOpacity * 0.38);
    const mistR = (p.outerRadius ?? p.radius * 1.38) * 0.84;
    const mistGeo = new THREE.SphereGeometry(mistR, 18, 12);
    mistGeo.scale(1.0, 0.44, 1.0);
    const mistMesh = new THREE.Mesh(mistGeo, outerMistMat);
    mistMesh.position.y = p.height * 0.52;
    markAsVfx(mistMesh, 5);
    group.add(mistMesh);
  }

  // 2. Branching lightning frames (frame 0 is hero deterministic export frame; frames 1..3 animate crackling!)
  const boltFrames: THREE.Group[] = [];
  if (p.style !== 'plasma_aura') {
    const haloMat = createBoltHaloMaterial(baseColor, Math.min(0.88, p.glowOpacity * 0.92));
    const shellMat = createBoltShellMaterial(baseColor, Math.min(0.92, p.glowOpacity * 0.96));
    const coreMat = createBoltCoreMaterial(coreColor);
    const frameCount = p.animate ? 4 : 1;

    for (let f = 0; f < frameCount; f++) {
      const fg = buildLightningFrameGroup(p, p.seed * 7919 + f * 104729 + 17, haloMat, shellMat, coreMat);
      fg.visible = f === 0;
      boltFrames.push(fg);
      group.add(fg);
    }
  }

  // 3. Glowing electric sparks & soft halo puffs
  let sparksPoints: THREE.Points | null = null;
  let baseSparkPos: Float32Array | null = null;
  let sparkSeeds: Float32Array | null = null;
  if (p.sparkCount > 0) {
    const rng = mulberry32(p.seed * 48271 + 31);
    const positions = new Float32Array(p.sparkCount * 3);
    baseSparkPos = new Float32Array(p.sparkCount * 3);
    sparkSeeds = new Float32Array(p.sparkCount);
    const rOuter = p.outerRadius ?? p.radius * 1.42;

    for (let i = 0; i < p.sparkCount; i++) {
      const a = rng() * Math.PI * 2;
      const rr = p.radius * 0.55 + rng() * (rOuter - p.radius * 0.45);
      const yy = rng() * p.height * 1.05;
      positions[i * 3] = Math.sin(a) * rr;
      positions[i * 3 + 1] = yy;
      positions[i * 3 + 2] = Math.cos(a) * rr;
      baseSparkPos[i * 3] = positions[i * 3];
      baseSparkPos[i * 3 + 1] = yy;
      baseSparkPos[i * 3 + 2] = positions[i * 3 + 2];
      sparkSeeds[i] = rng() * Math.PI * 2;
    }

    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const glowTex = createGlowDiscTexture();
    const sMat = new THREE.PointsMaterial({
      color: new THREE.Color('#7ee4ff'),
      ...(glowTex ? { map: glowTex } : {}),
      size: p.style === 'lightning_arcs' ? 0.24 : 0.30,
      sizeAttenuation: true,
      transparent: true,
      opacity: Math.min(0.92, p.glowOpacity * 0.98),
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    sMat.userData.disposeWithObject = true;

    sparksPoints = new THREE.Points(sGeo, sMat);
    markAsVfx(sparksPoints, 11);
    group.add(sparksPoints);
  }

  // 4. Live electric blue PointLight casting authentic bounce glow onto rafters, horns & roof!
  let pointLight: THREE.PointLight | null = null;
  if (p.lightIntensity > 0.01) {
    pointLight = new THREE.PointLight(new THREE.Color(baseColor), p.lightIntensity, p.lightDistance, 1.5);
    pointLight.position.set(0, p.height * 0.56, 0);
    pointLight.castShadow = false;
    group.add(pointLight);
  }

  // 5. Lightweight per-frame animation hook (called ONLY by SceneManager when VFX is visible)
  if (p.animate) {
    const baseLightI = p.lightIntensity;
    group.userData.vfxUpdate = (timeSec: number) => {
      plasmaMat.uniforms.uTime.value = timeSec + p.seed * 1.3;

      if (boltFrames.length > 1) {
        // Snappy ~8.5 Hz crackling switch with deterministic seed offset
        const activeIdx = Math.floor(timeSec * 8.5 + p.seed) % boltFrames.length;
        for (let i = 0; i < boltFrames.length; i++) {
          boltFrames[i].visible = i === activeIdx;
        }
      }

      if (pointLight) {
        const flicker = 0.86 + 0.14 * Math.sin(timeSec * 19.0 + p.seed) + 0.08 * Math.sin(timeSec * 37.0);
        pointLight.intensity = baseLightI * flicker;
      }

      if (sparksPoints && baseSparkPos && sparkSeeds) {
        const posAttr = sparksPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < sparkSeeds.length; i++) {
          const ph = sparkSeeds[i];
          const bx = baseSparkPos[i * 3];
          const by = baseSparkPos[i * 3 + 1];
          const bz = baseSparkPos[i * 3 + 2];
          posAttr.setXYZ(
            i,
            bx + Math.sin(timeSec * 2.1 + ph) * 0.06,
            by + Math.sin(timeSec * 3.0 + ph * 1.7) * 0.08,
            bz + Math.cos(timeSec * 1.9 + ph) * 0.06,
          );
        }
        posAttr.needsUpdate = true;
      }
    };
  }

  return group;
}
