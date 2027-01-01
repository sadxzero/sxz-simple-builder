import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BuildingBlueprintSchema,
  CustomTextureConfigSchema,
  LightingConfigSchema,
  StudioStateSchema,
} from '../src/types/blueprint';
import {
  DEAD_PARAMETER_IDS,
  filterAvailableParameters,
  isParameterAvailable,
} from '../src/ui/paramSearch';
import { BuildingStorage } from '../server/storage';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

const BANNED_R1_TERMS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Arcane', regex: /\barcane\b/i },
  { label: 'Warcraft', regex: /warcraft/i },
  { label: 'WoW', regex: /\bWoW\b/ },
  { label: 'Wicked', regex: /\bwicked\b/i },
  { label: 'Solace', regex: /\bsolace\b/i },
  { label: 'Dalaran', regex: /dalaran/i },
  { label: 'Goldshire', regex: /goldshire/i },
  { label: 'Elwynn', regex: /elwynn/i },
  { label: 'Icecrown', regex: /icecrown/i },
  { label: 'Northrend', regex: /northrend/i },
  { label: 'Saronite', regex: /saronite/i },
  { label: 'Златоземье', regex: /златозем/i },
  { label: 'Даларан', regex: /даларан/i },
  { label: 'Ледяная Корона', regex: /ледян(?:ая|ой)\s+корон/i },
  { label: 'Ледяного Трона', regex: /ледян(?:ого|ой)\s+трон/i },
  { label: 'Нордскол', regex: /нордскол/i },
  { label: 'Саронит', regex: /саронит/i },
  { label: 'Арканный', regex: /арканн/i },
  { label: 'Элвинн', regex: /элвинн/i },
  { label: 'Ghibli', regex: /ghibli/i },
  { label: 'Miyazaki', regex: /miyazaki/i },
  { label: 'Zelda', regex: /\bzelda\b/i },
  { label: 'Tiny Glade', regex: /tiny\s*glade/i },
  { label: 'Kernelbay', regex: /kernelbay/i },
  { label: 'Dragon Spot', regex: /dragon\s*spot/i },
  { label: 'South of Midnight', regex: /south\s+of\s+midnight/i },
  { label: 'Wild Robot', regex: /wild\s+robot/i },
];

function findBannedHits(text: string): string[] {
  const hits: string[] = [];
  for (const term of BANNED_R1_TERMS) {
    if (term.regex.test(text)) {
      hits.push(term.label);
    }
  }
  return hits;
}

