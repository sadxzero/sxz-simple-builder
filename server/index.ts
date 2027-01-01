import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chokidar, { type FSWatcher } from 'chokidar';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { WebSocket, WebSocketServer } from 'ws';
import { ZodError, z } from 'zod';
import { CaptureViewSchema, ExportOptionsSchema, SlugSchema } from '../src/types/blueprint';
import { preserveValidOverrides } from '../src/engine/stateMerge';
import {
  BuildingStorage,
  StorageError,
  decodeBase64Payload,
  type PatchOp,
} from './storage';

// ============================================================================
// Types & Constants
// ============================================================================

export interface BridgeServerOptions {
  port?: number;
  rootDir?: string;
  enableWatcher?: boolean;
  renderTimeoutMs?: number;
  studioUrl?: string;
  staticDir?: string;
  isPortableApp?: boolean;
}

export interface BridgeServerHandle {
  app: Express;
  server: http.Server;
  wss: WebSocketServer;
  storage: BuildingStorage;
  start(): Promise<number>;
  close(): Promise<void>;
  getConnectedClientCount(): number;
  getActiveSlug(): string | null;
}

interface ConnectedClient {
  ws: WebSocket;
  activeSlug: string | null;
}

interface PendingRender {
  client: ConnectedClient;
  resolve: (result: { ok: boolean; dataUrl?: string; error?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_PORT = 4174;
const DEFAULT_RENDER_TIMEOUT_MS = 30_000;
const DEFAULT_STUDIO_URL = 'http://localhost:5173';
const DEFAULT_MCP_COMMAND = 'npm run mcp';

const CaptureRequestBodySchema = z.object({
  slug: z.string().optional(),
  resolution: z.union([z.literal(512), z.literal(1024)]).default(512),
  view: CaptureViewSchema.optional(),
  transparent: z.boolean().default(false),
  filename: z.string().optional(),
});

const CaptureViewsRequestBodySchema = z.object({
  slug: z.string().optional(),
  resolution: z.union([z.literal(512), z.literal(1024)]).default(512),
  views: z
    .array(CaptureViewSchema)
    .min(1)
    .default(['front', 'rear', 'left', 'right', 'top', 'trimetric_25_50']),
  transparent: z.boolean().default(true),
  prefix: z.string().optional(),
});

const ExportRequestBodySchema = ExportOptionsSchema.extend({
  slug: z.string().optional(),
  filename: z.string().optional(),
});

const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

function getRouteParam(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] ?? '' : val ?? '';
}

function noStudioTabError(studioUrl: string): string {
  return `Studio browser tab is not connected — open ${studioUrl} to capture previews or export PNGs.`;
}

function getCurrentModulePath(): string | null {
  if (typeof __filename === 'string' && __filename.length > 0) {
    return path.resolve(__filename);
  }
  try {
    const metaUrl = import.meta?.url;
    if (typeof metaUrl === 'string' && metaUrl.length > 0) {
      return path.resolve(fileURLToPath(metaUrl));
    }
  } catch {
    // ignore
  }
  return null;
}

function detectBundledAppDirs(): { appDir: string; portableRoot: string; webDir: string } | null {
  const currentPath = getCurrentModulePath();
  if (!currentPath) return null;
  const base = path.basename(currentPath).toLowerCase();
  if (!/^studio-server\.(c|m)?js$/.test(base)) return null;
  const appDir = path.dirname(currentPath);
  const webDir = path.join(appDir, 'web');
  if (!fsSync.existsSync(path.join(webDir, 'index.html'))) return null;
  return {
    appDir,
    portableRoot: path.dirname(appDir),
    webDir,
  };
}

function cleanEnvPath(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/^"+|"+$/g, '');
  return trimmed.length > 0 ? trimmed : undefined;
}

function buildMcpStatusFields(rootDir: string, isPortableApp: boolean): {
  mcpCommand: string;
  mcpLaunchCommand: string;
  mcpConfigSnippet: string;
} {
  if (isPortableApp) {
    const runMcpPath = path.join(rootDir, 'Run-MCP.cmd');
    return {
      mcpCommand: runMcpPath,
      mcpLaunchCommand: runMcpPath,
      mcpConfigSnippet: JSON.stringify(
        {
          mcpServers: {
            'sxz-simple-builder': {
              command: runMcpPath,
              args: [],
            },
          },
        },
        null,
        2,
      ),
    };
  }

  return {
    mcpCommand: DEFAULT_MCP_COMMAND,
    mcpLaunchCommand: 'npx',
    mcpConfigSnippet: JSON.stringify(
      {
        mcpServers: {
          'sxz-simple-builder': {
            command: 'npx',
            args: ['tsx', path.join(rootDir, 'mcp-server', 'index.ts')],
            cwd: rootDir,
          },
        },
      },
      null,
      2,
    ),
  };
}

// ============================================================================
// Bridge Server Factory
// ============================================================================

export function createBridgeServer(options: BridgeServerOptions = {}): BridgeServerHandle {
  const bundled = detectBundledAppDirs();

  const envPort = process.env.PORT ? Number(process.env.PORT) : NaN;
  const configuredPort =
    options.port ?? (Number.isFinite(envPort) && envPort >= 0 ? envPort : DEFAULT_PORT);

  const envRoot = cleanEnvPath(process.env.BUILDING_STUDIO_ROOT);
  const rootDir = path.resolve(
    options.rootDir ?? envRoot ?? bundled?.portableRoot ?? process.cwd(),
  );

  const envStaticDir = cleanEnvPath(process.env.BUILDING_STUDIO_STATIC_DIR);
  const rawStaticDir =
    options.staticDir !== undefined
      ? options.staticDir
      : envStaticDir ?? bundled?.webDir;
  const staticDir = rawStaticDir ? path.resolve(rawStaticDir) : undefined;

  const envPortableRaw = process.env.BUILDING_STUDIO_PORTABLE?.trim().toLowerCase();
  const envPortable = envPortableRaw === '1' || envPortableRaw === 'true';
  const isPortableApp =
    options.isPortableApp ??
    (envPortable || Boolean(bundled) || fsSync.existsSync(path.join(rootDir, 'Run-MCP.cmd')));

  const enableWatcher = options.enableWatcher ?? true;
  const renderTimeoutMs = options.renderTimeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS;
  const explicitStudioUrl = options.studioUrl;

  const storage = new BuildingStorage(rootDir);
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const clients = new Set<ConnectedClient>();
  const pendingRenders = new Map<string, PendingRender>();

  let activeSlug: string | null = null;
  let boundPort: number = configuredPort;
  let watcher: FSWatcher | null = null;
  let started = false;
  let closed = false;

  function getStudioUrl(): string {
    if (explicitStudioUrl) return explicitStudioUrl;
    if (staticDir || isPortableApp) {
      return `http://127.0.0.1:${boundPort}`;
    }
    return DEFAULT_STUDIO_URL;
  }

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 },
  });

  function optionalMultipartFile(req: Request, res: Response, next: NextFunction): void {
    if (req.is('multipart/form-data')) {
      upload.single('file')(req, res, next);
      return;
    }
    next();
  }

  function getConnectedClientCount(): number {
    let count = 0;
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN) {
        count++;
      }
    }
    return count;
  }

  function broadcast(payload: Record<string, unknown>): void {
    const encoded = JSON.stringify(payload);
    for (const client of clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(encoded);
      }
    }
  }

  function broadcastStatus(): void {
    broadcast({
      type: 'status',
      connectedClients: getConnectedClientCount(),
      activeSlug,
    });
  }

  function pickRenderClient(preferredSlug?: string): ConnectedClient | null {
    let fallback: ConnectedClient | null = null;
    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (preferredSlug && client.activeSlug === preferredSlug) {
        return client;
      }
      fallback = client;
    }
    return fallback;
  }

  function requestBrowserRender(
    kind: 'capture' | 'export',
    slug: string | undefined,
    renderOptions: Record<string, unknown>,
  ): Promise<{ ok: boolean; dataUrl?: string; error?: string }> {
    const client = pickRenderClient(slug);
    if (!client) {
      return Promise.resolve({ ok: false, error: noStudioTabError(getStudioUrl()) });
    }

    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingRenders.delete(requestId);
        resolve({
          ok: false,
          error: `Timed out waiting for Studio browser tab to finish ${kind} after ${renderTimeoutMs}ms.`,
        });
      }, renderTimeoutMs);

      pendingRenders.set(requestId, { client, resolve, timer });

      try {
        client.ws.send(
          JSON.stringify({
            type: 'render_request',
            requestId,
            kind,
            slug,
            options: renderOptions,
          }),
        );
      } catch (err) {
        clearTimeout(timer);
        pendingRenders.delete(requestId);
        resolve({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to send render request over WebSocket',
        });
      }
    });
  }

  // --------------------------------------------------------------------------
  // WebSocket Hub (/ws)
  // --------------------------------------------------------------------------

  wss.on('connection', (ws) => {
    const client: ConnectedClient = { ws, activeSlug: null };
    clients.add(client);
    broadcastStatus();

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'hello') {
        if (typeof msg.activeSlug === 'string' && msg.activeSlug.length > 0) {
          client.activeSlug = msg.activeSlug;
          activeSlug = msg.activeSlug;
        }
        broadcastStatus();
      } else if (msg.type === 'active_building') {
        if (typeof msg.slug === 'string' && msg.slug.length > 0) {
          client.activeSlug = msg.slug;
          activeSlug = msg.slug;
          broadcastStatus();
        }
      } else if (msg.type === 'render_response' && typeof msg.requestId === 'string') {
        const pending = pendingRenders.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          pendingRenders.delete(msg.requestId);
          pending.resolve({
            ok: Boolean(msg.ok),
            dataUrl: typeof msg.dataUrl === 'string' ? msg.dataUrl : undefined,
            error: typeof msg.error === 'string' ? msg.error : undefined,
          });
        }
      }
    });

    const handleDisconnect = () => {
      clients.delete(client);
      // Fast-fail any in-flight render requests assigned to this disconnected tab
      for (const [reqId, pending] of pendingRenders.entries()) {
        if (pending.client === client) {
          clearTimeout(pending.timer);
          pendingRenders.delete(reqId);
          pending.resolve({
            ok: false,
            error: 'Studio browser tab disconnected while rendering.',
          });
        }
      }
      broadcastStatus();
    };

    ws.on('close', handleDisconnect);
    ws.on('error', handleDisconnect);
  });

  // --------------------------------------------------------------------------
  // Express Middleware & REST API Routes
  // --------------------------------------------------------------------------

  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/status', (_req, res) => {
    const mcpStatus = buildMcpStatusFields(rootDir, isPortableApp);
    res.json({
      ok: true,
      connectedClients: getConnectedClientCount(),
      activeSlug,
      bridgeUrl: `http://127.0.0.1:${boundPort}`,
      mcpCommand: mcpStatus.mcpCommand,
      isPortableApp,
      rootDir,
      mcpLaunchCommand: mcpStatus.mcpLaunchCommand,
      mcpConfigSnippet: mcpStatus.mcpConfigSnippet,
    });
  });

  app.get('/api/bootstrap', async (_req, res) => {
    const mcpStatus = buildMcpStatusFields(rootDir, isPortableApp);
    const status = {
      ok: true,
      connectedClients: getConnectedClientCount(),
      activeSlug,
      bridgeUrl: `http://127.0.0.1:${boundPort}`,
      mcpCommand: mcpStatus.mcpCommand,
      isPortableApp,
      rootDir,
      mcpLaunchCommand: mcpStatus.mcpLaunchCommand,
      mcpConfigSnippet: mcpStatus.mcpConfigSnippet,
    };
    const buildings = await storage.listBuildings();
    const targetSlug =
      activeSlug ??
      buildings.find((b) => b.slug === 'goldshire-inn-poly')?.slug ??
      buildings.find((b) => b.slug === 'timber-belfry')?.slug ??
      buildings[0]?.slug ??
      null;
    let activeBuilding = null;
    if (targetSlug) {
      try {
        activeBuilding = await storage.getBuilding(targetSlug);
      } catch {
        activeBuilding = null;
      }
    }
    res.json({ status, buildings, activeBuilding });
  });

  app.get('/api/buildings', async (_req, res) => {
    const buildings = await storage.listBuildings();
    res.json({ buildings });
  });

  app.get('/api/buildings/:slug', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const loaded = await storage.getBuilding(slug);
    res.json(loaded);
  });

  app.put('/api/buildings/:slug/blueprint', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawBlueprint = (
      body.blueprint && typeof body.blueprint === 'object' ? body.blueprint : body
    ) as Record<string, unknown>;

    if (rawBlueprint.slug !== undefined && rawBlueprint.slug !== slug) {
      throw new StorageError(
        `Blueprint slug "${String(rawBlueprint.slug)}" does not match URL slug "${slug}"`,
        400,
      );
    }

    const blueprintInput = { ...rawBlueprint, slug };
    const resetUserOverrides = Boolean(body.resetUserOverrides);
    const clearOverrides = Array.isArray(body.clearOverrides)
      ? body.clearOverrides.map(String)
      : undefined;

    const result = await storage.saveBlueprint(blueprintInput as never, {
      resetUserOverrides,
      clearOverrides,
    });

    activeSlug = result.blueprint.slug;
    broadcast({
      type: 'blueprint_updated',
      slug: result.blueprint.slug,
      blueprint: result.blueprint,
      studioState: result.studioState,
    });
    broadcastStatus();

    res.json(result);
  });

  app.put('/api/buildings/:slug/studio-state', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawState =
      body.studioState && typeof body.studioState === 'object' ? body.studioState : body;

    const studioState = await storage.saveStudioState(slug, rawState as never);
    broadcast({
      type: 'studio_state_updated',
      slug,
      studioState,
    });
    res.json({ studioState });
  });

  app.post('/api/buildings/:slug/patch', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const body = (req.body ?? {}) as {
      operations?: PatchOp[];
      clearOverrides?: string[];
    };

    if (!Array.isArray(body.operations)) {
      throw new StorageError('Request body must contain an "operations" array', 400);
    }

    const result = await storage.patchElements(slug, body.operations, body.clearOverrides);
    activeSlug = slug;
    broadcast({
      type: 'blueprint_updated',
      slug,
      blueprint: result.blueprint,
      studioState: result.studioState,
    });
    broadcastStatus();

    res.json(result);
  });

  app.post('/api/buildings/:slug/bake-copy', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const body = (req.body ?? {}) as {
      newSlug?: string;
      newName?: string;
      studioState?: unknown;
    };

    const result = await storage.bakeCopy(slug, {
      newSlug: typeof body.newSlug === 'string' ? body.newSlug : undefined,
      newName: typeof body.newName === 'string' ? body.newName : undefined,
      studioState:
        body.studioState && typeof body.studioState === 'object'
          ? (body.studioState as never)
          : undefined,
    });

    activeSlug = result.blueprint.slug;
    broadcast({
      type: 'blueprint_updated',
      slug: result.blueprint.slug,
      blueprint: result.blueprint,
      studioState: result.studioState,
    });
    broadcastStatus();

    res.json({
      blueprint: result.blueprint,
      studioState: result.studioState,
      originalSlug: result.originalSlug,
      referenceUrl: result.referenceUrl,
    });
  });

  app.post('/api/buildings/:slug/reference', optionalMultipartFile, async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    let filename: string;
    let buffer: Buffer;

    if (req.file) {
      filename = req.file.originalname || 'reference.jpg';
      buffer = req.file.buffer;
    } else {
      const body = (req.body ?? {}) as { filename?: string; base64?: string; dataUrl?: string };
      const encoded = body.base64 ?? body.dataUrl;
      if (!encoded) {
        throw new StorageError(
          'Reference image upload requires multipart "file" or JSON { filename, base64 }',
          400,
        );
      }
      if (body.filename) {
        filename = body.filename;
      } else if (/^data:image\/png/i.test(encoded)) {
        filename = 'reference.png';
      } else if (/^data:image\/webp/i.test(encoded)) {
        filename = 'reference.webp';
      } else {
        filename = 'reference.jpg';
      }
      buffer = decodeBase64Payload(encoded);
    }

    const saved = await storage.saveReferenceImage(slug, filename, buffer);
    res.json({ filename: saved.filename, url: saved.url });
  });

  app.delete('/api/buildings/:slug/reference', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const removed = await storage.deleteReferenceImage(slug);
    res.json({ ok: true, removed });
  });

  app.get('/api/buildings/:slug/reference', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const refPath = await storage.getReferenceImagePath(slug);
    if (!refPath) {
      throw new StorageError(`Reference image for "${slug}" not found`, 404);
    }
    const ext = path.extname(refPath).toLowerCase();
    res.type(CONTENT_TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(refPath, { dotfiles: 'allow' });
  });

  app.post('/api/buildings/:slug/textures', optionalMultipartFile, async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    let filename: string;
    let buffer: Buffer;

    if (req.file) {
      filename = req.file.originalname;
      buffer = req.file.buffer;
    } else {
      const body = (req.body ?? {}) as { filename?: string; base64?: string; dataUrl?: string };
      if (!body.filename) {
        throw new StorageError('Texture upload requires multipart "file" or JSON { filename, base64 }', 400);
      }
      const encoded = body.base64 ?? body.dataUrl;
      if (!encoded) {
        throw new StorageError('Texture upload requires "base64" (or "dataUrl") payload', 400);
      }
      filename = body.filename;
      buffer = decodeBase64Payload(encoded);
    }

    const saved = await storage.saveTexture(slug, filename, buffer);
    res.json({ filename: saved.filename, url: saved.url });
  });

  app.get('/api/buildings/:slug/textures/:file', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const file = getRouteParam(req, 'file');
    const filePath = storage.resolveTexturePath(slug, file);

    try {
      await fs.access(filePath);
    } catch {
      throw new StorageError(`Texture "${file}" not found`, 404);
    }

    const ext = path.extname(filePath).toLowerCase();
    res.type(CONTENT_TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(filePath, { dotfiles: 'allow' });
  });

  app.post('/api/buildings/:slug/assets', optionalMultipartFile, async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    let filename: string;
    let buffer: Buffer;

    if (req.file) {
      filename = req.file.originalname;
      buffer = req.file.buffer;
    } else {
      const body = (req.body ?? {}) as { filename?: string; base64?: string; dataUrl?: string };
      if (!body.filename) {
        throw new StorageError('Asset upload requires multipart "file" or JSON { filename, base64 }', 400);
      }
      const encoded = body.base64 ?? body.dataUrl;
      if (!encoded) {
        throw new StorageError('Asset upload requires "base64" (or "dataUrl") payload', 400);
      }
      filename = body.filename;
      buffer = decodeBase64Payload(encoded);
    }

    const saved = await storage.saveAsset(slug, filename, buffer);
    res.json({ filename: saved.filename, url: saved.url });
  });

  app.get('/api/buildings/:slug/assets/:file', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const file = getRouteParam(req, 'file');
    const filePath = storage.resolveAssetPath(slug, file);

    try {
      await fs.access(filePath);
    } catch {
      throw new StorageError(`Asset "${file}" not found`, 404);
    }

    const ext = path.extname(filePath).toLowerCase();
    res.type(CONTENT_TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(filePath, { dotfiles: 'allow' });
  });

  app.post('/api/exports', async (req, res) => {
    const body = (req.body ?? {}) as { filename?: string; dataUrl?: string; base64?: string };
    if (!body.filename) {
      throw new StorageError('Export requires "filename"', 400);
    }
    const payload = body.dataUrl ?? body.base64;
    if (!payload) {
      throw new StorageError('Export requires "dataUrl" (or "base64")', 400);
    }
    const saved = await storage.saveExportPng(body.filename, payload);
    res.json({ path: saved.path, filename: saved.filename });
  });

  app.post('/api/render/capture', async (req, res) => {
    if (getConnectedClientCount() === 0) {
      res.status(503).json({ ok: false, error: noStudioTabError(getStudioUrl()) });
      return;
    }

    const parsed = CaptureRequestBodySchema.parse(req.body ?? {});
    const targetSlug = parsed.slug ?? activeSlug ?? undefined;

    const renderResult = await requestBrowserRender('capture', targetSlug, {
      resolution: parsed.resolution,
      ...(parsed.view ? { view: parsed.view } : {}),
      transparent: parsed.transparent,
    });

    if (!renderResult.ok || !renderResult.dataUrl) {
      const statusCode = getConnectedClientCount() === 0 ? 503 : 502;
      res.status(statusCode).json({
        ok: false,
        error: renderResult.error ?? 'Studio browser tab failed to capture preview.',
      });
      return;
    }

    const viewTag = parsed.view ? `_${parsed.view}` : '';
    const filename =
      parsed.filename ??
      `${targetSlug ?? 'preview'}${viewTag}_preview_${parsed.resolution}_${Date.now()}.png`;
    const saved = await storage.saveExportPng(filename, renderResult.dataUrl);
    res.json({ ok: true, path: saved.path, filename: saved.filename });
  });

  app.post('/api/render/capture-views', async (req, res) => {
    if (getConnectedClientCount() === 0) {
      res.status(503).json({ ok: false, error: noStudioTabError(getStudioUrl()) });
      return;
    }

    const parsed = CaptureViewsRequestBodySchema.parse(req.body ?? {});
    const targetSlug = parsed.slug ?? activeSlug ?? undefined;
    const files: Record<string, { path: string; filename: string }> = {};

    for (const view of parsed.views) {
      const renderResult = await requestBrowserRender('capture', targetSlug, {
        resolution: parsed.resolution,
        view,
        transparent: parsed.transparent,
      });
      if (!renderResult.ok || !renderResult.dataUrl) {
        const statusCode = getConnectedClientCount() === 0 ? 503 : 502;
        res.status(statusCode).json({
          ok: false,
          error: renderResult.error ?? `Studio browser tab failed to capture view "${view}".`,
        });
        return;
      }
      const fname = parsed.prefix
        ? `${parsed.prefix}_${view}.png`
        : `${targetSlug ?? 'building'}_${view}.png`;
      const saved = await storage.saveExportPng(fname, renderResult.dataUrl);
      files[view] = { path: saved.path, filename: saved.filename };
    }

    res.json({ ok: true, slug: targetSlug ?? null, views: files });
  });

  app.post('/api/render/export', async (req, res) => {
    if (getConnectedClientCount() === 0) {
      res.status(503).json({ ok: false, error: noStudioTabError(getStudioUrl()) });
      return;
    }

    const parsed = ExportRequestBodySchema.parse(req.body ?? {});
    const { slug: requestedSlug, filename: requestedFilename, ...exportOpts } = parsed;
    const targetSlug = requestedSlug ?? activeSlug ?? undefined;

    const renderResult = await requestBrowserRender('export', targetSlug, exportOpts);

    if (!renderResult.ok || !renderResult.dataUrl) {
      const statusCode = getConnectedClientCount() === 0 ? 503 : 502;
      res.status(statusCode).json({
        ok: false,
        error: renderResult.error ?? 'Studio browser tab failed to export PNG.',
      });
      return;
    }

    const filename = requestedFilename ?? `${targetSlug ?? 'building'}_${exportOpts.resolution}.png`;
    const saved = await storage.saveExportPng(filename, renderResult.dataUrl);
    res.json({ ok: true, path: saved.path, filename: saved.filename });
  });

  // Production / Portable Static Web Frontend Serving + SPA Fallback
  if (staticDir) {
    app.use(express.static(staticDir, { index: 'index.html' }));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (
        req.path === '/api' ||
        req.path.startsWith('/api/') ||
        req.path === '/ws' ||
        req.path.startsWith('/ws/')
      ) {
        next();
        return;
      }
      res.sendFile(path.join(staticDir, 'index.html'), { dotfiles: 'allow' }, (err) => {
        if (err) next(err);
      });
    });
  }

  // Error handler middleware
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof StorageError) {
      res.status(err.statusCode).json({ ok: false, error: err.message });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({
        ok: false,
        error: 'Validation failed',
        details: err.issues,
      });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({ ok: false, error: err.message });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err) {
      res.status(400).json({ ok: false, error: `Invalid JSON: ${err.message}` });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ ok: false, error: message });
  });

  // --------------------------------------------------------------------------
  // External Disk File Watcher (with self-write echo suppression)
  // --------------------------------------------------------------------------

  async function startFileWatcher(): Promise<void> {
    if (!enableWatcher) return;
    await fs.mkdir(storage.buildingsDir, { recursive: true });

    watcher = chokidar.watch(storage.buildingsDir, {
      ignoreInitial: true,
      persistent: false,
      awaitWriteFinish: {
        stabilityThreshold: 120,
        pollInterval: 40,
      },
    });

    const handleBlueprintDiskChange = async (changedPath: string) => {
      if (path.basename(changedPath) !== 'blueprint.json') return;
      if (storage.isSuppressedWatchEvent(changedPath)) return;

      const buildingDir = path.dirname(changedPath);
      const parentDir = path.dirname(buildingDir);
      const normParent =
        process.platform === 'win32'
          ? path.resolve(parentDir).toLowerCase()
          : path.resolve(parentDir);
      const normBuildings =
        process.platform === 'win32'
          ? path.resolve(storage.buildingsDir).toLowerCase()
          : path.resolve(storage.buildingsDir);

      if (normParent !== normBuildings) return;

      const slug = path.basename(buildingDir);
      if (!SlugSchema.safeParse(slug).success) return;

      try {
        storage.invalidateSummaryCache(slug);
        const loaded = await storage.getBuilding(slug);
        const reconciledState = preserveValidOverrides(loaded.blueprint, loaded.studioState);
        broadcast({
          type: 'blueprint_updated',
          slug,
          blueprint: loaded.blueprint,
          studioState: reconciledState,
        });
      } catch (err) {
        // Ignore transient half-written JSON from external editors
        console.error(`[bridge watcher] Skipping invalid blueprint update for "${slug}":`, err);
      }
    };

    watcher.on('add', (p) => void handleBlueprintDiskChange(p));
    watcher.on('change', (p) => void handleBlueprintDiskChange(p));
    watcher.on('error', (err) => {
      console.error('[bridge watcher] error:', err);
    });
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  async function start(): Promise<number> {
    if (started) return boundPort;
    started = true;

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address() as AddressInfo | null;
        if (addr && typeof addr.port === 'number') {
          boundPort = addr.port;
        }
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(configuredPort, '127.0.0.1');
    });

    await startFileWatcher();
    return boundPort;
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;

    for (const [reqId, pending] of pendingRenders.entries()) {
      clearTimeout(pending.timer);
      pendingRenders.delete(reqId);
      pending.resolve({ ok: false, error: 'Bridge server is shutting down.' });
    }

    if (watcher) {
      await watcher.close().catch(() => {});
      watcher = null;
    }

    for (const client of clients) {
      try {
        client.ws.terminate();
      } catch {
        // ignore
      }
    }
    clients.clear();

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });

    if (server.listening) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  }

  return {
    app,
    server,
    wss,
    storage,
    start,
    close,
    getConnectedClientCount,
    getActiveSlug: () => activeSlug,
  };
}

