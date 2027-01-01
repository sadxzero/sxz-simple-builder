import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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

  it('registers all 15 tools cleanly on McpServer with Zod v4 schemas and executes over MCP protocol', async () => {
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
        'apply_texture',
        'bake_building_copy',
        'build_polygon_mesh',
        'capture_preview',
        'capture_views',
        'create_or_update_building',
        'export_png',
        'get_active_scene',
        'get_building_schema',
        'list_buildings',
        'manage_groups',
        'patch_elements',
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
      const parsed = JSON.parse(textContent) as { generators: string[]; camera: { facadeAngleDeg: number } };
      expect(parsed.generators).toContain('round_tower');
      expect(parsed.camera.facadeAngleDeg).toBe(25);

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

      const listResult = await client.callTool({
        name: 'list_buildings',
        arguments: {},
      });
      const listParsed = JSON.parse(
        (listResult.content as Array<{ type: string; text: string }>)[0].text,
      ) as { buildings: Array<{ slug: string }> };
      expect(listParsed.buildings.map((b) => b.slug)).toContain('inn');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
