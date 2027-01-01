import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  BlueprintElementSchema,
  BuildingBlueprintSchema,
  ElementCategorySchema,
  GeneratorTypeSchema,
  MaterialSlotNameSchema,
  SlugSchema,
  StudioStateSchema,
  Vec3Schema,
  createDefaultStudioState,
  type BlueprintElementInput,
  type BuildingBlueprint,
  type BuildingBlueprintInput,
  type StudioState,
  type StudioStateInput,
} from '../src/types/blueprint';
import {
  createBakedCopyBlueprint,
  mergeBlueprintWithStudioState,
  preserveValidOverrides,
} from '../src/engine/stateMerge';

// ============================================================================
// Errors & Types
// ============================================================================

export class StorageError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'StorageError';
    this.statusCode = statusCode;
  }
}

export const ElementPatchFieldsSchema = z
  .object({
    name: z.string().min(1).optional(),
    type: GeneratorTypeSchema.optional(),
    category: ElementCategorySchema.optional(),
    minDetail: z.number().min(0).max(100).optional(),
    maxDetail: z.number().min(0).max(100).nullable().optional(),
    groupId: z.string().nullable().optional(),
    position: Vec3Schema.optional(),
    rotation: Vec3Schema.optional(),
    scale: Vec3Schema.optional(),
    materialSlot: MaterialSlotNameSchema.nullable().optional(),
    colorOverride: z.string().nullable().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export type ElementPatchFields = z.infer<typeof ElementPatchFieldsSchema>;

export const PatchOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add'),
    element: z.record(z.string(), z.unknown()),
    clearOverride: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('update'),
    id: z.string().min(1),
    patch: ElementPatchFieldsSchema,
    clearOverride: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('remove'),
    id: z.string().min(1),
    clearOverride: z.boolean().optional(),
  }),
]);

export type PatchOp =
  | { op: 'add'; element: BlueprintElementInput; clearOverride?: boolean }
  | { op: 'update'; id: string; patch: ElementPatchFields; clearOverride?: boolean }
  | { op: 'remove'; id: string; clearOverride?: boolean };

export interface BuildingSummary {
  slug: string;
  name: string;
  footprint: { width: number; depth: number };
  elementCount: number;
  updatedAt: string;
}

export interface LoadedBuilding {
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  textures: string[];
  assets: string[];
  referenceUrl: string | null;
}

export interface BakeCopyOptions {
  newSlug?: string;
  newName?: string;
  studioState?: StudioStateInput;
}

export interface BakeCopyResult {
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  originalSlug: string;
  referenceUrl: string | null;
}

export interface SavedBinaryFile {
  filename: string;
  filePath: string;
  url: string;
}

export interface SavedExportFile {
  filename: string;
  path: string;
}

export interface BuildingStorageOptions {
  echoSuppressionMs?: number;
}

const ALLOWED_TEXTURE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const ALLOWED_REFERENCE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const ALLOWED_ASSET_EXTS = new Set(['.glb', '.gltf']);
const REFERENCE_CANDIDATE_FILES = [
  'reference.jpg',
  'reference.jpeg',
  'reference.png',
  'reference.webp',
];
const DEFAULT_ECHO_SUPPRESSION_MS = 500;

function rewriteBuildingUrls<T>(value: T, sourceSlug: string, targetSlug: string): T {
  const sourcePrefix = `/api/buildings/${sourceSlug}/`;
  const targetPrefix = `/api/buildings/${targetSlug}/`;

  const visit = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return node.includes(sourcePrefix) ? node.split(sourcePrefix).join(targetPrefix) : node;
    }
    if (Array.isArray(node)) {
      return node.map(visit);
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = visit(v);
      }
      return out;
    }
    return node;
  };

  return visit(value) as T;
}

async function copyDirectoryFilesIfPresent(
  srcDir: string,
  dstDir: string,
  allowedExts?: Set<string>,
): Promise<void> {
  const files = await listDirectoryFiles(srcDir, allowedExts);
  if (files.length === 0) return;
  await fs.mkdir(dstDir, { recursive: true });
  await Promise.all(
    files.map((file) => fs.copyFile(path.join(srcDir, file), path.join(dstDir, file))),
  );
}

// ============================================================================
// Path & Data Helpers
// ============================================================================

function normalizeWatchKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function assertValidSlug(slug: string): string {
  const res = SlugSchema.safeParse(slug);
  if (!res.success) {
    throw new StorageError(
      `Invalid building slug "${slug}": must be lowercase alphanumeric with hyphens`,
      400,
    );
  }
  return res.data;
}