// ============================================================================
// Auto-start ONLY when executed directly as main script
// ============================================================================

function parseCliArgs(argv: string[]): BridgeServerOptions {
  const opts: BridgeServerOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--portable') {
      opts.isPortableApp = true;
    } else if (arg === '--no-watcher') {
      opts.enableWatcher = false;
    } else if (arg === '--port' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 0) opts.port = parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isFinite(parsed) && parsed >= 0) opts.port = parsed;
    } else if (arg === '--root' && argv[i + 1]) {
      opts.rootDir = argv[++i];
    } else if (arg.startsWith('--root=')) {
      opts.rootDir = arg.slice('--root='.length);
    } else if (arg === '--static-dir' && argv[i + 1]) {
      opts.staticDir = argv[++i];
    } else if (arg.startsWith('--static-dir=')) {
      opts.staticDir = arg.slice('--static-dir='.length);
    }
  }
  return opts;
}

function isMainModule(): boolean {
  // Never auto-start the HTTP server when bundled inside portable mcp-server.cjs
  // (in CJS esbuild bundles, `require.main === module` is shared across all bundled modules).
  if (process.env.BUILDING_STUDIO_MCP_ONLY === '1') {
    return false;
  }
  const entryBase = process.argv[1] ? path.basename(process.argv[1]).toLowerCase() : '';
  if (/^mcp-server\.(c|m)?js$/.test(entryBase)) {
    return false;
  }
  if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
    return true;
  }
  if (!process.argv[1]) return false;
  const current = getCurrentModulePath();
  if (!current) return false;
  const entry = path.resolve(process.argv[1]);
  return process.platform === 'win32'
    ? current.toLowerCase() === entry.toLowerCase()
    : current === entry;
}

if (isMainModule()) {
  const cliOpts = parseCliArgs(process.argv.slice(2));
  const bridge = createBridgeServer(cliOpts);
  bridge
    .start()
    .then((port) => {
      const bundled = detectBundledAppDirs();
      const staticDir =
        cliOpts.staticDir ??
        cleanEnvPath(process.env.BUILDING_STUDIO_STATIC_DIR) ??
        bundled?.webDir;
      if (staticDir) {
        console.log(
          `[sxz simple builder] Running at http://127.0.0.1:${port} (UI + API + WS /ws, root: ${bridge.storage.rootDir})`,
        );
      } else {
        console.log(`[sxz simple builder] Bridge listening on http://127.0.0.1:${port} (WS: /ws)`);
      }
    })
    .catch((err) => {
      console.error('[sxz simple builder] Failed to start:', err);
      process.exit(1);
    });

  const shutdown = () => {
    bridge
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
