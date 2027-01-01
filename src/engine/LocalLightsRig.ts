import * as THREE from 'three';

export const MAX_LOCAL_LIGHTS = 5;

export interface LocalLightAnchor {
  position: THREE.Vector3;
  color: string;
  baseIntensity: number;
  distance: number;
}

type CandidateKind = 'lantern' | 'window';

interface LightCandidate {
  kind: CandidateKind;
  position: THREE.Vector3;
  outwardNormal: THREE.Vector3;
  color: THREE.Color;
  priority: number;
  vertexCount: number;
  clusterSpan: number;
  emissiveBoost: number;
  hasNativePointLight: boolean;
  baseScore: number;
}

interface VertexCellBucket {
  sumX: number;
  sumY: number;
  sumZ: number;
  sumNx: number;
  sumNy: number;
  sumNz: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  count: number;
}

const CLUSTER_CELL_SIZE = 1.15;
const CLUSTER_MERGE_RADIUS = 1.15;
const MAX_CLUSTER_SPAN = 2.6;
const CANDIDATE_MERGE_RADIUS = 1.25;
const WINDOW_OUTWARD_OFFSET = 0.42;
const WINDOW_UPWARD_OFFSET = 0.05;
const DEFAULT_WINDOW_HEX = '#ffd257';
const DEFAULT_LANTERN_HEX = '#ffbe55';
const MAX_SAMPLED_VERTS_PER_MESH = 12000;

function linearLuminance(c: THREE.Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/**
 * Ensures extracted light colors stay richly saturated and never wash flat white
 * or collapse to near-black under AgX tone mapping.
 */
function enhanceLightColor(raw: THREE.Color | null, fallbackHex: string): THREE.Color {
  const out = raw ? raw.clone() : new THREE.Color(fallbackHex);
  if (
    !Number.isFinite(out.r) ||
    !Number.isFinite(out.g) ||
    !Number.isFinite(out.b) ||
    linearLuminance(out) < 0.02
  ) {
    out.set(fallbackHex);
  }

  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);

  if (hsl.s < 0.08) {
    // Near-achromatic white/gray -> give a cozy warm candle hue rather than sterile white
    out.setHSL(0.10, 0.58, THREE.MathUtils.clamp(hsl.l, 0.48, 0.66));
    return out;
  }

  const boostedS = THREE.MathUtils.clamp(Math.max(hsl.s, 0.48), 0.48, 1.0);
  const clampedL = THREE.MathUtils.clamp(hsl.l, 0.42, 0.72);
  out.setHSL(hsl.h, boostedS, clampedL);
  return out;
}

function computeRadialOutwardXZ(
  pos: THREE.Vector3,
  cx: number,
  cz: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const dx = pos.x - cx;
  const dz = pos.z - cz;
  const lenSq = dx * dx + dz * dz;
  if (lenSq > 1e-4) {
    const inv = 1 / Math.sqrt(lenSq);
    return out.set(dx * inv, 0, dz * inv);
  }
  return out.set(0, 0, 1);
}

function extractColorFromMaterial(mat: THREE.Material | null | undefined): THREE.Color | null {
  if (!mat) return null;

  const shaderMat = mat as THREE.ShaderMaterial;
  if (shaderMat.uniforms) {
    const uColor = shaderMat.uniforms.uColor?.value;
    if (uColor instanceof THREE.Color && linearLuminance(uColor) > 0.02) {
      return uColor.clone();
    }
    const uCoreColor = shaderMat.uniforms.uCoreColor?.value;
    if (uCoreColor instanceof THREE.Color && linearLuminance(uCoreColor) > 0.02) {
      return uCoreColor.clone();
    }
  }

  const stdMat = mat as THREE.MeshStandardMaterial;
  if (stdMat.emissive instanceof THREE.Color && linearLuminance(stdMat.emissive) > 0.02) {
    return stdMat.emissive.clone();
  }
  if (stdMat.color instanceof THREE.Color && linearLuminance(stdMat.color) > 0.02) {
    return stdMat.color.clone();
  }

  return null;
}