export function sanitizeUploadFilename(
  rawFilename: string,
  allowedExtensions?: Set<string>,
  fallbackExtension?: string,
): string {
  if (!rawFilename || typeof rawFilename !== 'string') {
    throw new StorageError('Filename is required', 400);
  }
  if (
    rawFilename.includes('\0') ||
    rawFilename.includes('..') ||
    rawFilename.includes('/') ||
    rawFilename.includes('\\')
  ) {
    throw new StorageError(`Unsafe filename "${rawFilename}"`, 400);
  }

  const trimmed = rawFilename.trim();
  const base = path.basename(trimmed);
  if (!base || base === '.' || base === '..') {
    throw new StorageError(`Invalid filename "${rawFilename}"`, 400);
  }

  const parsed = path.parse(base);
  const rawStem = parsed.name;
  let cleanStem = rawStem.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  let cleanExt = parsed.ext.toLowerCase().replace(/[^a-z0-9.]/g, '');

  if (!cleanExt && fallbackExtension) {
    cleanExt = fallbackExtension;
  }

  // Avoid collisions when non-ASCII filenames (e.g. Cyrillic) sanitize to underscores
  const strippedToUnderscoresOnly = /^_+$/.test(cleanStem);
  if (!cleanStem || strippedToUnderscoresOnly) {
    const hash = crypto.createHash('sha256').update(rawStem).digest('hex').slice(0, 10);
    cleanStem = `file_${hash}`;
  } else if (/[^\x20-\x7e]/.test(rawStem)) {
    const hash = crypto.createHash('sha256').update(rawStem).digest('hex').slice(0, 6);
    cleanStem = `${cleanStem.replace(/_+/g, '_').replace(/^_|_$/g, '') || 'file'}_${hash}`;
  }

  if (allowedExtensions && !allowedExtensions.has(cleanExt)) {
    throw new StorageError(
      `Unsupported file extension "${cleanExt || '(none)'}". Allowed: ${Array.from(allowedExtensions).join(', ')}`,
      400,
    );
  }

  return `${cleanStem}${cleanExt}`;
}

function assertSafeReadFilename(filename: string, allowedExtensions: Set<string>): string {
  if (
    !filename ||
    typeof filename !== 'string' ||
    filename.includes('\0') ||
    filename.includes('..') ||
    filename.includes('/') ||
    filename.includes('\\') ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(filename)
  ) {
    throw new StorageError(`Invalid filename "${filename}"`, 400);
  }
  const ext = path.extname(filename).toLowerCase();
  if (!allowedExtensions.has(ext)) {
    throw new StorageError(`Unsupported file extension "${ext || '(none)'}"`, 400);
  }
  return filename;
}

export function decodeBase64Payload(input: string): Buffer {
  if (typeof input !== 'string' || input.trim().length === 0) {
    throw new StorageError('Base64/dataUrl payload is required', 400);
  }
  const trimmed = input.trim();
  const commaIdx = trimmed.indexOf(',');
  const rawBase64 =
    trimmed.startsWith('data:') && commaIdx !== -1 ? trimmed.slice(commaIdx + 1) : trimmed;
  const buf = Buffer.from(rawBase64, 'base64');
  if (buf.length === 0) {
    throw new StorageError('Decoded binary payload is empty', 400);
  }
  return buf;
}

function assertPathInsideDir(baseDir: string, candidatePath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const baseWithSep = resolvedBase.endsWith(path.sep)
    ? resolvedBase
    : `${resolvedBase}${path.sep}`;

  const compareBase = process.platform === 'win32' ? baseWithSep.toLowerCase() : baseWithSep;
  const compareCandidate =
    process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;

  if (!compareCandidate.startsWith(compareBase)) {
    throw new StorageError('Path traversal rejected', 400);
  }
  return resolvedCandidate;
}

async function listDirectoryFiles(dirPath: string, allowedExts?: Set<string>): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return entries
      .filter((e) => {
        if (!e.isFile()) return false;
        if (!allowedExts) return true;
        return allowedExts.has(path.extname(e.name).toLowerCase());
      })
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// BuildingStorage
// ============================================================================

export class BuildingStorage {
  public readonly rootDir: string;
  public readonly buildingsDir: string;
  public readonly exportsDir: string;

