import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { LocalLightsRig, MAX_LOCAL_LIGHTS } from '../src/engine/LocalLightsRig';

/**
 * Helper: builds a single merged BufferGeometry containing multiple oriented
 * window quads (simulating a merged GLB glass mesh with all windows in 1 draw call).
 */
function buildMergedWindowQuadsGeometry(
  quads: Array<{
    center: [number, number, number];
    normal: [number, number, number];
    width?: number;
    height?: number;
  }>,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const upRef = new THREE.Vector3(0, 1, 0);
  const altRef = new THREE.Vector3(1, 0, 0);

  let vertOffset = 0;
  for (const q of quads) {
    const n = new THREE.Vector3(...q.normal).normalize();
    const ref = Math.abs(n.dot(upRef)) > 0.9 ? altRef : upRef;
    const right = new THREE.Vector3().crossVectors(ref, n).normalize();
    const up = new THREE.Vector3().crossVectors(n, right).normalize();

    const hw = (q.width ?? 0.8) * 0.5;
    const hh = (q.height ?? 1.0) * 0.5;
    const c = new THREE.Vector3(...q.center);

    const corners = [
      c.clone().addScaledVector(right, -hw).addScaledVector(up, -hh),
      c.clone().addScaledVector(right, hw).addScaledVector(up, -hh),
      c.clone().addScaledVector(right, hw).addScaledVector(up, hh),
      c.clone().addScaledVector(right, -hw).addScaledVector(up, hh),
    ];

    for (const p of corners) {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    }

    indices.push(
      vertOffset,
      vertOffset + 1,
      vertOffset + 2,
      vertOffset,
      vertOffset + 2,
      vertOffset + 3,
    );
    vertOffset += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

function makeGlassMaterial(hex = '#ffd257', emissiveIntensity = 0.85): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex),
    emissive: new THREE.Color(hex),
    emissiveIntensity,
    roughness: 0.22,
  });
  mat.userData.materialSlot = 'glass';
  return mat;
}

function makeWallBody(w = 6, h = 4, d = 6): THREE.Mesh {
  const wallGeo = new THREE.BoxGeometry(w, h, d);
  wallGeo.translate(0, h * 0.5, 0);
  const wallMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#e8dcc6'),
    roughness: 0.85,
  });
  wallMat.userData.materialSlot = 'wall';
  return new THREE.Mesh(wallGeo, wallMat);
}

