import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  arrayBufferToBase64,
  buildFourAngleMetadata,
  buildOrthoViewsMetadata,
  buildSpritesheetMetadata,
  computeAtlasLayout,
  exportObject3DToGlb,
} from '../src/engine/SceneExporter';

interface ParsedGlbJson {
  asset?: { version?: string };
  nodes?: Array<{ name?: string; mesh?: number }>;
  meshes?: Array<{
    name?: string;
    primitives?: Array<{
      attributes?: Record<string, number>;
      material?: number;
    }>;
  }>;
  materials?: Array<{
    name?: string;
    pbrMetallicRoughness?: {
      baseColorFactor?: number[];
      roughnessFactor?: number;
      metallicFactor?: number;
    };
  }>;
}

function parseGlbHeaderAndJson(buffer: ArrayBuffer): {
  magic: number;
  version: number;
  length: number;
  json: ParsedGlbJson;
} {
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const length = view.getUint32(8, true);

  const jsonChunkLength = view.getUint32(12, true);
  const jsonChunkType = view.getUint32(16, true);
  expect(jsonChunkType).toBe(0x4e4f534a); // 'JSON'

  const jsonBytes = new Uint8Array(buffer, 20, jsonChunkLength);
  const jsonText = new TextDecoder('utf-8').decode(jsonBytes).trim();
  const json = JSON.parse(jsonText) as ParsedGlbJson;
  return { magic, version, length, json };
}

function assertNonOverlappingSlots(
  rects: Array<{ x: number; y: number; w: number; h: number }>,
  totalWidth: number,
  totalHeight: number,
): void {
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(a.w).toBeGreaterThan(0);
    expect(a.h).toBeGreaterThan(0);
    expect(a.x + a.w).toBeLessThanOrEqual(totalWidth);
    expect(a.y + a.h).toBeLessThanOrEqual(totalHeight);

    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      const overlapsX = a.x < b.x + b.w && a.x + a.w > b.x;
      const overlapsY = a.y < b.y + b.h && a.y + a.h > b.y;
      expect(overlapsX && overlapsY).toBe(false);
    }
  }
}