  private readonly echoSuppressionMs: number;
  private readonly internalWrites = new Map<string, number>();
  private readonly summaryCache = new Map<
    string,
    { mtimeMs: number; stateMtimeMs: number; summary: BuildingSummary }
  >();
  private readonly buildingDataCache = new Map<
    string,
    {
      mtimeMs: number;
      stateMtimeMs: number;
      blueprint: BuildingBlueprint;
      studioState: StudioState;
    }
  >();

  constructor(rootDir: string = process.cwd(), options: BuildingStorageOptions = {}) {
    this.rootDir = path.resolve(rootDir);
    this.buildingsDir = path.join(this.rootDir, 'buildings');
    this.exportsDir = path.join(this.rootDir, 'exports');
    this.echoSuppressionMs = options.echoSuppressionMs ?? DEFAULT_ECHO_SUPPRESSION_MS;
  }

  public invalidateSummaryCache(slug?: string): void {
    if (slug) {
      this.summaryCache.delete(slug);
      this.buildingDataCache.delete(slug);
    } else {
      this.summaryCache.clear();
      this.buildingDataCache.clear();
    }
  }

  public getBuildingDir(slug: string): string {
    const safeSlug = assertValidSlug(slug);
    return assertPathInsideDir(this.buildingsDir, path.join(this.buildingsDir, safeSlug));
  }

  public getBlueprintPath(slug: string): string {
    return path.join(this.getBuildingDir(slug), 'blueprint.json');
  }

  public getStudioStatePath(slug: string): string {
    return path.join(this.getBuildingDir(slug), 'studio-state.json');
  }

  public getTexturesDir(slug: string): string {
    return path.join(this.getBuildingDir(slug), 'textures');
  }

  public getAssetsDir(slug: string): string {
    return path.join(this.getBuildingDir(slug), 'assets');
  }

  /**
   * Records a write initiated by this server so chokidar watcher events
   * firing within the suppression window (default 500ms) are ignored.
   */
  public markInternalWrite(filePath: string, windowMs: number = this.echoSuppressionMs): void {
    const now = Date.now();
    this.pruneExpiredInternalWrites(now);
    this.internalWrites.set(normalizeWatchKey(filePath), now + windowMs);
  }

  public isSuppressedWatchEvent(filePath: string): boolean {
    const now = Date.now();
    this.pruneExpiredInternalWrites(now);
    const key = normalizeWatchKey(filePath);
    const expiresAt = this.internalWrites.get(key);
    if (expiresAt === undefined) return false;
    if (now <= expiresAt) return true;
    this.internalWrites.delete(key);
    return false;
  }

  private pruneExpiredInternalWrites(now: number): void {
    for (const [key, expiresAt] of this.internalWrites.entries()) {
      if (now > expiresAt) {
        this.internalWrites.delete(key);
      }
    }
  }

