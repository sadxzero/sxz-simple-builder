import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpToolHandlers } from '../mcp-server/tools';
import { createBuildingMcpServer } from '../mcp-server/index';
import { createBridgeServer } from '../server/index';
import { GENERATOR_TYPES } from '../src/types/blueprint';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

function makeSyntheticBuildingPng(
  size = 64,
  roofRgb: [number, number, number] = [52, 54, 125],
  wallRgb: [number, number, number] = [220, 209, 188],
  plinthRgb: [number, number, number] = [138, 134, 132],
): Buffer {
  const bpp = 3;
  const rowBytes = size * bpp;
  const raw = Buffer.alloc((rowBytes + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowOff = y * (rowBytes + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      let r = 255;
      let g = 255;
      let b = 255;
      const nx = x / size;
      const ny = y / size;
      if (ny >= 0.14 && ny < 0.44) {
        const halfW = 0.04 + ((ny - 0.14) / 0.30) * 0.34;
        if (Math.abs(nx - 0.5) <= halfW) {
          [r, g, b] = roofRgb;
        }
      } else if (ny >= 0.44 && ny < 0.78 && Math.abs(nx - 0.5) <= 0.30) {
        [r, g, b] = wallRgb;
      } else if (ny >= 0.78 && ny < 0.88 && Math.abs(nx - 0.5) <= 0.33) {
        [r, g, b] = plinthRgb;
      }
      const p = rowOff + 1 + x * 3;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(zlib.crc32(body) >>> 0, 0);
    return Buffer.concat([lenBuf, body, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('MCP Tool Handlers (offline disk + bridge resilience)', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-bldg-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('creates, patches, lists, updates studio params, applies textures, and reads buildings directly on disk when bridge is offline', async () => {
    const tools = createMcpToolHandlers({
      rootDir: tmpDir,
      bridgeUrl: 'http://127.0.0.1:59999',
    });

    const schema = await tools.get_building_schema();
    expect(schema.generators).toContain('facade_wall');
    expect(schema.generators).toContain('floating_rock_island');
    expect(schema.generators).toContain('curved_arcade_ring');
    expect(schema.generators).toContain('ornate_crown');
    expect(schema.generators).toContain('water_surface');
    expect(schema.generators).toContain('organic_timber');
    expect(schema.generators).toContain('layered_rock');
    expect(schema.generators).toContain('light_glow');
    expect(schema.generators).toContain('particle_vfx');
    expect(schema.generators).toContain('chamfer_block');
    expect(schema.generators).toContain('profile_sweep');
    expect(schema.generators).toContain('arch_detail');
    expect(schema.generators).toContain('polygon_mesh');
    expect(schema.generators).toContain('loft_mesh');
    expect(schema.generators).toContain('foliage_scatter');
    expect(schema.generators).toContain('ivy_scatter');
    expect(schema.generators).toHaveLength(38);
    expect(Object.keys(schema.generatorParams).sort()).toEqual([...GENERATOR_TYPES].sort());
    for (const gen of GENERATOR_TYPES) {
      expect(typeof schema.generatorParams[gen]).toBe('string');
      expect(schema.generatorParams[gen].trim().length).toBeGreaterThan(5);
    }
    expect(schema.materialLayers).toBeDefined();
    expect(schema.materialLayers.colorLayer).toContain('vertical_gradient');
    expect(schema.materialLayers.pbrLayer).toContain('tintStrength');
    expect(schema.materialLayers.stylizedLayer).toContain('emissiveGlowIntensity');
    expect(schema.materialLayers.stylizedLayer).toContain('foliageHueRange');
    expect(schema.lightingTerminatorAndBloom).toBeDefined();
    expect(schema.lightingTerminatorAndBloom.terminator).toContain('terminatorSharpness');
    expect(schema.lightingTerminatorAndBloom.selectiveBloom).toContain('bloomThreshold');
    expect(schema.foliageScatter).toBeDefined();
    expect(schema.foliageScatter.keyParams).toContain('hugWalls');
    expect(schema.proceduralSurfaces).toContain('wood_grain');
    expect(schema.proceduralSurfaces).toContain('stone_moss');
    expect(schema.materialSlots).toContain('crystal');
    expect(schema.camera.facadeAngleDeg).toBe(25);
    expect(schema.camera.rightWallAngleDeg).toBe(50);

    const created = await tools.create_or_update_building({
      blueprint: {
        slug: 'bakery',
        name: 'Bakery',
        footprint: { width: 3, depth: 3 },
        elements: [
          {
            id: 'base',
            name: 'Base',
            type: 'masonry_base',
            category: 'structure',
            position: [0, 0, 0],
            params: { width: 3, depth: 3, height: 0.4 },
          },
        ],
      },
    });
    expect(created.ok).toBe(true);
    expect(created.bridgeSynced).toBe(false);

    const list = await tools.list_buildings();
    expect(list.buildings.map((b) => b.slug)).toContain('bakery');

    await tools.patch_elements({
      slug: 'bakery',
      operations: [
        {
          op: 'add',
          element: {
            id: 'tree-1',
            name: 'Tree',
            type: 'stylized_tree',
            category: 'foliage',
            position: [-1, 0.4, 1],
            params: { height: 1.4 },
          },
        },
      ],
    });

    const paramsRes = await tools.set_studio_params({
      slug: 'bakery',
      detailLevel: 60,
      showGrid: false,
      cameraPreset: 'isometric',
      buildingRotationY: 90,
      lighting: { sunAzimuth: -30, aoIntensity: 2.6 },
    });
    expect(paramsRes.ok).toBe(true);
    expect(paramsRes.studioState.detailLevel).toBe(60);
    expect(paramsRes.studioState.showGrid).toBe(false);
    expect(paramsRes.studioState.lighting.sunAzimuth).toBe(-30);
    expect(paramsRes.studioState.camera.preset).toBe('isometric');
    expect(paramsRes.studioState.buildingRotationY).toBe(90);

    // Non-destructive bake_building_copy creates a new building without touching original blueprint.json
    const origBakeryPath = path.join(tmpDir, 'buildings', 'bakery', 'blueprint.json');
    const origBakeryBytes = await fs.readFile(origBakeryPath);
    const bakedCopy = await tools.bake_building_copy({
      slug: 'bakery',
      newName: 'Bakery Baked',
    });
    expect(bakedCopy.ok).toBe(true);
    expect(bakedCopy.originalSlug).toBe('bakery');
    expect(bakedCopy.slug).toBe('bakery-baked-1');
    expect(bakedCopy.blueprint.name).toBe('Bakery Baked');
    expect(bakedCopy.blueprint.defaultDetailLevel).toBe(60);
    expect(bakedCopy.studioState.buildingRotationY).toBe(0);
    expect(bakedCopy.studioState.camera.preset).toBe('isometric');
    expect(bakedCopy.bridgeSynced).toBe(false);
    const afterBakeryBytes = await fs.readFile(origBakeryPath);
    expect(Buffer.compare(origBakeryBytes, afterBakeryBytes)).toBe(0);

    // Apply texture from a local PNG file on disk to an element AND via base64 to a material slot
    const localPngPath = path.join(tmpDir, 'source-brick.png');
    await fs.writeFile(localPngPath, Buffer.from(TINY_PNG_BASE64, 'base64'));

    const texEl = await tools.apply_texture({
      slug: 'bakery',
      targetType: 'element',
      targetId: 'base',
      sourcePath: localPngPath,
      textureConfig: { repeat: [2, 2], normalStrength: 2.0 },
    });
    expect(texEl.ok).toBe(true);
    expect(texEl.textureUrl).toBe('/api/buildings/bakery/textures/source-brick.png');

    const texSlot = await tools.apply_texture({
      slug: 'bakery',
      targetType: 'materialSlot',
      targetId: 'wall',
      filename: 'plaster.png',
      base64: TINY_PNG_BASE64,
    });
    expect(texSlot.ok).toBe(true);
    expect(texSlot.textureUrl).toBe('/api/buildings/bakery/textures/plaster.png');

    const scene = await tools.get_active_scene({ slug: 'bakery' });
    expect(scene.mergedElements).toHaveLength(2);
    expect(scene.effectiveDetailLevel).toBe(60);
    expect(scene.studioState.elementOverrides['base']?.customMaterial?.texture?.url).toBe(
      '/api/buildings/bakery/textures/source-brick.png',
    );
    expect(scene.studioState.materialOverrides['wall']?.texture?.url).toBe(
      '/api/buildings/bakery/textures/plaster.png',
    );
    expect(scene.textures).toContain('source-brick.png');
    expect(scene.textures).toContain('plaster.png');
  });

  it('returns actionable error for capture_preview and export_png when Studio bridge is unreachable (Review Focus #5)', async () => {
    const tools = createMcpToolHandlers({
      rootDir: tmpDir,
      bridgeUrl: 'http://127.0.0.1:59999',
    });

    const expRes = await tools.export_png({ slug: 'bakery', resolution: 1024 });
    expect(expRes.ok).toBe(false);
    expect(expRes.error).toMatch(/Studio/i);

    const capRes = await tools.capture_preview({ slug: 'bakery', resolution: 512 });
    expect(capRes.ok).toBe(false);
    expect(capRes.error).toMatch(/Studio/i);
  });

  it('syncs live with running Bridge server and relays capture_preview / export_png through connected Studio tab', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const bridgeUrl = `http://127.0.0.1:${port}`;
    const tools = createMcpToolHandlers({ rootDir: tmpDir, bridgeUrl });

    let ws: WebSocket | null = null;
    try {
      const created = await tools.create_or_update_building({
        blueprint: {
          slug: 'tower-demo',
          name: 'Tower Demo',
          footprint: { width: 3, depth: 3 },
          elements: [
            {
              id: 't1',
              name: 'Tower',
              type: 'round_tower',
              category: 'structure',
              position: [0, 0, 0],
              params: { radius: 0.6, height: 2.5 },
            },
          ],
        },
      });
      expect(created.bridgeSynced).toBe(true);

      // Without browser tab connected, render tools fail fast via HTTP 503
      const noTabRes = await tools.capture_preview({ slug: 'tower-demo', resolution: 512 });
      expect(noTabRes.ok).toBe(false);
      expect(noTabRes.error).toMatch(/Studio browser tab/i);

      // Connect simulated Studio tab over WS
      ws = await new Promise<WebSocket>((resolve, reject) => {
        const sock = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        sock.once('open', () => resolve(sock));
        sock.once('error', reject);
      });
      ws.send(JSON.stringify({ type: 'hello', activeSlug: 'tower-demo' }));
      await new Promise((r) => setTimeout(r, 40));

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; requestId?: string };
        if (msg.type === 'render_request' && msg.requestId) {
          ws!.send(
            JSON.stringify({
              type: 'render_response',
              requestId: msg.requestId,
              ok: true,
              dataUrl: TINY_PNG_DATA_URL,
            }),
          );
        }
      });

      const cap = await tools.capture_preview({ slug: 'tower-demo', resolution: 512 });
      expect(cap.ok).toBe(true);
      expect(cap.path).toBeTruthy();

      const exp = await tools.export_png({ slug: 'tower-demo', resolution: 2048 });
      expect(exp.ok).toBe(true);
      expect(exp.filename).toBe('tower-demo_2048.png');

      // Live Bridge bake_building_copy syncs through Bridge and preserves original
      const origTowerPath = path.join(tmpDir, 'buildings', 'tower-demo', 'blueprint.json');
      const origTowerBytes = await fs.readFile(origTowerPath);
      const bakedLive = await tools.bake_building_copy({ slug: 'tower-demo' });
      expect(bakedLive.ok).toBe(true);
      expect(bakedLive.bridgeSynced).toBe(true);
      expect(bakedLive.originalSlug).toBe('tower-demo');
      expect(bakedLive.slug).toBe('tower-demo-baked-1');
      expect(Buffer.compare(origTowerBytes, await fs.readFile(origTowerPath))).toBe(0);
    } finally {
      ws?.close();
      await bridge.close();
    }
  });

  it('supports v0.69 tools: set_material_layers, manage_groups, scatter_foliage, build_polygon_mesh, group apply_texture, and reactive usedMaterialSlots', async () => {
    const tools = createMcpToolHandlers({
      rootDir: tmpDir,
      bridgeUrl: 'http://127.0.0.1:59999',
    });

    await tools.create_or_update_building({
      blueprint: {
        slug: 'cottage',
        name: 'Cozy Cottage',
        footprint: { width: 5, depth: 4 },
        elements: [
          {
            id: 'base',
            name: 'Base',
            type: 'masonry_base',
            category: 'structure',
            groupId: 'foundation',
            position: [0, 0, 0],
            params: { width: 4, depth: 3, height: 0.45 },
          },
          {
            id: 'walls',
            name: 'Walls',
            type: 'facade_wall',
            category: 'structure',
            groupId: 'main_house',
            position: [0, 0.45, 0],
            params: { width: 3.4, height: 1.8, depth: 2.5 },
          },
        ],
      },
    });

    // 1. Reactive usedMaterialSlots + effectiveGroups in get_active_scene
    const initialScene = await tools.get_active_scene({ slug: 'cottage' });
    const usedSlotNames = initialScene.usedMaterialSlots.map((s) => s.slot);
    expect(usedSlotNames).toContain('stone');
    expect(usedSlotNames).toContain('wall');
    expect(usedSlotNames).not.toContain('crystal');
    expect(Object.keys(initialScene.effectiveGroups)).toContain('cat:grp:foundation');
    expect(Object.keys(initialScene.effectiveGroups)).toContain('cat:grp:main_house');

    // 2. set_material_layers independently toggles Layer 1 & Layer 3 without clobbering siblings + supports blueprint scope
    const l1Res = await tools.set_material_layers({
      slug: 'cottage',
      targetType: 'materialSlot',
      targetId: 'foliage',
      scope: 'blueprint',
      label: 'Кроны деревьев',
      colorLayer: { enabled: true, fillMode: 'vertical_gradient', gradientTopColor: '#98db52', gradientBottomColor: '#2d6126' },
      stylizedLayer: {
        enabled: true,
        foliageHueRange: 0.14,
        foliageSatRange: 0.24,
        foliageValRange: 0.3,
        foliageCrownGradient: 0.55,
      },
    });
    expect(l1Res.ok).toBe(true);
    expect(l1Res.scope).toBe('blueprint');
    expect(l1Res.effectiveOverride?.stylizedLayer?.foliageHueRange).toBe(0.14);

    // Follow-up layer patch on studioState preserves earlier sibling layers & reassigns element materialSlot
    const elMatRes = await tools.set_material_layers({
      slug: 'cottage',
      targetType: 'element',
      targetId: 'walls',
      materialSlot: 'stone',
      colorLayer: { enabled: true, roughness: 0.9 },
    });
    expect(elMatRes.ok).toBe(true);
    await tools.set_material_layers({
      slug: 'cottage',
      targetType: 'element',
      targetId: 'walls',
      stylizedLayer: { enabled: true, handPaintStrength: 0.55, edgeWear: 0.35 },
    });
    const afterMat = await tools.get_active_scene({ slug: 'cottage' });
    expect(afterMat.studioState.elementOverrides['walls']?.materialSlot).toBe('stone');
    expect(afterMat.studioState.elementOverrides['walls']?.customMaterial?.colorLayer?.roughness).toBe(0.9);
    expect(afterMat.studioState.elementOverrides['walls']?.customMaterial?.stylizedLayer?.edgeWear).toBe(0.35);

    // 3. apply_texture on a group populates Layer 2 (pbrLayer) cleanly
    const grpTex = await tools.apply_texture({
      slug: 'cottage',
      targetType: 'group',
      targetId: 'cat:grp:main_house',
      base64: TINY_PNG_BASE64,
      filename: 'plaster_grp.png',
      blendMode: 'multiply',
      tintStrength: 0.75,
    });
    expect(grpTex.ok).toBe(true);
    expect(grpTex.studioState.groups['cat:grp:main_house']?.customMaterial?.pbrLayer?.enabled).toBe(true);
    expect(grpTex.studioState.groups['cat:grp:main_house']?.customMaterial?.pbrLayer?.tintStrength).toBe(0.75);

    // 4. manage_groups: merge auto-categories into a super-group, transform, duplicate, and ungroup
    const mergedGrp = await tools.manage_groups({
      slug: 'cottage',
      action: 'merge_groups',
      name: 'Весь дом',
      groupIds: ['cat:grp:foundation', 'cat:grp:main_house'],
    });
    expect(mergedGrp.ok).toBe(true);
    expect(mergedGrp.groupId).toBeTruthy();
    expect(mergedGrp.groups['cat:grp:foundation']?.parentGroupId).toBe(mergedGrp.groupId);
    expect(mergedGrp.groups['cat:grp:main_house']?.parentGroupId).toBe(mergedGrp.groupId);

    const dupGrp = await tools.manage_groups({
      slug: 'cottage',
      action: 'duplicate',
      groupId: 'cat:grp:main_house',
      offset: [2, 0, 0],
    });
    expect(dupGrp.ok).toBe(true);
    expect(dupGrp.duplicatedIds?.length).toBe(1);

    const ungrouped = await tools.manage_groups({
      slug: 'cottage',
      action: 'ungroup',
      groupId: mergedGrp.groupId,
    });
    expect(ungrouped.ok).toBe(true);
    expect(ungrouped.groups['cat:grp:foundation']?.parentGroupId).toBeUndefined();

    // 5. build_polygon_mesh from 2D contour + extrudeTop
    const polyRes = await tools.build_polygon_mesh({
      slug: 'cottage',
      elementId: 'custom-l-wing',
      name: 'Г-образная пристройка',
      groupId: 'main_house',
      position: [2.2, 0, 0],
      materialSlot: 'wall',
      contour2D: [
        [-0.6, -0.6],
        [-0.6, 0.6],
        [0.6, 0.6],
        [0.6, 0.0],
        [0.0, 0.0],
        [0.0, -0.6],
      ],
      height: 1.2,
      taperTop: 0.9,
      edgeBevel: 0.03,
      creaseAngle: 35,
    });
    expect(polyRes.ok).toBe(true);
    expect(polyRes.operation).toBe('added');
    expect(polyRes.vertexCount).toBeGreaterThanOrEqual(12);
    expect(polyRes.faceCount).toBeGreaterThanOrEqual(8);

    const extrudedRes = await tools.build_polygon_mesh({
      slug: 'cottage',
      elementId: 'custom-l-wing',
      extrudeTop: { height: 0.6, scale: 0.7 },
    });
    expect(extrudedRes.ok).toBe(true);
    expect(extrudedRes.operation).toBe('updated');
    expect(extrudedRes.faceCount).toBeGreaterThan(polyRes.faceCount);

    // 6. scatter_foliage: upsert + bake into editable stylized_tree/stylized_bush elements
    const scatterRes = await tools.scatter_foliage({
      slug: 'cottage',
      seed: 77,
      density: 1.0,
      treeDensity: 0.8,
      bushDensity: 0.9,
      hugWalls: true,
    });
    expect(scatterRes.ok).toBe(true);
    expect(scatterRes.seed).toBe(77);
    expect(scatterRes.counts!.total).toBeGreaterThan(20);

    const bakedScatter = await tools.scatter_foliage({
      slug: 'cottage',
      action: 'bake',
      seed: 77,
      keepGroundCover: true,
    });
    expect(bakedScatter.ok).toBe(true);
    expect((bakedScatter.bakedElementIds?.length ?? 0)).toBeGreaterThan(0);
    const finalScene = await tools.get_active_scene({ slug: 'cottage' });
    const scatterAfterBake = finalScene.blueprint.elements.find((e) => e.id === 'foliage-scatter');
    expect((scatterAfterBake?.params as { treeDensity?: number }).treeDensity).toBe(0);
    expect(finalScene.blueprint.elements.some((e) => e.type === 'stylized_tree' || e.type === 'stylized_bush')).toBe(true);
  });

  it('registers all 21 tools cleanly on McpServer with Zod v4 schemas and executes over MCP protocol', async () => {
    const server = createBuildingMcpServer({
      rootDir: tmpDir,
      bridgeUrl: 'http://127.0.0.1:59999',
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([
        'analyze_reference',
        'apply_texture',
        'bake_building_copy',
        'build_polygon_mesh',
        'capture_preview',
        'capture_views',
        'compare_views',
        'create_or_update_building',
        'delete_building',
        'export_png',
        'generate_pbr_textures',
        'get_active_scene',
        'get_building_schema',
        'list_buildings',
        'manage_groups',
        'patch_elements',
        'run_sculta_build',
        'scatter_foliage',
        'scatter_ivy',
        'set_material_layers',
        'set_studio_params',
      ]);

      const schemaResult = await client.callTool({
        name: 'get_building_schema',
        arguments: {},
      });
      expect(schemaResult.isError).toBeFalsy();
      const textContent = (schemaResult.content as Array<{ type: string; text: string }>)[0].text;
      const parsed = JSON.parse(textContent) as {
        generators: string[];
        camera: { facadeAngleDeg: number };
        generatorParams: Record<string, string>;
        mcpTools: string[];
      };
      expect(parsed.generators).toContain('round_tower');
      expect(parsed.camera.facadeAngleDeg).toBe(25);
      expect(parsed.generatorParams.glb_mesh).not.toContain('crater-pipeline.py');
      expect(parsed.generatorParams.glb_mesh).toContain('glb-pipeline.mjs');
      expect(parsed.mcpTools).toHaveLength(21);
      expect([...parsed.mcpTools].sort()).toEqual(names);

      const createResult = await client.callTool({
        name: 'create_or_update_building',
        arguments: {
          blueprint: {
            slug: 'inn',
            name: 'Cozy Inn',
            footprint: { width: 4, depth: 3 },
            elements: [],
          },
        },
      });
      expect(createResult.isError).toBeFalsy();

      // Refuses to delete when only 1 building remains
      const refuseDel = await client.callTool({
        name: 'delete_building',
        arguments: { slug: 'inn' },
      });
      expect(refuseDel.isError).toBe(true);

      // Create second building, then delete 'inn' cleanly via MCP delete_building
      const createSecond = await client.callTool({
        name: 'create_or_update_building',
        arguments: {
          blueprint: {
            slug: 'tower',
            name: 'Watch Tower',
            footprint: { width: 3, depth: 3 },
            elements: [],
          },
        },
      });
      expect(createSecond.isError).toBeFalsy();

      const delResult = await client.callTool({
        name: 'delete_building',
        arguments: { slug: 'inn' },
      });
      expect(delResult.isError).toBeFalsy();
      const delParsed = JSON.parse(
        (delResult.content as Array<{ type: string; text: string }>)[0].text,
      ) as { ok: boolean; slug: string; remainingCount: number };
      expect(delParsed.ok).toBe(true);
      expect(delParsed.slug).toBe('inn');
      expect(delParsed.remainingCount).toBe(1);

      const listResult = await client.callTool({
        name: 'list_buildings',
        arguments: {},
      });
      const listParsed = JSON.parse(
        (listResult.content as Array<{ type: string; text: string }>)[0].text,
      ) as { buildings: Array<{ slug: string }> };
      expect(listParsed.buildings.map((b) => b.slug)).toEqual(['tower']);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('executes zero-Python MCP tools: analyze_reference, compare_views (returnImage=true), generate_pbr_textures (paletteFromAnalysis), and capture_preview (returnImage=true)', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const bridgeUrl = `http://127.0.0.1:${port}`;
    const server = createBuildingMcpServer({ rootDir: tmpDir, bridgeUrl });
    const client = new Client({ name: 'test-c2a-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    let ws: WebSocket | null = null;

    try {
      // Seed building
      const createRes = await client.callTool({
        name: 'create_or_update_building',
        arguments: {
          blueprint: {
            slug: 'manor',
            name: 'Manor',
            footprint: { width: 5, depth: 4 },
            elements: [],
          },
        },
      });
      expect(createRes.isError).toBeFalsy();

      // Write synthetic building reference image
      const refPng = makeSyntheticBuildingPng(64, [52, 54, 125], [220, 209, 188], [138, 134, 132]);
      const renPng = makeSyntheticBuildingPng(64, [58, 60, 130], [214, 202, 182], [132, 130, 128]);
      const refPath = path.join(tmpDir, 'buildings', 'manor', 'reference.png');
      const renPath = path.join(tmpDir, 'exports', 'manor_hero.png');
      await fs.writeFile(refPath, refPng);
      await fs.mkdir(path.dirname(renPath), { recursive: true });
      await fs.writeFile(renPath, renPng);

      // 1. analyze_reference (single image -> sculta_spec + palette_zones + analysis_sheet.png)
      const analyzeRes = await client.callTool({
        name: 'analyze_reference',
        arguments: { slug: 'manor', mode: 'single', footprint: 5.0 },
      });
      expect(analyzeRes.isError).toBeFalsy();
      const analyzeJson = JSON.parse(
        (analyzeRes.content as Array<{ type: string; text: string }>)[0].text,
      ) as {
        ok: boolean;
        slug: string;
        outDir: string;
        analysisSheetPath: string | null;
        analysis: { sculta_spec: { footprint_x: number; material_palette: Record<string, string> }; palette_zones: unknown[] };
      };
      expect(analyzeJson.ok).toBe(true);
      expect(analyzeJson.analysisSheetPath).toBeTruthy();
      expect(analyzeJson.analysis.sculta_spec.footprint_x).toBeGreaterThan(0);
      expect(analyzeJson.analysis.palette_zones.length).toBeGreaterThan(0);

      // 2. compare_views with returnImage: true -> emits BOTH text JSON and MCP image content block
      const compareRes = await client.callTool({
        name: 'compare_views',
        arguments: {
          slug: 'manor',
          mode: 'single_ref',
          renderPath: renPath,
          stripShadow: true,
          returnImage: true,
        },
      });
      expect(compareRes.isError).toBeFalsy();
      const compareContent = compareRes.content as Array<
        { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
      >;
      expect(compareContent).toHaveLength(2);
      expect(compareContent[0].type).toBe('text');
      expect(compareContent[1].type).toBe('image');
      if (compareContent[0].type === 'text') {
        const cmpParsed = JSON.parse(compareContent[0].text) as Record<string, unknown>;
        expect(cmpParsed.ok).toBe(true);
        expect(cmpParsed._imageBase64).toBeUndefined();
        const metrics = cmpParsed.metrics as { views: Record<string, { iou_pct: number }> };
        expect(metrics.views.hero.iou_pct).toBeGreaterThan(90);
      }
      if (compareContent[1].type === 'image') {
        expect(compareContent[1].mimeType).toBe('image/png');
        const decodedPng = Buffer.from(compareContent[1].data, 'base64');
        expect(decodedPng.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
      }

      // 3. generate_pbr_textures: compare default vs paletteFromAnalysis=true (albedo changes, normal/orm identical!)
      const defaultGen = await client.callTool({
        name: 'generate_pbr_textures',
        arguments: { slug: 'manor', preset: 'goldshire', size: 64, seed: 42, paletteFromAnalysis: false },
      });
      expect(defaultGen.isError).toBeFalsy();
      const texDir = path.join(tmpDir, 'buildings', 'manor', 'textures');
      const defaultRoofAlbedo = await fs.readFile(path.join(texDir, 'roof_shingles_blue.png'));
      const defaultRoofNormal = await fs.readFile(path.join(texDir, 'roof_shingles_blue_normal.png'));
      const defaultRoofOrm = await fs.readFile(path.join(texDir, 'roof_shingles_blue_orm.png'));

      // Explicit palette JSON with a bright crimson roof to prove unmistakable albedo re-keying
      const customPalettePath = path.join(tmpDir, 'palette.json');
      await fs.writeFile(
        customPalettePath,
        JSON.stringify({ roof: '#a82834', wall: '#e8dbc4', wood: '#4d352c', stone: '#9c9696' }),
        'utf8',
      );
      const palGen = await client.callTool({
        name: 'generate_pbr_textures',
        arguments: {
          slug: 'manor',
          preset: 'goldshire',
          size: 64,
          seed: 42,
          paletteJsonPath: customPalettePath,
        },
      });
      expect(palGen.isError).toBeFalsy();
      const palJson = JSON.parse(
        (palGen.content as Array<{ type: string; text: string }>)[0].text,
      ) as { ok: boolean; textures: string[]; usedPaletteJson: string | null };
      expect(palJson.ok).toBe(true);
      expect(palJson.usedPaletteJson).toBe(customPalettePath);
      expect(palJson.textures).toContain('roof_shingles_blue.png');

      const rekeyedRoofAlbedo = await fs.readFile(path.join(texDir, 'roof_shingles_blue.png'));
      const rekeyedRoofNormal = await fs.readFile(path.join(texDir, 'roof_shingles_blue_normal.png'));
      const rekeyedRoofOrm = await fs.readFile(path.join(texDir, 'roof_shingles_blue_orm.png'));
      expect(rekeyedRoofAlbedo.equals(defaultRoofAlbedo)).toBe(false);
      expect(rekeyedRoofNormal.equals(defaultRoofNormal)).toBe(true);
      expect(rekeyedRoofOrm.equals(defaultRoofOrm)).toBe(true);

      // Also verify paletteFromAnalysis=true picks up buildings/manor/reference-views/analysis.json
      const analysisGen = await client.callTool({
        name: 'generate_pbr_textures',
        arguments: { slug: 'manor', preset: 'goldshire', size: 64, seed: 42, paletteFromAnalysis: true },
      });
      expect(analysisGen.isError).toBeFalsy();
      const analysisGenJson = JSON.parse(
        (analysisGen.content as Array<{ type: string; text: string }>)[0].text,
      ) as { usedPaletteJson: string | null };
      expect(analysisGenJson.usedPaletteJson).toContain('analysis.json');

      // 4. capture_preview with returnImage: true over MCP protocol attaches image content block
      ws = await new Promise<WebSocket>((resolve, reject) => {
        const sock = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        sock.once('open', () => resolve(sock));
        sock.once('error', reject);
      });
      ws.send(JSON.stringify({ type: 'hello', activeSlug: 'manor' }));
      await new Promise((r) => setTimeout(r, 40));
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; requestId?: string };
        if (msg.type === 'render_request' && msg.requestId) {
          ws!.send(
            JSON.stringify({
              type: 'render_response',
              requestId: msg.requestId,
              ok: true,
              dataUrl: TINY_PNG_DATA_URL,
            }),
          );
        }
      });

      const capImgRes = await client.callTool({
        name: 'capture_preview',
        arguments: { slug: 'manor', resolution: 512, returnImage: true },
      });
      expect(capImgRes.isError).toBeFalsy();
      const capContent = capImgRes.content as Array<
        { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
      >;
      expect(capContent).toHaveLength(2);
      expect(capContent[0].type).toBe('text');
      expect(capContent[1].type).toBe('image');
      if (capContent[1].type === 'image') {
        expect(capContent[1].mimeType).toBe('image/png');
        expect(capContent[1].data).toBe(TINY_PNG_BASE64);
      }
    } finally {
      ws?.close();
      await Promise.all([client.close(), server.close(), bridge.close()]);
    }
  });
});
