import {
  MATERIAL_SLOT_NAMES,
  applyCustomTextureParamPatch,
  migrateLegacyMaterialOverride,
  type CustomMaterialOverride,
  type MaterialSlotName,
} from '../../types/blueprint';
import {
  collectAllGroupMemberIds,
  getGroupAncestorChain,
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
  resolveEffectiveGroups,
} from '../../engine/groupTransform';
import type { StoreSliceContext, StudioStoreState } from '../types';
import {
  cleanElementGroup,
  cleanMaterialOverride,
  cleanOverrideObject,
  cloneState,
  inferElementMaterialSlots,
} from '../storeHelpers';

export type MaterialsSliceActions = Pick<
  StudioStoreState,
  | 'setUsedMaterials'
  | 'setHoveredMaterialSlot'
  | 'setPBRPreviews'
  | 'requestPBRPreviews'
  | 'setMaterialLabel'
  | 'setMaterialOverride'
  | 'resetMaterialProperty'
  | 'setElementMaterialSlot'
  | 'setGroupMaterialSlot'
  | 'setElementMaterialOverride'
  | 'setElementsMaterialOverride'
  | 'patchElementsMaterialOverride'
  | 'patchElementsTextureParams'
  | 'resetElementsMaterialLayerField'
  | 'resetElementsMaterialProperty'
  | 'resetElementMaterialProperty'
  | 'patchAllMaterialsOverride'
  | 'patchAllMaterialsTextureParams'
  | 'resetAllMaterialsLayerField'
  | 'resetAllMaterialsOverride'
>;