  private async writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    const tmpPath = path.join(
      dir,
      `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
    );

    this.markInternalWrite(filePath);
    await fs.writeFile(tmpPath, serialized, 'utf8');

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        this.markInternalWrite(filePath);
        await fs.rename(tmpPath, filePath);
        this.markInternalWrite(filePath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
          break;
        }
        await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
      }
    }

    // Fallback on stubborn Windows handle contention
    try {
      this.markInternalWrite(filePath);
      await fs.writeFile(filePath, serialized, 'utf8');
      this.markInternalWrite(filePath);
    } finally {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
    }

    if (lastErr && !(await fileExists(filePath))) {
      throw lastErr;
    }
  }

  public async buildingExists(slug: string): Promise<boolean> {
    const safeSlug = assertValidSlug(slug);
    return fileExists(this.getBlueprintPath(safeSlug));
  }

  public async listBuildings(): Promise<BuildingSummary[]> {
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fs.readdir(this.buildingsDir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw err;
    }

    const summaries: BuildingSummary[] = [];
    const liveDirs = new Set<string>();
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!SlugSchema.safeParse(entry.name).success) continue;
      liveDirs.add(entry.name);

      const bpPath = path.join(this.buildingsDir, entry.name, 'blueprint.json');
      const statePath = path.join(this.buildingsDir, entry.name, 'studio-state.json');

      try {
        const bpStat = await fs.stat(bpPath);
        let stateMtimeMs = 0;
        try {
          const stateStat = await fs.stat(statePath);
          stateMtimeMs = stateStat.mtimeMs;
        } catch {
          // studio-state.json may not exist yet
        }

        const cached = this.summaryCache.get(entry.name);
        if (
          cached &&
          cached.mtimeMs === bpStat.mtimeMs &&
          cached.stateMtimeMs === stateMtimeMs
        ) {
          summaries.push(cached.summary);
          continue;
        }

        const rawBp = await fs.readFile(bpPath, 'utf8');
        const parsed = JSON.parse(rawBp) as {
          slug?: unknown;
          name?: unknown;
          footprint?: { width?: unknown; depth?: unknown };
          elements?: unknown;
        };
        if (
          !parsed ||
          typeof parsed.slug !== 'string' ||
          typeof parsed.name !== 'string' ||
          !parsed.footprint ||
          typeof parsed.footprint.width !== 'number' ||
          typeof parsed.footprint.depth !== 'number' ||
          !Array.isArray(parsed.elements)
        ) {
          continue;
        }

        const updatedMs = stateMtimeMs > bpStat.mtimeMs ? stateMtimeMs : bpStat.mtimeMs;
        const summary: BuildingSummary = {
          slug: parsed.slug,
          name: parsed.name,
          footprint: {
            width: parsed.footprint.width,
            depth: parsed.footprint.depth,
          },
          elementCount: parsed.elements.length,
          updatedAt: new Date(updatedMs).toISOString(),
        };
        this.summaryCache.set(entry.name, {
          mtimeMs: bpStat.mtimeMs,
          stateMtimeMs,
          summary,
        });
        summaries.push(summary);
      } catch {
        // Skip invalid or incomplete building folders cleanly
      }
    }

    for (const cachedSlug of this.summaryCache.keys()) {
      if (!liveDirs.has(cachedSlug)) {
        this.summaryCache.delete(cachedSlug);
      }
    }

    summaries.sort((a, b) => {
      const timeCmp = b.updatedAt.localeCompare(a.updatedAt);
      return timeCmp !== 0 ? timeCmp : a.slug.localeCompare(b.slug);
    });
    return summaries;
  }

  public async getBuilding(slug: string): Promise<LoadedBuilding> {
    const safeSlug = assertValidSlug(slug);
    const bpPath = this.getBlueprintPath(safeSlug);
    const statePath = this.getStudioStatePath(safeSlug);

    let bpMtimeMs = 0;
    try {
      const bpStat = await fs.stat(bpPath);
      bpMtimeMs = bpStat.mtimeMs;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        this.buildingDataCache.delete(safeSlug);
        throw new StorageError(`Building "${safeSlug}" not found`, 404);
      }
      throw err;
    }

    let stateMtimeMs = 0;
    try {
      const stateStat = await fs.stat(statePath);
      stateMtimeMs = stateStat.mtimeMs;
    } catch {
      // studio-state.json may not exist yet
    }

    let blueprint: BuildingBlueprint;
    let studioState: StudioState;
    const cached = this.buildingDataCache.get(safeSlug);

    if (cached && cached.mtimeMs === bpMtimeMs && cached.stateMtimeMs === stateMtimeMs) {
      // Refresh LRU position and return isolated clones so caller mutations never corrupt cache
      this.buildingDataCache.delete(safeSlug);
      this.buildingDataCache.set(safeSlug, cached);
      blueprint = structuredClone(cached.blueprint);
      studioState = structuredClone(cached.studioState);
    } else {
      let rawBp: string;
      try {
        rawBp = await fs.readFile(bpPath, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          this.buildingDataCache.delete(safeSlug);
          throw new StorageError(`Building "${safeSlug}" not found`, 404);
        }
        throw err;
      }

      blueprint = BuildingBlueprintSchema.parse(JSON.parse(rawBp));
      studioState = await this.readStudioStateOrDefault(safeSlug, blueprint);

      if (this.buildingDataCache.size >= 64) {
        const oldestKey = this.buildingDataCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.buildingDataCache.delete(oldestKey);
        }
      }
      this.buildingDataCache.set(safeSlug, {
        mtimeMs: bpMtimeMs,
        stateMtimeMs,
        blueprint: structuredClone(blueprint),
        studioState: structuredClone(studioState),
      });
    }

    const [textures, assets, refPath] = await Promise.all([
      listDirectoryFiles(this.getTexturesDir(safeSlug), ALLOWED_TEXTURE_EXTS),
      listDirectoryFiles(this.getAssetsDir(safeSlug), ALLOWED_ASSET_EXTS),
      this.getReferenceImagePath(safeSlug),
    ]);
    const referenceUrl = refPath ? `/api/buildings/${safeSlug}/reference` : null;

    return { blueprint, studioState, textures, assets, referenceUrl };
  }

  private async readExistingStudioState(slug: string): Promise<StudioState | null> {
    const statePath = this.getStudioStatePath(slug);
    try {
      const raw = await fs.readFile(statePath, 'utf8');
      const parsed = StudioStateSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      return null;
    }
  }

  private async readStudioStateOrDefault(
    slug: string,
    blueprint: BuildingBlueprint,
  ): Promise<StudioState> {
    const existing = await this.readExistingStudioState(slug);
    return existing ?? createDefaultStudioState(blueprint);
  }

  public async saveBlueprint(
    blueprintInput: BuildingBlueprintInput,
    opts?: { resetUserOverrides?: boolean; clearOverrides?: string[] },
  ): Promise<{ blueprint: BuildingBlueprint; studioState: StudioState }> {
    const blueprint = BuildingBlueprintSchema.parse(blueprintInput);
    const existingState = await this.readExistingStudioState(blueprint.slug);

    const studioState: StudioState =
      existingState && !opts?.resetUserOverrides
        ? preserveValidOverrides(blueprint, existingState, opts?.clearOverrides)
        : createDefaultStudioState(blueprint);

    await this.writeJsonAtomic(this.getBlueprintPath(blueprint.slug), blueprint);
    await this.writeJsonAtomic(this.getStudioStatePath(blueprint.slug), studioState);
    this.invalidateSummaryCache(blueprint.slug);

    return { blueprint, studioState };
  }

  public async saveStudioState(slug: string, stateInput: StudioStateInput): Promise<StudioState> {
    const safeSlug = assertValidSlug(slug);
    if (!(await this.buildingExists(safeSlug))) {
      throw new StorageError(`Building "${safeSlug}" not found`, 404);
    }

    const validated = StudioStateSchema.parse({
      ...stateInput,
      updatedAt: new Date().toISOString(),
    });
    await this.writeJsonAtomic(this.getStudioStatePath(safeSlug), validated);
    this.invalidateSummaryCache(safeSlug);
    return validated;
  }

  public async patchElements(
    slug: string,
    operations: PatchOp[],
    clearOverrides?: string[],
  ): Promise<{ blueprint: BuildingBlueprint; studioState: StudioState }> {
    const safeSlug = assertValidSlug(slug);
    if (!Array.isArray(operations)) {
      throw new StorageError('operations must be an array', 400);
    }

    const loaded = await this.getBuilding(safeSlug);
    const elements = [...loaded.blueprint.elements];
    const idsToClear = new Set<string>(clearOverrides ?? []);

    for (const rawOp of operations) {
      const parsedOp = PatchOpSchema.parse(rawOp);

      if (parsedOp.op === 'add') {
        const validatedEl = BlueprintElementSchema.parse(parsedOp.element);
        if (elements.some((e) => e.id === validatedEl.id)) {
          throw new StorageError(
            `Duplicate element id "${validatedEl.id}" in building "${safeSlug}"`,
            409,
          );
        }
        elements.push(validatedEl);
        if (parsedOp.clearOverride) {
          idsToClear.add(validatedEl.id);
        }
      } else if (parsedOp.op === 'update') {
        const idx = elements.findIndex((e) => e.id === parsedOp.id);
        if (idx === -1) {
          throw new StorageError(
            `Element "${parsedOp.id}" not found in building "${safeSlug}"`,
            404,
          );
        }

        const existing = elements[idx];
        const patch = parsedOp.patch;
        const typeChanged = patch.type !== undefined && patch.type !== existing.type;

        const mergedParams =
          patch.params !== undefined
            ? typeChanged
              ? patch.params
              : {
                  ...(existing.params as Record<string, unknown>),
                  ...patch.params,
                }
            : existing.params;

        const candidate: Record<string, unknown> = {
          ...existing,
          ...patch,
          id: existing.id,
          params: mergedParams,
        };

        if (patch.maxDetail === null) delete candidate.maxDetail;
        if (patch.groupId === null) delete candidate.groupId;
        if (patch.materialSlot === null) delete candidate.materialSlot;
        if (patch.colorOverride === null) delete candidate.colorOverride;

        const validatedEl = BlueprintElementSchema.parse(candidate);
        elements[idx] = validatedEl;

        if (parsedOp.clearOverride) {
          idsToClear.add(parsedOp.id);
        }
      } else if (parsedOp.op === 'remove') {
        const idx = elements.findIndex((e) => e.id === parsedOp.id);
        if (idx === -1) {
          throw new StorageError(
            `Element "${parsedOp.id}" not found in building "${safeSlug}"`,
            404,
          );
        }
        elements.splice(idx, 1);
        idsToClear.add(parsedOp.id);
      }
    }

    const nextBlueprint = BuildingBlueprintSchema.parse({
      ...loaded.blueprint,
      elements,
    });

    const nextStudioState = preserveValidOverrides(
      nextBlueprint,
      loaded.studioState,
      idsToClear.size > 0 ? Array.from(idsToClear) : undefined,
    );

    await this.writeJsonAtomic(this.getBlueprintPath(safeSlug), nextBlueprint);
    await this.writeJsonAtomic(this.getStudioStatePath(safeSlug), nextStudioState);
    this.invalidateSummaryCache(safeSlug);

    return { blueprint: nextBlueprint, studioState: nextStudioState };
  }

  private async allocateBakedSlug(sourceSlug: string): Promise<{ slug: string; index: number }> {
    for (let n = 1; n <= 9999; n++) {
      const suffix = `-baked-${n}`;
      const maxPrefixLen = Math.max(1, 64 - suffix.length);
      const trimmedPrefix = sourceSlug.slice(0, maxPrefixLen).replace(/-+$/, '') || 'b';
      const candidate = `${trimmedPrefix}${suffix}`;
      if (SlugSchema.safeParse(candidate).success && !(await this.buildingExists(candidate))) {
        return { slug: candidate, index: n };
      }
    }
    throw new StorageError(`Unable to allocate unique baked slug for "${sourceSlug}"`, 409);
  }

  /**
   * Non-destructively bakes active studio overrides into a brand-new building copy.
   * The source building's blueprint.json and folder are NEVER modified or touched.
   */
  public async bakeCopy(sourceSlug: string, opts?: BakeCopyOptions): Promise<BakeCopyResult> {
    const safeSourceSlug = assertValidSlug(sourceSlug);
    const loaded = await this.getBuilding(safeSourceSlug);

    const effectiveStudioState: StudioState = opts?.studioState
      ? StudioStateSchema.parse(opts.studioState)
      : loaded.studioState;

    let targetSlug: string;
    let copyIndex = 1;
    if (opts?.newSlug !== undefined && opts.newSlug.trim().length > 0) {
      targetSlug = assertValidSlug(opts.newSlug.trim());
      if (targetSlug === safeSourceSlug) {
        throw new StorageError(
          `Baked copy slug "${targetSlug}" must differ from original slug "${safeSourceSlug}"`,
          400,
        );
      }
      if (await this.buildingExists(targetSlug)) {
        throw new StorageError(`Building "${targetSlug}" already exists`, 409);
      }
    } else {
      const allocated = await this.allocateBakedSlug(safeSourceSlug);
      targetSlug = allocated.slug;
      copyIndex = allocated.index;
    }

    const rawNewName =
      opts?.newName && opts.newName.trim().length > 0
        ? opts.newName.trim()
        : `${loaded.blueprint.name} (копия #${copyIndex})`;
    const targetName = rawNewName.slice(0, 120);

    const rawBakedBlueprint = createBakedCopyBlueprint(
      loaded.blueprint,
      effectiveStudioState,
      targetSlug,
      targetName,
    );
    const rewrittenBlueprint = BuildingBlueprintSchema.parse(
      rewriteBuildingUrls(rawBakedBlueprint, safeSourceSlug, targetSlug),
    );

    const targetDir = this.getBuildingDir(targetSlug);
    await fs.mkdir(targetDir, { recursive: true });

    // Copy textures/, assets/, and reference.* into the new building directory
    await Promise.all([
      copyDirectoryFilesIfPresent(
        this.getTexturesDir(safeSourceSlug),
        this.getTexturesDir(targetSlug),
        ALLOWED_TEXTURE_EXTS,
      ),
      copyDirectoryFilesIfPresent(
        this.getAssetsDir(safeSourceSlug),
        this.getAssetsDir(targetSlug),
        ALLOWED_ASSET_EXTS,
      ),
    ]);

    const srcRefPath = await this.getReferenceImagePath(safeSourceSlug);
    let copiedRefPath: string | null = null;
    if (srcRefPath) {
      copiedRefPath = path.join(targetDir, path.basename(srcRefPath));
      await fs.copyFile(srcRefPath, copiedRefPath);
    }

    // Build fresh studio-state.json (carrying over only rewritten texture bindings if present)
    const defaultState = createDefaultStudioState(rewrittenBlueprint);
    const survivingIds = new Set(rewrittenBlueprint.elements.map((el) => el.id));

    const carriedMaterialOverrides: StudioState['materialOverrides'] = {};
    for (const [slot, matOverride] of Object.entries(effectiveStudioState.materialOverrides)) {
      if (matOverride?.texture) {
        carriedMaterialOverrides[slot] = {
          texture: rewriteBuildingUrls(matOverride.texture, safeSourceSlug, targetSlug),
        };
      }
    }

    const mergedForTextures = mergeBlueprintWithStudioState(
      loaded.blueprint,
      effectiveStudioState,
    );
    const mergedById = new Map(mergedForTextures.elements.map((el) => [el.id, el]));

    const carriedElementOverrides: StudioState['elementOverrides'] = {};
    for (const id of survivingIds) {
      const elOverride = effectiveStudioState.elementOverrides[id];
      if (elOverride?.deleted) continue;
      const effectiveTex = mergedById.get(id)?.customMaterial?.texture;
      if (effectiveTex) {
        carriedElementOverrides[id] = {
          customMaterial: {
            texture: rewriteBuildingUrls(
              effectiveTex,
              safeSourceSlug,
              targetSlug,
            ),
          },
        };
      }
    }

    const freshStudioState = StudioStateSchema.parse({
      ...defaultState,
      backdrop: effectiveStudioState.backdrop,
      showGrid: effectiveStudioState.showGrid,
      camera: {
        ...defaultState.camera,
        preset: effectiveStudioState.camera.preset,
      },
      materialOverrides: carriedMaterialOverrides,
      elementOverrides: carriedElementOverrides,
      updatedAt: new Date().toISOString(),
    });

    await this.writeJsonAtomic(this.getBlueprintPath(targetSlug), rewrittenBlueprint);
    await this.writeJsonAtomic(this.getStudioStatePath(targetSlug), freshStudioState);
    this.invalidateSummaryCache(targetSlug);

    return {
      blueprint: rewrittenBlueprint,
      studioState: freshStudioState,
      originalSlug: safeSourceSlug,
      referenceUrl: copiedRefPath ? `/api/buildings/${targetSlug}/reference` : null,
    };
  }

  /**
   * Permanently deletes buildings/<slug> after strict slug validation and a
   * safety guard that refuses to remove the last remaining building.
   */
  public async deleteBuilding(
    slug: string,
  ): Promise<{ slug: string; buildings: BuildingSummary[] }> {
    const safeSlug = assertValidSlug(slug);
    if (!(await this.buildingExists(safeSlug))) {
      throw new StorageError(`Building "${safeSlug}" not found`, 404);
    }

    const existing = await this.listBuildings();
    if (existing.length <= 1) {
      throw new StorageError(
        'Cannot delete the last remaining building in buildings/',
        400,
      );
    }

    const buildingDir = this.getBuildingDir(safeSlug);
    await fs.rm(buildingDir, { recursive: true, force: true });
    this.invalidateSummaryCache(safeSlug);

    const remaining = await this.listBuildings();
    return { slug: safeSlug, buildings: remaining };
  }

  public async getReferenceImagePath(slug: string): Promise<string | null> {
    const safeSlug = assertValidSlug(slug);
    const buildingDir = this.getBuildingDir(safeSlug);

    for (const candidate of REFERENCE_CANDIDATE_FILES) {
      const fullPath = assertPathInsideDir(buildingDir, path.join(buildingDir, candidate));
      if (await fileExists(fullPath)) {
        return fullPath;
      }
    }

    try {
      const entries = await fs.readdir(buildingDir, { withFileTypes: true });
      const match = entries
        .filter((e) => e.isFile() && /^reference\.(png|jpe?g|webp)$/i.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b))[0];
      if (match) {
        return assertPathInsideDir(buildingDir, path.join(buildingDir, match));
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }

    return null;
  }

  private async removeAllReferenceFiles(buildingDir: string): Promise<boolean> {
    let removed = false;
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fs.readdir(buildingDir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw err;
    }

    for (const entry of entries) {
      if (entry.isFile() && /^reference\.(png|jpe?g|webp)$/i.test(entry.name)) {
        const target = assertPathInsideDir(buildingDir, path.join(buildingDir, entry.name));
        await fs.rm(target, { force: true });
        removed = true;
      }
    }
    return removed;
  }

  public async saveReferenceImage(
    slug: string,
    filename: string,
    buffer: Buffer,
  ): Promise<SavedBinaryFile> {
    const safeSlug = assertValidSlug(slug);
    if (!(await this.buildingExists(safeSlug))) {
      throw new StorageError(`Building "${safeSlug}" not found`, 404);
    }
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new StorageError('Reference image buffer is empty', 400);
    }

    const sanitized = sanitizeUploadFilename(filename, ALLOWED_REFERENCE_EXTS, '.jpg');
    const ext = path.extname(sanitized).toLowerCase();
    const targetFilename = `reference${ext}`;
    const buildingDir = this.getBuildingDir(safeSlug);

    await fs.mkdir(buildingDir, { recursive: true });
    await this.removeAllReferenceFiles(buildingDir);

    const filePath = assertPathInsideDir(buildingDir, path.join(buildingDir, targetFilename));
    await fs.writeFile(filePath, buffer);

    return {
      filename: targetFilename,
      filePath,
      url: `/api/buildings/${safeSlug}/reference?t=${Date.now()}`,
    };
  }

