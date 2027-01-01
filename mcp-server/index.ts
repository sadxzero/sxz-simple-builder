import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { MATERIAL_SLOT_NAMES } from '../src/types/blueprint';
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

  let cleanPayload: unknown = payload;
  let imageBase64: string | null = null;
  let imageMimeType = 'image/png';

  if (typeof payload === 'object' && payload !== null && '_imageBase64' in payload) {
    const rec = payload as Record<string, unknown>;
    if (typeof rec._imageBase64 === 'string' && rec._imageBase64.length > 0) {
      imageBase64 = rec._imageBase64;
      if (typeof rec._imageMimeType === 'string' && rec._imageMimeType.length > 0) {
        imageMimeType = rec._imageMimeType;
      }
    }
    const stripped: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (k === '_imageBase64' || k === '_imageMimeType' || k === '_imagePath') continue;
      stripped[k] = v;
    }
    cleanPayload = stripped;
  }

  const content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  > = [{ type: 'text' as const, text: JSON.stringify(cleanPayload, null, 2) }];

  if (imageBase64) {
    content.push({
      type: 'image' as const,
      data: imageBase64,
      mimeType: imageMimeType,
    });
  }

  return {
    content,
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
    version: '0.8.1',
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
        'Return the exact 25°/50° trimetric & 30° isometric camera conventions, grid units, all 38 parametric & polygon generator types & parameter hints (including chamfer_block, profile_sweep, arch_detail, polygon_mesh, loft_mesh, light_glow, particle_vfx, foliage_scatter, ivy_scatter, water_surface, organic_timber, layered_rock), all 11 material slots, 3-layer independent material schema (colorLayer, pbrLayer, stylizedLayer), artistic terminator & selective bloom lighting, pure-Node turnaround/GLB workflow scripts, and authoring guide/skill paths.',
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
        'Read a building blueprint.json, user studio-state.json overrides, textures/assets, reactive usedMaterialSlots, effectiveGroups hierarchy (categories, subgroups, super-groups), and the non-destructively merged effective scene state.',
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
        'Update live studio-state.json parameters (detailLevel 0-100, artistic terminator & selective bloom lighting, materialLabels, grid visibility, backdrop mode, cameraPreset trimetric_25_50/isometric, buildingRotationY degrees, 24 FPS vfxPaused/vfxFrame, or camera state) and broadcast to connected Studio tabs.',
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
          .describe('Partial LightingConfig overrides (sunAzimuth, sunElevation, sunIntensity, shadowTint, aoIntensity, terminatorSharpness, terminatorShift, terminatorWarmth, terminatorColor, rimIntensity, bloomEnabled, bloomThreshold, bloomStrength, bloomRadius, painterlyLighting, kuwaharaStrength, etc.).'),
        materialLabels: z
          .record(z.string(), z.string())
          .optional()
          .describe('Optional human-readable display labels keyed by material slot name.'),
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
          .describe('Pause or resume 24 FPS procedural VFX animation (water, particles, light_glow, energy_vfx).'),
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
            materialLabels: args.materialLabels,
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

  // 7b. delete_building
  server.registerTool(
    'delete_building',
    {
      description:
        'Permanently delete a building folder (buildings/<slug>) after strict slug validation. Refuses to delete if it is the last remaining building in buildings/.',
      inputSchema: {
        slug: z
          .string()
          .min(1)
          .describe('Building slug to delete.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.delete_building({ slug: args.slug }));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8. apply_texture
  server.registerTool(
    'apply_texture',
    {
      description:
        'Copy a local PNG/JPEG/WebP image (or base64 payload) into buildings/<slug>/textures/ and bind it cleanly to Layer 2 (pbrLayer with Auto-PBR Normal/Roughness/AO/Height maps) on a materialSlot, element, or group.',
      inputSchema: {
        slug: z.string().min(1).describe('Target building slug.'),
        targetType: z
          .enum(['element', 'materialSlot', 'group'])
          .describe('Bind texture to a single element ID, a group ID, or a shared palette material slot.'),
        targetId: z
          .string()
          .min(1)
          .describe('Element ID, group ID (e.g. "cat:grp:roof" or custom group ID), or material slot name (wall, roof, stone, etc.).'),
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
        blendMode: z
          .enum(['multiply', 'replace'])
          .optional()
          .describe('Layer 2 color blend mode: "multiply" (tint texture with Layer 1, default) or "replace" (raw texture colors).'),
        tintStrength: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe('Layer 2 multiply tint strength (0-1, default 0.85).'),
        textureConfig: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Optional Auto-PBR texture parameters (repeat, offset, rotation, normalStrength, normalInvertY, roughnessLevel, roughnessContrast, aoStrength).'),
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
            blendMode: args.blendMode,
            tintStrength: args.tintStrength,
            textureConfig: args.textureConfig as never,
          }),
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8b. set_material_layers (3 independent material layers + slot reassignment)
  server.registerTool(
    'set_material_layers',
    {
      description:
        'Independently toggle and configure the 3 non-overlapping material layers — Layer 1 colorLayer (solid/vertical_gradient/radial_gradient, roughness, metalness), Layer 2 pbrLayer (Auto-PBR texture, blendMode, tintStrength), and Layer 3 stylizedLayer (single Hand-Paint, triplanar proceduralSurface, moss/snow topCover, edgeWear, foliage HSV tone range, HDR emissiveGlowIntensity) — on a materialSlot, element, or group without overwriting sibling layers. Can also reassign materialSlot or persist slot defaults directly into blueprint.json (scope="blueprint").',
      inputSchema: {
        slug: z.string().optional().describe('Target building slug; defaults to active building.'),
        targetType: z
          .enum(['materialSlot', 'element', 'group'])
          .describe('Target level: shared materialSlot, single element, or group.'),
        targetId: z.string().min(1).describe('Material slot name, element ID, or group ID.'),
        scope: z
          .enum(['studioState', 'blueprint'])
          .optional()
          .describe('Where to persist: "studioState" (default live override) or "blueprint" (updates blueprint.defaultMaterialOverrides for materialSlot).'),
        colorLayer: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Layer 1 patch: { enabled, color, fillMode: "solid"|"vertical_gradient"|"radial_gradient", gradientTopColor, gradientBottomColor, gradientBias, gradientContrast, roughness, metalness }.'),
        pbrLayer: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Layer 2 patch: { enabled, blendMode: "multiply"|"replace", tintStrength, texture }.'),
        stylizedLayer: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Layer 3 patch: { enabled, handPaintStrength, handPaintStyle, proceduralSurface, surfaceScale, surfaceStrength, edgeWear, topCover, topCoverColor, heightGradient, brushNormalStrength, brushFacets, translucency, foliageHueRange, foliageSatRange, foliageValRange, foliageCrownGradient, emissiveGlowIntensity, emissiveGlowColor }.'),
        materialSlot: z
          .enum(['wall', 'roof', 'trim', 'stone', 'wood', 'glass', 'crystal', 'gold', 'foliage', 'grass', 'accent'])
          .optional()
          .describe('Reassign the material slot of an element or group.'),
        label: z
          .string()
          .optional()
          .describe('Set custom Russian/display label for a materialSlot.'),
        reset: z
          .boolean()
          .optional()
          .describe('Set true to clear custom material overrides on this target.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(
          await handlers.set_material_layers({
            slug: args.slug,
            targetType: args.targetType,
            targetId: args.targetId,
            scope: args.scope,
            colorLayer: args.colorLayer as never,
            pbrLayer: args.pbrLayer as never,
            stylizedLayer: args.stylizedLayer as never,
            materialSlot: args.materialSlot,
            label: args.label,
            reset: args.reset,
          }),
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8c. manage_groups (groups, nested subgroups, super-groups, duplication)
  server.registerTool(
    'manage_groups',
    {
      description:
        'List, create, merge into super-groups, rename, transform, hide/show, reassign materialSlot, duplicate (Ctrl+J equivalent), or ungroup element groups and auto-categories in studio-state.json.',
      inputSchema: {
        slug: z.string().optional().describe('Target building slug; defaults to active building.'),
        action: z
          .enum([
            'list',
            'create',
            'merge_groups',
            'rename',
            'transform',
            'set_visibility',
            'set_material_slot',
            'duplicate',
            'ungroup',
          ])
          .describe('Group operation to perform.'),
        name: z.string().optional().describe('Group display name (for create, merge_groups, rename).'),
        groupId: z.string().optional().describe('Target group ID (for rename, transform, set_visibility, set_material_slot, duplicate, ungroup).'),
        groupIds: z.array(z.string()).optional().describe('Two or more group IDs to combine into a super-group (for merge_groups).'),
        memberIds: z.array(z.string()).optional().describe('Element IDs (for create or duplicate).'),
        parentGroupId: z.string().optional().describe('Optional parent group ID for nested subgroup creation.'),
        positionDelta: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Group position offset [dx, dy, dz].'),
        rotationDelta: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Group rotation offset [rx, ry, rz] radians.'),
        scaleMult: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Group scale multiplier [sx, sy, sz].'),
        hidden: z.boolean().optional().describe('Visibility flag for set_visibility.'),
        materialSlot: z
          .enum(['wall', 'roof', 'trim', 'stone', 'wood', 'glass', 'crystal', 'gold', 'foliage', 'grass', 'accent'])
          .optional()
          .describe('Material slot override for set_material_slot.'),
        offset: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Position offset for duplicated elements/groups (default [0.6, 0, 0.6]).'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.manage_groups(args as never));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8d. scatter_foliage (procedural landscaping around building)
  server.registerTool(
    'scatter_foliage',
    {
      description:
        'Add, update, randomize seed, bake into individual elements, or remove GPU-instanced procedural landscaping (foliage_scatter: wall-hugging grass tufts, wildflowers, bushes, trees) around a building while automatically avoiding foundations, walls, stairs, and ponds (<= 7 draw calls).',
      inputSchema: {
        slug: z.string().optional().describe('Target building slug; defaults to active building.'),
        elementId: z.string().optional().describe('Scatter element ID (default "foliage-scatter").'),
        name: z.string().optional().describe('Element display name.'),
        groupId: z.string().optional().describe('Target groupId (default "foliage").'),
        action: z
          .enum(['upsert', 'bake', 'remove'])
          .optional()
          .describe('"upsert" (add/update instanced scatter, default), "bake" (convert trees & bushes to editable stylized_tree/stylized_bush blueprint elements), or "remove".'),
        seed: z.number().int().optional().describe('Deterministic layout seed.'),
        randomizeSeed: z.boolean().optional().describe('Generate a fresh random seed automatically.'),
        density: z.number().min(0).max(2).optional().describe('Global density multiplier (0..2, default 1.0).'),
        grassDensity: z.number().min(0).max(2).optional().describe('Grass tuft density (0..2).'),
        bushDensity: z.number().min(0).max(2).optional().describe('Bush density (0..2).'),
        treeDensity: z.number().min(0).max(2).optional().describe('Tree density (0..2).'),
        flowerDensity: z.number().min(0).max(2).optional().describe('Wildflower density (0..2).'),
        exclusionShape: z
          .enum(['circle', 'ellipse', 'box'])
          .optional()
          .describe('Inner clearing shape around the building: "circle" (default, organic radial clearing), "ellipse", or "box" (exact ground boxes).'),
        innerRadius: z
          .number()
          .min(0)
          .max(12)
          .optional()
          .describe('Explicit circular clearing radius (circle mode; omit for auto-fit from building footprint).'),
        innerMargin: z
          .number()
          .min(-2.5)
          .max(3.0)
          .optional()
          .describe('Offset from clearing boundary (default 0.12; negative values let grass tuck slightly under eaves/edges).'),
        outerRadius: z.number().min(0.4).max(12).optional().describe('Max scatter radius beyond footprint (default 2.6).'),
        clustering: z.number().min(0).max(1).optional().describe('0 = uniform Poisson-disc, 1 = organic clustered groves (default 0.55).'),
        hugWalls: z.boolean().optional().describe('Bias lush grass & small bushes tightly along building walls (default true).'),
        treeShapes: z.array(z.enum(['round', 'layered', 'cypress', 'branching'])).optional().describe('Allowed tree shapes.'),
        scaleMin: z.number().min(0.25).max(2.5).optional().describe('Minimum flora scale.'),
        scaleMax: z.number().min(0.25).max(3.0).optional().describe('Maximum flora scale.'),
        groundY: z.number().finite().optional().describe('Ground Y elevation (default 0).'),
        keepGroundCover: z.boolean().optional().describe('When action="bake", keep instanced grass & flowers while baking trees & bushes (default true).'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.scatter_foliage(args as never));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8d-2. scatter_ivy (Fast geometry-clinging procedural ivy on walls/roof/stone/wood/GLB)
  server.registerTool(
    'scatter_ivy',
    {
      description:
        'Add, update, randomize seed, or remove fast GPU-instanced procedural ivy (ivy_scatter, <= 3 draw calls) that physically clings to real 3D building geometry (both native sxz elements and imported Sculta GLBs). Completely independent from foliage_scatter; supports targeting specific zones (walls, roof, stone, wood, all), building sides (front, rear, left, right, top), material slots, elements, or groups, with automatic window avoidance and hanging eave tendrils.',
      inputSchema: {
        slug: z.string().optional().describe('Target building slug; defaults to active building.'),
        elementId: z.string().optional().describe('Ivy layer ID (default "ivy-scatter"; use distinct IDs like "ivy-walls", "ivy-roof" for multiple independent layers).'),
        name: z.string().optional().describe('Element display name.'),
        groupId: z.string().optional().describe('Target groupId (default "ivy").'),
        action: z.enum(['upsert', 'remove']).optional().describe('"upsert" (default) or "remove".'),
        seed: z.number().int().optional().describe('Deterministic growth seed.'),
        randomizeSeed: z.boolean().optional().describe('Generate a fresh random seed automatically.'),
        targetZones: z
          .array(z.enum(['all', 'walls', 'roof', 'stone', 'wood']))
          .optional()
          .describe('Building zones where ivy attaches (e.g. ["walls"], ["roof"], ["stone", "walls"]).'),
        targetSides: z
          .array(z.enum(['front', 'rear', 'left', 'right', 'top']))
          .optional()
          .describe('Building sides allowed for ivy growth.'),
        targetSlots: z.array(z.enum(MATERIAL_SLOT_NAMES)).optional().describe('Optional explicit material slot filter.'),
        targetElementIds: z.array(z.string()).optional().describe('Optional explicit element IDs to attach to.'),
        targetGroupIds: z.array(z.string()).optional().describe('Optional explicit group IDs to attach to.'),
        growthDirection: z
          .enum(['up', 'down', 'spread'])
          .optional()
          .describe('"up" (ground-up wall climbing), "down" (cascading from roof eaves/overhangs), or "spread" (organic patches).'),
        strandCount: z.number().int().min(2).max(100).optional().describe('Number of primary vine strands (default 24).'),
        climbLength: z.number().min(0.3).max(8.0).optional().describe('Max crawl length per strand in units (default 2.4).'),
        branchiness: z.number().min(0).max(1).optional().describe('Lateral offshoot probability (0..1, default 0.48).'),
        droop: z.number().min(0).max(1.8).optional().describe('Hanging tendril length off roof eaves/ledges (0..1.8, default 0.42).'),
        leafDensity: z.number().min(0.2).max(2.5).optional().describe('Leaf cluster density multiplier (default 1.15).'),
        leafSize: z.number().min(0.05).max(0.35).optional().describe('Leaf cluster size in units (default 0.15).'),
        stemThickness: z.number().min(0.005).max(0.045).optional().describe('Woody stem radius (default 0.015).'),
        surfaceOffset: z.number().min(0.005).max(0.08).optional().describe('Outward surface offset (default 0.022).'),
        minHeightFrac: z.number().min(0).max(1).optional().describe('Normalized lower height bound (0..1).'),
        maxHeightFrac: z.number().min(0).max(1).optional().describe('Normalized upper height bound (0..1).'),
        avoidGlass: z.boolean().optional().describe('Steer around glass/crystal windows (default true).'),
        flowerDensity: z.number().min(0).max(1).optional().describe('Tiny blossom density among leaves (0..1, default 0.14).'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.scatter_ivy(args as never));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8e. build_polygon_mesh (2D contour -> beveled/sloped 3D polygon_mesh or top extrude)
  server.registerTool(
    'build_polygon_mesh',
    {
      description:
        'Create or update a custom polygon_mesh element either from a clean 2D XZ footprint contour (with height, top taper, X/Z slopes, edgeBevel, creaseAngle, per-face faceSlots), from explicit 3D vertices & N-gon faces, or by extruding the top face of an existing polygon_mesh.',
      inputSchema: {
        slug: z.string().optional().describe('Target building slug; defaults to active building.'),
        elementId: z.string().min(1).describe('Target polygon_mesh element ID (added if new, updated if existing).'),
        name: z.string().optional().describe('Element display name.'),
        groupId: z.string().optional().describe('Optional semantic groupId.'),
        category: z.enum(['structure', 'opening', 'trim', 'support', 'foliage', 'prop']).optional().describe('Element category (default "structure").'),
        position: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Local position [x, y, z].'),
        rotation: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Local Euler rotation [rx, ry, rz].'),
        scale: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Local scale [sx, sy, sz].'),
        materialSlot: z
          .enum(['wall', 'roof', 'trim', 'stone', 'wood', 'glass', 'crystal', 'gold', 'foliage', 'grass', 'accent'])
          .optional()
          .describe('Primary material slot.'),
        colorOverride: z.string().optional().describe('Optional hex color override.'),
        contour2D: z
          .array(z.tuple([z.number(), z.number()]))
          .min(3)
          .optional()
          .describe('2D XZ polygon contour [[x, z], ...] extruded into a 3D beveled/tapered/sloped polygon_mesh (concave contours supported).'),
        height: z.number().positive().optional().describe('Extrusion height for contour2D (default 1.0).'),
        taperTop: z.number().min(0.05).max(2.5).optional().describe('Top face scale factor for contour2D (default 1.0).'),
        slopeTopX: z.number().min(-1).max(1).optional().describe('Top face X slope for contour2D (default 0).'),
        slopeTopZ: z.number().min(-1).max(1).optional().describe('Top face Z slope for contour2D (default 0).'),
        vertices: z.array(z.tuple([z.number(), z.number(), z.number()])).min(3).optional().describe('Explicit 3D vertex array [[x, y, z], ...].'),
        faces: z.array(z.array(z.number().int().min(0)).min(3)).min(1).optional().describe('Explicit face vertex-index polygons (triangles, quads, concave N-gons).'),
        faceSlots: z
          .array(z.enum(['wall', 'roof', 'trim', 'stone', 'wood', 'glass', 'crystal', 'gold', 'foliage', 'grass', 'accent']))
          .optional()
          .describe('Optional per-face material slot assignments (length matches faces).'),
        uvs: z.array(z.tuple([z.number(), z.number()])).optional().describe('Optional per-vertex explicit [u, v] coordinates (1:1 with vertices) for seamless curved-roof UV mapping.'),
        edgeBevel: z.number().min(0).max(0.2).optional().describe('Inset edge bevel amount (0..0.2).'),
        creaseAngle: z.number().min(0).max(180).optional().describe('Normal crease split threshold in degrees (0=flat, 35=crisp bevels, 65=smooth).'),
        uvMode: z.enum(['box', 'planar', 'explicit']).optional().describe('UV projection mode ("box", "planar", or "explicit" when uvs are supplied).'),
        extrudeTop: z
          .object({
            height: z.number().positive(),
            scale: z.number().min(0.05).max(2.5).optional(),
          })
          .optional()
          .describe('Extrude the topmost face of an existing polygon_mesh upward by height (with optional top scale).'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.build_polygon_mesh(args as never));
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
        returnImage: z
          .boolean()
          .optional()
          .describe('When true, also attach the captured PNG as an MCP image content block alongside the JSON result.'),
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

  // 18. run_sculta_build (Zero-Python Sculta CAD -> Node GLB Pipeline -> sxz modules + LODs + QA)
  server.registerTool(
    'run_sculta_build',
    {
      description:
        'Compile a watertight Sculta CAD source file (sculta/<slug>.sculta) via tools/sculta/sculta.exe and run the pure-Node glb-pipeline to split pivot-centered Outliner modules into buildings/<slug>/assets/, batch draw calls, generate QEM LOD1/LOD2, and return manifest + 3D watertight/contact QA.',
      inputSchema: {
        slug: z.string().min(1).describe('Target building slug.'),
        scultaPath: z
          .string()
          .optional()
          .describe('Path to .sculta source file (defaults to sculta/<slug>.sculta).'),
        modulesPath: z
          .string()
          .optional()
          .describe('Path to module split spec JSON (defaults to sculta/<slug>-modules.json if present, else --auto-spec).'),
        autoSpec: z
          .boolean()
          .optional()
          .describe('Force automatic top-level group module splitting (--auto-spec).'),
        emitBlueprint: z
          .boolean()
          .optional()
          .describe('Emit a starter buildings/<slug>/blueprint.json referencing the generated GLB modules and LODs.'),
        creaseAngle: z
          .number()
          .min(0)
          .max(180)
          .optional()
          .describe('Crease angle threshold in degrees for normal reconstruction (default 45).'),
        renderQuad: z
          .boolean()
          .optional()
          .describe('Also render a 1024px 4-view Sculta quad preview PNG to exports/<slug>_quad.png.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.run_sculta_build(args));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 19. analyze_reference (Zero-Python Stage-0 turnaround cropper + metrology + sculta_spec + Lab palette)
  server.registerTool(
    'analyze_reference',
    {
      description:
        'Run Stage-0 zero-Python reference metrology (automatically cropping turnaround sheets when mode="turnaround" or layout/grid/labels are provided) to generate buildings/<slug>/reference-views/analysis.json (with sculta_spec & Lab K-Means++ palette_zones) and analysis_sheet.png.',
      inputSchema: {
        slug: z.string().min(1).describe('Target building slug.'),
        inputPath: z
          .string()
          .optional()
          .describe('Path to reference image or cropped views directory (defaults to buildings/<slug>/reference.* or reference-views/).'),
        mode: z
          .enum(['auto', 'turnaround', 'single'])
          .optional()
          .describe('Analysis mode: "auto" (default), "turnaround" (multi-view sheet or directory), or "single" (single hero/iso image).'),
        layout: z
          .string()
          .optional()
          .describe('Per-row variable turnaround layout string for crop-reference-sheet (e.g. "front,right,rear;left,iso").'),
        grid: z
          .string()
          .optional()
          .describe('Uniform turnaround grid dimensions (e.g. "3x2").'),
        labels: z
          .string()
          .optional()
          .describe('Comma-separated view labels for uniform grid (e.g. "front,rear,left,right,top,details").'),
        footprint: z
          .number()
          .positive()
          .optional()
          .describe('Reference building footprint width in sxz world units (default 5.0).'),
        depth: z
          .number()
          .positive()
          .optional()
          .describe('Optional explicit building depth in sxz world units.'),
        datum: z
          .enum(['auto', 'ground', 'floating'])
          .optional()
          .describe('Elevation baseline datum detection mode (default "auto").'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.analyze_reference(args));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 20. compare_views (Zero-Python Stage-4 Silhouette IoU + Edge Alignment + Lab Delta-E + optional MCP image)
  server.registerTool(
    'compare_views',
    {
      description:
        'Run Stage-4 zero-Python quantitative visual comparison (Silhouette IoU, Internal Edge Alignment, per-zone CIE Lab Delta-E, actionable_hints) between reference image(s) and 3D render(s), producing a side-by-side diff contact sheet PNG and optionally returning the PNG directly as an MCP image content block.',
      inputSchema: {
        slug: z.string().min(1).describe('Target building slug.'),
        mode: z
          .enum(['turnaround', 'single_ref'])
          .optional()
          .describe('Comparison mode: "turnaround" (multi-view dirs) or "single_ref" (single image pair).'),
        refPath: z
          .string()
          .optional()
          .describe('Reference views directory (turnaround) or reference image path (single_ref).'),
        renderDir: z
          .string()
          .optional()
          .describe('Directory containing rendered turnaround views (turnaround mode, defaults to exports/).'),
        renderPrefix: z
          .string()
          .optional()
          .describe('Filename prefix of rendered views inside renderDir (e.g. "<slug>").'),
        renderPath: z
          .string()
          .optional()
          .describe('Single rendered PNG path (single_ref mode).'),
        views: z
          .array(z.string())
          .optional()
          .describe('Subset of views to compare in turnaround mode (default: front, rear, left, right, top).'),
        stripShadow: z
          .boolean()
          .optional()
          .describe('Strip soft ground shadow when extracting silhouettes (default false).'),
        outPng: z
          .string()
          .optional()
          .describe('Output comparison contact-sheet PNG path (defaults to exports/<slug>_compare.png).'),
        returnImage: z
          .boolean()
          .optional()
          .describe('When true, also attach the comparison PNG as an MCP image content block alongside the JSON metrics.'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.compare_views(args));
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 21. generate_pbr_textures (Zero-Python Height-First Hand-Painted PBR Albedo/Normal/ORM generator)
  server.registerTool(
    'generate_pbr_textures',
    {
      description:
        'Generate seamless hand-painted PBR texture triplets (Albedo + OpenGL Normal + ORM) into buildings/<slug>/textures/ using pure Node.js, optionally tinting/re-keying albedo ramps from reference-views/analysis.json or a custom palette JSON.',
      inputSchema: {
        slug: z.string().min(1).describe('Target building slug.'),
        preset: z
          .enum(['medieval', 'cliffside', 'goldshire', 'arcane', 'all', 'medieval_tavern', 'violet_citadel'])
          .optional()
          .describe('Material texture pack preset (default "medieval").'),
        size: z
          .union([z.literal(64), z.literal(128), z.literal(256), z.literal(512)])
          .optional()
          .describe('Square texture resolution in pixels (default 512).'),
        seed: z
          .number()
          .int()
          .optional()
          .describe('Deterministic PRNG seed (default 42).'),
        paletteFromAnalysis: z
          .boolean()
          .optional()
          .describe('When true and buildings/<slug>/reference-views/analysis.json exists, re-key generated albedos toward the reference material palette.'),
        paletteJsonPath: z
          .string()
          .optional()
          .describe('Optional explicit path to a palette JSON file (overrides paletteFromAnalysis).'),
      },
    },
    async (args) => {
      try {
        return formatToolResult(await handlers.generate_pbr_textures(args));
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