function qualifiesAsEmissiveWindowMaterial(
  mat: THREE.Material | null | undefined,
  meshSlotFallback: string | undefined,
): { qualifies: boolean; emissiveBoost: number; color: THREE.Color } {
  if (!mat) {
    return { qualifies: false, emissiveBoost: 0, color: new THREE.Color(DEFAULT_WINDOW_HEX) };
  }

  const slot =
    (typeof mat.userData?.materialSlot === 'string'
      ? mat.userData.materialSlot
      : meshSlotFallback) ?? '';

  if (slot === 'water') {
    return { qualifies: false, emissiveBoost: 0, color: new THREE.Color(DEFAULT_WINDOW_HEX) };
  }

  const stdMat = mat as THREE.MeshStandardMaterial;
  const emissive = stdMat.emissive instanceof THREE.Color ? stdMat.emissive : null;
  const emissiveIntensity =
    typeof stdMat.emissiveIntensity === 'number' && Number.isFinite(stdMat.emissiveIntensity)
      ? stdMat.emissiveIntensity
      : 0;
  const emissiveLum = emissive ? linearLuminance(emissive) : 0;

  let qualifies = false;
  if (slot === 'glass') {
    qualifies = true;
  } else if (slot === 'crystal') {
    qualifies = emissiveIntensity > 0.6 && emissiveLum > 0.08;
  } else {
    qualifies = emissiveIntensity >= 0.4 && emissiveLum > 0.08;
  }

  if (!qualifies) {
    return { qualifies: false, emissiveBoost: 0, color: new THREE.Color(DEFAULT_WINDOW_HEX) };
  }

  const rawColor =
    emissive && emissiveLum > 0.02
      ? emissive
      : stdMat.color instanceof THREE.Color
        ? stdMat.color
        : null;

  return {
    qualifies: true,
    emissiveBoost: Math.max(0.4, emissiveIntensity),
    color: enhanceLightColor(rawColor, DEFAULT_WINDOW_HEX),
  };
}

function cellHashKey(ix: number, iy: number, iz: number): string {
  return `${ix},${iy},${iz}`;
}

/**
 * Automatic, zero-config Local Window & Lantern Point Light Rig.
 *
 * Discovers `light_glow` hero lanterns and spatially clustered emissive `glass`
 * window panes inside a building (including single-mesh merged GLB window
 * geometries), pushes window lights cleanly outside each pane along its outward
 * facade normal, selects up to `MAX_LOCAL_LIGHTS` well-distributed anchors, and
 * attaches a pre-allocated pool of non-shadow-casting `THREE.PointLight`s in
 * `buildingRoot` local space so rotating the building rotates all lights in 0 ms.
 */
export class LocalLightsRig {
  public readonly group: THREE.Group;

  private readonly pool: THREE.PointLight[] = [];
  private anchors: LocalLightAnchor[] = [];
  private intensityScale = 1.0;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'local_lights_rig';
    this.group.userData.isHelper = false;
    this.group.userData.isLocalLights = true;
    this.group.visible = true;