  public async deleteReferenceImage(slug: string): Promise<boolean> {
    const safeSlug = assertValidSlug(slug);
    if (!(await this.buildingExists(safeSlug))) {
      throw new StorageError(`Building "${safeSlug}" not found`, 404);
    }
    return this.removeAllReferenceFiles(this.getBuildingDir(safeSlug));
  }

  public async saveTexture(
    slug: string,
    filename: string,
    buffer: Buffer,
  ): Promise<SavedBinaryFile> {
    const safeSlug = assertValidSlug(slug);
    if (!(await this.buildingExists(safeSlug))) {
      throw new StorageError(`Building "${safeSlug}" not found`, 404);
    }
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new StorageError('Texture file buffer is empty', 400);
    }

    const safeFilename = sanitizeUploadFilename(filename, ALLOWED_TEXTURE_EXTS);
    const texturesDir = this.getTexturesDir(safeSlug);
    await fs.mkdir(texturesDir, { recursive: true });
    const filePath = assertPathInsideDir(texturesDir, path.join(texturesDir, safeFilename));
    await fs.writeFile(filePath, buffer);

    return {
      filename: safeFilename,
      filePath,
      url: `/api/buildings/${safeSlug}/textures/${safeFilename}`,
    };
  }

  public resolveTexturePath(slug: string, filename: string): string {
    const safeSlug = assertValidSlug(slug);
    const safeFilename = assertSafeReadFilename(filename, ALLOWED_TEXTURE_EXTS);
    return assertPathInsideDir(
      this.getTexturesDir(safeSlug),
      path.join(this.getTexturesDir(safeSlug), safeFilename),
    );
  }

  public async saveAsset(slug: string, filename: string, buffer: Buffer): Promise<SavedBinaryFile> {
    const safeSlug = assertValidSlug(slug);
    if (!(await this.buildingExists(safeSlug))) {
      throw new StorageError(`Building "${safeSlug}" not found`, 404);
    }
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new StorageError('Asset file buffer is empty', 400);
    }

    const safeFilename = sanitizeUploadFilename(filename, ALLOWED_ASSET_EXTS);
    const assetsDir = this.getAssetsDir(safeSlug);
    await fs.mkdir(assetsDir, { recursive: true });
    const filePath = assertPathInsideDir(assetsDir, path.join(assetsDir, safeFilename));
    await fs.writeFile(filePath, buffer);

    return {
      filename: safeFilename,
      filePath,
      url: `/api/buildings/${safeSlug}/assets/${safeFilename}`,
    };
  }

  public resolveAssetPath(slug: string, filename: string): string {
    const safeSlug = assertValidSlug(slug);
    const safeFilename = assertSafeReadFilename(filename, ALLOWED_ASSET_EXTS);
    return assertPathInsideDir(
      this.getAssetsDir(safeSlug),
      path.join(this.getAssetsDir(safeSlug), safeFilename),
    );
  }

  public async saveExportPng(filename: string, dataUrlOrBase64: string): Promise<SavedExportFile> {
    const buffer = decodeBase64Payload(dataUrlOrBase64);
    const safeFilename = sanitizeUploadFilename(filename, new Set(['.png']), '.png');
    await fs.mkdir(this.exportsDir, { recursive: true });
    const filePath = assertPathInsideDir(this.exportsDir, path.join(this.exportsDir, safeFilename));
    await fs.writeFile(filePath, buffer);
    return {
      filename: safeFilename,
      path: filePath,
    };
  }
}
