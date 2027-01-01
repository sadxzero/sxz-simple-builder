export interface SubsequenceMatchResult {
  matched: boolean;
  score: number;
  indices: number[];
}

export interface SearchableParameter {
  id?: string;
  label: string;
  aliases?: string[];
  /**
   * Optional runtime availability gate. When `false`, the parameter is
   * overridden or inactive under the current state and suppressed by `searchParameters`.
   */
  available?: boolean;
  /** Optional explanation shown when callers inspect suppressed parameters. */
  unavailableReason?: string;
}

export interface ParameterGateContext {
  /** True when Layer 2 Auto-PBR texture (`pbrLayer.enabled && pbrLayer.texture?.url`) is active on the current scope. */
  hasPbrTexture?: boolean;
  /** Current `lighting.painterlyLighting` strength (0..1). */
  painterlyLighting?: number;
  /** Current selected element generator type. */
  elementType?: string;
  /** Current selected `arch_detail` variant. */
  archDetailVariant?: string;
}

export interface ParameterAvailability {
  available: boolean;
  reason?: string;
}

/** Legacy / overridden parameter IDs that must never appear in active search results. */
export const DEAD_PARAMETER_IDS: ReadonlySet<string> = new Set([
  'texture.bumpScale',
  'texture.handPaintBlend',
  'lighting.foliageTranslucency',
]);

const NON_DEFORMABLE_ELEMENT_TYPES: ReadonlySet<string> = new Set([
  'glb_mesh',
  'foliage_scatter',
  'ivy_scatter',
  'energy_vfx',
  'water_surface',
  'light_glow',
  'particle_vfx',
]);

/**
 * Evaluates whether a parameter ID is active and meaningful for the given runtime context.
 * Used to suppress dead, overridden, or inactive parameters from search results.
 */
export function getParameterAvailability(
  id: string,
  ctx?: ParameterGateContext,
): ParameterAvailability {
  if (DEAD_PARAMETER_IDS.has(id)) {
    return { available: false, reason: 'Устаревший или неактивный параметр' };
  }
  if (id === 'colorLayer.roughness' && ctx?.hasPbrTexture) {
    return {
      available: false,
      reason: 'При активной текстуре шероховатость задаётся в слое «Текстура поверхности»',
    };
  }
  if (
    (id === 'lighting.painterlyBands' || id === 'lighting.painterlyShadowColor') &&
    ctx?.painterlyLighting !== undefined &&
    ctx.painterlyLighting <= 0.005
  ) {
    return {
      available: false,
      reason: 'Доступно при силе живописного света больше 0',
    };
  }
  if (
    id.startsWith('elementDeform.') &&
    ctx?.elementType !== undefined &&
    NON_DEFORMABLE_ELEMENT_TYPES.has(ctx.elementType)
  ) {
    return {
      available: false,
      reason: 'Деформация формы не поддерживается для выбранного типа элемента',
    };
  }
  if (
    id === 'archDetail.count' &&
    (ctx?.archDetailVariant === 'corbel' || ctx?.archDetailVariant === 'wall_lantern')
  ) {
    return {
      available: false,
      reason: 'Количество не используется для выбранного варианта детали',
    };
  }
  if (
    id === 'archDetail.seed' &&
    ctx?.archDetailVariant !== undefined &&
    ctx.archDetailVariant !== 'quoin_column' &&
    ctx.archDetailVariant !== 'ivy_vine'
  ) {
    return {
      available: false,
      reason: 'Вариант генерации не используется для выбранной детали',
    };
  }
  return { available: true };
}

export function isParameterAvailable(id: string, ctx?: ParameterGateContext): boolean {
  return getParameterAvailability(id, ctx).available;
}

export function filterAvailableParameters<T extends SearchableParameter>(
  items: readonly T[],
  ctx?: ParameterGateContext,
): T[] {
  return items.filter((item) => {
    if (item.available === false) return false;
    if (item.id && !isParameterAvailable(item.id, ctx)) return false;
    return true;
  });
}

