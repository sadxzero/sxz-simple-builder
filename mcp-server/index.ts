import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createMcpToolHandlers, type McpToolsConfig } from './tools';

// ============================================================================
// Helper: Consistent MCP JSON Text Result Wrapper
// ============================================================================

function formatToolResult(payload: unknown) {
  const isErr =
    typeof payload === 'object' &&
    payload !== null &&
    'ok' in payload &&
    (payload as { ok?: unknown }).ok === false;
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    ...(isErr ? { isError: true } : {}),
  };
}

function formatToolError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, error: message }, null, 2) }],
    isError: true,
  };
}

// ============================================================================
// Portable Path & Bridge URL Resolution
// ============================================================================

const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:4174';

function cleanEnvValue(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/^"+|"+$/g, '');
  return trimmed.length > 0 ? trimmed : undefined;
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

export function resolvePortableMcpRootDir(
  modulePath: string | null = getCurrentModulePath(),
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string {
  const envRoot = cleanEnvValue(env.BUILDING_STUDIO_ROOT);
  if (envRoot) {
    return path.resolve(envRoot);
  }

  if (modulePath) {
    const resolvedModule = path.resolve(modulePath);
    const base = path.basename(resolvedModule).toLowerCase();
    const parentDir = path.dirname(resolvedModule);
    if (
      /^mcp-server\.(c|m)?js$/.test(base) &&
      path.basename(parentDir).toLowerCase() === 'app'
    ) {
      return path.resolve(parentDir, '..');
    }
  }

  return path.resolve(cwd);
}

export function resolveMcpRuntimeConfig(
  config: McpToolsConfig = {},
  modulePath: string | null = getCurrentModulePath(),
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): McpToolsConfig & { rootDir: string; bridgeUrl: string } {
  const rootDir = config.rootDir
    ? path.resolve(config.rootDir)
    : resolvePortableMcpRootDir(modulePath, env, cwd);
  const bridgeUrl =
    config.bridgeUrl ??
    cleanEnvValue(env.BUILDING_STUDIO_BRIDGE_URL) ??
    cleanEnvValue(env.BUILDING_BRIDGE_URL) ??
    DEFAULT_BRIDGE_URL;

  return {
    ...config,
    rootDir,
    bridgeUrl,
  };
}

// ============================================================================
// MCP Server Factory
// ============================================================================

export function createBuildingMcpServer(config: McpToolsConfig = {}): McpServer {
  const resolvedConfig = resolveMcpRuntimeConfig(config);
  const handlers = createMcpToolHandlers(resolvedConfig);

  const server = new McpServer({
    name: 'sxz-simple-builder',
    version: '1.0.0',
  });

  // 1. list_buildings
  server.registerTool(
    'list_buildings',
    {
      description:
        'List all available buildings in buildings/ with footprint dimensions, element counts, timestamps, and live Studio Bridge status.',
    },
    async () => {
      try {
        return formatToolResult(await handlers.list_buildings());
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 2. get_building_schema
  server.registerTool(
    'get_building_schema',
    {
      description:
        'Return the exact 25°/50° trimetric & 30° isometric camera conventions, grid units, all 24 parametric generator types & parameter hints (including floating_rock_island, curved_arcade_ring, ornate_crown), all 11 material slots (including Fresnel crystal shader), blueprint defaultMaterialOverrides (Auto-PBR textures), 3D leaf/grass particle foliage options, turnaround workflow scripts, and authoring guide/skill paths.',
    },
    async () => {
      try {
        return formatToolResult(await handlers.get_building_schema());
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 3. get_active_scene
  server.registerTool(
    'get_active_scene',
    {
      description:
        'Read a building blueprint.json, user studio-state.json overrides, textures/assets, and the non-destructively merged effective scene state.',
      inputSchema: {
        slug: z
          .string()
          .optional()
          .describe('Building slug to inspect. Defaults to active Studio building or most recently updated building.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.get_active_scene(args));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 4. create_or_update_building
  server.registerTool(
    'create_or_update_building',
    {
      description:
        'Validate and save a full BuildingBlueprint JSON (including optional defaultMaterialOverrides for Auto-PBR textures) to buildings/<slug>/blueprint.json and hot-reload the live Studio viewport while preserving existing user studio-state.json overrides unless resetUserOverrides is true.',
      inputSchema: {
        blueprint: z
          .record(z.string(), z.unknown())
          .describe('Complete BuildingBlueprint object (slug, name, footprint, palette, elements[]).'),
        resetUserOverrides: z
          .boolean()
          .optional()
          .describe('Set true to reset manual user overrides in studio-state.json back to blueprint defaults.'),
        clearOverrides: z
          .array(z.string())
          .optional()
          .describe('Optional list of specific element IDs whose manual overrides should be cleared.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(
          await handlers.create_or_update_building({
            blueprint: args.blueprint as never,
            resetUserOverrides: args.resetUserOverrides,
            clearOverrides: args.clearOverrides,
          }),
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 5. patch_elements
  server.registerTool(
    'patch_elements',
    {
      description:
        'Apply incremental add, update, or remove element operations to buildings/<slug>/blueprint.json while preserving valid user overrides.',
      inputSchema: {
        slug: z.string().min(1).describe('Target building slug.'),
        operations: z
          .array(
            z.object({
              op: z.enum(['add', 'update', 'remove']).describe('Operation kind.'),
              id: z.string().optional().describe('Element ID for update or remove operations.'),
              element: z
                .record(z.string(), z.unknown())
                .optional()
                .describe('Full BlueprintElement object for add operations.'),
              patch: z
                .record(z.string(), z.unknown())
                .optional()
                .describe('Partial BlueprintElement fields (position, rotation, scale, params, etc.) for update operations.'),
              clearOverride: z
                .boolean()
                .optional()
                .describe('If true, also clears any manual studio-state override for this element ID.'),
            }),
          )
          .min(1)
          .describe('Ordered list of element patch operations.'),
        clearOverrides: z
          .array(z.string())
          .optional()
          .describe('Optional element IDs whose studio-state overrides should be cleared.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(
          await handlers.patch_elements({
            slug: args.slug,
            operations: args.operations as never,
            clearOverrides: args.clearOverrides,
          }),
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 6. set_studio_params
  server.registerTool(
    'set_studio_params',
    {
      description:
        'Update live studio-state.json parameters (detailLevel 0-100, lighting, grid visibility, backdrop mode, cameraPreset trimetric_25_50/isometric, buildingRotationY degrees, or camera lock/target/zoom) and broadcast to connected Studio tabs.',
      inputSchema: {
        slug: z.string().optional().describe('Target building slug; defaults to active building.'),
        detailLevel: z.number().min(0).max(100).optional().describe('Parametric detail slider (0-100).'),
        showGrid: z.boolean().optional().describe('Toggle Y=0 reference grid visibility.'),
        backdrop: z
          .enum(['white', 'cream', 'checkerboard', 'dark'])
          .optional()
          .describe('Viewport backdrop mode (excluded from alpha exports).'),
        lighting: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Partial LightingConfig overrides (sunAzimuth, sunElevation, sunIntensity, shadowTint, aoIntensity, etc.).'),
        cameraPreset: z
          .enum(['trimetric_25_50', 'isometric'])
          .optional()
          .describe('Orthographic camera preset: trimetric_25_50 (25°/50°) or isometric (30°/30°).'),
        buildingRotationY: z
          .number()
          .finite()
          .optional()
          .describe('Whole-building Y-axis rotation in degrees (e.g. 0, 90, 180, 270).'),
        vfxPaused: z
          .boolean()
          .optional()
          .describe('Pause or resume 24 FPS procedural VFX animation.'),
        vfxFrame: z
          .number()
          .int()
          .min(0)
          .max(47)
          .optional()
          .describe('Select exact 24 FPS VFX animation frame (0-47) for preview/export.'),
        camera: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Partial CameraState overrides ({ locked, preset, target, zoom, position }).'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(
          await handlers.set_studio_params({
            slug: args.slug,
            detailLevel: args.detailLevel,
            showGrid: args.showGrid,
            backdrop: args.backdrop,
            lighting: args.lighting as never,
            cameraPreset: args.cameraPreset,
            buildingRotationY: args.buildingRotationY,
            vfxPaused: args.vfxPaused,
            vfxFrame: args.vfxFrame,
            camera: args.camera as never,
          }),
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 7. bake_building_copy
  server.registerTool(
    'bake_building_copy',
    {
      description:
        'Non-destructively bake a building and its active studio-state.json overrides (transforms, deletions, palette, lighting, detail level, and buildingRotationY) into a brand-new building copy, copying textures/assets/reference without EVER modifying the original blueprint.json.',
      inputSchema: {
        slug: z
          .string()
          .optional()
          .describe('Source building slug to bake from; defaults to active building.'),
        newSlug: z
          .string()
          .optional()
          .describe('Optional slug for the new baked copy (auto-generated like <slug>-baked-1 if omitted).'),
        newName: z
          .string()
          .optional()
          .describe('Optional display name for the new baked copy.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(
          await handlers.bake_building_copy({
            slug: args.slug,
            newSlug: args.newSlug,
            newName: args.newName,
          }),
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 7. apply_texture
  server.registerTool(
    'apply_texture',
    {
      description:
        'Copy a local PNG/JPEG/WebP image (or base64 payload) into buildings/<slug>/textures/ and bind it with auto-PBR map settings to either a specific element or a shared material slot.',
      inputSchema: {
        slug: z.string().min(1).describe('Target building slug.'),
        targetType: z
          .enum(['element', 'materialSlot'])
          .describe('Bind texture to a single element ID or a shared palette material slot.'),
        targetId: z
          .string()
          .min(1)
          .describe('Element ID (when targetType="element") or material slot name (wall, roof, stone, etc.).'),
        sourcePath: z
          .string()
          .optional()
          .describe('Absolute or workspace-relative path to a local PNG/JPEG/WebP file.'),
        filename: z
          .string()
          .optional()
          .describe('Destination filename inside buildings/<slug>/textures/ (inferred from sourcePath if omitted).'),
        base64: z
          .string()
          .optional()
          .describe('Optional base64 or data URL image payload instead of sourcePath.'),
        textureConfig: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Optional auto-PBR texture parameters (repeat, offset, rotation, normalStrength, roughnessLevel, aoStrength, bumpScale, tint, handPaintBlend).'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(
          await handlers.apply_texture({
            slug: args.slug,
            targetType: args.targetType,
            targetId: args.targetId,
            sourcePath: args.sourcePath,
            filename: args.filename,
            base64: args.base64,
            textureConfig: args.textureConfig as never,
          }),
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8. capture_preview
  server.registerTool(
    'capture_preview',
    {
      description:
        'Capture a preview PNG into exports/ so you can inspect your 3D render visually (supports trimetric_25_50, isometric, front, rear, left, right, top views). Uses the live Studio browser tab if open, or automatically launches an ephemeral headless Edge/Chrome renderer with zero manual console startup.',
      inputSchema: {
        slug: z.string().optional().describe('Optional building slug to capture.'),
        resolution: z
          .union([z.literal(512), z.literal(1024)])
          .optional()
          .describe('Square preview resolution (512 or 1024, default 512).'),
        view: z
          .enum(['trimetric_25_50', 'isometric', 'front', 'rear', 'left', 'right', 'top'])
          .optional()
          .describe('Orthographic inspection view (default active locked view).'),
        transparent: z
          .boolean()
          .optional()
          .describe('Keep transparent alpha instead of compositing onto white (default false).'),
        filename: z.string().optional().describe('Optional PNG filename inside exports/.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.capture_preview(args));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8b. capture_views (batch orthographic turnaround capture)
  server.registerTool(
    'capture_views',
    {
      description:
        'Capture multiple orthographic turnaround views (front, rear, left, right, top, trimetric_25_50, isometric) in one call for side-by-side comparison against multi-view reference sheets. Automatically falls back to headless Edge/Chrome if no Studio browser tab is open.',
      inputSchema: {
        slug: z.string().optional().describe('Optional building slug to capture.'),
        resolution: z
          .union([z.literal(512), z.literal(1024)])
          .optional()
          .describe('Square resolution per view (512 or 1024, default 512).'),
        views: z
          .array(z.enum(['trimetric_25_50', 'isometric', 'front', 'rear', 'left', 'right', 'top']))
          .min(1)
          .optional()
          .describe('Views to capture (default: front, rear, left, right, top, trimetric_25_50).'),
        transparent: z.boolean().optional().describe('Keep transparent alpha (default true).'),
        prefix: z.string().optional().describe('Optional filename prefix inside exports/.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.capture_views(args));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 9. export_png
  server.registerTool(
    'export_png',
    {
      description:
        'Export a production 1:1 transparent PNG (512, 1024, or 2048 px) with optional soft lavender ground shadow into exports/. Uses the live Studio browser tab if open, or automatically runs an ephemeral headless Edge/Chrome renderer with zero manual server startup.',
      inputSchema: {
        slug: z.string().optional().describe('Optional building slug to export.'),
        resolution: z
          .union([z.literal(512), z.literal(1024), z.literal(2048)])
          .optional()
          .describe('Square PNG export resolution: 512, 1024 (default), or 2048.'),
        includeGroundShadow: z
          .boolean()
          .optional()
          .describe('Include soft lavender ground shadow cleanly in alpha channel (default true).'),
        framing: z
          .enum(['autofit', 'viewport'])
          .optional()
          .describe('Auto-fit 1:1 bounding box (default) or current viewport framing.'),
        marginRatio: z
          .number()
          .min(0)
          .max(0.4)
          .optional()
          .describe('Auto-fit edge margin ratio (default 0.08 = 8%).'),
        enforceLockedAngle: z
          .boolean()
          .optional()
          .describe('Enforce exact locked camera angle on export (default true).'),
        cameraPreset: z
          .enum(['trimetric_25_50', 'isometric'])
          .optional()
          .describe('Optional camera preset override for export (trimetric_25_50 or isometric).'),
        filename: z.string().optional().describe('Optional PNG filename inside exports/.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.export_png(args));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  const origClose = server.close.bind(server);
  server.close = async () => {
    await handlers.dispose();
    return origClose();
  };

  return server;
}

// ============================================================================
// Auto-start over stdio ONLY when executed directly
// ============================================================================

function isMainModule(): boolean {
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
  const resolved = resolveMcpRuntimeConfig();
  const server = createBuildingMcpServer(resolved);
  const transport = new StdioServerTransport();
  server
    .connect(transport)
    .then(() => {
      console.error(
        `[sxz simple builder MCP] Server ready over stdio (root: ${resolved.rootDir}, bridge: ${resolved.bridgeUrl})`,
      );
    })
    .catch((err) => {
      console.error('[sxz simple builder MCP] Fatal startup error:', err);
      process.exit(1);
    });
}