    for (let i = 0; i < MAX_LOCAL_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffd257, 0, 0.001, 2);
      light.name = `local_light_${i}`;
      light.position.set(0, -10000, 0);
      light.castShadow = false;
      light.visible = true;
      light.userData.isLocalLights = true;
      this.pool.push(light);
      this.group.add(light);
    }
  }

  /**
   * Scans `buildingRoot`, discovers glowing windows and `light_glow` lanterns in
   * `buildingRoot` local space, selects up to `MAX_LOCAL_LIGHTS` anchors with
   * spatial diversity, updates the pooled `PointLight`s, and returns the number
   * of active anchors.
   */
  public rebuildFromBuilding(buildingRoot: THREE.Object3D): number {
    buildingRoot.updateWorldMatrix(true, true);

    const invRoot = new THREE.Matrix4();
    if (Math.abs(buildingRoot.matrixWorld.determinant()) > 1e-12) {
      invRoot.copy(buildingRoot.matrixWorld).invert();
    } else {
      invRoot.identity();
    }

    // 1. Compute rotation-invariant building bounding box in buildingRoot LOCAL space
    const buildingBounds = this.computeLocalBuildingBounds(buildingRoot, invRoot);
    const buildingCenter = new THREE.Vector3();
    const buildingSize = new THREE.Vector3();
    buildingBounds.getCenter(buildingCenter);
    buildingBounds.getSize(buildingSize);

    // 2. Discover raw light candidates from Source A (`light_glow`) & Source B (emissive `glass`)
    const rawCandidates: LightCandidate[] = [];
    const localMat = new THREE.Matrix4();
    const normalMat = new THREE.Matrix3();

    const walk = (node: THREE.Object3D, ancestorElementType: string | null): void => {
      if (!node.visible) return;
      if (
        node === this.group ||
        node.userData?.isLocalLights ||
        node.userData?.isHelper ||
        node.userData?.isShadowCatcher
      ) {
        return;
      }

      const ownElementType =
        typeof node.userData?.elementType === 'string' ? node.userData.elementType : null;
      const effectiveElementType = ownElementType ?? ancestorElementType;

      // Source A: `light_glow` lanterns, orbs, and beacons
      if (ownElementType === 'light_glow') {
        const candidate = this.extractLightGlowCandidate(
          node,
          invRoot,
          localMat,
          buildingCenter,
        );
        if (candidate) rawCandidates.push(candidate);
        // Do not double-harvest halo/core child meshes as glass windows
        return;
      }

      // Skip excluded VFX subtrees
      if (
        effectiveElementType === 'water_surface' ||
        effectiveElementType === 'particle_vfx'
      ) {
        return;
      }

      // Source B: Emissive `glass` windows (and high-emissive surfaces)
      if (node instanceof THREE.Mesh && node.geometry && !node.userData?.isVfx) {
        this.extractWindowCandidatesFromMesh(
          node,
          invRoot,
          localMat,
          normalMat,
          buildingCenter,
          rawCandidates,
        );
      }

      for (let i = 0; i < node.children.length; i++) {
        walk(node.children[i], effectiveElementType);
      }
    };

    walk(buildingRoot, null);

    // 3. Merge nearby candidates (1.25 m) preserving higher priority & stronger color
    const merged = this.mergeNearbyCandidates(rawCandidates);

    // 4. Score candidates (front/right/upper facade bias + hero priority + cluster size)
    for (let i = 0; i < merged.length; i++) {
      merged[i].baseScore = this.scoreCandidate(merged[i], buildingBounds, buildingSize);
    }

    // 5. Select up to MAX_LOCAL_LIGHTS with greedy farthest-point spatial diversity
    const selected = this.selectWithSpatialDiversity(merged, buildingSize);

    // 6. Calibrate baseIntensity & distance for AgX + decay=2 scaled gently by footprint
    const footprint = Math.max(3.0, Math.hypot(buildingSize.x, buildingSize.z));
    const sizeScale = THREE.MathUtils.clamp(0.78 + footprint * 0.032, 0.85, 1.45);
    const intensitySizeScale = Math.pow(sizeScale, 0.65);

    this.anchors = selected.map((cand) => {
      let baseIntensity: number;
      let distance: number;

      if (cand.kind === 'lantern') {
        const rawBase = cand.hasNativePointLight ? 1.55 : 2.35;
        baseIntensity = THREE.MathUtils.clamp(
          rawBase * intensitySizeScale,
          1.4,
          3.4,
        );
        distance = THREE.MathUtils.clamp(4.4 * sizeScale, 3.8, 6.2);
      } else {
        const sizeBoost = Math.min(0.42, cand.clusterSpan * 0.22);
        const emissiveBonus = Math.min(0.24, Math.max(0, cand.emissiveBoost - 0.5) * 0.25);
        baseIntensity = THREE.MathUtils.clamp(
          (1.85 + sizeBoost + emissiveBonus) * intensitySizeScale,
          1.6,
          3.2,
        );
        distance = THREE.MathUtils.clamp(
          (3.75 + Math.min(0.75, cand.clusterSpan * 0.3)) * sizeScale,
          3.4,
          6.0,
        );
      }

      return {
        position: cand.position.clone(),
        color: `#${cand.color.getHexString()}`,
        baseIntensity: Math.round(baseIntensity * 1000) / 1000,
        distance: Math.round(distance * 1000) / 1000,
      };
    });

    // 7. Write anchors into the pre-allocated PointLight pool and apply intensityScale
    for (let i = 0; i < this.pool.length; i++) {
      const light = this.pool[i];
      light.visible = true;
      if (i < this.anchors.length) {
        const anchor = this.anchors[i];
        light.position.copy(anchor.position);
        light.color.set(anchor.color);
        light.distance = anchor.distance;
        light.decay = 2;
      } else {
        light.intensity = 0;
        light.distance = 0.001;
        light.position.set(0, -10000, 0);
      }
    }

    this.setIntensityScale(this.intensityScale);
    return this.anchors.length;
  }

  /**
   * Scales all active local light intensities (`scale` clamped to `[0, 2]`).
   * Values `<= 0.001` zero out light contribution (intensity=0, distance=0.001, far Y=-10000)
   * while keeping `group.visible = true` and all `MAX_LOCAL_LIGHTS` `PointLight`s `visible = true`
   * so Three.js keeps `#define NUM_POINT_LIGHTS` constant and avoids shader recompilations.
   */
  public setIntensityScale(scale: number): void {
    const safeScale = Number.isFinite(scale) ? THREE.MathUtils.clamp(scale, 0, 2) : 0;
    this.intensityScale = safeScale;

    this.group.visible = true;
    for (let i = 0; i < this.pool.length; i++) {
      const light = this.pool[i];
      light.visible = true;
      if (i < this.anchors.length && safeScale > 0.001) {
        const anchor = this.anchors[i];
        light.position.copy(anchor.position);
        light.color.set(anchor.color);
        light.distance = anchor.distance;
        light.decay = 2;
        light.intensity = anchor.baseIntensity * safeScale;
      } else {
        light.intensity = 0;
        light.distance = 0.001;
        light.position.set(0, -10000, 0);
      }
    }
  }

  /**
   * Returns a read-only view of the currently active local light anchors (in `buildingRoot` local space).
   */
  public getActiveAnchors(): ReadonlyArray<LocalLightAnchor> {
    return this.anchors;
  }

  /**
   * Removes all pooled lights from `group` and resets anchor state.
   */
  public dispose(): void {
    for (let i = 0; i < this.pool.length; i++) {
      const light = this.pool[i];
      light.intensity = 0;
      light.visible = false;
      this.group.remove(light);
      if (typeof light.dispose === 'function') {
        light.dispose();
      }
    }
    this.pool.length = 0;
    this.anchors = [];
    this.group.visible = false;
  }

  private computeLocalBuildingBounds(
    buildingRoot: THREE.Object3D,
    invRoot: THREE.Matrix4,
  ): THREE.Box3 {
    const bounds = new THREE.Box3();
    const fallbackBounds = new THREE.Box3();
    const localMat = new THREE.Matrix4();
    const corner = new THREE.Vector3();

    const expandMeshBounds = (
      mesh: THREE.Mesh,
      target: THREE.Box3,
    ): void => {
      const geom = mesh.geometry;
      if (!geom) return;
      if (!geom.boundingBox) {
        geom.computeBoundingBox();
      }
      const bb = geom.boundingBox;
      if (!bb || bb.isEmpty()) return;

      localMat.multiplyMatrices(invRoot, mesh.matrixWorld);
      const xs = [bb.min.x, bb.max.x];
      const ys = [bb.min.y, bb.max.y];
      const zs = [bb.min.z, bb.max.z];
      for (let ix = 0; ix < 2; ix++) {
        for (let iy = 0; iy < 2; iy++) {
          for (let iz = 0; iz < 2; iz++) {
            corner.set(xs[ix], ys[iy], zs[iz]).applyMatrix4(localMat);
            if (
              Number.isFinite(corner.x) &&
              Number.isFinite(corner.y) &&
              Number.isFinite(corner.z)
            ) {
              target.expandByPoint(corner);
            }
          }
        }
      }
    };

    const walkBounds = (node: THREE.Object3D): void => {
      if (!node.visible) return;
      if (
        node === this.group ||
        node.userData?.isLocalLights ||
        node.userData?.isHelper ||
        node.userData?.isShadowCatcher
      ) {
        return;
      }

      if (node instanceof THREE.Mesh && node.geometry) {
        if (node.userData?.isVfx || node.userData?.elementType === 'light_glow') {
          expandMeshBounds(node, fallbackBounds);
        } else {
          expandMeshBounds(node, bounds);
        }
      }

      for (let i = 0; i < node.children.length; i++) {
        walkBounds(node.children[i]);
      }
    };

    walkBounds(buildingRoot);

    if (!bounds.isEmpty()) return bounds;
    if (!fallbackBounds.isEmpty()) return fallbackBounds;
    return new THREE.Box3(new THREE.Vector3(-3, 0, -3), new THREE.Vector3(3, 4, 3));
  }

  private extractLightGlowCandidate(
    node: THREE.Object3D,
    invRoot: THREE.Matrix4,
    localMat: THREE.Matrix4,
    buildingCenter: THREE.Vector3,
  ): LightCandidate | null {
    localMat.multiplyMatrices(invRoot, node.matrixWorld);

    const pos = new THREE.Vector3();
    if (node instanceof THREE.Mesh && node.geometry) {
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      if (node.geometry.boundingBox && !node.geometry.boundingBox.isEmpty()) {
        node.geometry.boundingBox.getCenter(pos).applyMatrix4(localMat);
      } else {
        pos.set(0, 0, 0).applyMatrix4(localMat);
      }
    } else {
      pos.set(0, 0, 0).applyMatrix4(localMat);
    }

    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
      return null;
    }

    let extractedColor: THREE.Color | null = null;
    let hasNativePointLight = false;

    const inspectNode = (child: THREE.Object3D): void => {
      if (!child.visible) return;
      if (child instanceof THREE.PointLight) {
        if (child.intensity > 0.05) {
          hasNativePointLight = true;
        }
        if (!extractedColor && linearLuminance(child.color) > 0.02) {
          extractedColor = child.color.clone();
        }
      } else if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (let i = 0; i < mats.length && !extractedColor; i++) {
          extractedColor = extractColorFromMaterial(mats[i]);
        }
      }
      for (let i = 0; i < child.children.length; i++) {
        inspectNode(child.children[i]);
      }
    };
    inspectNode(node);

    const color = enhanceLightColor(extractedColor, DEFAULT_LANTERN_HEX);
    const outwardNormal = computeRadialOutwardXZ(
      pos,
      buildingCenter.x,
      buildingCenter.z,
      new THREE.Vector3(),
    );

    return {
      kind: 'lantern',
      position: pos,
      outwardNormal,
      color,
      priority: 1.4,
      vertexCount: 16,
      clusterSpan: 0.6,
      emissiveBoost: 1.4,
      hasNativePointLight,
      baseScore: 0,
    };
  }

  private extractWindowCandidatesFromMesh(
    mesh: THREE.Mesh,
    invRoot: THREE.Matrix4,
    localMat: THREE.Matrix4,
    normalMat: THREE.Matrix3,
    buildingCenter: THREE.Vector3,
    outCandidates: LightCandidate[],
  ): void {
    const geom = mesh.geometry;
    const posAttr = geom.attributes.position;
    if (!posAttr || posAttr.count === 0) return;

    const meshSlotFallback =
      typeof mesh.userData?.materialSlot === 'string'
        ? mesh.userData.materialSlot
        : undefined;

    const normAttr = geom.attributes.normal;
    localMat.multiplyMatrices(invRoot, mesh.matrixWorld);
    const det = localMat.determinant();
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return;
    normalMat.getNormalMatrix(localMat);

    if (Array.isArray(mesh.material)) {
      const materials = mesh.material;
      if (geom.groups && geom.groups.length > 0) {
        const indexAttr = geom.index;
        for (let g = 0; g < geom.groups.length; g++) {
          const grp = geom.groups[g];
          const mat = materials[grp.materialIndex ?? 0];
          const check = qualifiesAsEmissiveWindowMaterial(mat, meshSlotFallback);
          if (!check.qualifies) continue;

          const indices = this.collectGroupUniqueVertexIndices(
            indexAttr,
            posAttr.count,
            grp.start,
            grp.count,
          );
          if (indices.length === 0) continue;

          this.clusterVerticesIntoCandidates(
            posAttr,
            normAttr,
            indices,
            localMat,
            normalMat,
            buildingCenter,
            check.color,
            check.emissiveBoost,
            outCandidates,
          );
        }
      } else if (materials.length > 0) {
        const check = qualifiesAsEmissiveWindowMaterial(materials[0], meshSlotFallback);
        if (check.qualifies) {
          this.clusterVerticesIntoCandidates(
            posAttr,
            normAttr,
            null,
            localMat,
            normalMat,
            buildingCenter,
            check.color,
            check.emissiveBoost,
            outCandidates,
          );
        }
      }
      return;
    }

    const check = qualifiesAsEmissiveWindowMaterial(mesh.material, meshSlotFallback);
    if (!check.qualifies) return;

    this.clusterVerticesIntoCandidates(
      posAttr,
      normAttr,
      null,
      localMat,
      normalMat,
      buildingCenter,
      check.color,
      check.emissiveBoost,
      outCandidates,
    );
  }

  private collectGroupUniqueVertexIndices(
    indexAttr: THREE.BufferAttribute | null,
    vertexCount: number,
    start: number,
    count: number,
  ): number[] {
    const end = indexAttr
      ? Math.min(indexAttr.count, start + count)
      : Math.min(vertexCount, start + count);
    if (end <= start) return [];

    const step = Math.max(1, Math.floor((end - start) / MAX_SAMPLED_VERTS_PER_MESH));
    const seen = new Set<number>();
    const out: number[] = [];

    for (let i = start; i < end; i += step) {
      const vi = indexAttr ? indexAttr.getX(i) : i;
      if (vi >= 0 && vi < vertexCount && !seen.has(vi)) {
        seen.add(vi);
        out.push(vi);
      }
    }
    return out;
  }

  private clusterVerticesIntoCandidates(
    posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    normAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
    vertexIndices: number[] | null,
    localMat: THREE.Matrix4,
    normalMat: THREE.Matrix3,
    buildingCenter: THREE.Vector3,
    color: THREE.Color,
    emissiveBoost: number,
    outCandidates: LightCandidate[],
  ): void {
    const totalCount = vertexIndices ? vertexIndices.length : posAttr.count;
    if (totalCount === 0) return;

    const stride = Math.max(1, Math.floor(totalCount / MAX_SAMPLED_VERTS_PER_MESH));
    const invCell = 1 / CLUSTER_CELL_SIZE;
    const buckets = new Map<string, VertexCellBucket>();

    const vPos = new THREE.Vector3();
    const vNorm = new THREE.Vector3();

    // Stage 1: O(V) single-pass spatial hash bucketing in buildingRoot local space
    for (let idx = 0; idx < totalCount; idx += stride) {
      const vi = vertexIndices ? vertexIndices[idx] : idx;
      vPos.fromBufferAttribute(posAttr, vi).applyMatrix4(localMat);
      if (!Number.isFinite(vPos.x) || !Number.isFinite(vPos.y) || !Number.isFinite(vPos.z)) {
        continue;
      }

      let nx = 0;
      let ny = 0;
      let nz = 0;
      if (normAttr && vi < normAttr.count) {
        vNorm.fromBufferAttribute(normAttr, vi).applyMatrix3(normalMat);
        const lenSq = vNorm.lengthSq();
        if (Number.isFinite(lenSq) && lenSq > 1e-8) {
          const invLen = 1 / Math.sqrt(lenSq);
          nx = vNorm.x * invLen;
          ny = vNorm.y * invLen;
          nz = vNorm.z * invLen;
        }
      }

      const key = cellHashKey(
        Math.floor(vPos.x * invCell),
        Math.floor(vPos.y * invCell),
        Math.floor(vPos.z * invCell),
      );
      const existing = buckets.get(key);
      if (existing) {
        existing.sumX += vPos.x;
        existing.sumY += vPos.y;
        existing.sumZ += vPos.z;
        existing.sumNx += nx;
        existing.sumNy += ny;
        existing.sumNz += nz;
        if (vPos.x < existing.minX) existing.minX = vPos.x;
        if (vPos.y < existing.minY) existing.minY = vPos.y;
        if (vPos.z < existing.minZ) existing.minZ = vPos.z;
        if (vPos.x > existing.maxX) existing.maxX = vPos.x;
        if (vPos.y > existing.maxY) existing.maxY = vPos.y;
        if (vPos.z > existing.maxZ) existing.maxZ = vPos.z;
        existing.count += 1;
      } else {
        buckets.set(key, {
          sumX: vPos.x,
          sumY: vPos.y,
          sumZ: vPos.z,
          sumNx: nx,
          sumNy: ny,
          sumNz: nz,
          minX: vPos.x,
          minY: vPos.y,
          minZ: vPos.z,
          maxX: vPos.x,
          maxY: vPos.y,
          maxZ: vPos.z,
          count: 1,
        });
      }
    }

    if (buckets.size === 0) return;

    // Stage 2: Convergent spatial merging of adjacent cell buckets within CLUSTER_MERGE_RADIUS
    // (eliminates grid-boundary splits on quads and watertight 3D CAD glass slabs)
    let mergedBuckets: VertexCellBucket[] = Array.from(buckets.values());
    const mergeRadiusSq = CLUSTER_MERGE_RADIUS * CLUSTER_MERGE_RADIUS;
    const maxSpanSq = MAX_CLUSTER_SPAN * MAX_CLUSTER_SPAN;

    for (let pass = 0; pass < 4; pass++) {
      mergedBuckets.sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        const ax = a.sumX / a.count;
        const bx = b.sumX / b.count;
        if (bx !== ax) return bx - ax;
        const az = a.sumZ / a.count;
        const bz = b.sumZ / b.count;
        if (bz !== az) return bz - az;
        return b.sumY / b.count - a.sumY / a.count;
      });

      const next: VertexCellBucket[] = [];
      let didMerge = false;

      for (let i = 0; i < mergedBuckets.length; i++) {
        const b = mergedBuckets[i];
        const bCx = b.sumX / b.count;
        const bCy = b.sumY / b.count;
        const bCz = b.sumZ / b.count;

        let target: VertexCellBucket | null = null;
        let bestDistSq = mergeRadiusSq;

        for (let j = 0; j < next.length; j++) {
          const m = next[j];
          const dx = m.sumX / m.count - bCx;
          const dy = m.sumY / m.count - bCy;
          const dz = m.sumZ / m.count - bCz;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq > bestDistSq) continue;

          // Prevent chain-telescoping across an entire wall ribbon
          const spanX = Math.max(m.maxX, b.maxX) - Math.min(m.minX, b.minX);
          const spanY = Math.max(m.maxY, b.maxY) - Math.min(m.minY, b.minY);
          const spanZ = Math.max(m.maxZ, b.maxZ) - Math.min(m.minZ, b.minZ);
          if (spanX * spanX + spanY * spanY + spanZ * spanZ > maxSpanSq) continue;

          bestDistSq = distSq;
          target = m;
        }

        if (target) {
          target.sumX += b.sumX;
          target.sumY += b.sumY;
          target.sumZ += b.sumZ;
          target.sumNx += b.sumNx;
          target.sumNy += b.sumNy;
          target.sumNz += b.sumNz;
          if (b.minX < target.minX) target.minX = b.minX;
          if (b.minY < target.minY) target.minY = b.minY;
          if (b.minZ < target.minZ) target.minZ = b.minZ;
          if (b.maxX > target.maxX) target.maxX = b.maxX;
          if (b.maxY > target.maxY) target.maxY = b.maxY;
          if (b.maxZ > target.maxZ) target.maxZ = b.maxZ;
          target.count += b.count;
          didMerge = true;
        } else {
          next.push({ ...b });
        }
      }

      mergedBuckets = next;
      if (!didMerge) break;
    }

    // Stage 3: Compute outward normal & exterior-pushed anchor position for each window cluster
    const radialOut = new THREE.Vector3();
    for (let i = 0; i < mergedBuckets.length; i++) {
      const m = mergedBuckets[i];
      const centroid = new THREE.Vector3(
        m.sumX / m.count,
        m.sumY / m.count,
        m.sumZ / m.count,
      );

      computeRadialOutwardXZ(centroid, buildingCenter.x, buildingCenter.z, radialOut);

      const avgNormal = new THREE.Vector3(
        m.sumNx / m.count,
        m.sumNy / m.count,
        m.sumNz / m.count,
      );
      const outwardNormal = new THREE.Vector3();

      if (avgNormal.length() > 0.1) {
        outwardNormal.copy(avgNormal).normalize();
        // Guard against inward-facing pane normals pushing light inside the wall
        const radialDistSq =
          (centroid.x - buildingCenter.x) ** 2 + (centroid.z - buildingCenter.z) ** 2;
        if (radialDistSq > 0.16 && outwardNormal.dot(radialOut) < -0.35) {
          outwardNormal.copy(radialOut);
        }
      } else {
        outwardNormal.copy(radialOut);
      }

      // Clamp downward normal tilt so light never dives into a stone sill
      if (outwardNormal.y < -0.15) {
        outwardNormal.y = -0.15;
        if (outwardNormal.lengthSq() > 1e-6) {
          outwardNormal.normalize();
        } else {
          outwardNormal.copy(radialOut);
        }
      }

      const pushedPos = centroid
        .clone()
        .addScaledVector(outwardNormal, WINDOW_OUTWARD_OFFSET);
      pushedPos.y += WINDOW_UPWARD_OFFSET;

      const clusterSpan = Math.hypot(
        m.maxX - m.minX,
        m.maxY - m.minY,
        m.maxZ - m.minZ,
      );

      outCandidates.push({
        kind: 'window',
        position: pushedPos,
        outwardNormal,
        color: color.clone(),
        priority: 1.0,
        vertexCount: m.count * stride,
        clusterSpan,
        emissiveBoost,
        hasNativePointLight: false,
        baseScore: 0,
      });
    }
  }

  private mergeNearbyCandidates(raw: LightCandidate[]): LightCandidate[] {
    if (raw.length <= 1) return raw.slice();

    // Deterministic sort: hero lanterns first, then larger clusters, then spatial tie-break
    const sorted = raw.slice().sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (b.vertexCount !== a.vertexCount) return b.vertexCount - a.vertexCount;
      if (b.position.z !== a.position.z) return b.position.z - a.position.z;
      if (b.position.x !== a.position.x) return b.position.x - a.position.x;
      return b.position.y - a.position.y;
    });

    const merged: LightCandidate[] = [];
    const maxDistSq = CANDIDATE_MERGE_RADIUS * CANDIDATE_MERGE_RADIUS;

    for (let i = 0; i < sorted.length; i++) {
      const cand = sorted[i];
      let target: LightCandidate | null = null;
      let bestDistSq = maxDistSq;

      for (let j = 0; j < merged.length; j++) {
        const m = merged[j];
        const distSq = m.position.distanceToSquared(cand.position);
        if (distSq > bestDistSq) continue;

        // Keep opposite-facing windows on opposite sides of a thin wall distinct
        if (
          m.kind === 'window' &&
          cand.kind === 'window' &&
          m.outwardNormal.dot(cand.outwardNormal) < -0.5
        ) {
          continue;
        }

        bestDistSq = distSq;
        target = m;
      }

      if (!target) {
        merged.push({
          ...cand,
          position: cand.position.clone(),
          outwardNormal: cand.outwardNormal.clone(),
          color: cand.color.clone(),
        });
      } else if (target.kind === 'lantern' && cand.kind === 'window') {
        // Keep the hero lantern's exact position and color, gently boosting its prominence
        target.vertexCount += Math.round(cand.vertexCount * 0.25);
        target.clusterSpan = Math.max(target.clusterSpan, cand.clusterSpan);
      } else {
        const wTarget = target.priority * Math.max(1, target.vertexCount);
        const wCand = cand.priority * Math.max(1, cand.vertexCount);
        const wSum = wTarget + wCand;

        target.position
          .multiplyScalar(wTarget / wSum)
          .addScaledVector(cand.position, wCand / wSum);

        target.outwardNormal
          .multiplyScalar(wTarget / wSum)
          .addScaledVector(cand.outwardNormal, wCand / wSum);
        if (target.outwardNormal.lengthSq() > 1e-6) {
          target.outwardNormal.normalize();
        }

        if (cand.priority > target.priority) {
          target.color.copy(cand.color);
          target.priority = cand.priority;
        } else if (cand.priority === target.priority) {
          target.color.lerp(cand.color, wCand / wSum);
        }

        target.vertexCount += cand.vertexCount;
        target.clusterSpan = Math.max(target.clusterSpan, cand.clusterSpan);
        target.emissiveBoost = Math.max(target.emissiveBoost, cand.emissiveBoost);
        target.hasNativePointLight = target.hasNativePointLight || cand.hasNativePointLight;
      }
    }

    return merged;
  }

  private scoreCandidate(
    cand: LightCandidate,
    bounds: THREE.Box3,
    size: THREE.Vector3,
  ): number {
    const n = cand.outwardNormal;
    const isCameraFacing = n.z > -0.3 || n.x > -0.3;
    const facadeScore = isCameraFacing
      ? 1.0 + 0.35 * Math.max(0, n.z) + 0.25 * Math.max(0, n.x)
      : 0.65;

    const relY = THREE.MathUtils.clamp(
      (cand.position.y - bounds.min.y) / Math.max(1.0, size.y),
      0,
      1,
    );
    const heightBonus = 0.95 + 0.15 * relY;

    const sizeBonus =
      cand.kind === 'lantern'
        ? 0.25
        : Math.min(0.45, Math.log1p(cand.vertexCount) * 0.08 + Math.min(0.25, cand.clusterSpan * 0.14));

    return cand.priority * (1.0 + sizeBonus) * facadeScore * heightBonus;
  }

  private selectWithSpatialDiversity(
    candidates: LightCandidate[],
    buildingSize: THREE.Vector3,
  ): LightCandidate[] {
    if (candidates.length === 0) return [];

    const sorted = candidates.slice().sort((a, b) => {
      if (b.baseScore !== a.baseScore) return b.baseScore - a.baseScore;
      if (b.position.z !== a.position.z) return b.position.z - a.position.z;
      if (b.position.x !== a.position.x) return b.position.x - a.position.x;
      return b.position.y - a.position.y;
    });

    if (sorted.length <= MAX_LOCAL_LIGHTS) {
      return sorted;
    }

    const selected: LightCandidate[] = [sorted[0]];
    const remaining = sorted.slice(1);
    const spreadRef = Math.max(1.8, buildingSize.length() * 0.45);

    while (selected.length < MAX_LOCAL_LIGHTS && remaining.length > 0) {
      let bestIdx = 0;
      let bestCombined = -Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        let minDistSq = Infinity;
        for (let j = 0; j < selected.length; j++) {
          const dSq = cand.position.distanceToSquared(selected[j].position);
          if (dSq < minDistSq) minDistSq = dSq;
        }
        const spread = Math.min(1.0, Math.sqrt(minDistSq) / spreadRef);
        const combined = cand.baseScore * (0.28 + 0.72 * spread);
        if (combined > bestCombined) {
          bestCombined = combined;
          bestIdx = i;
        }
      }

      selected.push(remaining[bestIdx]);
      remaining.splice(bestIdx, 1);
    }

    return selected;
  }
}
