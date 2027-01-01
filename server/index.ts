import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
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
  sanitizeUploadFilename,
  type PatchOp,
} from './storage';

const execFileAsync = promisify(execFile);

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
  openBrowser?: boolean;
  portFallback?: boolean;
}

const LOCALHOST_ORIGIN_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i;

export function isAllowedLocalhostOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  return LOCALHOST_ORIGIN_RE.test(origin);
}

const WATCHED_ASSET_EXTS = new Set(['.glb', '.gltf']);
const WATCHED_TEXTURE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const ASSET_WATCH_DEBOUNCE_MS = 150;
const MAX_PORT_FALLBACK_ATTEMPTS = 20;

function openUrlInDefaultBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '', url], {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { stdio: 'ignore', detached: true });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
      child.unref();
    }
  } catch {
    // Ignore browser launch errors (headless/CI environments)
  }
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

const GenerateTexturesRequestBodySchema = z.object({
  preset: z
    .enum(['medieval', 'cliffside', 'goldshire', 'arcane', 'all', 'medieval_tavern', 'violet_citadel'])
    .default('medieval'),
  size: z
    .union([z.literal(64), z.literal(128), z.literal(256), z.literal(512)])
    .default(512),
  seed: z.number().int().finite().default(42),
  paletteFromAnalysis: z.boolean().default(false),
});

const CompareReferenceRequestBodySchema = z.object({
  renderDataUrl: z.string().min(1),
  stripShadow: z.boolean().default(false),
  label: z.string().min(1).max(64).default('hero'),
  view: z.enum(['front', 'rear', 'left', 'right', 'top', 'viewport']).optional(),
  refFile: z.string().min(1).optional(),
});