describe('SceneExporter — GLB 3D export', () => {
  it('exports visible meshes with vertex colors, baked transforms & PBR materials while excluding hidden objects and helpers', async () => {
    const root = new THREE.Group();
    root.name = 'test_building_root';

    // 1. Visible mesh inside a transformed child group with vertex colors & PBR material
    const towerGroup = new THREE.Group();
    towerGroup.position.set(2, 1.5, -1);
    towerGroup.rotation.y = Math.PI / 4;
    towerGroup.scale.set(1.2, 1.5, 1.2);

    const wallGeo = new THREE.BoxGeometry(1, 2, 1);
    const posCount = wallGeo.getAttribute('position').count;
    const colors = new Float32Array(posCount * 3);
    for (let i = 0; i < posCount; i++) {
      colors[i * 3] = 0.85;
      colors[i * 3 + 1] = 0.78;
      colors[i * 3 + 2] = 0.7;
    }
    wallGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const wallMat = new THREE.MeshStandardMaterial({
      name: 'stone_wall_mat',
      color: new THREE.Color('#c8a878'),
      roughness: 0.65,
      metalness: 0.15,
      vertexColors: true,
    });
    const visibleWall = new THREE.Mesh(wallGeo, wallMat);
    visibleWall.name = 'visible_wall_mesh';
    towerGroup.add(visibleWall);
    root.add(towerGroup);

    // 2. Visible InstancedMesh (e.g. foliage scatter) with per-instance color
    const leafGeo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
    const leafMat = new THREE.MeshStandardMaterial({
      name: 'foliage_mat',
      color: new THREE.Color('#6aa84f'),
      roughness: 0.8,
      metalness: 0.0,
    });
    const instMesh = new THREE.InstancedMesh(leafGeo, leafMat, 2);
    instMesh.name = 'visible_foliage_instanced';
    const m0 = new THREE.Matrix4().makeTranslation(-1, 0.2, 0.5);
    const m1 = new THREE.Matrix4().makeTranslation(1, 0.4, -0.5);
    instMesh.setMatrixAt(0, m0);
    instMesh.setMatrixAt(1, m1);
    instMesh.setColorAt(0, new THREE.Color('#7bc96f'));
    instMesh.setColorAt(1, new THREE.Color('#4f9e48'));
    root.add(instMesh);

    // 3. Hidden mesh (must be excluded)
    const hiddenMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: '#ff0000' }),
    );
    hiddenMesh.name = 'excluded_hidden_mesh';
    hiddenMesh.visible = false;
    root.add(hiddenMesh);

    // 4. Hidden group with visible child (entire subtree must be excluded)
    const hiddenGroup = new THREE.Group();
    hiddenGroup.name = 'excluded_hidden_group';
    hiddenGroup.visible = false;
    const childInHidden = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: '#00ff00' }),
    );
    childInHidden.name = 'excluded_child_in_hidden_group';
    hiddenGroup.add(childInHidden);
    root.add(hiddenGroup);

    // 5. Helpers, gizmos, sprites, points, and shadow catchers (all must be excluded)
    const gridHelper = new THREE.GridHelper(10, 10);
    gridHelper.name = 'excluded_grid_helper';
    root.add(gridHelper);

    const boxHelper = new THREE.BoxHelper(visibleWall, 0x4d88ff);
    boxHelper.name = 'excluded_box_helper';
    root.add(boxHelper);

    const lineSegs = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0xffffff }),
    );
    lineSegs.name = 'excluded_gizmo_lines';
    root.add(lineSegs);

    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xffff00 }));
    sprite.name = 'excluded_sprite';
    root.add(sprite);

    const points = new THREE.Points(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 1, 0)]),
      new THREE.PointsMaterial({ color: 0xffffff }),
    );
    points.name = 'excluded_points';
    root.add(points);

    const shadowCatcherByName = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.ShadowMaterial({ opacity: 0.3 }),
    );
    shadowCatcherByName.name = 'groundShadowCatcher';
    root.add(shadowCatcherByName);

    const shadowCatcherByTag = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshStandardMaterial({ color: 0x000000 }),
    );
    shadowCatcherByTag.name = 'excluded_tagged_shadow_catcher';
    shadowCatcherByTag.userData.isShadowCatcher = true;
    root.add(shadowCatcherByTag);

    const glb = await exportObject3DToGlb(root);
    expect(glb).toBeInstanceOf(ArrayBuffer);
    expect(glb.byteLength).toBeGreaterThan(100);

    const { magic, version, length, json } = parseGlbHeaderAndJson(glb);
    expect(magic).toBe(0x46546c67); // 'glTF'
    expect(version).toBe(2);
    expect(length).toBe(glb.byteLength);
    expect(json.asset?.version).toBe('2.0');

    const meshNames = (json.meshes ?? []).map((m) => m.name).filter(Boolean);
    const nodeNames = (json.nodes ?? []).map((n) => n.name).filter(Boolean);

    // Included visible meshes (Three.js GLTFExporter stores mesh.name on glTF nodes)
    expect(nodeNames).toContain('visible_wall_mesh');
    expect(nodeNames).toContain('visible_foliage_instanced');
    expect(json.meshes?.length).toBe(2);

    // Excluded hidden & helper objects
    for (const forbidden of [
      'excluded_hidden_mesh',
      'excluded_hidden_group',
      'excluded_child_in_hidden_group',
      'excluded_grid_helper',
      'excluded_box_helper',
      'excluded_gizmo_lines',
      'excluded_sprite',
      'excluded_points',
      'groundShadowCatcher',
      'excluded_tagged_shadow_catcher',
    ]) {
      expect(meshNames).not.toContain(forbidden);
      expect(nodeNames).not.toContain(forbidden);
    }

    // Verify vertex colors (COLOR_0) preserved on both standard mesh and baked instanced mesh
    const wallNode = json.nodes?.find((n) => n.name === 'visible_wall_mesh');
    expect(wallNode?.mesh).toBeTypeOf('number');
    const wallExportMesh = json.meshes?.[wallNode!.mesh!];
    expect(wallExportMesh?.primitives?.[0]?.attributes?.POSITION).toBeTypeOf('number');
    expect(wallExportMesh?.primitives?.[0]?.attributes?.NORMAL).toBeTypeOf('number');
    expect(wallExportMesh?.primitives?.[0]?.attributes?.COLOR_0).toBeTypeOf('number');

    const foliageNode = json.nodes?.find((n) => n.name === 'visible_foliage_instanced');
    expect(foliageNode?.mesh).toBeTypeOf('number');
    const foliageExportMesh = json.meshes?.[foliageNode!.mesh!];
    expect(foliageExportMesh?.primitives?.[0]?.attributes?.COLOR_0).toBeTypeOf('number');

    // Verify PBR material roughness/metalness preserved
    const exportedWallMat = json.materials?.find((m) => m.name === 'stone_wall_mat');
    expect(exportedWallMat?.pbrMetallicRoughness?.roughnessFactor).toBeCloseTo(0.65, 3);
    expect(exportedWallMat?.pbrMetallicRoughness?.metallicFactor).toBeCloseTo(0.15, 3);
    expect(exportedWallMat?.pbrMetallicRoughness?.baseColorFactor?.length).toBe(4);

    // Verify base64 helper works cleanly on the resulting GLB buffer
    const b64 = arrayBufferToBase64(glb);
    expect(b64.startsWith('Z2xURg')).toBe(true); // 'glTF' in base64

    // Source geometry/materials remain usable and untouched
    expect(visibleWall.geometry.getAttribute('position').count).toBe(posCount);
    expect(visibleWall.visible).toBe(true);

    // Cleanup test resources
    wallGeo.dispose();
    wallMat.dispose();
    leafGeo.dispose();
    leafMat.dispose();
  });
});