export function createMaterialsSlice(ctx: StoreSliceContext): MaterialsSliceActions {
  const { set, get, commitStudioState, findBaseElement } = ctx;

  return {
    setUsedMaterials: (slots, counts) =>
      set({ usedMaterialSlots: slots, materialSlotCounts: counts }),

    setHoveredMaterialSlot: (slot) => {
      if (get().hoveredMaterialSlot === slot) return;
      set({ hoveredMaterialSlot: slot });
    },

    setPBRPreviews: (targetKey, previews, textureUrl) =>
      set((s) => ({
        pbrPreviews: { ...s.pbrPreviews, [targetKey]: previews },
        ...(textureUrl
          ? {
              pbrPreviewTextureUrls: {
                ...s.pbrPreviewTextureUrls,
                [targetKey]: textureUrl,
              },
            }
          : {}),
      })),

    requestPBRPreviews: (targetKey, textureUrl) => {
      const prevUrl = get().pbrPreviewTextureUrls[targetKey];
      if (prevUrl !== textureUrl) {
        set((s) => {
          const nextPreviews = { ...s.pbrPreviews };
          delete nextPreviews[targetKey];
          return {
            pbrPreviews: nextPreviews,
            pbrPreviewTextureUrls: {
              ...s.pbrPreviewTextureUrls,
              [targetKey]: textureUrl,
            },
          };
        });
      }
      const ctrl = get().sceneController;
      if (ctrl?.requestPBRPreviews) {
        void ctrl.requestPBRPreviews(targetKey, textureUrl);
      }
    },

    setMaterialLabel: (slot, label, opts) => {
      const trimmed = label ? label.trim() : '';
      const currentLabel = get().studioState?.materialLabels?.[slot] ?? '';
      if (trimmed === currentLabel) return;
      commitStudioState(
        (current) => {
          const nextLabels = { ...(current.materialLabels ?? {}) };
          if (trimmed) {
            nextLabels[slot] = trimmed;
          } else {
            delete nextLabels[slot];
          }
          return { ...current, materialLabels: nextLabels };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    setMaterialOverride: (slot, override, opts) => {
      const bp = get().blueprint;
      commitStudioState(
        (current) => {
          const prevSlotOv = current.materialOverrides[slot];
          const cleaned = cleanMaterialOverride(override);
          const nextMaterials = { ...current.materialOverrides };
          if (cleaned) {
            nextMaterials[slot] = cleaned;
          } else {
            delete nextMaterials[slot];
          }

          // Compute which layer fields changed on this shared slot so stale group/element
          // overrides on members of this slot don't silently mask shared-slot edits!
          const prevNorm = prevSlotOv ? migrateLegacyMaterialOverride(prevSlotOv) : undefined;
          const nextNorm = cleaned ? migrateLegacyMaterialOverride(cleaned) : undefined;
          const changedByLayer: Record<
            'colorLayer' | 'pbrLayer' | 'stylizedLayer',
            Set<string>
          > = {
            colorLayer: new Set<string>(),
            pbrLayer: new Set<string>(),
            stylizedLayer: new Set<string>(),
          };
          const layerKeys = ['colorLayer', 'pbrLayer', 'stylizedLayer'] as const;
          for (const lk of layerKeys) {
            const pL = (prevNorm?.[lk] ?? {}) as Record<string, unknown>;
            const nL = (nextNorm?.[lk] ?? {}) as Record<string, unknown>;
            const allKeys = new Set([...Object.keys(pL), ...Object.keys(nL)]);
            for (const k of allKeys) {
              if (JSON.stringify(pL[k]) !== JSON.stringify(nL[k])) {
                changedByLayer[lk].add(k);
              }
            }
          }
          const hasAnyLayerDiff =
            cleaned === null ||
            changedByLayer.colorLayer.size > 0 ||
            changedByLayer.pbrLayer.size > 0 ||
            changedByLayer.stylizedLayer.size > 0;

          if (!hasAnyLayerDiff || !bp) {
            return { ...current, materialOverrides: nextMaterials };
          }

          const stripConflictingFields = (
            rawMat: CustomMaterialOverride | undefined,
          ): CustomMaterialOverride | undefined => {
            if (!rawMat) return undefined;
            if (cleaned === null) return undefined;
            const mig = migrateLegacyMaterialOverride(rawMat);
            const out: CustomMaterialOverride = cloneState(mig);
            let touched = false;
            for (const lk of layerKeys) {
              const keys = changedByLayer[lk];
              if (keys.size === 0) continue;
              const layerObj = out[lk] as Record<string, unknown> | undefined;
              if (!layerObj) continue;
              const nextLayer = { ...layerObj };
              for (const k of keys) {
                if (k in nextLayer) {
                  delete nextLayer[k];
                  touched = true;
                }
              }
              if (Object.keys(nextLayer).length > 0) {
                (out as Record<string, unknown>)[lk] = nextLayer;
              } else {
                delete (out as Record<string, unknown>)[lk];
              }
            }
            if (!touched) return rawMat;
            return cleanMaterialOverride(out) ?? undefined;
          };

          const allBase = [...bp.elements, ...current.userAddedElements];
          const baseById = new Map(allBase.map((e) => [e.id, e]));
          const elementUsesSlot = (eid: string): boolean => {
            const base = baseById.get(eid);
            if (!base) return false;
            const effSlot = current.elementOverrides[eid]?.materialSlot;
            if (effSlot) return effSlot === slot;
            return inferElementMaterialSlots(base).includes(slot);
          };

          let nextElementOverrides = current.elementOverrides;
          let elOverridesChanged = false;
          for (const [eid, ov] of Object.entries(current.elementOverrides)) {
            if (!ov?.customMaterial || !elementUsesSlot(eid)) continue;
            const stripped = stripConflictingFields(ov.customMaterial);
            if (stripped === ov.customMaterial) continue;
            if (!elOverridesChanged) {
              nextElementOverrides = { ...current.elementOverrides };
              elOverridesChanged = true;
            }
            const nextOv = { ...ov };
            if (stripped) nextOv.customMaterial = stripped;
            else delete nextOv.customMaterial;
            if (Object.keys(nextOv).length > 0) nextElementOverrides[eid] = nextOv;
            else delete nextElementOverrides[eid];
          }

          let nextGroups = current.groups;
          let groupsChanged = false;
          const effGroups = resolveEffectiveGroups(bp, current).groups;
          for (const [gid, grp] of Object.entries(current.groups)) {
            if (!grp?.customMaterial) continue;
            const memberIds = effGroups[gid]
              ? collectAllGroupMemberIds(gid, effGroups)
              : grp.memberIds;
            if (!memberIds.some((mid) => elementUsesSlot(mid))) continue;
            const stripped = stripConflictingFields(grp.customMaterial);
            if (stripped === grp.customMaterial) continue;
            if (!groupsChanged) {
              nextGroups = { ...current.groups };
              groupsChanged = true;
            }
            const nextGrp = { ...grp };
            if (stripped) nextGrp.customMaterial = stripped;
            else delete nextGrp.customMaterial;
            nextGroups[gid] = nextGrp;
          }

          return {
            ...current,
            materialOverrides: nextMaterials,
            ...(elOverridesChanged ? { elementOverrides: nextElementOverrides } : {}),
            ...(groupsChanged ? { groups: nextGroups } : {}),
          };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    resetMaterialProperty: (slot, prop) => {
      const st = get().studioState;
      if (!st) return;
      const existing = st.materialOverrides[slot];
      if (!existing || existing[prop] === undefined) return;
      get().setMaterialOverride(slot, { ...existing, [prop]: undefined });
    },

    setElementMaterialSlot: (elementId, slot) => {
      const base = findBaseElement(elementId);
      if (!base) return;
      const nextSlot =
        slot === null || slot === base.materialSlot ? undefined : slot;
      get().applyElementOverride(elementId, { materialSlot: nextSlot });
    },

    setGroupMaterialSlot: (groupId, slot) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return;
      const effective = resolveEffectiveGroups(bp, st);
      if (!effective.groups[groupId]) return;
      const memberIds = collectAllGroupMemberIds(groupId, effective.groups);
      if (memberIds.length === 0) return;
      commitStudioState((current) => {
        const nextOverrides = { ...current.elementOverrides };
        for (const mid of memberIds) {
          const base = findBaseElement(mid);
          if (!base) continue;
          const nextSlot = slot === base.materialSlot ? undefined : slot;
          const cleaned = cleanOverrideObject({
            ...(nextOverrides[mid] ?? {}),
            materialSlot: nextSlot,
          });
          if (cleaned) nextOverrides[mid] = cleaned;
          else delete nextOverrides[mid];
        }
        return { ...current, elementOverrides: nextOverrides };
      });
    },

    setElementMaterialOverride: (elementId, override, opts) => {
      const cleaned = cleanMaterialOverride(override);
      get().applyElementOverride(
        elementId,
        { customMaterial: cleaned ?? undefined },
        opts,
      );
    },

    setElementsMaterialOverride: (elementIds, override, opts) => {
      const uniqueIds = Array.from(new Set(elementIds));
      if (uniqueIds.length === 0) return;
      if (uniqueIds.length === 1) {
        get().setElementMaterialOverride(uniqueIds[0], override, opts);
        return;
      }
      const cleaned = cleanMaterialOverride(override);
      commitStudioState(
        (current) => {
          const nextOverrides = { ...current.elementOverrides };
          for (const id of uniqueIds) {
            const cleanedOv = cleanOverrideObject({
              ...(nextOverrides[id] ?? {}),
              customMaterial: cleaned ? cloneState(cleaned) : undefined,
            });
            if (cleanedOv) nextOverrides[id] = cleanedOv;
            else delete nextOverrides[id];
          }
          return { ...current, elementOverrides: nextOverrides };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    patchElementsMaterialOverride: (elementIds, patch, opts) => {
      const uniqueIds = Array.from(new Set(elementIds));
      if (uniqueIds.length === 0) return;
      const cleanedPatch = cleanMaterialOverride(patch);
      if (!cleanedPatch) return;
      commitStudioState(
        (current) => {
          const nextOverrides = { ...current.elementOverrides };
          for (const id of uniqueIds) {
            const existing = nextOverrides[id]?.customMaterial;
            const merged = mergeCustomMaterialOverrides(existing, cleanedPatch);
            if (merged && cleanedPatch.pbrLayer?.texture !== undefined && 'texture' in merged) {
              delete merged.texture;
            }
            const cleanedMat = cleanMaterialOverride(merged ?? null);
            const cleanedOv = cleanOverrideObject({
              ...(nextOverrides[id] ?? {}),
              customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
            });
            if (cleanedOv) nextOverrides[id] = cleanedOv;
            else delete nextOverrides[id];
          }
          return { ...current, elementOverrides: nextOverrides };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    patchElementsTextureParams: (elementIds, texPatch, opts) => {
      const uniqueIds = Array.from(new Set(elementIds));
      if (uniqueIds.length === 0) return;
      if (!texPatch || Object.keys(texPatch).length === 0) return;
      const bp = get().blueprint;

      commitStudioState(
        (current) => {
          const allElements = [
            ...(bp?.elements ?? []),
            ...current.userAddedElements,
          ];
          const elById = new Map(allElements.map((e) => [e.id, e]));
          const effectiveGroups = resolveEffectiveGroups(bp, current);
          const nextOverrides = { ...current.elementOverrides };
          let anyChanged = false;

          for (const id of uniqueIds) {
            const el = elById.get(id);
            const prevOv = current.elementOverrides[id];
            const slot = prevOv?.materialSlot ?? el?.materialSlot;

            // Resolve this element's OWN effective texture (slot -> group chain -> element)
            const normSlotDef =
              slot && bp?.defaultMaterialOverrides?.[slot]
                ? migrateLegacyMaterialOverride(bp.defaultMaterialOverrides[slot])
                : undefined;
            const normSlotUser =
              slot && current.materialOverrides[slot]
                ? migrateLegacyMaterialOverride(current.materialOverrides[slot])
                : undefined;
            const slotMat = mergeCustomMaterialOverrides(normSlotDef, normSlotUser);

            const immGrp = effectiveGroups.elementImmediateGroup.get(id);
            const chain = immGrp
              ? getGroupAncestorChain(immGrp, effectiveGroups.groups)
              : [];
            const localMat = mergeGroupChainMaterials(
              el?.customMaterial
                ? [{ customMaterial: el.customMaterial }, ...chain]
                : chain,
              prevOv?.customMaterial,
            );
            const effMat = mergeCustomMaterialOverrides(slotMat, localMat);
            const ownTex = effMat?.pbrLayer?.texture;
            if (!ownTex?.url) continue;

            const nextTex = applyCustomTextureParamPatch(ownTex, texPatch);
            const merged = mergeCustomMaterialOverrides(prevOv?.customMaterial, {
              pbrLayer: { texture: nextTex },
            });
            if (merged && 'texture' in merged) {
              delete merged.texture;
            }
            const cleanedMat = cleanMaterialOverride(merged ?? null);
            const cleanedOv = cleanOverrideObject({
              ...(prevOv ?? {}),
              customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
            });
            if (cleanedOv) nextOverrides[id] = cleanedOv;
            else delete nextOverrides[id];
            anyChanged = true;
          }

          if (!anyChanged) return null;
          return { ...current, elementOverrides: nextOverrides };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    resetElementsMaterialLayerField: (elementIds, layerKey, field, opts) => {
      const uniqueIds = Array.from(new Set(elementIds));
      if (uniqueIds.length === 0) return;
      commitStudioState(
        (current) => {
          const nextOverrides = { ...current.elementOverrides };
          let changed = false;
          for (const id of uniqueIds) {
            const prevOv = nextOverrides[id];
            const existingMat = prevOv?.customMaterial;
            if (!existingMat) continue;
            const nextMat: CustomMaterialOverride = cloneState(existingMat);
            const existingLayer = nextMat[layerKey] as Record<string, unknown> | undefined;
            let itemChanged = false;
            if (existingLayer && field in existingLayer) {
              delete existingLayer[field];
              if (Object.keys(existingLayer).length === 0) {
                delete nextMat[layerKey];
              }
              itemChanged = true;
            }
            if (
              layerKey === 'colorLayer' &&
              (field === 'color' || field === 'roughness' || field === 'metalness') &&
              field in nextMat
            ) {
              delete nextMat[field];
              itemChanged = true;
            } else if (layerKey === 'stylizedLayer') {
              if (field === 'handPaintStrength' && 'handPaintBlend' in nextMat) {
                delete nextMat.handPaintBlend;
                itemChanged = true;
              } else if (field in nextMat) {
                delete nextMat[field as keyof CustomMaterialOverride];
                itemChanged = true;
              }
            } else if (layerKey === 'pbrLayer' && field === 'texture' && 'texture' in nextMat) {
              delete nextMat.texture;
              itemChanged = true;
            }
            if (!itemChanged) continue;
            changed = true;
            const cleanedMat = cleanMaterialOverride(nextMat);
            const cleanedOv = cleanOverrideObject({
              ...prevOv,
              customMaterial: cleanedMat ?? undefined,
            });
            if (cleanedOv) nextOverrides[id] = cleanedOv;
            else delete nextOverrides[id];
          }
          if (!changed) return null;
          return { ...current, elementOverrides: nextOverrides };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    resetElementsMaterialProperty: (elementIds, prop, opts) => {
      const uniqueIds = Array.from(new Set(elementIds));
      if (uniqueIds.length === 0) return;
      commitStudioState(
        (current) => {
          const nextOverrides = { ...current.elementOverrides };
          let changed = false;
          for (const id of uniqueIds) {
            const prevOv = nextOverrides[id];
            if (!prevOv?.customMaterial || prevOv.customMaterial[prop] === undefined) continue;
            changed = true;
            const nextMat: CustomMaterialOverride = { ...prevOv.customMaterial, [prop]: undefined };
            const cleanedMat = cleanMaterialOverride(nextMat);
            const cleanedOv = cleanOverrideObject({
              ...prevOv,
              customMaterial: cleanedMat ?? undefined,
            });
            if (cleanedOv) nextOverrides[id] = cleanedOv;
            else delete nextOverrides[id];
          }
          if (!changed) return null;
          return { ...current, elementOverrides: nextOverrides };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    resetElementMaterialProperty: (elementId, prop) => {
      const st = get().studioState;
      if (!st) return;
      const existing = st.elementOverrides[elementId]?.customMaterial;
      if (!existing || existing[prop] === undefined) return;
      get().setElementMaterialOverride(elementId, { ...existing, [prop]: undefined });
    },

    patchAllMaterialsOverride: (patch, opts) => {
      const cleanedPatch = cleanMaterialOverride(patch);
      if (!cleanedPatch) return;
      const normPatch = migrateLegacyMaterialOverride(cleanedPatch);
      const patchedLayers: Array<'colorLayer' | 'pbrLayer' | 'stylizedLayer'> = [];
      if (normPatch.colorLayer && Object.keys(normPatch.colorLayer).length > 0) {
        patchedLayers.push('colorLayer');
      }
      if (normPatch.pbrLayer && Object.keys(normPatch.pbrLayer).length > 0) {
        patchedLayers.push('pbrLayer');
      }
      if (normPatch.stylizedLayer && Object.keys(normPatch.stylizedLayer).length > 0) {
        patchedLayers.push('stylizedLayer');
      }

      const usedSlots = get().usedMaterialSlots;
      const targetSlots: readonly MaterialSlotName[] =
        usedSlots.length > 0 ? usedSlots : MATERIAL_SLOT_NAMES;
      const bp = get().blueprint;

      commitStudioState(
        (current) => {
          const nextMaterials: Record<string, CustomMaterialOverride> = {
            ...current.materialOverrides,
          };
          for (const slot of targetSlots) {
            const existing = nextMaterials[slot];
            const merged = mergeCustomMaterialOverrides(existing, cleanedPatch);
            if (merged && cleanedPatch.pbrLayer?.texture !== undefined && 'texture' in merged) {
              delete merged.texture;
            }
            const cleanedMat = cleanMaterialOverride(merged ?? null);
            if (cleanedMat) nextMaterials[slot] = cloneState(cleanedMat);
            else delete nextMaterials[slot];
          }

          // Build per-entity filtered layer patch for existing element/group overrides that
          // already define the same layer(s), so local overrides don't mask whole-scene edits.
          const buildMatchingLayerPatch = (
            existingMat: CustomMaterialOverride,
          ): CustomMaterialOverride | null => {
            if (patchedLayers.length === 0) return null;
            const existingNorm = migrateLegacyMaterialOverride(existingMat);
            const subPatch: CustomMaterialOverride = {};
            let hasAny = false;
            for (const lk of patchedLayers) {
              const exLayer = existingNorm[lk];
              if (exLayer && Object.keys(exLayer).length > 0 && normPatch[lk]) {
                (subPatch as Record<string, unknown>)[lk] = cloneState(normPatch[lk]);
                hasAny = true;
              }
            }
            return hasAny ? subPatch : null;
          };

          let elementOverridesChanged = false;
          const nextElementOverrides = { ...current.elementOverrides };
          for (const [elId, prevOv] of Object.entries(current.elementOverrides)) {
            if (!prevOv?.customMaterial) continue;
            const subPatch = buildMatchingLayerPatch(prevOv.customMaterial);
            if (!subPatch) continue;
            const merged = mergeCustomMaterialOverrides(prevOv.customMaterial, subPatch);
            if (merged && subPatch.pbrLayer?.texture !== undefined && 'texture' in merged) {
              delete merged.texture;
            }
            const cleanedMat = cleanMaterialOverride(merged ?? null);
            const cleanedOv = cleanOverrideObject({
              ...prevOv,
              customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
            });
            if (cleanedOv) nextElementOverrides[elId] = cleanedOv;
            else delete nextElementOverrides[elId];
            elementOverridesChanged = true;
          }

          let groupsChanged = false;
          const nextGroups = { ...current.groups };
          const effectiveGroups =
            Object.keys(current.groups).length > 0
              ? resolveEffectiveGroups(bp, current)
              : null;
          for (const [gid, prevGrp] of Object.entries(current.groups)) {
            if (!prevGrp?.customMaterial) continue;
            const subPatch = buildMatchingLayerPatch(prevGrp.customMaterial);
            if (!subPatch) continue;
            const merged = mergeCustomMaterialOverrides(prevGrp.customMaterial, subPatch);
            if (merged && subPatch.pbrLayer?.texture !== undefined && 'texture' in merged) {
              delete merged.texture;
            }
            const cleanedMat = cleanMaterialOverride(merged ?? null);
            const cleanedGrp = cleanElementGroup(
              {
                ...prevGrp,
                customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
              },
              effectiveGroups?.defaultCategoryNames.get(gid),
            );
            if (cleanedGrp) nextGroups[gid] = cleanedGrp;
            else delete nextGroups[gid];
            groupsChanged = true;
          }

          return {
            ...current,
            materialOverrides: nextMaterials,
            ...(elementOverridesChanged ? { elementOverrides: nextElementOverrides } : {}),
            ...(groupsChanged ? { groups: nextGroups } : {}),
          };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    patchAllMaterialsTextureParams: (texPatch, opts) => {
      if (!texPatch || Object.keys(texPatch).length === 0) return;
      const usedSlots = get().usedMaterialSlots;
      const targetSlots: readonly MaterialSlotName[] =
        usedSlots.length > 0 ? usedSlots : MATERIAL_SLOT_NAMES;
      const bp = get().blueprint;

      commitStudioState(
        (current) => {
          let anyChanged = false;
          const nextMaterials: Record<string, CustomMaterialOverride> = {
            ...current.materialOverrides,
          };

          // 1. Patch every textured slot while strictly locking each slot's own texture URL
          for (const slot of targetSlots) {
            const normDef = bp?.defaultMaterialOverrides?.[slot]
              ? migrateLegacyMaterialOverride(bp.defaultMaterialOverrides[slot])
              : undefined;
            const existing = current.materialOverrides[slot];
            const normUser = existing ? migrateLegacyMaterialOverride(existing) : undefined;
            const effectiveSlot = mergeCustomMaterialOverrides(normDef, normUser);
            const ownTex = effectiveSlot?.pbrLayer?.texture;
            if (!ownTex?.url) continue;

            const nextTex = applyCustomTextureParamPatch(ownTex, texPatch);
            const merged = mergeCustomMaterialOverrides(existing, {
              pbrLayer: { texture: nextTex },
            });
            if (merged && 'texture' in merged) {
              delete merged.texture;
            }
            const cleanedMat = cleanMaterialOverride(merged ?? null);
            if (cleanedMat) nextMaterials[slot] = cloneState(cleanedMat);
            else delete nextMaterials[slot];
            anyChanged = true;
          }

          // 2. Patch any element override that defines its own custom texture URL
          let elementOverridesChanged = false;
          const nextElementOverrides = { ...current.elementOverrides };
          for (const [elId, prevOv] of Object.entries(current.elementOverrides)) {
            if (!prevOv?.customMaterial) continue;
            const normEl = migrateLegacyMaterialOverride(prevOv.customMaterial);
            const ownTex = normEl.pbrLayer?.texture;
            if (!ownTex?.url) continue;

            const nextTex = applyCustomTextureParamPatch(ownTex, texPatch);
            const merged = mergeCustomMaterialOverrides(prevOv.customMaterial, {
              pbrLayer: { texture: nextTex },
            });
            if (merged && 'texture' in merged) {
              delete merged.texture;
            }
            const cleanedMat = cleanMaterialOverride(merged ?? null);
            const cleanedOv = cleanOverrideObject({
              ...prevOv,
              customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
            });
            if (cleanedOv) nextElementOverrides[elId] = cleanedOv;
            else delete nextElementOverrides[elId];
            elementOverridesChanged = true;
            anyChanged = true;
          }

          // 3. Patch any group override that defines its own custom texture URL
          let groupsChanged = false;
          const nextGroups = { ...current.groups };
          const effectiveGroups =
            Object.keys(current.groups).length > 0
              ? resolveEffectiveGroups(bp, current)
              : null;
          for (const [gid, prevGrp] of Object.entries(current.groups)) {
            if (!prevGrp?.customMaterial) continue;
            const normGrp = migrateLegacyMaterialOverride(prevGrp.customMaterial);
            const ownTex = normGrp.pbrLayer?.texture;
            if (!ownTex?.url) continue;

            const nextTex = applyCustomTextureParamPatch(ownTex, texPatch);
            const merged = mergeCustomMaterialOverrides(prevGrp.customMaterial, {
              pbrLayer: { texture: nextTex },
            });
            if (merged && 'texture' in merged) {
              delete merged.texture;
            }
            const cleanedMat = cleanMaterialOverride(merged ?? null);
            const cleanedGrp = cleanElementGroup(
              {
                ...prevGrp,
                customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
              },
              effectiveGroups?.defaultCategoryNames.get(gid),
            );
            if (cleanedGrp) nextGroups[gid] = cleanedGrp;
            else delete nextGroups[gid];
            groupsChanged = true;
            anyChanged = true;
          }

          if (!anyChanged) return null;
          return {
            ...current,
            materialOverrides: nextMaterials,
            ...(elementOverridesChanged ? { elementOverrides: nextElementOverrides } : {}),
            ...(groupsChanged ? { groups: nextGroups } : {}),
          };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    resetAllMaterialsLayerField: (layerKey, field, opts) => {
      const bp = get().blueprint;
      const stripFieldFromMat = (
        existingMat: CustomMaterialOverride,
      ): { changed: boolean; nextMat: CustomMaterialOverride | null } => {
        const nextMat: CustomMaterialOverride = cloneState(existingMat);
        const existingLayer = nextMat[layerKey] as Record<string, unknown> | undefined;
        let itemChanged = false;
        if (existingLayer && field in existingLayer) {
          delete existingLayer[field];
          if (Object.keys(existingLayer).length === 0) {
            delete nextMat[layerKey];
          }
          itemChanged = true;
        }
        if (
          layerKey === 'colorLayer' &&
          (field === 'color' || field === 'roughness' || field === 'metalness') &&
          field in nextMat
        ) {
          delete nextMat[field];
          itemChanged = true;
        } else if (layerKey === 'stylizedLayer') {
          if (field === 'handPaintStrength' && 'handPaintBlend' in nextMat) {
            delete nextMat.handPaintBlend;
            itemChanged = true;
          } else if (field in nextMat) {
            delete nextMat[field as keyof CustomMaterialOverride];
            itemChanged = true;
          }
        } else if (layerKey === 'pbrLayer' && field === 'texture' && 'texture' in nextMat) {
          delete nextMat.texture;
          itemChanged = true;
        }
        return {
          changed: itemChanged,
          nextMat: itemChanged ? cleanMaterialOverride(nextMat) : existingMat,
        };
      };

      commitStudioState(
        (current) => {
          let anyChanged = false;

          const nextMaterials = { ...current.materialOverrides };
          for (const [slot, existingMat] of Object.entries(current.materialOverrides)) {
            if (!existingMat) continue;
            const { changed, nextMat } = stripFieldFromMat(existingMat);
            if (!changed) continue;
            anyChanged = true;
            if (nextMat) nextMaterials[slot] = nextMat;
            else delete nextMaterials[slot];
          }

          const nextElementOverrides = { ...current.elementOverrides };
          for (const [elId, prevOv] of Object.entries(current.elementOverrides)) {
            if (!prevOv?.customMaterial) continue;
            const { changed, nextMat } = stripFieldFromMat(prevOv.customMaterial);
            if (!changed) continue;
            anyChanged = true;
            const cleanedOv = cleanOverrideObject({
              ...prevOv,
              customMaterial: nextMat ?? undefined,
            });
            if (cleanedOv) nextElementOverrides[elId] = cleanedOv;
            else delete nextElementOverrides[elId];
          }

          const nextGroups = { ...current.groups };
          const effectiveGroups =
            Object.keys(current.groups).length > 0
              ? resolveEffectiveGroups(bp, current)
              : null;
          for (const [gid, prevGrp] of Object.entries(current.groups)) {
            if (!prevGrp?.customMaterial) continue;
            const { changed, nextMat } = stripFieldFromMat(prevGrp.customMaterial);
            if (!changed) continue;
            anyChanged = true;
            const cleanedGrp = cleanElementGroup(
              {
                ...prevGrp,
                customMaterial: nextMat ?? undefined,
              },
              effectiveGroups?.defaultCategoryNames.get(gid),
            );
            if (cleanedGrp) nextGroups[gid] = cleanedGrp;
            else delete nextGroups[gid];
          }

          if (!anyChanged) return null;
          return {
            ...current,
            materialOverrides: nextMaterials,
            elementOverrides: nextElementOverrides,
            groups: nextGroups,
          };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    resetAllMaterialsOverride: (opts) => {
      const bp = get().blueprint;
      commitStudioState(
        (current) => {
          let anyChanged = Object.keys(current.materialOverrides).length > 0;

          const nextElementOverrides = { ...current.elementOverrides };
          for (const [elId, prevOv] of Object.entries(current.elementOverrides)) {
            if (!prevOv?.customMaterial) continue;
            anyChanged = true;
            const cleanedOv = cleanOverrideObject({
              ...prevOv,
              customMaterial: undefined,
            });
            if (cleanedOv) nextElementOverrides[elId] = cleanedOv;
            else delete nextElementOverrides[elId];
          }

          const nextGroups = { ...current.groups };
          const effectiveGroups =
            Object.keys(current.groups).length > 0
              ? resolveEffectiveGroups(bp, current)
              : null;
          for (const [gid, prevGrp] of Object.entries(current.groups)) {
            if (!prevGrp?.customMaterial) continue;
            anyChanged = true;
            const cleanedGrp = cleanElementGroup(
              {
                ...prevGrp,
                customMaterial: undefined,
              },
              effectiveGroups?.defaultCategoryNames.get(gid),
            );
            if (cleanedGrp) nextGroups[gid] = cleanedGrp;
            else delete nextGroups[gid];
          }

          if (!anyChanged) return null;
          return {
            ...current,
            materialOverrides: {},
            elementOverrides: nextElementOverrides,
            groups: nextGroups,
          };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },
  };
}