const ALLOWED_EXPORT_EXTS = new Set(['.png', '.glb', '.json']);
const ALLOWED_COMPARE_REF_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function assertStrictlyInsideDir(baseDir: string, candidatePath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`;
  const cmpBase = process.platform === 'win32' ? baseWithSep.toLowerCase() : baseWithSep;
  const cmpCandidate =
    process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;
  if (!cmpCandidate.startsWith(cmpBase)) {
    throw new StorageError('Path traversal rejected', 400);
  }
  return resolvedCandidate;
}

export function resolveToolchainScript(rootDir: string, baseName: string): string {
  if (!/^[a-z0-9-]+$/i.test(baseName)) {
    throw new StorageError(`Invalid toolchain script name "${baseName}"`, 400);
  }
  const candidates: string[] = [
    path.join(rootDir, 'app', `${baseName}.cjs`),
    path.join(rootDir, 'scripts', `${baseName}.mjs`),
  ];

  const currentPath = getCurrentModulePath();
  if (currentPath) {
    const modDir = path.dirname(currentPath);
    candidates.push(
      path.resolve(modDir, `${baseName}.cjs`),
      path.resolve(modDir, '..', 'app', `${baseName}.cjs`),
      path.resolve(modDir, '..', 'scripts', `${baseName}.mjs`),
    );
  }

  candidates.push(
    path.join(process.cwd(), 'app', `${baseName}.cjs`),
    path.join(process.cwd(), 'scripts', `${baseName}.mjs`),
  );

  for (const candidate of candidates) {
    if (fsSync.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new StorageError(
    `Toolchain script "${baseName}" not found (checked app/${baseName}.cjs and scripts/${baseName}.mjs)`,
    500,
  );
}

async function resolveCompareReferencePath(
  storage: BuildingStorage,
  rootDir: string,
  slug: string,
  explicitRefFile?: string,
  requestedView?: 'front' | 'rear' | 'left' | 'right' | 'top' | 'viewport',
): Promise<{ refPath: string; refFile: string; autoCropped?: boolean }> {
  const buildingDir = storage.getBuildingDir(slug);

  if (explicitRefFile) {
    const trimmed = explicitRefFile.trim();
    if (
      !trimmed ||
      trimmed.includes('\0') ||
      trimmed.includes('..') ||
      path.isAbsolute(trimmed) ||
      /^[a-zA-Z]:/.test(trimmed)
    ) {
      throw new StorageError(`Unsafe reference file path "${explicitRefFile}"`, 400);
    }
    const candidate = assertStrictlyInsideDir(buildingDir, path.join(buildingDir, trimmed));
    const ext = path.extname(candidate).toLowerCase();
    if (!ALLOWED_COMPARE_REF_EXTS.has(ext)) {
      throw new StorageError(`Unsupported reference image extension "${ext || '(none)'}"`, 400);
    }
    try {
      await fs.access(candidate);
    } catch {
      throw new StorageError(`Reference image "${explicitRefFile}" not found for "${slug}"`, 404);
    }
    return {
      refPath: candidate,
      refFile: path.relative(buildingDir, candidate).replace(/\\/g, '/'),
    };
  }

  const tryCandidate = async (relPath: string): Promise<string | null> => {
    const full = assertStrictlyInsideDir(buildingDir, path.join(buildingDir, relPath));
    try {
      await fs.access(full);
      return full;
    } catch {
      return null;
    }
  };

  // 0. If a specific cardinal orthographic view was requested (front/rear/left/right/top),
  //    resolve buildings/<slug>/reference-views/<view>.png — auto-cropping turnaround reference.* if needed!
  if (requestedView && requestedView !== 'viewport') {
    for (const ext of ['.png', '.jpg', '.jpeg', '.webp']) {
      const rel = `reference-views/${requestedView}${ext}`;
      const found = await tryCandidate(rel);
      if (found) return { refPath: found, refFile: rel };
    }
    const primaryRef = await storage.getReferenceImagePath(slug);
    if (primaryRef) {
      try {
        const cropScript = resolveToolchainScript(rootDir, 'crop-reference-sheet');
        const viewsOutDir = assertStrictlyInsideDir(buildingDir, path.join(buildingDir, 'reference-views'));
        await execFileAsync(
          process.execPath,
          [cropScript, primaryRef, viewsOutDir, '--grid', '3x2', '--labels', 'front,rear,left,right,top,details'],
          { cwd: rootDir, maxBuffer: 10 * 1024 * 1024, timeout: 45_000, windowsHide: true },
        );
        const croppedRel = `reference-views/${requestedView}.png`;
        const croppedPath = await tryCandidate(croppedRel);
        if (croppedPath) {
          return { refPath: croppedPath, refFile: croppedRel, autoCropped: true };
        }
      } catch {
        // Fallback below if single-image reference cannot be cropped as a turnaround sheet
      }
      return {
        refPath: primaryRef,
        refFile: path.relative(buildingDir, primaryRef).replace(/\\/g, '/'),
      };
    }
  }

  // 1. Prefer dedicated hero single-angle reference if present
  for (const name of ['reference_hero.png', 'reference_hero.jpg', 'reference_hero.jpeg', 'reference_hero.webp']) {
    const found = await tryCandidate(name);
    if (found) return { refPath: found, refFile: name };
  }

  // 2. Prefer cropped isometric hero view from reference-views/ if present
  for (const name of ['reference-views/iso.png', 'reference-views/iso.jpg', 'reference-views/iso.webp']) {
    const found = await tryCandidate(name);
    if (found) return { refPath: found, refFile: name };
  }

  // 3. If turnaround sheet was already cropped (metrics.json exists), prefer reference-views/front.png over raw multi-view sheet
  const hasTurnaroundMetrics = (await tryCandidate('reference-views/metrics.json')) !== null;
  if (hasTurnaroundMetrics) {
    const frontCropped = await tryCandidate('reference-views/front.png');
    if (frontCropped) return { refPath: frontCropped, refFile: 'reference-views/front.png' };
  }

  // 4. Default building reference.* image
  const primaryRef = await storage.getReferenceImagePath(slug);
  if (primaryRef) {
    return {
      refPath: primaryRef,
      refFile: path.relative(buildingDir, primaryRef).replace(/\\/g, '/'),
    };
  }

  // 5. Final fallback: reference-views/front.png
  const frontFallback = await tryCandidate('reference-views/front.png');
  if (frontFallback) return { refPath: frontFallback, refFile: 'reference-views/front.png' };

  throw new StorageError(`Reference image for "${slug}" not found`, 404);
}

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
  const portFallback = options.portFallback ?? false;

  const storage = new BuildingStorage(rootDir);
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    verifyClient: (info, done) => {
      const originHeader =
        typeof info.origin === 'string' && info.origin.length > 0
          ? info.origin
          : typeof info.req.headers.origin === 'string'
            ? info.req.headers.origin
            : undefined;
      if (!isAllowedLocalhostOrigin(originHeader)) {
        done(false, 403, 'Forbidden origin');
        return;
      }
      done(true);
    },
  });

  const clients = new Set<ConnectedClient>();
  const pendingRenders = new Map<string, PendingRender>();
  const assetDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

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

  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && !isAllowedLocalhostOrigin(origin)) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden origin: only localhost / 127.0.0.1 origins are allowed.',
      });
      return;
    }
    next();
  });
  app.use(
    cors({
      origin: (origin, callback) => {
        callback(null, isAllowedLocalhostOrigin(origin));
      },
    }),
  );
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

  app.delete('/api/buildings/:slug', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    const result = await storage.deleteBuilding(slug);

    if (activeSlug === result.slug) {
      activeSlug = result.buildings[0]?.slug ?? null;
    }
    for (const client of clients) {
      if (client.activeSlug === result.slug) {
        client.activeSlug = activeSlug;
      }
    }

    broadcast({
      type: 'buildings_updated',
      deletedSlug: result.slug,
      buildings: result.buildings,
      activeSlug,
    });
    broadcastStatus();

    res.json({ ok: true, slug: result.slug, buildings: result.buildings });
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

  app.post('/api/buildings/:slug/generate-textures', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    if (!(await storage.buildingExists(slug))) {
      throw new StorageError(`Building "${slug}" not found`, 404);
    }

    const parsed = GenerateTexturesRequestBodySchema.parse(req.body ?? {});
    const scriptPath = resolveToolchainScript(rootDir, 'generate-textures');
    const texturesDir = storage.getTexturesDir(slug);
    await fs.mkdir(texturesDir, { recursive: true });

    const cliArgs = [
      scriptPath,
      '--out',
      texturesDir,
      '--preset',
      parsed.preset,
      '--size',
      String(parsed.size),
      '--seed',
      String(parsed.seed),
    ];

    let usedPaletteJson: string | null = null;
    if (parsed.paletteFromAnalysis) {
      const analysisPath = path.join(storage.getBuildingDir(slug), 'reference-views', 'analysis.json');
      if (fsSync.existsSync(analysisPath)) {
        cliArgs.push('--palette-json', analysisPath);
        usedPaletteJson = analysisPath;
      }
    }

    let stdout = '';
    try {
      const execRes = await execFileAsync(process.execPath, cliArgs, {
        cwd: rootDir,
        maxBuffer: 10 * 1024 * 1024,
        timeout: 120_000,
        windowsHide: true,
      });
      stdout = String(execRes.stdout ?? '').trim();
    } catch (err) {
      const stderr = (err as { stderr?: string }).stderr;
      const msg = err instanceof Error ? err.message : String(err);
      throw new StorageError(`generate-textures failed: ${stderr?.trim() || msg}`, 500);
    }

    storage.invalidateSummaryCache(slug);
    const entries = await fs.readdir(texturesDir, { withFileTypes: true });
    const textures = entries
      .filter((e) => e.isFile() && WATCHED_TEXTURE_EXTS.has(path.extname(e.name).toLowerCase()))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));

    broadcast({
      type: 'asset_updated',
      slug,
      kind: 'texture',
      file: textures[0] ?? 'generated',
      textures,
    });

    res.json({
      ok: true,
      slug,
      preset: parsed.preset,
      size: parsed.size,
      seed: parsed.seed,
      usedPaletteJson,
      textures,
      stdout,
    });
  });

  app.post('/api/buildings/:slug/compare-reference', async (req, res) => {
    const slug = getRouteParam(req, 'slug');
    if (!(await storage.buildingExists(slug))) {
      throw new StorageError(`Building "${slug}" not found`, 404);
    }

    const parsed = CompareReferenceRequestBodySchema.parse(req.body ?? {});
    const { refPath, refFile } = await resolveCompareReferencePath(
      storage,
      rootDir,
      slug,
      parsed.refFile,
      parsed.view,
    );
    const scriptPath = resolveToolchainScript(rootDir, 'compare-views');

    const renderBuf = decodeBase64Payload(parsed.renderDataUrl);
    const tmpWorkDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sxz-compare-ref-'));
    const tmpRender = path.join(tmpWorkDir, 'render.png');
    const tmpOverlayPng = path.join(tmpWorkDir, 'overlay.png');
    const tmpJson = path.join(tmpWorkDir, 'metrics.json');

    try {
      await fs.writeFile(tmpRender, renderBuf);
      const cliArgs = [
        scriptPath,
        '--single-ref',
        refPath,
        tmpRender,
        tmpOverlayPng,
        '--label',
        parsed.label,
        '--json-out',
        tmpJson,
      ];
      if (parsed.stripShadow) {
        cliArgs.push('--strip-shadow');
      }

      try {
        await execFileAsync(process.execPath, cliArgs, {
          cwd: rootDir,
          maxBuffer: 10 * 1024 * 1024,
          timeout: 60_000,
          windowsHide: true,
        });
      } catch (err) {
        const stderr = (err as { stderr?: string }).stderr;
        const msg = err instanceof Error ? err.message : String(err);
        throw new StorageError(`compare-views failed: ${stderr?.trim() || msg}`, 500);
      }

      const [overlayBuf, metricsRaw] = await Promise.all([
        fs.readFile(tmpOverlayPng),
        fs.readFile(tmpJson, 'utf8'),
      ]);
      const metrics = JSON.parse(metricsRaw) as Record<string, unknown>;
      const overlayDataUrl = `data:image/png;base64,${overlayBuf.toString('base64')}`;

      res.json({
        ok: true,
        refFile,
        overlayDataUrl,
        metrics,
      });
    } finally {
      await fs.rm(tmpWorkDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  app.post('/api/exports', async (req, res) => {
    const body = (req.body ?? {}) as {
      filename?: string;
      dataUrl?: string;
      base64?: string;
      text?: string;
      content?: string | Record<string, unknown>;
      json?: unknown;
    };
    if (!body.filename) {
      throw new StorageError('Export requires "filename"', 400);
    }

    const safeFilename = sanitizeUploadFilename(body.filename, ALLOWED_EXPORT_EXTS, '.png');
    const ext = path.extname(safeFilename).toLowerCase();

    if (ext === '.png') {
      const payload = body.dataUrl ?? body.base64;
      if (!payload) {
        throw new StorageError('Export requires "dataUrl" (or "base64")', 400);
      }
      const saved = await storage.saveExportPng(safeFilename, payload);
      res.json({ path: saved.path, filename: saved.filename });
      return;
    }

    await fs.mkdir(storage.exportsDir, { recursive: true });
    const filePath = assertStrictlyInsideDir(
      storage.exportsDir,
      path.join(storage.exportsDir, safeFilename),
    );

    if (ext === '.glb') {
      const payload = body.dataUrl ?? body.base64;
      if (!payload) {
        throw new StorageError('GLB export requires "dataUrl" or "base64" payload', 400);
      }
      const buf = decodeBase64Payload(payload);
      await fs.writeFile(filePath, buf);
      res.json({ path: filePath, filename: safeFilename });
      return;
    }

    // .json: accept UTF-8 string (text/content/dataUrl), JSON object (json/content), or base64/dataUrl
    let jsonBuf: Buffer;
    if (body.json !== undefined) {
      jsonBuf = Buffer.from(`${JSON.stringify(body.json, null, 2)}\n`, 'utf8');
    } else if (body.content !== undefined && typeof body.content !== 'string') {
      jsonBuf = Buffer.from(`${JSON.stringify(body.content, null, 2)}\n`, 'utf8');
    } else if (typeof body.text === 'string') {
      if (body.text.trim().length === 0) {
        throw new StorageError('JSON export payload is empty', 400);
      }
      jsonBuf = Buffer.from(body.text, 'utf8');
    } else if (typeof body.content === 'string') {
      if (body.content.trim().length === 0) {
        throw new StorageError('JSON export payload is empty', 400);
      }
      jsonBuf = Buffer.from(body.content, 'utf8');
    } else if (typeof body.base64 === 'string') {
      jsonBuf = decodeBase64Payload(body.base64);
    } else if (typeof body.dataUrl === 'string') {
      const trimmed = body.dataUrl.trim();
      if (trimmed.length === 0) {
        throw new StorageError('JSON export payload is empty', 400);
      }
      if (/^data:[^,]*;base64,/i.test(trimmed)) {
        jsonBuf = decodeBase64Payload(trimmed);
      } else if (trimmed.startsWith('data:')) {
        const commaIdx = trimmed.indexOf(',');
        const raw = commaIdx !== -1 ? decodeURIComponent(trimmed.slice(commaIdx + 1)) : '';
        if (raw.length === 0) {
          throw new StorageError('JSON export payload is empty', 400);
        }
        jsonBuf = Buffer.from(raw, 'utf8');
      } else {
        jsonBuf = Buffer.from(trimmed, 'utf8');
      }
    } else {
      throw new StorageError(
        'JSON export requires "text", "content", "json", "dataUrl", or "base64" payload',
        400,
      );
    }

    await fs.writeFile(filePath, jsonBuf);
    res.json({ path: filePath, filename: safeFilename });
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

    const scheduleAssetBroadcast = (slug: string, kind: 'asset' | 'texture', file: string) => {
      const key = `${slug}:${kind}:${file}`;
      const existing = assetDebounceTimers.get(key);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        assetDebounceTimers.delete(key);
        if (closed) return;
        storage.invalidateSummaryCache(slug);
        broadcast({
          type: 'asset_updated',
          slug,
          kind,
          file,
        });
      }, ASSET_WATCH_DEBOUNCE_MS);
      assetDebounceTimers.set(key, timer);
    };

    const handleBuildingDiskChange = async (changedPath: string) => {
      if (storage.isSuppressedWatchEvent(changedPath)) return;

      const rel = path.relative(storage.buildingsDir, path.resolve(changedPath));
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
      const parts = rel.split(path.sep);

      if (parts.length === 2 && parts[1] === 'blueprint.json') {
        const slug = parts[0];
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
        return;
      }

      if (parts.length === 3 && (parts[1] === 'assets' || parts[1] === 'textures')) {
        const slug = parts[0];
        const file = parts[2];
        if (!SlugSchema.safeParse(slug).success) return;
        const ext = path.extname(file).toLowerCase();
        if (parts[1] === 'assets' && WATCHED_ASSET_EXTS.has(ext)) {
          scheduleAssetBroadcast(slug, 'asset', file);
        } else if (parts[1] === 'textures' && WATCHED_TEXTURE_EXTS.has(ext)) {
          scheduleAssetBroadcast(slug, 'texture', file);
        }
      }
    };

    watcher.on('add', (p) => void handleBuildingDiskChange(p));
    watcher.on('change', (p) => void handleBuildingDiskChange(p));
    watcher.on('error', (err) => {
      console.error('[bridge watcher] error:', err);
    });
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  async function tryListenOnce(portToTry: number): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address() as AddressInfo | null;
        resolve(addr && typeof addr.port === 'number' ? addr.port : portToTry);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(portToTry, '127.0.0.1');
    });
  }

  async function start(): Promise<number> {
    if (started) return boundPort;
    started = true;

    const maxAttempts = portFallback && configuredPort > 0 ? MAX_PORT_FALLBACK_ATTEMPTS : 1;
    let lastErr: unknown = null;
    for (let offset = 0; offset < maxAttempts; offset++) {
      const candidatePort = configuredPort === 0 ? 0 : configuredPort + offset;
      try {
        boundPort = await tryListenOnce(candidatePort);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EADDRINUSE' || offset + 1 >= maxAttempts) {
          started = false;
          throw err;
        }
      }
    }
    if (lastErr) {
      started = false;
      throw lastErr;
    }

    await startFileWatcher();
    return boundPort;
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;

    for (const timer of assetDebounceTimers.values()) {
      clearTimeout(timer);
    }
    assetDebounceTimers.clear();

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
    } else if (arg === '--open') {
      opts.openBrowser = true;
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
  const envOpenRaw = process.env.BUILDING_STUDIO_OPEN_BROWSER?.trim().toLowerCase();
  const shouldOpenBrowser =
    cliOpts.openBrowser || envOpenRaw === '1' || envOpenRaw === 'true';
  const requestedPort =
    cliOpts.port ?? (process.env.PORT && Number.isFinite(Number(process.env.PORT)) ? Number(process.env.PORT) : DEFAULT_PORT);
  const bridge = createBridgeServer({ ...cliOpts, portFallback: true });
  bridge
    .start()
    .then((port) => {
      if (requestedPort > 0 && port !== requestedPort) {
        console.log(
          `[sxz simple builder] Port ${requestedPort} was busy, automatically switched to port ${port}.`,
        );
      }
      const bundled = detectBundledAppDirs();
      const staticDir =
        cliOpts.staticDir ??
        cleanEnvPath(process.env.BUILDING_STUDIO_STATIC_DIR) ??
        bundled?.webDir;
      const url = `http://127.0.0.1:${port}`;
      if (staticDir) {
        console.log(
          `[sxz simple builder] Running at ${url} (UI + API + WS /ws, root: ${bridge.storage.rootDir})`,
        );
      } else {
        console.log(`[sxz simple builder] Bridge listening on ${url} (WS: /ws)`);
      }
      if (shouldOpenBrowser) {
        openUrlInDefaultBrowser(url);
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