function listFiles(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

describe('R1 — Neutral Naming Audit & Internal Slug Preservation', () => {
  it('has zero copyrighted franchise/game/location names across src/ui/** and docs', () => {
    const uiFiles = listFiles(path.join(REPO_ROOT, 'src/ui'), ['.ts', '.tsx']);
    const docFiles = [
      path.join(REPO_ROOT, 'README.md'),
      path.join(REPO_ROOT, 'docs/BUILDING_AUTHORING_GUIDE.md'),
    ];

    const violations: Array<{ file: string; hits: string[] }> = [];
    for (const filePath of [...uiFiles, ...docFiles]) {
      const content = fs.readFileSync(filePath, 'utf8');
      const hits = findBannedHits(content);
      if (hits.length > 0) {
        violations.push({
          file: path.relative(REPO_ROOT, filePath),
          hits,
        });
      }
    }
    expect(violations).toEqual([]);
  });

  it('has zero copyrighted franchise/game/location names in buildings/*/blueprint.json user-facing fields', () => {
    const buildingsDir = path.join(REPO_ROOT, 'buildings');
    const slugs = fs
      .readdirSync(buildingsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    expect(slugs.length).toBeGreaterThanOrEqual(9);

    const violations: Array<{ slug: string; field: string; value: string; hits: string[] }> = [];
    for (const slug of slugs) {
      const raw = JSON.parse(
        fs.readFileSync(path.join(buildingsDir, slug, 'blueprint.json'), 'utf8'),
      ) as {
        name?: string;
        description?: string;
        defaultMaterialLabels?: Record<string, string>;
        elements?: Array<{ id?: string; name?: string }>;
      };

      const fields: Array<[string, string]> = [];
      if (raw.name) fields.push(['name', raw.name]);
      if (raw.description) fields.push(['description', raw.description]);
      if (raw.defaultMaterialLabels) {
        for (const [k, v] of Object.entries(raw.defaultMaterialLabels)) {
          fields.push([`defaultMaterialLabels.${k}`, v]);
        }
      }
      for (const el of raw.elements ?? []) {
        if (el.name) fields.push([`elements[${el.id ?? '?'}].name`, el.name]);
      }

      for (const [field, value] of fields) {
        const hits = findBannedHits(value);
        if (hits.length > 0) {
          violations.push({ slug, field, value, hits });
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('preserves all internal building slugs and loads every showcase blueprint cleanly', async () => {
    const storage = new BuildingStorage(REPO_ROOT);
    const expectedSlugs = [
      'cliffside-citadel',
      'crystal-citadel',
      'dalaran-sanctum',
      'goldshire-inn-poly',
      'goldshire-inn-sculta',
      'icecrown-citadel',
      'neuschwanstein',
      'orc-stronghold',
      'timber-belfry',
    ];
    for (const slug of expectedSlugs) {
      const loaded = await storage.getBuilding(slug);
      expect(loaded.blueprint.slug).toBe(slug);
      expect(loaded.blueprint.elements.length).toBeGreaterThan(0);
    }
  });
});

describe('R2 — Non-Functional Slider Cleanup & Gating', () => {
  it('removes dead bumpScale from TexturePBRPanel.tsx and hides unsupported elementDeform / arch_detail controls', () => {
    const texPanelSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/ui/TexturePBRPanel.tsx'),
      'utf8',
    );
    expect(texPanelSrc).not.toContain('Рельеф Bump');
    expect(texPanelSrc).not.toContain('texture.bumpScale');
    expect(texPanelSrc).not.toContain('patchTextureParam({ bumpScale');

    const elTabSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/ui/ElementsTab.tsx'),
      'utf8',
    );
    expect(elTabSrc).toMatch(
      /selectedElement\.type\s*!==\s*'glb_mesh'[\s\S]*selectedElement\.type\s*!==\s*'foliage_scatter'[\s\S]*selectedElement\.type\s*!==\s*'ivy_scatter'[\s\S]*Форма элемента \(изгиб\)/,
    );
    expect(elTabSrc).toMatch(
      /variant\s*!==\s*'corbel'\s*&&\s*variant\s*!==\s*'wall_lantern'[\s\S]*key:\s*'count'/,
    );
    expect(elTabSrc).toMatch(
      /variant\s*===\s*'quoin_column'\s*\|\|\s*variant\s*===\s*'ivy_vine'[\s\S]*key:\s*'seed'/,
    );
  });

  it('gates colorLayer.roughness when textured and gates painterlyBands/painterlyShadowColor on painterlyLighting > 0.005', () => {
    const matTabSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/ui/MaterialsTab.tsx'),
      'utf8',
    );
    expect(matTabSrc).toContain('Шероховатость настраивается в разделе «Текстура поверхности»');

    const lightTabSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/ui/LightingTab.tsx'),
      'utf8',
    );
    expect(lightTabSrc).toMatch(
      /\(lighting\.painterlyLighting\s*\?\?\s*0\)\s*>\s*0\.005[\s\S]*lighting\.painterlyBands[\s\S]*lighting\.painterlyShadowColor/,
    );

    const searchBarSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/ui/ParamSearchBar.tsx'),
      'utf8',
    );
    expect(searchBarSrc).toContain('hasPbrTexture');
    expect(searchBarSrc).toContain('painterlyLighting');

    // Runtime paramSearch gating contracts
    expect(DEAD_PARAMETER_IDS.has('texture.bumpScale')).toBe(true);
    expect(DEAD_PARAMETER_IDS.has('texture.handPaintBlend')).toBe(true);
    expect(DEAD_PARAMETER_IDS.has('lighting.foliageTranslucency')).toBe(true);

    expect(isParameterAvailable('colorLayer.roughness', { hasPbrTexture: true })).toBe(false);
    expect(isParameterAvailable('colorLayer.roughness', { hasPbrTexture: false })).toBe(true);

    expect(isParameterAvailable('lighting.painterlyBands', { painterlyLighting: 0 })).toBe(false);
    expect(isParameterAvailable('lighting.painterlyShadowColor', { painterlyLighting: 0 })).toBe(
      false,
    );
    expect(isParameterAvailable('lighting.painterlyBands', { painterlyLighting: 0.5 })).toBe(true);

    for (const elType of ['glb_mesh', 'foliage_scatter', 'ivy_scatter']) {
      expect(isParameterAvailable('elementDeform.taper', { elementType: elType })).toBe(false);
    }
    expect(isParameterAvailable('elementDeform.taper', { elementType: 'round_tower' })).toBe(true);

    expect(isParameterAvailable('archDetail.count', { archDetailVariant: 'corbel' })).toBe(false);
    expect(isParameterAvailable('archDetail.count', { archDetailVariant: 'wall_lantern' })).toBe(
      false,
    );
    expect(isParameterAvailable('archDetail.count', { archDetailVariant: 'quoin_column' })).toBe(
      true,
    );
    expect(isParameterAvailable('archDetail.seed', { archDetailVariant: 'shutter' })).toBe(false);
    expect(isParameterAvailable('archDetail.seed', { archDetailVariant: 'ivy_vine' })).toBe(true);

    const filtered = filterAvailableParameters(
      [
        { id: 'texture.bumpScale', label: 'Bump' },
        { id: 'colorLayer.roughness', label: 'Roughness' },
        { id: 'lighting.painterlyBands', label: 'Bands' },
        { id: 'lighting.sunIntensity', label: 'Sun' },
      ],
      { hasPbrTexture: true, painterlyLighting: 0 },
    );
    expect(filtered.map((x) => x.id)).toEqual(['lighting.sunIntensity']);
  });

  it('preserves backward-compatible parsing for legacy JSON containing bumpScale, foliageTranslucency, and handPaintBlend', () => {
    const tex = CustomTextureConfigSchema.parse({
      url: '/api/buildings/neuschwanstein/textures/wall.png',
      bumpScale: 0.08,
      handPaintBlend: 0.5,
    });
    expect(tex.bumpScale).toBe(0.08);
    expect(tex.handPaintBlend).toBe(0.5);

    const lighting = LightingConfigSchema.parse({
      foliageTranslucency: 0.65,
    });
    expect(lighting.foliageTranslucency).toBe(0.65);

    const bp = BuildingBlueprintSchema.parse({
      slug: 'legacy-compat',
      name: 'Legacy Compat',
      footprint: { width: 4, depth: 4 },
      defaultLighting: { foliageTranslucency: 0.4 },
      elements: [{ id: 'e1', name: 'Wall', type: 'facade_wall' }],
    });
    const st = StudioStateSchema.parse({
      lighting: { foliageTranslucency: 0.55 },
      materialOverrides: {
        wall: {
          pbrLayer: {
            enabled: true,
            texture: {
              url: '/api/buildings/legacy-compat/textures/stone.png',
              bumpScale: 0.12,
              handPaintBlend: 0.3,
            },
          },
        },
      },
    });
    expect(bp.defaultLighting?.foliageTranslucency).toBe(0.4);
    expect(st.lighting.foliageTranslucency).toBe(0.55);
    expect(st.materialOverrides.wall?.pbrLayer?.texture?.bumpScale).toBe(0.12);
  });
});

describe('R3 — UI & Typography Compliance Static Invariants', () => {
  it('enforces prefers-reduced-motion, 2 font families, zero transition-all, zero sub-13px classes, zero em-dashes, and restricted monospace', () => {
    const cssSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/index.css'), 'utf8');
    expect(cssSrc).toContain('@media (prefers-reduced-motion: reduce)');
    expect(cssSrc).toContain('--font-sans:');
    expect(cssSrc).toContain('--font-mono:');
    expect(cssSrc).not.toMatch(/transition:\s*all\b/);
    expect(cssSrc).not.toContain('transition-all');

    const uiFiles = listFiles(path.join(REPO_ROOT, 'src/ui'), ['.tsx']);
    expect(uiFiles.length).toBeGreaterThan(10);

    for (const filePath of uiFiles) {
      const rel = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/');
      const src = fs.readFileSync(filePath, 'utf8');

      expect(src, `${rel} must not use transition-all`).not.toContain('transition-all');
      expect(src, `${rel} must not use sub-13px text classes`).not.toMatch(
        /\btext-\[(?:10|10\.5|11|12)px\]|\btext-xs\b/,
      );
      expect(src, `${rel} must not contain em-dash —`).not.toContain('—');

      if (rel !== 'src/ui/BlueprintMcpTab.tsx') {
        expect(src, `${rel} must not use font-mono`).not.toMatch(/\bfont-mono(?:-code)?\b/);
      }
    }
  });
});