describe('SceneExporter — Atlas layout & metadata builders', () => {
  it('computes exact 2x2 non-overlapping layout for 4 angles', () => {
    const layout = computeAtlasLayout(4, 512, 2);
    expect(layout.cols).toBe(2);
    expect(layout.rows).toBe(2);
    expect(layout.width).toBe(1024);
    expect(layout.height).toBe(1024);
    expect(layout.slots).toEqual([
      { index: 0, col: 0, row: 0, x: 0, y: 0, w: 512, h: 512 },
      { index: 1, col: 1, row: 0, x: 512, y: 0, w: 512, h: 512 },
      { index: 2, col: 0, row: 1, x: 0, y: 512, w: 512, h: 512 },
      { index: 3, col: 1, row: 1, x: 512, y: 512, w: 512, h: 512 },
    ]);
    assertNonOverlappingSlots(layout.slots, layout.width, layout.height);

    // Default cols for count=4 also produces 2x2
    const autoLayout = computeAtlasLayout(4, 1024);
    expect(autoLayout.cols).toBe(2);
    expect(autoLayout.rows).toBe(2);
    expect(autoLayout.width).toBe(2048);
    expect(autoLayout.height).toBe(2048);
  });

  it('computes clean non-overlapping grids for 8, 12, 16, and 24 spritesheet frames', () => {
    const cases: Array<{ count: number; tile: 256 | 512; expectedCols: number; expectedRows: number }> = [
      { count: 8, tile: 256, expectedCols: 4, expectedRows: 2 },
      { count: 12, tile: 256, expectedCols: 4, expectedRows: 3 },
      { count: 16, tile: 512, expectedCols: 4, expectedRows: 4 },
      { count: 24, tile: 256, expectedCols: 6, expectedRows: 4 },
    ];

    for (const c of cases) {
      const layout = computeAtlasLayout(c.count, c.tile);
      expect(layout.cols).toBe(c.expectedCols);
      expect(layout.rows).toBe(c.expectedRows);
      expect(layout.width).toBe(c.expectedCols * c.tile);
      expect(layout.height).toBe(c.expectedRows * c.tile);
      expect(layout.slots.length).toBe(c.count);
      expect(layout.cols * layout.rows).toBeGreaterThanOrEqual(c.count);
      for (const s of layout.slots) {
        expect(s.w).toBe(c.tile);
        expect(s.h).toBe(c.tile);
      }
      assertNonOverlappingSlots(layout.slots, layout.width, layout.height);
    }

    const empty = computeAtlasLayout(0, 256);
    expect(empty.cols).toBe(0);
    expect(empty.rows).toBe(0);
    expect(empty.slots).toEqual([]);
  });

  it('builds valid TexturePacker/Unity/Godot metadata for 4-angle atlas', () => {
    const tile = 1024;
    const layout = computeAtlasLayout(4, tile, 2);
    const angles = [
      { label: 'N', deg: 0 },
      { label: 'E', deg: 90 },
      { label: 'S', deg: 180 },
      { label: 'W', deg: 270 },
    ];

    const meta = buildFourAngleMetadata({
      image: 'tower_4views_1024.png',
      tileSize: tile,
      width: layout.width,
      height: layout.height,
      cols: layout.cols,
      rows: layout.rows,
      frames: angles.map((a, i) => ({
        label: a.label,
        deg: a.deg,
        x: layout.slots[i].x,
        y: layout.slots[i].y,
        w: layout.slots[i].w,
        h: layout.slots[i].h,
      })),
    });

    expect(meta.meta.app).toBe('sxz-simple-builder');
    expect(meta.meta.type).toBe('four_angles');
    expect(meta.meta.image).toBe('tower_4views_1024.png');
    expect(meta.meta.size).toEqual({ w: 2048, h: 2048 });
    expect(meta.meta.grid).toEqual({ cols: 2, rows: 2 });
    expect(meta.meta.angles).toEqual([0, 90, 180, 270]);
    expect(meta.frames.length).toBe(4);
    expect(meta.frames.map((f) => f.label)).toEqual(['N', 'E', 'S', 'W']);
    expect(meta.frames.map((f) => f.deg)).toEqual([0, 90, 180, 270]);

    assertNonOverlappingSlots(
      meta.frames.map((f) => f.frame),
      meta.meta.size.w,
      meta.meta.size.h,
    );

    // Must serialize & round-trip cleanly as JSON
    const parsed = JSON.parse(JSON.stringify(meta));
    expect(parsed.frames[3].frame).toEqual({ x: 1024, y: 1024, w: 1024, h: 1024 });
  });

  it('builds valid TexturePacker/Unity/Godot metadata for VFX spritesheet', () => {
    const frameCount = 12;
    const tile = 256;
    const layout = computeAtlasLayout(frameCount, tile);

    const meta = buildSpritesheetMetadata({
      image: 'fountain_vfx_12f.png',
      tileSize: tile,
      width: layout.width,
      height: layout.height,
      cols: layout.cols,
      rows: layout.rows,
      fps: 24,
      loopFrames: 48,
      frames: layout.slots.map((slot, i) => ({
        label: `frame_${String(i).padStart(2, '0')}`,
        vfxFrame: Math.round((i * 48) / frameCount) % 48,
        x: slot.x,
        y: slot.y,
        w: slot.w,
        h: slot.h,
      })),
    });

    expect(meta.meta.app).toBe('sxz-simple-builder');
    expect(meta.meta.type).toBe('vfx_spritesheet');
    expect(meta.meta.fps).toBe(24);
    expect(meta.meta.frameCount).toBe(12);
    expect(meta.meta.loopFrames).toBe(48);
    expect(meta.meta.grid).toEqual({ cols: 4, rows: 3 });
    expect(meta.meta.size).toEqual({ w: 1024, h: 768 });
    expect(meta.frames.length).toBe(12);
    expect(meta.frames[0].vfxFrame).toBe(0);
    expect(meta.frames[6].vfxFrame).toBe(24);
    expect(meta.frames[11].vfxFrame).toBe(44);

    assertNonOverlappingSlots(
      meta.frames.map((f) => f.frame),
      meta.meta.size.w,
      meta.meta.size.h,
    );
  });

  it('builds valid 3x2 metadata for 5 strict orthographic views (front, rear, left, right, top)', () => {
    const tile = 512;
    const layout = computeAtlasLayout(5, tile, 3);
    const views = [
      { view: 'front' as const, label: 'front' },
      { view: 'rear' as const, label: 'rear' },
      { view: 'left' as const, label: 'left' },
      { view: 'right' as const, label: 'right' },
      { view: 'top' as const, label: 'top' },
    ];

    const meta = buildOrthoViewsMetadata({
      image: 'keep_ortho_5views_512.png',
      tileSize: tile,
      width: layout.width,
      height: layout.height,
      cols: layout.cols,
      rows: layout.rows,
      frames: views.map((v, i) => ({
        view: v.view,
        label: v.label,
        x: layout.slots[i].x,
        y: layout.slots[i].y,
        w: layout.slots[i].w,
        h: layout.slots[i].h,
      })),
    });

    expect(meta.meta.app).toBe('sxz-simple-builder');
    expect(meta.meta.type).toBe('ortho_turnaround');
    expect(meta.meta.grid).toEqual({ cols: 3, rows: 2 });
    expect(meta.meta.size).toEqual({ w: 1536, h: 1024 });
    expect(meta.frames.length).toBe(5);
    expect(meta.frames.map((f) => f.filename)).toEqual([
      'front.png',
      'rear.png',
      'left.png',
      'right.png',
      'top.png',
    ]);
    expect(meta.frames[4].frame).toEqual({ x: 512, y: 512, w: 512, h: 512 });

    assertNonOverlappingSlots(
      meta.frames.map((f) => f.frame),
      meta.meta.size.w,
      meta.meta.size.h,
    );
  });
});