export interface ParameterSearchMatch<T extends SearchableParameter> {
  item: T;
  score: number;
  /** Matched character indices inside `item.label` (empty when matched only via alias). */
  indices: number[];
}

function normalizeChar(ch: string): string {
  const lower = ch.toLowerCase();
  return lower === 'ё' ? 'е' : lower;
}

function normalizeQuery(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) return '';
  let out = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (/\s/.test(ch)) continue;
    out += normalizeChar(ch);
  }
  return out;
}

function isWordBoundary(text: string, idx: number): boolean {
  if (idx === 0) return true;
  const prev = text[idx - 1];
  return /[\s(\-_/·.,:;]/.test(prev);
}

/**
 * Matches every non-space character of `query` inside `text` in exact order
 * (case-insensitive, with Russian `ё`/`е` equivalence).
 *
 * Scoring tiers (higher is better):
 * 1. Exact prefix match
 * 2. Contiguous substring at a word boundary
 * 3. Contiguous substring anywhere
 * 4. Ordered non-contiguous subsequence (rewards word boundaries, consecutive runs, tightest span)
 */
export function subsequenceMatch(query: string, text: string): SubsequenceMatchResult {
  const normQ = normalizeQuery(query);
  if (!normQ) {
    return { matched: false, score: 0, indices: [] };
  }

  const qLen = normQ.length;
  const tLen = text.length;
  if (qLen > tLen) {
    return { matched: false, score: 0, indices: [] };
  }

  const normTChars: string[] = new Array(tLen);
  for (let i = 0; i < tLen; i++) {
    normTChars[i] = normalizeChar(text[i]);
  }
  const normT = normTChars.join('');

  // Fast path: check exact contiguous substring occurrences and pick best boundary placement
  let bestSubIdx = -1;
  let bestSubScore = -Infinity;
  let searchFrom = 0;
  while (searchFrom <= tLen - qLen) {
    const found = normT.indexOf(normQ, searchFrom);
    if (found === -1) break;
    let tierScore: number;
    if (found === 0) {
      tierScore = 10000 - tLen;
    } else if (isWordBoundary(text, found)) {
      tierScore = 8000 - found * 10 - tLen;
    } else {
      tierScore = 6000 - found * 10 - tLen;
    }
    if (tierScore > bestSubScore) {
      bestSubScore = tierScore;
      bestSubIdx = found;
    }
    searchFrom = found + 1;
  }

  if (bestSubIdx !== -1) {
    const indices: number[] = new Array(qLen);
    for (let k = 0; k < qLen; k++) {
      indices[k] = bestSubIdx + k;
    }
    return { matched: true, score: bestSubScore, indices };
  }

  // General ordered subsequence check + optimal index selection
  // First quick feasibility check
  let qi = 0;
  for (let ti = 0; ti < tLen && qi < qLen; ti++) {
    if (normTChars[ti] === normQ[qi]) qi++;
  }
  if (qi < qLen) {
    return { matched: false, score: 0, indices: [] };
  }

  // Exact DP over candidate positions for tight, natural highlights (bounded for long inputs)
  if (qLen <= 48 && tLen <= 160) {
    // dp[qi][ti] = best score matching normQ[0..qi] ending at normTChars[ti]
    const NEG_INF = -1e9;
    const dp: Float64Array[] = Array.from({ length: qLen }, () =>
      new Float64Array(tLen).fill(NEG_INF),
    );
    const parent: Int16Array[] = Array.from({ length: qLen }, () =>
      new Int16Array(tLen).fill(-1),
    );

    for (let ti = 0; ti < tLen; ti++) {
      if (normTChars[ti] === normQ[0]) {
        const boundaryBonus = ti === 0 ? 420 : isWordBoundary(text, ti) ? 260 : 0;
        dp[0][ti] = 2000 + boundaryBonus - ti * 6;
      }
    }

    for (let k = 1; k < qLen; k++) {
      const ch = normQ[k];
      for (let ti = k; ti < tLen; ti++) {
        if (normTChars[ti] !== ch) continue;
        const boundaryBonus = isWordBoundary(text, ti) ? 220 : 0;
        let bestPrevScore = NEG_INF;
        let bestPrevIdx = -1;
        for (let prevTi = k - 1; prevTi < ti; prevTi++) {
          const prevVal = dp[k - 1][prevTi];
          if (prevVal <= NEG_INF / 2) continue;
          const gap = ti - prevTi - 1;
          const stepScore =
            prevVal + (gap === 0 ? 180 : -gap * 18) + boundaryBonus;
          if (stepScore > bestPrevScore) {
            bestPrevScore = stepScore;
            bestPrevIdx = prevTi;
          }
        }
        if (bestPrevIdx !== -1) {
          dp[k][ti] = bestPrevScore;
          parent[k][ti] = bestPrevIdx;
        }
      }
    }

    let bestEnd = -1;
    let bestScore = NEG_INF;
    for (let ti = qLen - 1; ti < tLen; ti++) {
      const val = dp[qLen - 1][ti];
      if (val > bestScore) {
        bestScore = val;
        bestEnd = ti;
      }
    }

    if (bestEnd !== -1) {
      const indices: number[] = new Array(qLen);
      let cur = bestEnd;
      for (let k = qLen - 1; k >= 0; k--) {
        indices[k] = cur;
        cur = parent[k][cur];
      }
      const span = indices[qLen - 1] - indices[0] + 1;
      const finalScore = Math.max(1, Math.round(bestScore - span * 8 - tLen));
      return { matched: true, score: finalScore, indices };
    }
  }

  // Fallback greedy for unusually long strings
  const indices: number[] = [];
  let qPos = 0;
  for (let ti = 0; ti < tLen && qPos < qLen; ti++) {
    if (normTChars[ti] === normQ[qPos]) {
      indices.push(ti);
      qPos++;
    }
  }
  const span = indices[indices.length - 1] - indices[0] + 1;
  return {
    matched: true,
    score: Math.max(1, 1000 - span * 10 - tLen),
    indices,
  };
}

/**
 * Filters and ranks parameters by best ordered-subsequence match across `label` and optional `aliases`.
 * Automatically suppresses parameters marked `available: false` or gated out by `ctx` / `DEAD_PARAMETER_IDS`.
 */
export function searchParameters<T extends SearchableParameter>(
  query: string,
  items: readonly T[],
  ctx?: ParameterGateContext,
): ParameterSearchMatch<T>[] {
  if (!normalizeQuery(query)) return [];

  const matches: Array<ParameterSearchMatch<T> & { originalIndex: number }> = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.available === false) continue;
    if (item.id && !isParameterAvailable(item.id, ctx)) continue;

    const labelRes = subsequenceMatch(query, item.label);
    let bestScore = labelRes.matched ? labelRes.score : -1;
    let bestIndices = labelRes.matched ? labelRes.indices : [];

    if (item.aliases && item.aliases.length > 0) {
      for (const alias of item.aliases) {
        const aliasRes = subsequenceMatch(query, alias);
        if (aliasRes.matched) {
          // Direct label hits always outrank alias-only hits of the same quality
          const weighted = Math.max(1, Math.round(aliasRes.score * 0.72));
          if (weighted > bestScore) {
            bestScore = weighted;
            if (!labelRes.matched) {
              bestIndices = [];
            }
          }
        }
      }
    }

    if (bestScore > 0) {
      matches.push({
        item,
        score: bestScore,
        indices: bestIndices,
        originalIndex: i,
      });
    }
  }

  matches.sort((a, b) => b.score - a.score || a.originalIndex - b.originalIndex);

  return matches.map(({ item, score, indices }) => ({ item, score, indices }));
}
