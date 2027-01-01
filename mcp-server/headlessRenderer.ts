import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createBridgeServer, type BridgeServerHandle } from '../server/index';

export interface HeadlessRendererOptions {
  rootDir: string;
  staticDir?: string;
  browserPath?: string;
  idleTtlMs?: number;
  connectTimeoutMs?: number;
}

const DEFAULT_IDLE_TTL_MS = 45_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 25_000;

function cleanEnvPath(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/^"+|"+$/g, '');
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolves the production built Studio web bundle directory (`index.html`) for
 * zero-dependency headless rendering across both Portable App and dev workspaces.
 */
export function resolveStaticWebDir(rootDir: string, explicitStaticDir?: string): string | null {
  const candidates: string[] = [];
  if (explicitStaticDir) candidates.push(path.resolve(explicitStaticDir));

  const envStatic = cleanEnvPath(process.env.BUILDING_STUDIO_STATIC_DIR);
  if (envStatic) candidates.push(path.resolve(envStatic));

  candidates.push(
    path.join(rootDir, 'app', 'web'),
    path.join(rootDir, 'dist'),
    path.join(rootDir, 'portable', 'sxz-simple-builder-portable', 'app', 'web'),
  );

  for (const dir of candidates) {
    try {
      if (fsSync.existsSync(path.join(dir, 'index.html'))) {
        return dir;
      }
    } catch {
      // ignore inaccessible candidate
    }
  }
  return null;
}

/**
 * Locates an installed Chromium-based browser (Microsoft Edge / Google Chrome / Brave / Chromium)
 * so headless WebGL2 rendering works out-of-the-box on Windows/macOS/Linux with zero bundled browsers.
 */
