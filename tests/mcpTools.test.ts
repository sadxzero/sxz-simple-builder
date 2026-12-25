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
    expect(schema.generators).toHaveLength(29);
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

  it('registers all 11 tools cleanly on McpServer with Zod v4 schemas and executes over MCP protocol', async () => {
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
        'capture_preview',
        'capture_views',
        'create_or_update_building',
        'export_png',
        'get_active_scene',
        'get_building_schema',
        'list_buildings',
        'patch_elements',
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
