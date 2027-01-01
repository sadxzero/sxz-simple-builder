import { describe, expect, it } from 'vitest';
import {
  BuildingBlueprintSchema,
  CustomTextureConfigSchema,
  DEFAULT_PALETTE,
  StudioStateSchema,
} from '../src/types/blueprint';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import { createStudioStore, type SceneController } from '../src/store/studioStore';

describe('Gate-2 Challenger Regressions', () => {
  it('calls setAvailableTextures BEFORE Zustand blueprint/studioState notification so initial load and building switches fire zero wasted 404 sibling probes', async () => {
    const origFetch = globalThis.fetch;
    const origWebSocket = globalThis.WebSocket;
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origImage = globalThis.Image;
    const origDocument = globalThis.document;
    const origImageData = (globalThis as Record<string, unknown>).ImageData;

    const px = new Uint8ClampedArray(4 * 4 * 4).fill(180);
    class MockImageData {
      width: number;
      height: number;
      data: Uint8ClampedArray;
      constructor(dataOrW: Uint8ClampedArray | number, wOrH: number, hOpt?: number) {
        if (typeof dataOrW === 'number') {
          this.width = dataOrW;
          this.height = wOrH;
          this.data = new Uint8ClampedArray(dataOrW * wOrH * 4);
        } else {
          this.data = dataOrW;
          this.width = wOrH;
          this.height = hOpt ?? wOrH;
        }
      }
    }
    (globalThis as Record<string, unknown>).ImageData = MockImageData;
    (globalThis as unknown as { document: { createElement: () => unknown } }).document = {
      createElement: () => ({
        width: 4,
        height: 4,
        getContext: () => ({
          drawImage() {},
          getImageData: () => ({ width: 4, height: 4, data: px }),
          createImageData: (cw: number, ch: number) => new MockImageData(cw, ch),
          putImageData() {},
        }),
        toDataURL: () => 'data:image/png;base64,MOCK',
      }),
    };

    const requestedImageUrls: string[] = [];
    class MockImage {
      crossOrigin: string | null = null;
      naturalWidth = 4;
      naturalHeight = 4;
      width = 4;
      height = 4;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      set src(val: string) {
        this._src = val;
        requestedImageUrls.push(val);
        queueMicrotask(() => {
          if (val.includes('_normal.png') || val.includes('_orm.png')) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }
      get src() {
        return this._src;
      }
    }
    (globalThis as unknown as { Image: typeof MockImage }).Image = MockImage;

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send() {}
      close() {}
      constructor(_url: string) {
        queueMicrotask(() => this.onopen?.());
      }
    }
    (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = MockWebSocket;
    (globalThis as Record<string, unknown>).window = {
      location: { protocol: 'http:', host: '127.0.0.1:4174' },
      localStorage: { getItem: () => null, setItem: () => {} },
    };

    const makeBp = (slug: string, texFile: string) =>
      BuildingBlueprintSchema.parse({
        slug,
        name: slug,
        footprint: { width: 4, depth: 4 },
        defaultMaterialOverrides: {
          wall: {
            pbrLayer: {
              enabled: true,
              texture: { url: `/api/buildings/${slug}/textures/${texFile}` },
            },
          },
        },
        elements: [{ id: 'e1', name: 'Wall', type: 'facade_wall' }],
      });

    const bpA = makeBp('keep-alpha', 'plaster_a.png');
    const bpB = makeBp('keep-beta', 'stone_b.png');

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/bootstrap') {
        return new Response(
          JSON.stringify({
            status: { ok: true, connectedClients: 1, activeSlug: 'keep-alpha', bridgeUrl: '', mcpCommand: '' },
            buildings: [
              { slug: 'keep-alpha', name: bpA.name, footprint: bpA.footprint, elementCount: 1 },
              { slug: 'keep-beta', name: bpB.name, footprint: bpB.footprint, elementCount: 1 },
            ],
            activeBuilding: {
              blueprint: bpA,
              studioState: StudioStateSchema.parse({}),
              textures: ['plaster_a.png'],
              assets: [],
              referenceUrl: null,
            },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/buildings/keep-beta') {
        return new Response(
          JSON.stringify({
            blueprint: bpB,
            studioState: StudioStateSchema.parse({}),
            textures: ['stone_b.png'],
            assets: [],
            referenceUrl: null,
          }),
          { status: 200 },
        );
      }
      if (url === '/api/buildings/keep-alpha') {
        return new Response(
          JSON.stringify({
            blueprint: bpA,
            studioState: StudioStateSchema.parse({}),
            textures: ['plaster_a.png'],
            assets: [],
            referenceUrl: null,
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const store = createStudioStore();

    // Mirror ViewportCanvas.tsx: synchronously apply blueprint/studioState inside Zustand subscriber
    let prevBp = store.getState().blueprint;
    const unsub = store.subscribe((state) => {
      if (state.blueprint && state.blueprint !== prevBp) {
        prevBp = state.blueprint;
        const wallOv = state.blueprint.defaultMaterialOverrides?.wall;
        lib.getMaterial('wall', {
          customMaterial: wallOv,
        });
      }
    });

    const controller: SceneController = {
      resetCameraToLocked: () => {},
      fitCameraToBuilding: () => {},
      setCameraPreset: () => {},
      setBuildingRotationY: () => {},
      exportPng: async () => '',
      capturePreview: async () => '',
      setAvailableTextures: (slug, textures) => {
        lib.setAvailableTextures(slug, textures);
      },
    };
    store.getState().registerSceneController(controller);

    try {
      // 1. Initial load via bootstrap must NOT probe plaster_a_normal.png / plaster_a_orm.png
      await store.getState().initBridge();
      await lib.waitForPendingTextures();
      expect(requestedImageUrls.filter((u) => u.includes('_normal.png') || u.includes('_orm.png'))).toEqual([]);

      // 2. Cold switch to keep-beta must NOT probe stone_b_normal.png / stone_b_orm.png
      requestedImageUrls.length = 0;
      await store.getState().loadBuilding('keep-beta');
      await lib.waitForPendingTextures();
      expect(requestedImageUrls.filter((u) => u.includes('_normal.png') || u.includes('_orm.png'))).toEqual([]);

      // 3. Warm switch back to keep-alpha (cached response) must also fire 0 sibling 404 probes
      requestedImageUrls.length = 0;
      await store.getState().loadBuilding('keep-alpha');
      await lib.waitForPendingTextures();
      expect(requestedImageUrls.filter((u) => u.includes('_normal.png') || u.includes('_orm.png'))).toEqual([]);
    } finally {
      unsub();
      lib.dispose();
      store.getState().disposeBridge();
      globalThis.fetch = origFetch;
      (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket = origWebSocket;
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as unknown as { Image: typeof Image }).Image = origImage;
      (globalThis as unknown as { document: Document }).document = origDocument;
      (globalThis as Record<string, unknown>).ImageData = origImageData;
    }
  });

  it('invalidates stale pbrPreviews across building switches and across different texture URLs for the same material slot', async () => {
    const origImage = globalThis.Image;
    const origDocument = globalThis.document;
    const origImageData = (globalThis as Record<string, unknown>).ImageData;

    class MockImageData {
      width: number;
      height: number;
      data: Uint8ClampedArray;
      constructor(dataOrW: Uint8ClampedArray | number, wOrH: number, hOpt?: number) {
        if (typeof dataOrW === 'number') {
          this.width = dataOrW;
          this.height = wOrH;
          this.data = new Uint8ClampedArray(dataOrW * wOrH * 4);
        } else {
          this.data = dataOrW;
          this.width = wOrH;
          this.height = hOpt ?? wOrH;
        }
      }
    }
    (globalThis as Record<string, unknown>).ImageData = MockImageData;

    let lastCanvasFill = 0;
    (globalThis as unknown as { document: { createElement: () => unknown } }).document = {
      createElement: () => {
        let tagValue = lastCanvasFill;
        return {
          width: 4,
          height: 4,
          getContext: () => ({
            drawImage(img: { _tag?: number }) {
              if (typeof img?._tag === 'number') tagValue = img._tag;
            },
            getImageData: () => {
              const data = new Uint8ClampedArray(4 * 4 * 4);
              for (let i = 0; i < data.length; i += 4) {
                data[i] = tagValue;
                data[i + 1] = tagValue;
                data[i + 2] = tagValue;
                data[i + 3] = 255;
              }
              return { width: 4, height: 4, data };
            },
            createImageData: (cw: number, ch: number) => new MockImageData(cw, ch),
            putImageData(imgData: { data: Uint8ClampedArray }) {
              tagValue = imgData.data[0];
            },
          }),
          toDataURL: () => `data:image/png;base64,TAG_${tagValue}`,
        };
      },
    };

    class MockImage {
      crossOrigin: string | null = null;
      naturalWidth = 4;
      naturalHeight = 4;
      width = 4;
      height = 4;
      _tag = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      set src(val: string) {
        this._src = val;
        this._tag = val.includes('building-a') ? 11 : 222;
        lastCanvasFill = this._tag;
        queueMicrotask(() => this.onload?.());
      }
      get src() {
        return this._src;
      }
    }
    (globalThis as unknown as { Image: typeof MockImage }).Image = MockImage;

    try {
      // 1. StylizedMaterialLibrary.requestPreviews must key/validate by textureUrl, not targetKey alone
      const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
      const previewsA = await lib.requestPreviews(
        'wall',
        '/api/buildings/building-a/textures/stone.png',
      );
      const previewsB = await lib.requestPreviews(
        'wall',
        '/api/buildings/building-b/textures/plaster.png',
      );
      expect(previewsA).not.toBeNull();
      expect(previewsB).not.toBeNull();
      expect(previewsB!.normal).not.toBe(previewsA!.normal);
      lib.dispose();

      // 2. studioStore.pbrPreviews must clear on building switch (loadBuildingLocal)
      const store = createStudioStore();
      const bpA = BuildingBlueprintSchema.parse({
        slug: 'building-a',
        name: 'Building A',
        footprint: { width: 4, depth: 4 },
        elements: [{ id: 'e1', name: 'Wall', type: 'facade_wall' }],
      });
      const bpB = BuildingBlueprintSchema.parse({
        slug: 'building-b',
        name: 'Building B',
        footprint: { width: 4, depth: 4 },
        elements: [{ id: 'e1', name: 'Wall', type: 'facade_wall' }],
      });
      store.getState().loadBuildingLocal(bpA);
      store.getState().setPBRPreviews('wall', {
        normal: 'data:image/png;base64,BUILDING_A_NORMAL',
        roughness: 'data:image/png;base64,BUILDING_A_ROUGH',
        ao: 'data:image/png;base64,BUILDING_A_AO',
        height: 'data:image/png;base64,BUILDING_A_HEIGHT',
      });
      expect(store.getState().pbrPreviews['wall']).toBeDefined();

      store.getState().loadBuildingLocal(bpB);
      expect(store.getState().pbrPreviews['wall']).toBeUndefined();

      // Verify CustomTextureConfigSchema still parses cleanly
      expect(
        CustomTextureConfigSchema.parse({ url: '/api/buildings/building-b/textures/plaster.png' }).url,
      ).toContain('plaster.png');
    } finally {
      (globalThis as unknown as { Image: typeof Image }).Image = origImage;
      (globalThis as unknown as { document: Document }).document = origDocument;
      (globalThis as Record<string, unknown>).ImageData = origImageData;
    }
  });
});