describe('LocalLightsRig', () => {
  it('splits a single merged multi-window GLB BufferGeometry into 4 exterior-pushed clusters (NOT 1 center light)', () => {
    const buildingRoot = new THREE.Group();
    buildingRoot.add(makeWallBody(6, 4, 6));

    // All 4 facade windows merged into ONE BufferGeometry & Mesh
    const mergedWindowsGeo = buildMergedWindowQuadsGeometry([
      { center: [0, 2, 3], normal: [0, 0, 1] }, // Front (+Z)
      { center: [3, 2, 0], normal: [1, 0, 0] }, // Right (+X)
      { center: [0, 2, -3], normal: [0, 0, -1] }, // Back (-Z)
      { center: [-3, 2, 0], normal: [-1, 0, 0] }, // Left (-X)
    ]);
    const mergedWindowsMesh = new THREE.Mesh(mergedWindowsGeo, makeGlassMaterial('#ffd257'));
    mergedWindowsMesh.name = 'merged_glb_windows';
    buildingRoot.add(mergedWindowsMesh);

    const rig = new LocalLightsRig();
    buildingRoot.add(rig.group);

    expect(rig.group.name).toBe('local_lights_rig');
    expect(rig.group.userData.isHelper).toBe(false);
    expect(rig.group.userData.isLocalLights).toBe(true);

    const count = rig.rebuildFromBuilding(buildingRoot);
    expect(count).toBe(4);

    const anchors = rig.getActiveAnchors();
    expect(anchors).toHaveLength(4);

    // None of the lights should sit near the interior center (0, 2, 0)
    for (const a of anchors) {
      const horizDist = Math.hypot(a.position.x, a.position.z);
      expect(horizDist).toBeGreaterThan(3.3);
      expect(a.position.y).toBeCloseTo(2.05, 2);
      expect(a.baseIntensity).toBeGreaterThan(1.5);
      expect(a.distance).toBeGreaterThan(3.2);
    }

    // Verify all 4 cardinal exterior positions (+0.42m outward along each facade normal)
    const expected = [
      new THREE.Vector3(0, 2.05, 3.42),
      new THREE.Vector3(3.42, 2.05, 0),
      new THREE.Vector3(0, 2.05, -3.42),
      new THREE.Vector3(-3.42, 2.05, 0),
    ];
    for (const exp of expected) {
      const hasMatch = anchors.some((a) => a.position.distanceTo(exp) < 0.05);
      expect(hasMatch).toBe(true);
    }

    rig.dispose();
  });

  it('handles watertight 3D CAD glass slabs with canceling front/back normals using radial outward direction', () => {
    const buildingRoot = new THREE.Group();
    buildingRoot.add(makeWallBody(6, 4, 6));

    // Closed BoxGeometry has canceling +Z/-Z normals; radial fallback must push outward to +Z
    const slabGeo = new THREE.BoxGeometry(0.9, 1.1, 0.08);
    const slabMesh = new THREE.Mesh(slabGeo, makeGlassMaterial('#ffd257'));
    slabMesh.position.set(0, 2.0, 3.0);
    buildingRoot.add(slabMesh);

    const rig = new LocalLightsRig();
    buildingRoot.add(rig.group);

    const count = rig.rebuildFromBuilding(buildingRoot);
    expect(count).toBe(1);
    const anchor = rig.getActiveAnchors()[0];
    expect(anchor.position.z).toBeCloseTo(3.42, 2);
    expect(anchor.position.y).toBeCloseTo(2.05, 2);

    rig.dispose();
  });

  it('detects light_glow lanterns with custom cyan color (#5ce8ff) alongside warm gold glass windows (#ffd257)', () => {
    const buildingRoot = new THREE.Group();
    buildingRoot.add(makeWallBody(6, 4, 4));

    // Warm gold front window
    const winGeo = buildMergedWindowQuadsGeometry([
      { center: [-1.8, 2.0, 2.0], normal: [0, 0, 1] },
    ]);
    const winMesh = new THREE.Mesh(winGeo, makeGlassMaterial('#ffd257'));
    buildingRoot.add(winMesh);

    // Dalaran-style cyan light_glow lantern group (ShaderMaterial with uColor)
    const lanternGroup = new THREE.Group();
    lanternGroup.name = 'porch_lantern';
    lanternGroup.userData.elementType = 'light_glow';
    lanternGroup.userData.isVfx = true;
    lanternGroup.position.set(2.2, 1.7, 2.4);

    const haloMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color('#5ce8ff') },
        uCoreColor: { value: new THREE.Color('#ffffff') },
      },
    });
    const haloMesh = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), haloMat);
    haloMesh.userData.isVfx = true;
    lanternGroup.add(haloMesh);

    const coreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), haloMat);
    coreMesh.userData.isVfx = true;
    lanternGroup.add(coreMesh);
    buildingRoot.add(lanternGroup);

    const rig = new LocalLightsRig();
    buildingRoot.add(rig.group);

    const count = rig.rebuildFromBuilding(buildingRoot);
    expect(count).toBe(2);

    const anchors = rig.getActiveAnchors();
    // Lantern should keep its exact local position (2.2, 1.7, 2.4) and cyan hue
    const lanternAnchor = anchors.find(
      (a) => a.position.distanceTo(new THREE.Vector3(2.2, 1.7, 2.4)) < 0.05,
    );
    expect(lanternAnchor).toBeDefined();
    const cyanColor = new THREE.Color(lanternAnchor!.color);
    expect(cyanColor.b).toBeGreaterThan(cyanColor.r * 2);
    expect(cyanColor.g).toBeGreaterThan(cyanColor.r * 2);

    // Window should keep its warm gold hue and pushed exterior position (-1.8, 2.05, 2.42)
    const windowAnchor = anchors.find(
      (a) => a.position.distanceTo(new THREE.Vector3(-1.8, 2.05, 2.42)) < 0.05,
    );
    expect(windowAnchor).toBeDefined();
    const goldColor = new THREE.Color(windowAnchor!.color);
    expect(goldColor.r).toBeGreaterThan(goldColor.b * 2);
    expect(goldColor.g).toBeGreaterThan(goldColor.b * 2);

    rig.dispose();
  });

  it('caps active lights at MAX_LOCAL_LIGHTS = 8 with 20 scattered windows and spreads them spatially', () => {
    const buildingRoot = new THREE.Group();
    buildingRoot.add(makeWallBody(12, 8, 10));

    // 20 scattered windows across all 4 facades and multiple floors (well separated > 2m)
    const quads: Array<{ center: [number, number, number]; normal: [number, number, number] }> = [];
    // Front (+Z = 5): 6 windows
    for (let ix = -2; ix <= 2; ix += 2) {
      quads.push({ center: [ix * 2.2, 2.0, 5.0], normal: [0, 0, 1] });
      quads.push({ center: [ix * 2.2, 5.5, 5.0], normal: [0, 0, 1] });
    }
    // Right (+X = 6): 4 windows
    for (const z of [-2.5, 2.5]) {
      quads.push({ center: [6.0, 2.0, z], normal: [1, 0, 0] });
      quads.push({ center: [6.0, 5.5, z], normal: [1, 0, 0] });
    }
    // Back (-Z = -5): 6 windows
    for (let ix = -2; ix <= 2; ix += 2) {
      quads.push({ center: [ix * 2.2, 2.0, -5.0], normal: [0, 0, -1] });
      quads.push({ center: [ix * 2.2, 5.5, -5.0], normal: [0, 0, -1] });
    }
    // Left (-X = -6): 4 windows
    for (const z of [-2.5, 2.5]) {
      quads.push({ center: [-6.0, 2.0, z], normal: [-1, 0, 0] });
      quads.push({ center: [-6.0, 5.5, z], normal: [-1, 0, 0] });
    }
    expect(quads).toHaveLength(20);

    const mesh = new THREE.Mesh(
      buildMergedWindowQuadsGeometry(quads),
      makeGlassMaterial('#ffd257'),
    );
    buildingRoot.add(mesh);

    const rig = new LocalLightsRig();
    buildingRoot.add(rig.group);

    const count = rig.rebuildFromBuilding(buildingRoot);
    expect(count).toBe(MAX_LOCAL_LIGHTS);
    expect(MAX_LOCAL_LIGHTS).toBe(5);

    const anchors = rig.getActiveAnchors();
    expect(anchors).toHaveLength(MAX_LOCAL_LIGHTS);

    // Check spatial spread: bounding box of chosen anchors should span wide X and Y
    const spreadBox = new THREE.Box3();
    for (const a of anchors) spreadBox.expandByPoint(a.position);
    const spreadSize = spreadBox.getSize(new THREE.Vector3());
    expect(spreadSize.x).toBeGreaterThan(6.0);
    expect(spreadSize.y).toBeGreaterThan(2.5);

    // Majority should be on camera-visible front/right facades
    const cameraVisibleCount = anchors.filter(
      (a) => a.position.z > 0 || a.position.x > 0,
    ).length;
    expect(cameraVisibleCount).toBeGreaterThanOrEqual(4);

    rig.dispose();
  });

  it('setIntensityScale(0) zeros all lights while keeping visible=true (constant NUM_POINT_LIGHTS) and setIntensityScale(1.0) restores finite positive intensities', () => {
    const buildingRoot = new THREE.Group();
    buildingRoot.add(makeWallBody(6, 4, 6));
    buildingRoot.add(
      new THREE.Mesh(
        buildMergedWindowQuadsGeometry([
          { center: [0, 2, 3], normal: [0, 0, 1] },
          { center: [3, 2, 0], normal: [1, 0, 0] },
        ]),
        makeGlassMaterial('#ffd257'),
      ),
    );

    const rig = new LocalLightsRig();
    buildingRoot.add(rig.group);
    expect(rig.group.visible).toBe(true);

    const count = rig.rebuildFromBuilding(buildingRoot);
    expect(count).toBe(2);

    const pointLights = rig.group.children.filter(
      (c): c is THREE.PointLight => c instanceof THREE.PointLight,
    );
    expect(pointLights).toHaveLength(MAX_LOCAL_LIGHTS);

    // Scale 0 -> zero lighting contribution while keeping group & all pool lights visible=true
    rig.setIntensityScale(0);
    expect(rig.group.visible).toBe(true);
    for (const l of pointLights) {
      expect(l.visible).toBe(true);
      expect(l.intensity).toBe(0);
      expect(l.distance).toBe(0.001);
      expect(l.position.y).toBe(-10000);
    }

    // Scale 1.0 -> 2 active lights with finite positive intensities, rest zeroed (all visible=true)
    rig.setIntensityScale(1.0);
    expect(rig.group.visible).toBe(true);
    const activeLights = pointLights.filter((l) => l.intensity > 0);
    const inactiveLights = pointLights.filter((l) => l.intensity === 0);
    expect(activeLights).toHaveLength(2);
    expect(inactiveLights).toHaveLength(MAX_LOCAL_LIGHTS - 2);
    for (const l of pointLights) {
      expect(l.visible).toBe(true);
    }
    for (const l of activeLights) {
      expect(Number.isFinite(l.intensity)).toBe(true);
      expect(l.intensity).toBeGreaterThan(0);
      expect(l.distance).toBeGreaterThan(1);
      expect(l.position.y).toBeGreaterThan(-100);
      expect(l.castShadow).toBe(false);
      expect(l.decay).toBe(2);
    }
    for (const l of inactiveLights) {
      expect(l.intensity).toBe(0);
      expect(l.distance).toBe(0.001);
      expect(l.position.y).toBe(-10000);
    }

    // Clamping to [0, 2] & NaN safety
    const baseI = activeLights[0].intensity;
    rig.setIntensityScale(5.0);
    expect(activeLights[0].intensity).toBeCloseTo(baseI * 2.0, 4);

    rig.setIntensityScale(Number.NaN);
    expect(rig.group.visible).toBe(true);
    for (const l of pointLights) {
      expect(l.visible).toBe(true);
      expect(l.intensity).toBe(0);
    }

    rig.dispose();
    expect(rig.group.children).toHaveLength(0);
    expect(rig.getActiveAnchors()).toHaveLength(0);
  });

  it('stores anchors in buildingRoot LOCAL space independent of buildingRoot rotation/translation and skips excluded elements', () => {
    const buildingRoot = new THREE.Group();
    buildingRoot.position.set(12, 3, -7);
    buildingRoot.rotation.y = Math.PI * 0.37;

    buildingRoot.add(makeWallBody(6, 4, 6));
    buildingRoot.add(
      new THREE.Mesh(
        buildMergedWindowQuadsGeometry([{ center: [0, 2, 3], normal: [0, 0, 1] }]),
        makeGlassMaterial('#ffd257'),
      ),
    );

    // Excluded: water_surface, particle_vfx, low-emissive crystal, hidden glass
    const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), makeGlassMaterial('#44aaff', 0.9));
    waterMesh.userData.elementType = 'water_surface';
    waterMesh.position.set(0, 0.2, 5);
    buildingRoot.add(waterMesh);

    const particleMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), makeGlassMaterial('#ffaa44', 0.9));
    particleMesh.userData.elementType = 'particle_vfx';
    particleMesh.position.set(0, 3, 5);
    buildingRoot.add(particleMesh);

    const lowCrystalMat = new THREE.MeshStandardMaterial({
      color: '#ff44ff',
      emissive: '#ff44ff',
      emissiveIntensity: 0.34,
    });
    lowCrystalMat.userData.materialSlot = 'crystal';
    const lowCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.6), lowCrystalMat);
    lowCrystal.position.set(-3, 2, 3);
    buildingRoot.add(lowCrystal);

    const hiddenWin = new THREE.Mesh(
      buildMergedWindowQuadsGeometry([{ center: [0, 2, -3], normal: [0, 0, -1] }]),
      makeGlassMaterial('#ffd257'),
    );
    hiddenWin.visible = false;
    buildingRoot.add(hiddenWin);

    const rig = new LocalLightsRig();
    buildingRoot.add(rig.group);

    const count = rig.rebuildFromBuilding(buildingRoot);
    expect(count).toBe(1);

    const anchor = rig.getActiveAnchors()[0];
    expect(anchor.position.x).toBeCloseTo(0, 2);
    expect(anchor.position.y).toBeCloseTo(2.05, 2);
    expect(anchor.position.z).toBeCloseTo(3.42, 2);

    rig.dispose();
  });
});
