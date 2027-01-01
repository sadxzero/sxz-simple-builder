import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import WebSocket from 'ws';
import { BuildingStorage } from '../server/storage';
import { createBridgeServer } from '../server/index';
import { resolveMcpRuntimeConfig, resolvePortableMcpRootDir } from '../mcp-server/index';

// Valid 1x1 transparent PNG
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

function makeSyntheticHousePng(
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

function openWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForWsMessage<T extends Record<string, unknown>>(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 5000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error(`Timed out waiting for matching WS message after ${timeoutMs}ms`));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off('message', onMessage);
          resolve(parsed as T);
        }
      } catch {
        // ignore non-JSON frames
      }
    };

    ws.on('message', onMessage);
  });
}

describe('BuildingStorage & Bridge Server', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bldg-studio-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('persists blueprint.json and studio-state.json separately and preserves user overrides on blueprint update', async () => {
    const storage = new BuildingStorage(tmpDir);
    await storage.saveBlueprint({
      slug: 'villa',
      name: 'Villa',
      footprint: { width: 4, depth: 3 },
      elements: [
        {
          id: 'w1',
          name: 'Wall',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 3, height: 2, depth: 2 },
        },
      ],
    });

    const loaded1 = await storage.getBuilding('villa');
    loaded1.studioState.elementOverrides['w1'] = { positionDelta: [0.25, 0, 0] };
    await storage.saveStudioState('villa', loaded1.studioState);

    await storage.saveBlueprint({
      slug: 'villa',
      name: 'Villa v2',
      footprint: { width: 4, depth: 3 },
      elements: [
        {
          id: 'w1',
          name: 'Wall v2',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 3.2, height: 2.2, depth: 2 },
        },
      ],
    });

    const loaded2 = await storage.getBuilding('villa');
    expect(loaded2.blueprint.name).toBe('Villa v2');
    expect(loaded2.studioState.elementOverrides['w1']?.positionDelta).toEqual([0.25, 0, 0]);

    // Verify resetUserOverrides clears manual edits when explicitly requested
    await storage.saveBlueprint(
      {
        slug: 'villa',
        name: 'Villa v3',
        footprint: { width: 4, depth: 3 },
        elements: [
          {
            id: 'w1',
            name: 'Wall v3',
            type: 'facade_wall',
            category: 'structure',
            position: [0, 0, 0],
            params: { width: 3.2, height: 2.2, depth: 2 },
          },
        ],
      },
      { resetUserOverrides: true },
    );
    const loaded3 = await storage.getBuilding('villa');
    expect(loaded3.studioState.elementOverrides['w1']).toBeUndefined();
  });

  it('fails fast with clear actionable error when render/export or capture is called with no Studio tab connected (Review Focus #5)', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    try {
      const exportRes = await fetch(`http://127.0.0.1:${port}/api/render/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'villa', resolution: 1024, includeGroundShadow: true }),
      });
      expect(exportRes.status).toBe(503);
      const exportBody = (await exportRes.json()) as { ok: boolean; error: string };
      expect(exportBody.ok).toBe(false);
      expect(exportBody.error).toMatch(/Studio browser tab/i);

      const captureRes = await fetch(`http://127.0.0.1:${port}/api/render/capture`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'villa', resolution: 512 }),
      });
      expect(captureRes.status).toBe(503);
      const captureBody = (await captureRes.json()) as { ok: boolean; error: string };
      expect(captureBody.ok).toBe(false);
      expect(captureBody.error).toMatch(/Studio browser tab/i);
    } finally {
      await bridge.close();
    }
  });

  it('suppresses self-write file-watcher echoes cleanly within the suppression window (Review Focus #5)', async () => {
    const storage = new BuildingStorage(tmpDir, { echoSuppressionMs: 120 });
    const p = path.join(tmpDir, 'buildings', 'villa', 'blueprint.json');
    storage.markInternalWrite(p);
    expect(storage.isSuppressedWatchEvent(p)).toBe(true);

    // Wait past expiry
    await new Promise((r) => setTimeout(r, 160));
    expect(storage.isSuppressedWatchEvent(p)).toBe(false);
  });

  it('exposes full REST CRUD, patch operations, textures/assets upload (multipart + JSON), path safety, and exports', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      // Initial status
      const statusRes = await fetch(`${base}/api/status`);
      expect(statusRes.status).toBe(200);
      const status = (await statusRes.json()) as Record<string, unknown>;
      expect(status.ok).toBe(true);
      expect(status.connectedClients).toBe(0);
      expect(status.activeSlug).toBeNull();
      expect(typeof status.bridgeUrl).toBe('string');
      expect(typeof status.mcpCommand).toBe('string');

      // PUT blueprint
      const putBp = await fetch(`${base}/api/buildings/castle/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blueprint: {
            slug: 'castle',
            name: 'Castle',
            footprint: { width: 6, depth: 4 },
            elements: [
              {
                id: 'base',
                name: 'Base',
                type: 'masonry_base',
                category: 'structure',
                position: [0, 0, 0],
                params: { width: 6, depth: 4, height: 0.45 },
              },
            ],
          },
        }),
      });
      expect(putBp.status).toBe(200);

      // List buildings
      const listRes = await fetch(`${base}/api/buildings`);
      const listJson = (await listRes.json()) as {
        buildings: Array<{ slug: string; elementCount: number }>;
      };
      expect(listJson.buildings).toHaveLength(1);
      expect(listJson.buildings[0].slug).toBe('castle');
      expect(listJson.buildings[0].elementCount).toBe(1);

      // Save studio-state with an override
      const get1 = await (await fetch(`${base}/api/buildings/castle`)).json();
      get1.studioState.detailLevel = 75;
      get1.studioState.elementOverrides['base'] = { positionDelta: [0, 0.1, 0] };
      const putState = await fetch(`${base}/api/buildings/castle/studio-state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(get1.studioState),
      });
      expect(putState.status).toBe(200);

      // Patch elements: add + update + clearOverrides
      const patchRes = await fetch(`${base}/api/buildings/castle/patch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [
            {
              op: 'add',
              element: {
                id: 'tower-1',
                name: 'Tower',
                type: 'round_tower',
                category: 'structure',
                position: [1, 0.45, 0],
                params: { radius: 0.5, height: 2.4 },
              },
            },
            {
              op: 'update',
              id: 'base',
              patch: { name: 'Stone Base', params: { height: 0.5 } },
            },
          ],
          clearOverrides: ['base'],
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as {
        blueprint: { elements: Array<{ id: string; name: string; params: Record<string, unknown> }> };
        studioState: { detailLevel: number; elementOverrides: Record<string, unknown> };
      };
      expect(patched.blueprint.elements).toHaveLength(2);
      expect(patched.blueprint.elements[0].name).toBe('Stone Base');
      expect(patched.blueprint.elements[0].params.height).toBe(0.5);
      expect(patched.blueprint.elements[0].params.width).toBe(6);
      expect(patched.studioState.detailLevel).toBe(75);
      expect(patched.studioState.elementOverrides['base']).toBeUndefined();

      // Remove element via patch
      const removeRes = await fetch(`${base}/api/buildings/castle/patch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operations: [{ op: 'remove', id: 'tower-1' }] }),
      });
      expect(removeRes.status).toBe(200);
      const afterRemove = (await removeRes.json()) as { blueprint: { elements: unknown[] } };
      expect(afterRemove.blueprint.elements).toHaveLength(1);

      // Texture upload via JSON base64
      const texJsonRes = await fetch(`${base}/api/buildings/castle/textures`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'plaster.png', base64: TINY_PNG_DATA_URL }),
      });
      expect(texJsonRes.status).toBe(200);
      const texJson = (await texJsonRes.json()) as { filename: string; url: string };
      expect(texJson.url).toBe('/api/buildings/castle/textures/plaster.png');

      // Texture upload via multipart FormData
      const texForm = new FormData();
      texForm.append(
        'file',
        new Blob([Buffer.from(TINY_PNG_BASE64, 'base64')], { type: 'image/png' }),
        'stone.png',
      );
      const texMultipartRes = await fetch(`${base}/api/buildings/castle/textures`, {
        method: 'POST',
        body: texForm,
      });
      expect(texMultipartRes.status).toBe(200);
      const texMultipart = (await texMultipartRes.json()) as { filename: string; url: string };
      expect(texMultipart.url).toBe('/api/buildings/castle/textures/stone.png');

      // Fetch texture back
      const getTex = await fetch(`${base}${texMultipart.url}`);
      expect(getTex.status).toBe(200);
      expect(getTex.headers.get('content-type')).toMatch(/image\/png/);

      // Reject path traversal
      const badTex = await fetch(`${base}/api/buildings/castle/textures/..%2F..%2Fpackage.json`);
      expect(badTex.status).toBeGreaterThanOrEqual(400);
      expect(badTex.status).toBeLessThan(500);

      // Asset upload (.glb) via JSON and multipart
      const fakeGlb = Buffer.from('glTF\x02\x00\x00\x00');
      const assetForm = new FormData();
      assetForm.append('file', new Blob([fakeGlb], { type: 'model/gltf-binary' }), 'statue.glb');
      const assetRes = await fetch(`${base}/api/buildings/castle/assets`, {
        method: 'POST',
        body: assetForm,
      });
      expect(assetRes.status).toBe(200);
      const assetBody = (await assetRes.json()) as { filename: string; url: string };
      expect(assetBody.url).toBe('/api/buildings/castle/assets/statue.glb');

      const getAsset = await fetch(`${base}${assetBody.url}`);
      expect(getAsset.status).toBe(200);
      expect(Buffer.from(await getAsset.arrayBuffer()).toString('utf8')).toContain('glTF');

      // Verify GET building lists textures and assets
      const loaded = (await (await fetch(`${base}/api/buildings/castle`)).json()) as {
        textures: string[];
        assets: string[];
      };
      expect(loaded.textures).toContain('plaster.png');
      expect(loaded.textures).toContain('stone.png');
      expect(loaded.assets).toContain('statue.glb');

      // POST /api/exports
      const expRes = await fetch(`${base}/api/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'castle_1024.png', dataUrl: TINY_PNG_DATA_URL }),
      });
      expect(expRes.status).toBe(200);
      const expJson = (await expRes.json()) as { path: string; filename: string };
      expect(expJson.filename).toBe('castle_1024.png');
      const written = await fs.readFile(expJson.path);
      expect(written.length).toBeGreaterThan(20);
    } finally {
      await bridge.close();
    }
  });

  it('broadcasts blueprint/studio-state updates and relays render requests over WebSocket', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    let ws: WebSocket | null = null;
    try {
      ws = await openWs(`ws://127.0.0.1:${port}/ws`);

      const statusAfterHello = waitForWsMessage(
        ws,
        (m) => m.type === 'status' && m.activeSlug === 'villa',
      );
      ws.send(JSON.stringify({ type: 'hello', activeSlug: 'villa' }));
      await statusAfterHello;

      const statusRes = (await (await fetch(`${base}/api/status`)).json()) as {
        connectedClients: number;
        activeSlug: string | null;
      };
      expect(statusRes.connectedClients).toBe(1);
      expect(statusRes.activeSlug).toBe('villa');

      // Blueprint update broadcasts over WS
      const bpUpdatedPromise = waitForWsMessage(
        ws,
        (m) => m.type === 'blueprint_updated' && m.slug === 'villa',
      );
      await fetch(`${base}/api/buildings/villa/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blueprint: {
            slug: 'villa',
            name: 'Villa Live',
            footprint: { width: 4, depth: 4 },
            elements: [],
          },
        }),
      });
      const bpEvent = await bpUpdatedPromise;
      expect((bpEvent.blueprint as { name: string }).name).toBe('Villa Live');

      // Render relay over WS
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; requestId?: string; kind?: string };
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

      const captureRes = await fetch(`${base}/api/render/capture`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'villa', resolution: 512 }),
      });
      expect(captureRes.status).toBe(200);
      const captureJson = (await captureRes.json()) as { ok: boolean; path: string; filename: string };
      expect(captureJson.ok).toBe(true);
      expect(captureJson.filename).toMatch(/\.png$/);
      expect((await fs.stat(captureJson.path)).size).toBeGreaterThan(20);

      const exportRes = await fetch(`${base}/api/render/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: 'villa',
          resolution: 1024,
          includeGroundShadow: true,
          framing: 'autofit',
          marginRatio: 0.08,
          enforceLockedAngle: true,
        }),
      });
      expect(exportRes.status).toBe(200);
      const exportJson = (await exportRes.json()) as { ok: boolean; path: string; filename: string };
      expect(exportJson.ok).toBe(true);
      expect(exportJson.filename).toBe('villa_1024.png');
      expect((await fs.stat(exportJson.path)).size).toBeGreaterThan(20);
    } finally {
      ws?.close();
      await bridge.close();
    }
  });

  it('detects external disk edits to blueprint.json via watcher and broadcasts blueprint_updated', async () => {
    const storage = new BuildingStorage(tmpDir);
    await storage.saveBlueprint({
      slug: 'watch-demo',
      name: 'Initial',
      footprint: { width: 3, depth: 3 },
      elements: [],
    });

    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: true });
    const port = await bridge.start();
    let ws: WebSocket | null = null;
    try {
      ws = await openWs(`ws://127.0.0.1:${port}/ws`);
      // Allow watcher to become ready
      await new Promise((r) => setTimeout(r, 250));

      const watchEvent = waitForWsMessage(
        ws,
        (m) =>
          m.type === 'blueprint_updated' &&
          m.slug === 'watch-demo' &&
          (m.blueprint as { name?: string })?.name === 'Edited Externally',
        6000,
      );

      const bpPath = path.join(tmpDir, 'buildings', 'watch-demo', 'blueprint.json');
      await fs.writeFile(
        bpPath,
        JSON.stringify(
          {
            schemaVersion: 1,
            slug: 'watch-demo',
            name: 'Edited Externally',
            footprint: { width: 3, depth: 3 },
            elements: [],
          },
          null,
          2,
        ),
        'utf8',
      );

      const msg = await watchEvent;
      expect((msg.blueprint as { name: string }).name).toBe('Edited Externally');
    } finally {
      ws?.close();
      await bridge.close();
    }
  });

  it('does not echo duplicate blueprint_updated WS events on internal API writes while watcher is active (Review Focus #5)', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: true });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    let ws: WebSocket | null = null;
    try {
      ws = await openWs(`ws://127.0.0.1:${port}/ws`);
      await new Promise((r) => setTimeout(r, 200));

      const received: Array<Record<string, unknown>> = [];
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === 'blueprint_updated' && msg.slug === 'no-echo') {
          received.push(msg);
        }
      });

      const res = await fetch(`${base}/api/buildings/no-echo/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blueprint: {
            slug: 'no-echo',
            name: 'No Echo',
            footprint: { width: 3, depth: 3 },
            elements: [],
          },
        }),
      });
      expect(res.status).toBe(200);

      // Wait past chokidar awaitWriteFinish + echo window to prove no duplicate event arrives
      await new Promise((r) => setTimeout(r, 450));
      expect(received).toHaveLength(1);
    } finally {
      ws?.close();
      await bridge.close();
    }
  });

  it('safely hashes non-ASCII upload filenames without collisions', async () => {
    const storage = new BuildingStorage(tmpDir);
    await storage.saveBlueprint({
      slug: 'cyrillic',
      name: 'Cyrillic Test',
      footprint: { width: 2, depth: 2 },
      elements: [],
    });
    const pngBuf = Buffer.from(TINY_PNG_BASE64, 'base64');
    const a = await storage.saveTexture('cyrillic', 'камень.png', pngBuf);
    const b = await storage.saveTexture('cyrillic', 'кирпич.png', pngBuf);
    expect(a.filename).not.toBe(b.filename);
    expect(a.filename).toMatch(/^[a-zA-Z0-9._-]+\.png$/);
    expect(b.filename).toMatch(/^[a-zA-Z0-9._-]+\.png$/);
    expect(storage.resolveTexturePath('cyrillic', a.filename)).toBe(a.filePath);
  });

  it('non-destructively bakes a building copy via POST /api/buildings/:slug/bake-copy while leaving original blueprint.json byte-for-byte untouched', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    let ws: WebSocket | null = null;
    try {
      ws = await openWs(`ws://127.0.0.1:${port}/ws`);

      // Seed original building with a wall and a glb_mesh pointing at its own assets/
      const putRes = await fetch(`${base}/api/buildings/castle-orig/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blueprint: {
            slug: 'castle-orig',
            name: 'Castle Original',
            footprint: { width: 6, depth: 4 },
            elements: [
              {
                id: 'wall-1',
                name: 'Main Wall',
                type: 'facade_wall',
                category: 'structure',
                position: [1, 0, 0],
                params: { width: 2, height: 2, depth: 1.5 },
              },
              {
                id: 'statue-1',
                name: 'Statue',
                type: 'glb_mesh',
                category: 'prop',
                position: [0, 0, 1],
                params: { url: '/api/buildings/castle-orig/assets/statue.glb' },
              },
            ],
          },
        }),
      });
      expect(putRes.status).toBe(200);

      // Upload a texture, an asset, and a reference image on the original building
      const texRes = await fetch(`${base}/api/buildings/castle-orig/textures`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'stone.png', base64: TINY_PNG_DATA_URL }),
      });
      expect(texRes.status).toBe(200);

      const assetForm = new FormData();
      assetForm.append(
        'file',
        new Blob([Buffer.from('glTF\x02\x00\x00\x00')], { type: 'model/gltf-binary' }),
        'statue.glb',
      );
      const assetRes = await fetch(`${base}/api/buildings/castle-orig/assets`, {
        method: 'POST',
        body: assetForm,
      });
      expect(assetRes.status).toBe(200);

      const refRes = await fetch(`${base}/api/buildings/castle-orig/reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'castle-ref.png', base64: TINY_PNG_DATA_URL }),
      });
      expect(refRes.status).toBe(200);

      // Snapshot original blueprint.json exact bytes BEFORE bake-copy
      const origBpPath = path.join(tmpDir, 'buildings', 'castle-orig', 'blueprint.json');
      const beforeBytes = await fs.readFile(origBpPath);

      // Prepare studio state edits to bake into the copy
      const loadedOrig = (await (await fetch(`${base}/api/buildings/castle-orig`)).json()) as {
        studioState: Record<string, unknown>;
      };
      const editedState = {
        ...loadedOrig.studioState,
        detailLevel: 65,
        materialOverrides: {
          wall: {
            color: '#eeddcc',
            texture: { url: '/api/buildings/castle-orig/textures/stone.png' },
          },
        },
        elementOverrides: {
          'wall-1': { positionDelta: [0.5, 0.25, -0.5] },
        },
      };

      const wsBakedPromise = waitForWsMessage(
        ws,
        (m) => m.type === 'blueprint_updated' && m.slug === 'castle-orig-baked-1',
      );

      const bakeRes = await fetch(`${base}/api/buildings/castle-orig/bake-copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studioState: editedState }),
      });
      expect(bakeRes.status).toBe(200);
      const bakedBody = (await bakeRes.json()) as {
        originalSlug: string;
        referenceUrl: string | null;
        blueprint: {
          slug: string;
          name: string;
          defaultDetailLevel: number;
          palette: Record<string, string>;
          elements: Array<{
            id: string;
            position: number[];
            params: Record<string, unknown>;
          }>;
          meta?: Record<string, unknown>;
        };
        studioState: {
          detailLevel: number;
          elementOverrides: Record<string, unknown>;
          materialOverrides: Record<string, { texture?: { url: string } }>;
        };
      };

      await wsBakedPromise;

      expect(bakedBody.originalSlug).toBe('castle-orig');
      expect(bakedBody.blueprint.slug).toBe('castle-orig-baked-1');
      expect(bakedBody.blueprint.name).toBe('Castle Original (копия #1)');
      expect(bakedBody.blueprint.defaultDetailLevel).toBe(65);
      expect(bakedBody.blueprint.palette.wall).toBe('#eeddcc');
      expect(bakedBody.blueprint.meta?.bakedFrom).toBe('castle-orig');
      expect(bakedBody.referenceUrl).toBe('/api/buildings/castle-orig-baked-1/reference');

      const bakedWall = bakedBody.blueprint.elements.find((e) => e.id === 'wall-1');
      expect(bakedWall?.position).toEqual([1.5, 0.25, -0.5]);

      // Verify asset & texture URLs were rewritten to the new slug
      const bakedStatue = bakedBody.blueprint.elements.find((e) => e.id === 'statue-1');
      expect(bakedStatue?.params.url).toBe('/api/buildings/castle-orig-baked-1/assets/statue.glb');
      expect(bakedBody.studioState.materialOverrides.wall?.texture?.url).toBe(
        '/api/buildings/castle-orig-baked-1/textures/stone.png',
      );
      expect(bakedBody.studioState.elementOverrides).toEqual({});

      // Verify copied files are actually served under the new slug
      const copiedTexRes = await fetch(`${base}/api/buildings/castle-orig-baked-1/textures/stone.png`);
      expect(copiedTexRes.status).toBe(200);
      const copiedAssetRes = await fetch(`${base}/api/buildings/castle-orig-baked-1/assets/statue.glb`);
      expect(copiedAssetRes.status).toBe(200);
      const copiedRefRes = await fetch(`${base}/api/buildings/castle-orig-baked-1/reference`);
      expect(copiedRefRes.status).toBe(200);

      // CRITICAL: Original blueprint.json MUST be byte-for-byte untouched
      const afterBytes = await fs.readFile(origBpPath);
      expect(Buffer.compare(beforeBytes, afterBytes)).toBe(0);

      // Second bake-copy allocates -baked-2 cleanly
      const bakeRes2 = await fetch(`${base}/api/buildings/castle-orig/bake-copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(bakeRes2.status).toBe(200);
      const bakedBody2 = (await bakeRes2.json()) as { blueprint: { slug: string; name: string } };
      expect(bakedBody2.blueprint.slug).toBe('castle-orig-baked-2');
      expect(bakedBody2.blueprint.name).toBe('Castle Original (копия #2)');

      // Reject attempting to bake onto the same slug as the source
      const sameSlugRes = await fetch(`${base}/api/buildings/castle-orig/bake-copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newSlug: 'castle-orig' }),
      });
      expect(sameSlugRes.status).toBe(400);
    } finally {
      ws?.close();
      await bridge.close();
    }
  });

  it('supports reference image upload (JSON + multipart), retrieval, replacement, and deletion via /api/buildings/:slug/reference', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      await fetch(`${base}/api/buildings/ref-demo/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blueprint: {
            slug: 'ref-demo',
            name: 'Ref Demo',
            footprint: { width: 3, depth: 3 },
            elements: [],
          },
        }),
      });

      // Initially no reference image
      const initialLoaded = (await (await fetch(`${base}/api/buildings/ref-demo`)).json()) as {
        referenceUrl: string | null;
      };
      expect(initialLoaded.referenceUrl).toBeNull();
      const missingRes = await fetch(`${base}/api/buildings/ref-demo/reference`);
      expect(missingRes.status).toBe(404);

      // Upload PNG reference via JSON base64
      const postJsonRes = await fetch(`${base}/api/buildings/ref-demo/reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'photo.png', base64: TINY_PNG_DATA_URL }),
      });
      expect(postJsonRes.status).toBe(200);
      const postJson = (await postJsonRes.json()) as { filename: string; url: string };
      expect(postJson.filename).toBe('reference.png');
      expect(postJson.url).toMatch(/^\/api\/buildings\/ref-demo\/reference\?t=\d+$/);

      const loadedWithRef = (await (await fetch(`${base}/api/buildings/ref-demo`)).json()) as {
        referenceUrl: string | null;
      };
      expect(loadedWithRef.referenceUrl).toBe('/api/buildings/ref-demo/reference');

      const getPngRes = await fetch(`${base}/api/buildings/ref-demo/reference`);
      expect(getPngRes.status).toBe(200);
      expect(getPngRes.headers.get('content-type')).toMatch(/image\/png/);

      // Replace with JPEG via multipart FormData — previous reference.png must be removed
      const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
      const form = new FormData();
      form.append('file', new Blob([fakeJpg], { type: 'image/jpeg' }), 'autumn.jpg');
      const postMultipartRes = await fetch(`${base}/api/buildings/ref-demo/reference`, {
        method: 'POST',
        body: form,
      });
      expect(postMultipartRes.status).toBe(200);
      const postMultipart = (await postMultipartRes.json()) as { filename: string; url: string };
      expect(postMultipart.filename).toBe('reference.jpg');

      const filesAfterReplace = await fs.readdir(path.join(tmpDir, 'buildings', 'ref-demo'));
      expect(filesAfterReplace).toContain('reference.jpg');
      expect(filesAfterReplace).not.toContain('reference.png');

      const getJpgRes = await fetch(`${base}/api/buildings/ref-demo/reference`);
      expect(getJpgRes.status).toBe(200);
      expect(getJpgRes.headers.get('content-type')).toMatch(/image\/jpeg/);

      // Delete reference image
      const delRes = await fetch(`${base}/api/buildings/ref-demo/reference`, { method: 'DELETE' });
      expect(delRes.status).toBe(200);
      const delBody = (await delRes.json()) as { ok: boolean; removed: boolean };
      expect(delBody).toEqual({ ok: true, removed: true });

      const afterDelGet = await fetch(`${base}/api/buildings/ref-demo/reference`);
      expect(afterDelGet.status).toBe(404);
      const loadedAfterDel = (await (await fetch(`${base}/api/buildings/ref-demo`)).json()) as {
        referenceUrl: string | null;
      };
      expect(loadedAfterDel.referenceUrl).toBeNull();
    } finally {
      await bridge.close();
    }
  });

  it('serves static frontend files + SPA fallback via staticDir and returns portable MCP config in GET /api/status', async () => {
    const webDir = path.join(tmpDir, 'app', 'web');
    const assetsDir = path.join(webDir, 'assets');
    await fs.mkdir(assetsDir, { recursive: true });
    await fs.writeFile(
      path.join(webDir, 'index.html'),
      '<!doctype html><html><body><div id="root">Studio Portable UI</div></body></html>',
      'utf8',
    );
    await fs.writeFile(path.join(assetsDir, 'app.js'), 'console.log("studio");', 'utf8');

    const bridge = createBridgeServer({
      rootDir: tmpDir,
      port: 0,
      enableWatcher: false,
      staticDir: webDir,
      isPortableApp: true,
    });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;

    try {
      // Static root serves index.html
      const rootRes = await fetch(`${base}/`);
      expect(rootRes.status).toBe(200);
      expect(rootRes.headers.get('content-type')).toMatch(/text\/html/);
      expect(await rootRes.text()).toContain('Studio Portable UI');

      // Static asset served cleanly
      const assetRes = await fetch(`${base}/assets/app.js`);
      expect(assetRes.status).toBe(200);
      expect(await assetRes.text()).toContain('console.log("studio")');

      // SPA fallback serves index.html for non-/api, non-/ws routes
      const spaRes = await fetch(`${base}/buildings/neuschwanstein`);
      expect(spaRes.status).toBe(200);
      expect(await spaRes.text()).toContain('Studio Portable UI');

      // Unknown /api route must NOT fall back to index.html
      const api404 = await fetch(`${base}/api/does-not-exist`);
      expect(api404.status).toBe(404);

      // GET /api/status returns full portable MCP metadata & ready-to-paste config snippet
      const statusRes = await fetch(`${base}/api/status`);
      expect(statusRes.status).toBe(200);
      const status = (await statusRes.json()) as {
        ok: boolean;
        connectedClients: number;
        activeSlug: string | null;
        bridgeUrl: string;
        mcpCommand: string;
        isPortableApp: boolean;
        rootDir: string;
        mcpLaunchCommand: string;
        mcpConfigSnippet: string;
      };
      const expectedRunMcp = path.join(path.resolve(tmpDir), 'Run-MCP.cmd');
      expect(status.ok).toBe(true);
      expect(status.bridgeUrl).toBe(base);
      expect(status.isPortableApp).toBe(true);
      expect(status.rootDir).toBe(path.resolve(tmpDir));
      expect(status.mcpLaunchCommand).toBe(expectedRunMcp);
      expect(status.mcpCommand).toBe(expectedRunMcp);

      const parsedSnippet = JSON.parse(status.mcpConfigSnippet) as {
        mcpServers: Record<string, { command: string; args: string[] }>;
      };
      const serverEntry = Object.values(parsedSnippet.mcpServers)[0];
      expect(serverEntry.command).toBe(expectedRunMcp);
      expect(serverEntry.args).toEqual([]);

      // In portable mode, no-tab error points to the local static server URL instead of Vite dev port
      const captureRes = await fetch(`${base}/api/render/capture`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution: 512 }),
      });
      expect(captureRes.status).toBe(503);
      const captureBody = (await captureRes.json()) as { error: string };
      expect(captureBody.error).toContain(base);
    } finally {
      await bridge.close();
    }
  });

  it('returns dev-mode MCP config snippet in GET /api/status when isPortableApp is false', async () => {
    const bridge = createBridgeServer({
      rootDir: tmpDir,
      port: 0,
      enableWatcher: false,
      isPortableApp: false,
    });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      const statusRes = await fetch(`${base}/api/status`);
      expect(statusRes.status).toBe(200);
      const status = (await statusRes.json()) as {
        isPortableApp: boolean;
        rootDir: string;
        mcpCommand: string;
        mcpLaunchCommand: string;
        mcpConfigSnippet: string;
      };
      expect(status.isPortableApp).toBe(false);
      expect(status.rootDir).toBe(path.resolve(tmpDir));
      expect(status.mcpCommand).toBe('npm run mcp');
      expect(status.mcpLaunchCommand).toBe('npx');

      const parsed = JSON.parse(status.mcpConfigSnippet) as {
        mcpServers: Record<string, { command: string; args: string[]; cwd?: string }>;
      };
      const serverEntry = Object.values(parsed.mcpServers)[0];
      expect(serverEntry.command).toBe('npx');
      expect(serverEntry.args[0]).toBe('tsx');
      expect(serverEntry.cwd).toBe(path.resolve(tmpDir));
    } finally {
      await bridge.close();
    }
  });

  it('resolves portable MCP rootDir and bridgeUrl with expected priority order', () => {
    const portableRoot = path.resolve(tmpDir, 'sxz-simple-builder-portable');
    const bundledMcpPath = path.join(portableRoot, 'app', 'mcp-server.cjs');
    const customRoot = path.resolve(tmpDir, 'override-root');

    // 1. BUILDING_STUDIO_ROOT env overrides bundled path and cwd
    expect(
      resolvePortableMcpRootDir(bundledMcpPath, { BUILDING_STUDIO_ROOT: `${customRoot}\\` }, tmpDir),
    ).toBe(customRoot);

    // 2. Bundled <portableRoot>/app/mcp-server.cjs resolves parent <portableRoot> when env unset
    expect(resolvePortableMcpRootDir(bundledMcpPath, {}, tmpDir)).toBe(portableRoot);

    // 3. Non-bundled path falls back to cwd
    expect(resolvePortableMcpRootDir(path.join(tmpDir, 'mcp-server', 'index.ts'), {}, tmpDir)).toBe(
      path.resolve(tmpDir),
    );

    // 4. Bridge URL resolves BUILDING_STUDIO_BRIDGE_URL -> default
    const resolved = resolveMcpRuntimeConfig(
      {},
      bundledMcpPath,
      { BUILDING_STUDIO_BRIDGE_URL: 'http://127.0.0.1:4999' },
      tmpDir,
    );
    expect(resolved.rootDir).toBe(portableRoot);
    expect(resolved.bridgeUrl).toBe('http://127.0.0.1:4999');

    const defaulted = resolveMcpRuntimeConfig({}, bundledMcpPath, {}, tmpDir);
    expect(defaulted.bridgeUrl).toBe('http://127.0.0.1:4174');
  });

  it('enforces localhost-only CORS and WebSocket /ws Origin validation', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    let allowedWs: WebSocket | null = null;
    try {
      // 1. Absent Origin (native/MCP) succeeds
      const noOriginRes = await fetch(`${base}/api/status`);
      expect(noOriginRes.status).toBe(200);

      // 2. Localhost Origin succeeds with matching Access-Control-Allow-Origin
      const localRes = await fetch(`${base}/api/status`, {
        headers: { Origin: 'http://localhost:5173' },
      });
      expect(localRes.status).toBe(200);
      expect(localRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');

      const loopbackRes = await fetch(`${base}/api/status`, {
        headers: { Origin: 'http://127.0.0.1:4174' },
      });
      expect(loopbackRes.status).toBe(200);
      expect(loopbackRes.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:4174');

      // 3. Third-party Origin is rejected on HTTP with 403 and zero ACAO header
      const evilRes = await fetch(`${base}/api/status`, {
        headers: { Origin: 'https://evil.example' },
      });
      expect(evilRes.status).toBe(403);
      expect(evilRes.headers.get('access-control-allow-origin')).toBeNull();

      // 4. Localhost Origin succeeds on WebSocket /ws
      allowedWs = await new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
          headers: { Origin: 'http://localhost:5173' },
        });
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      });
      expect(allowedWs.readyState).toBe(WebSocket.OPEN);

      // 5. Third-party Origin is rejected on WebSocket /ws handshake
      const evilWsStatus = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
          headers: { Origin: 'https://evil.example' },
        });
        ws.once('unexpected-response', (_req, res) => {
          resolve(res.statusCode ?? 0);
        });
        ws.once('open', () => {
          ws.close();
          reject(new Error('Expected third-party WS origin to be rejected'));
        });
        ws.once('error', () => {
          // Handled via unexpected-response
        });
      });
      expect(evilWsStatus).toBe(403);
    } finally {
      allowedWs?.close();
      await bridge.close();
    }
  });

  it('supports DELETE /api/buildings/:slug with last-building safety guard and WS broadcast', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    let ws: WebSocket | null = null;
    try {
      ws = await openWs(`ws://127.0.0.1:${port}/ws`);

      // Seed 1 building
      await fetch(`${base}/api/buildings/solo-house/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blueprint: {
            slug: 'solo-house',
            name: 'Solo House',
            footprint: { width: 4, depth: 4 },
            elements: [],
          },
        }),
      });

      // Must refuse to delete the last remaining building
      const refuseRes = await fetch(`${base}/api/buildings/solo-house`, { method: 'DELETE' });
      expect(refuseRes.status).toBe(400);

      // Seed a second building
      await fetch(`${base}/api/buildings/second-keep/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blueprint: {
            slug: 'second-keep',
            name: 'Second Keep',
            footprint: { width: 5, depth: 5 },
            elements: [],
          },
        }),
      });

      // Missing building returns 404
      const missingRes = await fetch(`${base}/api/buildings/does-not-exist`, { method: 'DELETE' });
      expect(missingRes.status).toBe(404);

      // Delete second-keep cleanly and verify WS buildings_updated broadcast
      const wsUpdated = waitForWsMessage(
        ws,
        (m) => m.type === 'buildings_updated' && m.deletedSlug === 'second-keep',
      );
      const delRes = await fetch(`${base}/api/buildings/second-keep`, { method: 'DELETE' });
      expect(delRes.status).toBe(200);
      const delJson = (await delRes.json()) as {
        ok: boolean;
        slug: string;
        buildings: Array<{ slug: string }>;
      };
      expect(delJson.ok).toBe(true);
      expect(delJson.slug).toBe('second-keep');
      expect(delJson.buildings.map((b) => b.slug)).toEqual(['solo-house']);

      await wsUpdated;

      // Directory is gone on disk
      await expect(fs.access(path.join(tmpDir, 'buildings', 'second-keep'))).rejects.toThrow();
    } finally {
      ws?.close();
      await bridge.close();
    }
  });

  it('watches buildings/<slug>/assets/*.glb and textures/*.png and broadcasts debounced asset_updated events', async () => {
    const storage = new BuildingStorage(tmpDir);
    await storage.saveBlueprint({
      slug: 'hot-demo',
      name: 'Hot Demo',
      footprint: { width: 3, depth: 3 },
      elements: [],
    });
    await fs.mkdir(path.join(tmpDir, 'buildings', 'hot-demo', 'assets'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'buildings', 'hot-demo', 'textures'), { recursive: true });

    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: true });
    const port = await bridge.start();
    let ws: WebSocket | null = null;
    try {
      ws = await openWs(`ws://127.0.0.1:${port}/ws`);
      await new Promise((r) => setTimeout(r, 250));

      const assetEventPromise = waitForWsMessage(
        ws,
        (m) =>
          m.type === 'asset_updated' &&
          m.slug === 'hot-demo' &&
          m.kind === 'asset' &&
          m.file === 'roof.glb',
        6000,
      );
      await fs.writeFile(
        path.join(tmpDir, 'buildings', 'hot-demo', 'assets', 'roof.glb'),
        Buffer.from('glTF\x02\x00\x00\x00'),
      );
      const assetMsg = await assetEventPromise;
      expect(assetMsg.kind).toBe('asset');

      const texEventPromise = waitForWsMessage(
        ws,
        (m) =>
          m.type === 'asset_updated' &&
          m.slug === 'hot-demo' &&
          m.kind === 'texture' &&
          m.file === 'wall.png',
        6000,
      );
      await fs.writeFile(
        path.join(tmpDir, 'buildings', 'hot-demo', 'textures', 'wall.png'),
        Buffer.from(TINY_PNG_BASE64, 'base64'),
      );
      const texMsg = await texEventPromise;
      expect(texMsg.kind).toBe('texture');
    } finally {
      ws?.close();
      await bridge.close();
    }
  });

  it('supports POST /api/exports for .glb and .json (UTF-8 + base64 dataUrl) with strict path traversal safety', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    try {
      // .glb via dataUrl
      const fakeGlb = Buffer.from('glTF\x02\x00\x00\x00\x20\x00\x00\x00');
      const glbRes = await fetch(`${base}/api/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'citadel.glb',
          dataUrl: `data:model/gltf-binary;base64,${fakeGlb.toString('base64')}`,
        }),
      });
      expect(glbRes.status).toBe(200);
      const glbJson = (await glbRes.json()) as { path: string; filename: string };
      expect(glbJson.filename).toBe('citadel.glb');
      const glbWritten = await fs.readFile(glbJson.path);
      expect(glbWritten.equals(fakeGlb)).toBe(true);

      // .json via UTF-8 string
      const rawJsonText = JSON.stringify({ slug: 'citadel', score: 92.5 });
      const jsonUtf8Res = await fetch(`${base}/api/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'report_utf8.json', dataUrl: rawJsonText }),
      });
      expect(jsonUtf8Res.status).toBe(200);
      const jsonUtf8 = (await jsonUtf8Res.json()) as { path: string; filename: string };
      expect(jsonUtf8.filename).toBe('report_utf8.json');
      expect(JSON.parse(await fs.readFile(jsonUtf8.path, 'utf8'))).toEqual({
        slug: 'citadel',
        score: 92.5,
      });

      // .json via base64 dataUrl
      const jsonB64Res = await fetch(`${base}/api/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'report_b64.json',
          dataUrl: `data:application/json;base64,${Buffer.from('{"ok":true}', 'utf8').toString('base64')}`,
        }),
      });
      expect(jsonB64Res.status).toBe(200);
      const jsonB64 = (await jsonB64Res.json()) as { path: string; filename: string };
      expect(JSON.parse(await fs.readFile(jsonB64.path, 'utf8'))).toEqual({ ok: true });

      // Reject path traversal & unsupported extensions
      const traversalRes = await fetch(`${base}/api/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: '../escape.json', dataUrl: '{}' }),
      });
      expect(traversalRes.status).toBe(400);

      const badExtRes = await fetch(`${base}/api/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'script.exe', base64: fakeGlb.toString('base64') }),
      });
      expect(badExtRes.status).toBe(400);
    } finally {
      await bridge.close();
    }
  });

  it('supports POST /api/buildings/:slug/generate-textures (with paletteFromAnalysis) and POST /api/buildings/:slug/compare-reference', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0, enableWatcher: false });
    const port = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    let ws: WebSocket | null = null;
    try {
      ws = await openWs(`ws://127.0.0.1:${port}/ws`);

      // Seed building
      const putRes = await fetch(`${base}/api/buildings/inn-test/blueprint`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blueprint: {
            slug: 'inn-test',
            name: 'Inn Test',
            footprint: { width: 4, depth: 4 },
            elements: [],
          },
        }),
      });
      expect(putRes.status).toBe(200);

      // Write synthetic analysis.json with a bold indigo roof palette
      const refViewsDir = path.join(tmpDir, 'buildings', 'inn-test', 'reference-views');
      await fs.mkdir(refViewsDir, { recursive: true });
      await fs.writeFile(
        path.join(refViewsDir, 'analysis.json'),
        JSON.stringify({
          sculta_spec: {
            material_palette: {
              roof: '#2d3b9e',
              wall: '#e6d8be',
              wood: '#543828',
              stone: '#8f8c94',
              grass: '#4c8e38',
            },
          },
        }),
        'utf8',
      );

      // Generate PBR textures with paletteFromAnalysis=true & size=128
      const wsTexEvent = waitForWsMessage(
        ws,
        (m) => m.type === 'asset_updated' && m.slug === 'inn-test' && m.kind === 'texture',
      );
      const genRes = await fetch(`${base}/api/buildings/inn-test/generate-textures`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preset: 'goldshire',
          size: 128,
          seed: 42,
          paletteFromAnalysis: true,
        }),
      });
      expect(genRes.status).toBe(200);
      const genJson = (await genRes.json()) as {
        ok: boolean;
        slug: string;
        preset: string;
        seed: number;
        usedPaletteJson: string | null;
        textures: string[];
        stdout: string;
      };
      expect(genJson.ok).toBe(true);
      expect(genJson.slug).toBe('inn-test');
      expect(genJson.preset).toBe('goldshire');
      expect(genJson.seed).toBe(42);
      expect(genJson.usedPaletteJson).toContain('analysis.json');
      expect(genJson.textures).toContain('roof_shingles_blue.png');
      expect(genJson.textures).toContain('roof_shingles_blue_normal.png');
      expect(genJson.textures).toContain('roof_shingles_blue_orm.png');
      expect(genJson.stdout).toMatch(/palette-keyed/i);
      await wsTexEvent;

      // Upload synthetic reference PNG and compare against a slightly shifted render PNG
      const refPng = makeSyntheticHousePng(64, [52, 54, 125], [220, 209, 188], [138, 134, 132]);
      const renPng = makeSyntheticHousePng(64, [60, 62, 132], [216, 204, 184], [132, 130, 128]);
      const upRef = await fetch(`${base}/api/buildings/inn-test/reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'reference.png',
          dataUrl: `data:image/png;base64,${refPng.toString('base64')}`,
        }),
      });
      expect(upRef.status).toBe(200);

      const cmpRes = await fetch(`${base}/api/buildings/inn-test/compare-reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          renderDataUrl: `data:image/png;base64,${renPng.toString('base64')}`,
          stripShadow: true,
          label: 'hero',
        }),
      });
      expect(cmpRes.status).toBe(200);
      const cmpJson = (await cmpRes.json()) as {
        ok: boolean;
        refFile: string;
        overlayDataUrl: string;
        metrics: {
          mode: string;
          views: Record<string, { iou_pct: number; edge_alignment_pct: number; color_delta_e: number }>;
        };
      };
      expect(cmpJson.ok).toBe(true);
      expect(cmpJson.refFile).toBe('reference.png');
      expect(cmpJson.overlayDataUrl.startsWith('data:image/png;base64,')).toBe(true);
      expect(cmpJson.metrics.mode).toBe('single_ref');
      expect(cmpJson.metrics.views.hero.iou_pct).toBeGreaterThan(90);
      expect(cmpJson.metrics.views.hero.color_delta_e).toBeLessThan(12);

      // Verify cardinal view selection prefers reference-views/front.png over turnaround reference.png
      await fs.writeFile(path.join(refViewsDir, 'front.png'), refPng);
      const cmpFrontRes = await fetch(`${base}/api/buildings/inn-test/compare-reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          renderDataUrl: `data:image/png;base64,${renPng.toString('base64')}`,
          view: 'front',
          label: 'front',
        }),
      });
      expect(cmpFrontRes.status).toBe(200);
      const cmpFrontJson = (await cmpFrontRes.json()) as {
        ok: boolean;
        refFile: string;
        metrics: { views: Record<string, { iou_pct: number }> };
      };
      expect(cmpFrontJson.ok).toBe(true);
      expect(cmpFrontJson.refFile).toBe('reference-views/front.png');
      expect(cmpFrontJson.metrics.views.front.iou_pct).toBeGreaterThan(90);
    } finally {
      ws?.close();
      await bridge.close();
    }
  });
});