export function findHeadlessBrowserExecutable(explicitPath?: string): string | null {
  const candidates: string[] = [];
  if (explicitPath) candidates.push(explicitPath);

  const envBrowser = cleanEnvPath(process.env.BUILDING_STUDIO_BROWSER);
  if (envBrowser) candidates.push(envBrowser);

  if (process.platform === 'win32') {
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const localApp = process.env.LOCALAPPDATA || '';
    candidates.push(
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(localApp
        ? [
            path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
          ]
        : []),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/microsoft-edge',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    );
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fsSync.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

/**
 * Manages an on-demand ephemeral Studio Bridge + headless Chromium/Edge WebGL2 session
 * so MCP `capture_preview`, `capture_views`, and `export_png` work transparently in
 * pure headless mode without starting a console server or opening a browser tab manually.
 *
 * - Keeps the session warm for `idleTtlMs` (default 45s) for rapid consecutive captures.
 * - Automatically shuts down on idle timeout AND on process exit/signals with zero stray processes.
 */
export class HeadlessStudioRenderer {
  private readonly rootDir: string;
  private readonly explicitStaticDir?: string;
  private readonly explicitBrowserPath?: string;
  private readonly idleTtlMs: number;
  private readonly connectTimeoutMs: number;

  private bridge: BridgeServerHandle | null = null;
  private browserProc: ChildProcess | null = null;
  private profileDir: string | null = null;
  private activeUrl: string | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private startPromise: Promise<string> | null = null;
  private activeRequests = 0;
  private exitHookRegistered = false;

  constructor(options: HeadlessRendererOptions) {
    this.rootDir = path.resolve(options.rootDir);
    this.explicitStaticDir = options.staticDir;
    this.explicitBrowserPath = options.browserPath;
    this.idleTtlMs = options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  }

  public canLaunch(): { ok: boolean; staticDir: string | null; browserPath: string | null; reason?: string } {
    const staticDir = resolveStaticWebDir(this.rootDir, this.explicitStaticDir);
    const browserPath = findHeadlessBrowserExecutable(this.explicitBrowserPath);
    if (!staticDir) {
      return {
        ok: false,
        staticDir: null,
        browserPath,
        reason: `Built web app (dist/index.html or app/web/index.html) not found under ${this.rootDir}. Run "npm run build" first.`,
      };
    }
    if (!browserPath) {
      return {
        ok: false,
        staticDir,
        browserPath: null,
        reason:
          'No headless Chromium/Edge browser found (set BUILDING_STUDIO_BROWSER or install Edge/Chrome).',
      };
    }
    return { ok: true, staticDir, browserPath };
  }

  private registerExitHooks(): void {
    if (this.exitHookRegistered) return;
    this.exitHookRegistered = true;

    const killSync = () => {
      const pid = this.browserProc?.pid;
      if (process.platform === 'win32' && typeof pid === 'number' && pid > 0) {
        try {
          execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
        } catch {
          // Process tree may already have exited
        }
      } else {
        try {
          this.browserProc?.kill();
        } catch {
          // ignore
        }
      }
      if (this.profileDir) {
        try {
          fsSync.rmSync(this.profileDir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    };

    process.once('exit', killSync);
    process.once('SIGINT', () => {
      void this.close().finally(() => process.exit(0));
    });
    process.once('SIGTERM', () => {
      void this.close().finally(() => process.exit(0));
    });
  }

  private touchIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.idleTtlMs > 0 && this.activeRequests === 0) {
      this.idleTimer = setTimeout(() => {
        if (this.activeRequests === 0) {
          void this.close();
        }
      }, this.idleTtlMs);
      this.idleTimer.unref?.();
    }
  }

  public beginRequest(): void {
    this.activeRequests++;
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  public endRequest(): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    if (this.activeRequests === 0) {
      this.touchIdleTimer();
    }
  }

  public async ensureBridgeUrl(): Promise<string> {
    if (
      this.activeUrl &&
      this.bridge &&
      this.bridge.getConnectedClientCount() > 0 &&
      this.browserProc &&
      this.browserProc.exitCode === null
    ) {
      this.touchIdleTimer();
      return this.activeUrl;
    }

    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.launchFreshSession().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async launchFreshSession(): Promise<string> {
    await this.close();

    const check = this.canLaunch();
    if (!check.ok || !check.staticDir || !check.browserPath) {
      throw new Error(check.reason ?? 'Headless renderer unavailable');
    }

    this.registerExitHooks();

    // 1. Start ephemeral local Bridge server on random free port (0) serving built web UI
    const bridge = createBridgeServer({
      port: 0,
      rootDir: this.rootDir,
      staticDir: check.staticDir,
      enableWatcher: false,
      isPortableApp: false,
    });
    const port = await bridge.start();
    const baseUrl = `http://127.0.0.1:${port}`;
    this.bridge = bridge;
    this.activeUrl = baseUrl;

    // 2. Spawn isolated headless Chromium/Edge pointing at the ephemeral Studio page
    const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'building-studio-headless-'));
    this.profileDir = profileDir;

    const args = [
      '--headless=new',
      '--window-size=1280,1024',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      `--user-data-dir=${profileDir}`,
      `${baseUrl}/?headless=1`,
    ];

    let browserError = '';
    const child = spawn(check.browserPath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    this.browserProc = child;

    child.stderr?.on('data', (chunk: Buffer) => {
      if (browserError.length < 1000) {
        browserError += chunk.toString('utf8');
      }
    });

    // 3. Wait until headless Studio tab connects to /ws
    const deadline = Date.now() + this.connectTimeoutMs;
    while (Date.now() < deadline) {
      if (bridge.getConnectedClientCount() > 0) {
        // Give initial WebGL canvas mount a short breath before first render request
        await new Promise((r) => setTimeout(r, 250));
        this.touchIdleTimer();
        return baseUrl;
      }
      if (child.exitCode !== null) {
        await this.close();
        throw new Error(
          `Headless browser exited prematurely (code ${child.exitCode}): ${browserError.trim() || 'no stderr'}`,
        );
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    await this.close();
    throw new Error(
      `Timed out after ${this.connectTimeoutMs}ms waiting for headless Studio tab to connect to ${baseUrl}/ws.`,
    );
  }

  public async close(): Promise<void> {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }

    const proc = this.browserProc;
    this.browserProc = null;
    if (proc && proc.exitCode === null) {
      const pid = proc.pid;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        proc.once('exit', finish);
        if (process.platform === 'win32' && typeof pid === 'number' && pid > 0) {
          try {
            const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
              stdio: 'ignore',
              windowsHide: true,
            });
            killer.once('exit', finish);
            killer.once('error', () => {
              try {
                proc.kill();
              } catch {
                // ignore
              }
              finish();
            });
          } catch {
            try {
              proc.kill();
            } catch {
              // ignore
            }
            finish();
          }
        } else {
          try {
            proc.kill();
          } catch {
            finish();
          }
        }
        const forceTimer = setTimeout(() => {
          if (process.platform === 'win32' && typeof pid === 'number' && pid > 0) {
            try {
              execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
                stdio: 'ignore',
                windowsHide: true,
              });
            } catch {
              // already exited
            }
          } else {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
          finish();
        }, 1500);
        forceTimer.unref?.();
      });
    }

    const bridge = this.bridge;
    this.bridge = null;
    this.activeUrl = null;
    if (bridge) {
      await bridge.close().catch(() => {});
    }

    const dir = this.profileDir;
    this.profileDir = null;
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
