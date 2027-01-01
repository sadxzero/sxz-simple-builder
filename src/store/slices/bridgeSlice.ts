import {
  BuildingBlueprintSchema,
  CaptureViewSchema,
  ExportOptionsSchema,
  StudioStateSchema,
  createDefaultStudioState,
  type BuildingBlueprint,
  type StudioState,
} from '../../types/blueprint';
import { clearParsedGltfCache } from '../../engine/geometry';
import { clearPBRImageCache } from '../../engine/TexturePBRGenerator';
import {
  collectAllGroupMemberIds,
  resolveEffectiveGroups,
} from '../../engine/groupTransform';
import {
  bakeStudioStateIntoBlueprint,
  createBakedCopyBlueprint,
  preserveValidOverrides,
} from '../../engine/stateMerge';
import {
  IS_PORTABLE_BUILD,
  STORAGE_ACTIVE_SLUG_KEY,
  STORAGE_BUILDINGS_KEY,
  STORAGE_STATES_KEY,
  type BuildingSummary,
  type StoreSliceContext,
  type StudioStoreState,
} from '../types';
import {
  cloneState,
  createOfflineStarterBlueprint,
  deriveUsedMaterialSlotsFromData,
  generateCopySlugAndName,
  getSafeStorage,
  loadBundledBuildingsData,
  parseTrustedServerBlueprint,
  readFileAsDataUrl,
  readStorageJson,
  resolveEffectiveReferenceUrl,
  stripUpdatedAt,
  summaryFromBlueprint,
  waitFrames,
  writeStorageJson,
} from '../storeHelpers';

export type BridgeSliceActions = Pick<
  StudioStoreState,
  | 'loadBuildingLocal'
  | 'initBridge'
  | 'disposeBridge'
  | 'fetchBuildings'
  | 'loadBuilding'
  | 'createNewBuilding'
  | 'deleteBuilding'
  | 'saveStudioStateNow'
  | 'registerSceneController'
  | 'uploadReferenceImage'
  | 'clearReferenceImage'
  | 'uploadTexture'
  | 'uploadGlbAsset'
  | 'bakeCopyToNewBuilding'
  | 'resetManualEdits'
  | 'applyBlueprintJson'
  | 'importBlueprintFile'
  | 'exportBlueprintJson'
  | 'saveExportToServer'
>;

export function createBridgeSlice(ctx: StoreSliceContext): BridgeSliceActions {
  const {
    set,
    get,
    runtime,
    syncLocalBuildingsList,
    persistPortableBuilding,
    persistPortableState,
    commitStudioState,
  } = ctx;

  const loadBundledAndStoredBuildings = async () => {
    runtime.localBlueprints.clear();
    runtime.localStates.clear();
    runtime.localReferences.clear();

    const bundledEntries = await loadBundledBuildingsData();
    for (const entry of bundledEntries) {
      const parsed = BuildingBlueprintSchema.safeParse(entry.blueprint);
      if (!parsed.success) continue;
      runtime.localBlueprints.set(parsed.data.slug, parsed.data);
      if (entry.referenceImageDataUrl) {
        runtime.localReferences.set(parsed.data.slug, entry.referenceImageDataUrl);
      }
    }

    if (runtime.localBlueprints.size === 0) {
      const starter = createOfflineStarterBlueprint();
      runtime.localBlueprints.set(starter.slug, starter);
    }

    const storedBuildings = readStorageJson<Record<string, unknown>>(STORAGE_BUILDINGS_KEY, {});
    for (const raw of Object.values(storedBuildings)) {
      const parsed = BuildingBlueprintSchema.safeParse(raw);
      if (parsed.success) {
        runtime.localBlueprints.set(parsed.data.slug, parsed.data);
      }
    }

    const storedStates = readStorageJson<Record<string, unknown>>(STORAGE_STATES_KEY, {});
    for (const [slug, raw] of Object.entries(storedStates)) {
      const parsed = StudioStateSchema.safeParse(raw);
      if (parsed.success) {
        runtime.localStates.set(slug, parsed.data);
      }
    }

    syncLocalBuildingsList();
  };

  const sendWs = (payload: Record<string, unknown>) => {
    if (runtime.ws && runtime.ws.readyState === WebSocket.OPEN) {
      runtime.ws.send(JSON.stringify(payload));
    }
  };

  const handleRenderRequest = async (msg: {
    requestId: string;
    kind: 'capture' | 'export';
    slug?: string;
    options?: Record<string, unknown>;
  }) => {
    try {
      // Wait for SceneManager mount & initial building bootstrap (important on fresh headless tab launch!)
      const readyDeadline = Date.now() + 12_000;
      while ((!get().sceneController || get().isLoading) && Date.now() < readyDeadline) {
        await new Promise((r) => setTimeout(r, 60));
      }

      if (msg.slug && msg.slug !== get().activeSlug) {
        const loaded = await get().loadBuilding(msg.slug);
        if (!loaded) {
          throw new Error(`Здание "${msg.slug}" не найдено`);
        }
        await waitFrames(3, 180);
      } else if (msg.slug) {
        // Refresh studioState from disk in case headless MCP updated studio-state.json between renders
        try {
          const res = await fetch(`/api/buildings/${encodeURIComponent(msg.slug)}`, {
            cache: 'no-store',
          });
          if (res.ok) {
            const data = await res.json();
            const parsedBp = BuildingBlueprintSchema.safeParse(data.blueprint);
            const parsedState = StudioStateSchema.safeParse(data.studioState);
            if (parsedBp.success && parsedState.success) {
              const derived = deriveUsedMaterialSlotsFromData(parsedBp.data, parsedState.data);
              set({
                blueprint: parsedBp.data,
                studioState: parsedState.data,
                usedMaterialSlots: derived.slots,
                materialSlotCounts: derived.counts,
              });
            } else if (parsedState.success) {
              set({ studioState: parsedState.data });
            }
          }
        } catch {
          // Keep existing in-memory studioState if fetch fails
        }
        await waitFrames(2, 60);
      } else {
        await waitFrames(2, 60);
      }

      const controller = get().sceneController;
      if (!controller) {
        throw new Error('3D-вьюпорт не инициализирован');
      }

      // Ensure all asynchronous Auto-PBR textures finish loading before snapping the PNG!
      await controller.waitUntilReady?.(10_000);
      await waitFrames(2, 80);

      let dataUrl: string;
      if (msg.kind === 'capture') {
        const res = msg.options?.resolution === 512 ? 512 : 1024;
        const parsedView = CaptureViewSchema.safeParse(msg.options?.view);
        const transparent = Boolean(msg.options?.transparent);
        dataUrl = await controller.capturePreview(
          res,
          parsedView.success ? parsedView.data : undefined,
          transparent,
        );
      } else {
        const exportOpts = ExportOptionsSchema.parse(msg.options ?? {});
        dataUrl = await controller.exportPng(exportOpts);
      }

      sendWs({
        type: 'render_response',
        requestId: msg.requestId,
        ok: true,
        dataUrl,
      });
    } catch (err) {
      sendWs({
        type: 'render_response',
        requestId: msg.requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const connectWebSocket = () => {
    if (
      runtime.disposed ||
      get().portableMode ||
      typeof window === 'undefined' ||
      typeof WebSocket === 'undefined'
    ) {
      return;
    }
    if (
      runtime.ws &&
      (runtime.ws.readyState === WebSocket.OPEN || runtime.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProto}//${window.location.host}/ws`;

    try {
      const socket = new WebSocket(wsUrl);
      runtime.ws = socket;

      socket.onopen = () => {
        runtime.reconnectAttempt = 0;
        set((s) => ({
          bridgeStatus: { ...s.bridgeStatus, connected: true, wsConnected: true },
        }));
        sendWs({ type: 'hello', activeSlug: get().activeSlug ?? undefined });
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (!msg || typeof msg !== 'object') return;

          switch (msg.type) {
            case 'status': {
              set((s) => ({
                bridgeStatus: {
                  ...s.bridgeStatus,
                  connected: true,
                  wsConnected: true,
                  connectedClients:
                    typeof msg.connectedClients === 'number'
                      ? msg.connectedClients
                      : s.bridgeStatus.connectedClients,
                  activeSlug: msg.activeSlug ?? s.bridgeStatus.activeSlug,
                },
              }));
              break;
            }
            case 'blueprint_updated': {
              const msgSlug = typeof msg.slug === 'string' ? msg.slug : null;
              if (msgSlug) {
                runtime.invalidateBuildingResponseCache(msgSlug);
              }
              const parsedBp = BuildingBlueprintSchema.safeParse(msg.blueprint);
              const parsedStudio = StudioStateSchema.safeParse(msg.studioState);
              if (!parsedBp.success) break;
              const incomingBp = parsedBp.data;
              const incomingState = parsedStudio.success
                ? parsedStudio.data
                : createDefaultStudioState(incomingBp);
              if (incomingBp.slug !== msgSlug) {
                runtime.invalidateBuildingResponseCache(incomingBp.slug);
              }

              const currentSlug = get().activeSlug;
              if (!currentSlug || currentSlug === msg.slug) {
                const prevSel = get().selectedElementId;
                const prevSelIds = get().selectedElementIds;
                const prevGrpIds =
                  get().selectedGroupIds.length > 0
                    ? get().selectedGroupIds
                    : get().selectedGroupId
                      ? [get().selectedGroupId!]
                      : [];
                const allIds = new Set([
                  ...incomingBp.elements.map((e) => e.id),
                  ...incomingState.userAddedElements.map((e) => e.id),
                ]);
                const nextRef = resolveEffectiveReferenceUrl(
                  incomingBp,
                  incomingState,
                  typeof msg.referenceUrl === 'string'
                    ? msg.referenceUrl
                    : runtime.baseReferenceFallback,
                );
                const effectiveIncoming = resolveEffectiveGroups(incomingBp, incomingState);
                const validSelIds = prevSelIds.filter((id) => allIds.has(id));
                const validGrpIds = prevGrpIds.filter((gid) => Boolean(effectiveIncoming.groups[gid]));
                const validGrpId = validGrpIds.length === 1 ? validGrpIds[0] : null;
                const groupUnionMembers =
                  validGrpIds.length > 0
                    ? Array.from(
                        new Set(
                          validGrpIds.flatMap((gid) =>
                            collectAllGroupMemberIds(gid, effectiveIncoming.groups),
                          ),
                        ),
                      )
                    : validSelIds;
                const derived = deriveUsedMaterialSlotsFromData(incomingBp, incomingState);
                set({
                  activeSlug: incomingBp.slug,
                  blueprint: incomingBp,
                  studioState: incomingState,
                  referenceUrl: nextRef,
                  usedMaterialSlots: derived.slots,
                  materialSlotCounts: derived.counts,
                  selectedGroupId: validGrpId,
                  selectedGroupIds: validGrpIds,
                  selectedElementIds: groupUnionMembers,
                  selectedElementId:
                    validGrpIds.length > 0
                      ? null
                      : prevSel && allIds.has(prevSel)
                        ? prevSel
                        : (validSelIds[validSelIds.length - 1] ?? null),
                  selectionAnchorId:
                    validGrpIds.length > 0
                      ? null
                      : prevSel && allIds.has(prevSel)
                        ? prevSel
                        : (validSelIds[validSelIds.length - 1] ?? null),
                });
                get().pushToast('info', `Чертёж «${incomingBp.name}» обновлён`);
              }
              void get().fetchBuildings();
              break;
            }
            case 'studio_state_updated': {
              const msgSlug = typeof msg.slug === 'string' ? msg.slug : null;
              if (msgSlug !== get().activeSlug) {
                if (msgSlug) runtime.invalidateBuildingResponseCache(msgSlug);
                break;
              }
              if (runtime.batchSnapshot !== null || runtime.inFlightSaves > 0) {
                if (msgSlug) runtime.invalidateBuildingResponseCache(msgSlug);
                break;
              }
              if (
                runtime.lastSavedServerUpdatedAt &&
                msg.studioState?.updatedAt &&
                msg.studioState.updatedAt === runtime.lastSavedServerUpdatedAt
              ) {
                break;
              }
              const parsed = StudioStateSchema.safeParse(msg.studioState);
              if (parsed.success) {
                if (
                  runtime.lastSentStudioJson &&
                  stripUpdatedAt(parsed.data) === runtime.lastSentStudioJson
                ) {
                  break;
                }
                const nextRef = resolveEffectiveReferenceUrl(
                  get().blueprint,
                  parsed.data,
                  runtime.baseReferenceFallback,
                );
                if (msgSlug) {
                  const cached = runtime.buildingResponseCache.get(msgSlug);
                  if (cached) {
                    runtime.cacheBuildingResponse(msgSlug, {
                      ...cached,
                      studioState: parsed.data,
                    });
                  }
                }
                set({ studioState: parsed.data, referenceUrl: nextRef });
              }
              break;
            }
            case 'asset_updated': {
              const msgSlug = typeof msg.slug === 'string' ? msg.slug : null;
              const kind =
                msg.kind === 'asset' || msg.kind === 'texture' ? msg.kind : undefined;
              const file = typeof msg.file === 'string' ? msg.file : undefined;
              if (!msgSlug) break;

              runtime.invalidateBuildingResponseCache(msgSlug);
              const subDir =
                kind === 'asset' ? 'assets' : kind === 'texture' ? 'textures' : '';
              const urlPrefix = subDir
                ? `/api/buildings/${msgSlug}/${subDir}${file ? `/${file}` : ''}`
                : `/api/buildings/${msgSlug}/`;

              const ctrl = get().sceneController;
              if (ctrl?.invalidateAssetCaches) {
                ctrl.invalidateAssetCaches(urlPrefix);
              } else {
                if (kind !== 'texture') {
                  (clearParsedGltfCache as (prefix?: string) => void)(urlPrefix);
                }
                if (kind !== 'asset') {
                  (clearPBRImageCache as (prefix?: string) => void)(urlPrefix);
                }
              }

              if (msgSlug === get().activeSlug) {
                set({ pbrPreviews: {}, pbrPreviewTextureUrls: {} });
                void get().loadBuilding(msgSlug);
                get().pushToast(
                  'info',
                  kind === 'texture'
                    ? `Текстура ${file ?? ''} обновлена`
                    : `Ассет ${file ?? ''} обновлён`,
                );
              }
              break;
            }
            case 'buildings_updated': {
              const deletedSlug =
                typeof msg.deletedSlug === 'string' ? msg.deletedSlug : null;
              if (deletedSlug) {
                runtime.invalidateBuildingResponseCache(deletedSlug);
              }
              const nextBuildings: BuildingSummary[] = Array.isArray(msg.buildings)
                ? msg.buildings
                : get().buildings.filter((b) => b.slug !== deletedSlug);
              set({ buildings: nextBuildings });
              if (deletedSlug && deletedSlug === get().activeSlug) {
                const fallbackSlug =
                  (typeof msg.activeSlug === 'string' && msg.activeSlug) ||
                  nextBuildings[0]?.slug ||
                  null;
                if (fallbackSlug) {
                  void get().loadBuilding(fallbackSlug);
                }
              }
              break;
            }
            case 'render_request': {
              void handleRenderRequest(msg);
              break;
            }
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      socket.onclose = () => {
        if (runtime.ws === socket) runtime.ws = null;
        set((s) => ({
          bridgeStatus: { ...s.bridgeStatus, wsConnected: false },
        }));
        if (!runtime.disposed && !get().portableMode) {
          const delay = Math.min(5000, 1000 * Math.pow(1.6, runtime.reconnectAttempt));
          runtime.reconnectAttempt++;
          runtime.reconnectTimer = setTimeout(connectWebSocket, delay);
        }
      };

      socket.onerror = () => {
        // onclose handles reconnect
      };
    } catch {
      // Ignore WS construction failure in restricted environments
    }
  };

  const enterPortableMode = async () => {
    runtime.bridgeEnabled = false;
    set((s) => ({
      portableMode: true,
      bridgeStatus: { ...s.bridgeStatus, connected: false, wsConnected: false },
      errorMessage: null,
    }));
    await loadBundledAndStoredBuildings();

    const storage = getSafeStorage();
    const lastSlug = storage?.getItem(STORAGE_ACTIVE_SLUG_KEY) ?? null;
    const targetSlug =
      (lastSlug && runtime.localBlueprints.has(lastSlug) ? lastSlug : null) ??
      (runtime.localBlueprints.has('goldshire-inn-poly') ? 'goldshire-inn-poly' : null) ??
      (runtime.localBlueprints.has('timber-belfry') ? 'timber-belfry' : null) ??
      runtime.localBlueprints.keys().next().value ??
      null;

    if (targetSlug) {
      const bp = runtime.localBlueprints.get(targetSlug)!;
      const st = runtime.localStates.get(targetSlug) ?? createDefaultStudioState(bp);
      const refFallback = runtime.localReferences.get(targetSlug) ?? null;
      get().loadBuildingLocal(bp, st, refFallback);
    }
  };

  return {
    loadBuildingLocal: (blueprint, studioState, referenceUrl) => {
      runtime.abortInFlightLoad();
      const validatedBp = BuildingBlueprintSchema.parse(blueprint);
      const validatedState = studioState
        ? StudioStateSchema.parse(studioState)
        : createDefaultStudioState(validatedBp);

      runtime.localBlueprints.set(validatedBp.slug, validatedBp);
      runtime.localStates.set(validatedBp.slug, validatedState);
      if (typeof referenceUrl === 'string' && referenceUrl.length > 0) {
        runtime.localReferences.set(validatedBp.slug, referenceUrl);
      }

      runtime.baseReferenceFallback =
        referenceUrl ?? runtime.localReferences.get(validatedBp.slug) ?? null;
      const effectiveRef = resolveEffectiveReferenceUrl(
        validatedBp,
        validatedState,
        runtime.baseReferenceFallback,
      );

      runtime.batchSnapshot = null;
      runtime.batchDirty = false;

      const existingBuildings = get().buildings;
      const summary = summaryFromBlueprint(validatedBp, validatedState.updatedAt);
      const nextBuildings = existingBuildings.some((b) => b.slug === validatedBp.slug)
        ? existingBuildings.map((b) => (b.slug === validatedBp.slug ? summary : b))
        : [...existingBuildings, summary];

      const storage = getSafeStorage();
      if (storage && get().portableMode) {
        try {
          storage.setItem(STORAGE_ACTIVE_SLUG_KEY, validatedBp.slug);
        } catch {
          // ignore storage failure
        }
      }
      get().sceneController?.setAvailableTextures?.(null, []);

      const derived = deriveUsedMaterialSlotsFromData(validatedBp, validatedState);
      set({
        buildings: nextBuildings,
        activeSlug: validatedBp.slug,
        blueprint: validatedBp,
        studioState: validatedState,
        referenceUrl: effectiveRef,
        referencePreviewOpen: Boolean(effectiveRef),
        usedMaterialSlots: derived.slots,
        materialSlotCounts: derived.counts,
        hoveredMaterialSlot: null,
        pbrPreviews: {},
        pbrPreviewTextureUrls: {},
        selectedElementId: null,
        selectedElementIds: [],
        selectionAnchorId: null,
        selectedGroupId: null,
        selectedGroupIds: [],
        hoveredElementId: null,
        historyPast: [],
        historyFuture: [],
        canUndo: false,
        canRedo: false,
        isLoading: false,
        errorMessage: null,
      });
    },

    initBridge: async () => {
      runtime.disposed = false;
      set({ isLoading: true, errorMessage: null });

      if (
        !runtime.beforeUnloadListener &&
        typeof window !== 'undefined' &&
        typeof window.addEventListener === 'function'
      ) {
        runtime.beforeUnloadListener = () => {
          if (runtime.saveTimer === null) return;
          clearTimeout(runtime.saveTimer);
          runtime.saveTimer = null;
          const slug = get().activeSlug;
          const st = get().studioState;
          if (!slug || !st) return;
          if (get().portableMode) {
            persistPortableState(slug, st);
            return;
          }
          if (!runtime.bridgeEnabled || typeof fetch !== 'function') return;
          const payload: StudioState = {
            ...st,
            updatedAt: st.updatedAt ?? new Date().toISOString(),
          };
          void fetch(`/api/buildings/${encodeURIComponent(slug)}/studio-state`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            keepalive: true,
          }).catch(() => {});
        };
        window.addEventListener('beforeunload', runtime.beforeUnloadListener);
      }

      const isFileProtocol =
        typeof window !== 'undefined' && window.location.protocol === 'file:';

      if (IS_PORTABLE_BUILD || isFileProtocol) {
        await enterPortableMode();
        set({ isLoading: false });
        return;
      }

      runtime.bridgeEnabled = true;

      try {
        const applyStatusPayload = (statusData: Record<string, unknown>) => {
          set((s) => ({
            bridgeStatus: {
              ...s.bridgeStatus,
              connected: true,
              connectedClients:
                typeof statusData.connectedClients === 'number'
                  ? statusData.connectedClients
                  : 0,
              activeSlug:
                typeof statusData.activeSlug === 'string' ? statusData.activeSlug : null,
              bridgeUrl:
                typeof statusData.bridgeUrl === 'string'
                  ? statusData.bridgeUrl
                  : s.bridgeStatus.bridgeUrl,
              mcpCommand:
                typeof statusData.mcpCommand === 'string'
                  ? statusData.mcpCommand
                  : s.bridgeStatus.mcpCommand,
              isPortableApp: Boolean(statusData.isPortableApp),
              rootDir:
                typeof statusData.rootDir === 'string' ? statusData.rootDir : undefined,
              mcpLaunchCommand:
                typeof statusData.mcpLaunchCommand === 'string'
                  ? statusData.mcpLaunchCommand
                  : undefined,
              mcpConfigSnippet:
                typeof statusData.mcpConfigSnippet === 'string'
                  ? statusData.mcpConfigSnippet
                  : undefined,
            },
          }));
        };

        const bootstrapRes = await fetch('/api/bootstrap').catch(() => null);
        if (bootstrapRes && bootstrapRes.ok) {
          const data = await bootstrapRes.json();
          set({ portableMode: false });
          if (data.status && typeof data.status === 'object') {
            applyStatusPayload(data.status as Record<string, unknown>);
          }
          const buildings: BuildingSummary[] = Array.isArray(data.buildings)
            ? data.buildings
            : [];
          set({ buildings });

          if (data.activeBuilding && data.activeBuilding.blueprint) {
            const ab = data.activeBuilding;
            const bp = parseTrustedServerBlueprint(ab.blueprint);
            const st = ab.studioState
              ? StudioStateSchema.parse(ab.studioState)
              : createDefaultStudioState(bp);
            const serverRef: string | null =
              typeof ab.referenceUrl === 'string' && ab.referenceUrl.length > 0
                ? ab.referenceUrl
                : null;
            const abTextures: string[] = Array.isArray(ab.textures) ? ab.textures : [];
            const abAssets: string[] = Array.isArray(ab.assets) ? ab.assets : [];
            runtime.cacheBuildingResponse(bp.slug, {
              blueprint: bp,
              studioState: st,
              textures: abTextures,
              assets: abAssets,
              referenceUrl: serverRef,
            });
            runtime.baseReferenceFallback = serverRef;
            const effectiveRef = resolveEffectiveReferenceUrl(bp, st, serverRef);
            runtime.batchSnapshot = null;
            runtime.batchDirty = false;
            const derived = deriveUsedMaterialSlotsFromData(bp, st);
            get().sceneController?.setAvailableTextures?.(bp.slug, abTextures);
            set({
              activeSlug: bp.slug,
              blueprint: bp,
              studioState: st,
              textures: abTextures,
              assets: abAssets,
              referenceUrl: effectiveRef,
              referencePreviewOpen: Boolean(effectiveRef),
              usedMaterialSlots: derived.slots,
              materialSlotCounts: derived.counts,
              hoveredMaterialSlot: null,
              pbrPreviews: {},
              pbrPreviewTextureUrls: {},
              selectedElementId: null,
              selectedElementIds: [],
              selectionAnchorId: null,
              selectedGroupId: null,
              selectedGroupIds: [],
              hoveredElementId: null,
              historyPast: [],
              historyFuture: [],
              canUndo: false,
              canRedo: false,
            });
            sendWs({ type: 'active_building', slug: bp.slug });
          } else {
            const targetSlug =
              get().bridgeStatus.activeSlug ??
              (buildings.find((b) => b.slug === 'goldshire-inn-poly')?.slug ??
                buildings.find((b) => b.slug === 'timber-belfry')?.slug ??
                buildings[0]?.slug ??
                null);
            if (targetSlug) {
              await get().loadBuilding(targetSlug);
            } else if (!get().blueprint) {
              await enterPortableMode();
              return;
            }
          }

          connectWebSocket();
          if (!runtime.disposed && buildings.length > 1 && typeof window !== 'undefined') {
            if (runtime.prefetchTimer) clearTimeout(runtime.prefetchTimer);
            runtime.prefetchTimer = setTimeout(() => {
              runtime.prefetchTimer = null;
              if (runtime.disposed || get().portableMode || !runtime.bridgeEnabled) return;
              const current = get().activeSlug;
              const nextSummary = buildings.find((b) => b.slug !== current);
              if (!nextSummary || runtime.buildingResponseCache.has(nextSummary.slug)) return;
              fetch(`/api/buildings/${encodeURIComponent(nextSummary.slug)}`)
                .then((r) => (r.ok ? r.json() : null))
                .then((nextData) => {
                  if (runtime.disposed || !nextData?.blueprint) return;
                  if (runtime.buildingResponseCache.has(nextSummary.slug)) return;
                  const nBp = parseTrustedServerBlueprint(nextData.blueprint);
                  const nSt = nextData.studioState
                    ? StudioStateSchema.parse(nextData.studioState)
                    : createDefaultStudioState(nBp);
                  runtime.cacheBuildingResponse(nBp.slug, {
                    blueprint: nBp,
                    studioState: nSt,
                    textures: Array.isArray(nextData.textures) ? nextData.textures : [],
                    assets: Array.isArray(nextData.assets) ? nextData.assets : [],
                    referenceUrl:
                      typeof nextData.referenceUrl === 'string' &&
                      nextData.referenceUrl.length > 0
                        ? nextData.referenceUrl
                        : null,
                  });
                })
                .catch(() => {});
            }, 900);
          }
          return;
        }

        const [statusRes, listRes] = await Promise.all([
          fetch('/api/status'),
          fetch('/api/buildings'),
        ]);

        if (!listRes.ok && !statusRes.ok) {
          await enterPortableMode();
          return;
        }

        set({ portableMode: false });

        if (statusRes.ok) {
          const statusData = await statusRes.json();
          applyStatusPayload(statusData as Record<string, unknown>);
        }

        let buildings: BuildingSummary[] = [];
        if (listRes.ok) {
          const listData = await listRes.json();
          buildings = Array.isArray(listData.buildings) ? listData.buildings : [];
          set({ buildings });
        }

        const targetSlug =
          get().bridgeStatus.activeSlug ??
          (buildings.find((b) => b.slug === 'goldshire-inn-poly')?.slug ??
            buildings.find((b) => b.slug === 'timber-belfry')?.slug ??
            buildings[0]?.slug ??
            null);

        if (targetSlug) {
          await get().loadBuilding(targetSlug);
        } else if (!get().blueprint) {
          await enterPortableMode();
          return;
        }

        connectWebSocket();
      } catch {
        await enterPortableMode();
      } finally {
        set({ isLoading: false });
      }
    },

    disposeBridge: () => {
      runtime.disposed = true;
      runtime.abortInFlightLoad();
      if (
        runtime.beforeUnloadListener &&
        typeof window !== 'undefined' &&
        typeof window.removeEventListener === 'function'
      ) {
        window.removeEventListener('beforeunload', runtime.beforeUnloadListener);
        runtime.beforeUnloadListener = null;
      }
      if (runtime.prefetchTimer) {
        clearTimeout(runtime.prefetchTimer);
        runtime.prefetchTimer = null;
      }
      if (runtime.saveTimer) {
        clearTimeout(runtime.saveTimer);
        runtime.saveTimer = null;
      }
      if (runtime.reconnectTimer) {
        clearTimeout(runtime.reconnectTimer);
        runtime.reconnectTimer = null;
      }
      if (runtime.ws) {
        runtime.ws.close();
        runtime.ws = null;
      }
    },

    fetchBuildings: async () => {
      if (get().portableMode || !runtime.bridgeEnabled) {
        syncLocalBuildingsList();
        return;
      }
      try {
        const res = await fetch('/api/buildings');
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data.buildings)) {
          set({ buildings: data.buildings });
        }
      } catch {
        // Offline — ignore
      }
    },

    loadBuilding: async (slug) => {
      const requestId = ++runtime.loadBuildingSeq;
      if (runtime.activeLoadAbortController) {
        runtime.activeLoadAbortController.abort();
        runtime.activeLoadAbortController = null;
      }

      const prevSlug = get().activeSlug;
      if (get().portableMode || !runtime.bridgeEnabled) {
        if (runtime.saveTimer !== null) {
          clearTimeout(runtime.saveTimer);
          runtime.saveTimer = null;
          const prevSt = get().studioState;
          if (prevSlug && prevSlug !== slug && prevSt) {
            persistPortableState(prevSlug, prevSt);
          }
        }
        const bp = runtime.localBlueprints.get(slug);
        if (!bp) {
          get().pushToast('error', `Здание «${slug}» не найдено`);
          return false;
        }
        const st = runtime.localStates.get(slug) ?? createDefaultStudioState(bp);
        const refFallback = runtime.localReferences.get(slug) ?? null;
        get().loadBuildingLocal(bp, st, refFallback);
        return true;
      }

      // Flush pending autosave for the outgoing building (or cancel stale timer on reload)
      if (runtime.saveTimer !== null) {
        clearTimeout(runtime.saveTimer);
        runtime.saveTimer = null;
        if (prevSlug && prevSlug !== slug) {
          const prevSt = get().studioState;
          if (prevSt) {
            const cachedPrev = runtime.buildingResponseCache.get(prevSlug);
            if (cachedPrev) {
              runtime.cacheBuildingResponse(prevSlug, { ...cachedPrev, studioState: prevSt });
            }
          }
          void get().saveStudioStateNow();
        }
      }

      const cached = runtime.buildingResponseCache.get(slug);
      if (cached) {
        runtime.cacheBuildingResponse(slug, cached);
        const effectiveRef = resolveEffectiveReferenceUrl(
          cached.blueprint,
          cached.studioState,
          cached.referenceUrl,
        );
        runtime.baseReferenceFallback = cached.referenceUrl;
        runtime.batchSnapshot = null;
        runtime.batchDirty = false;
        const derived = deriveUsedMaterialSlotsFromData(cached.blueprint, cached.studioState);
        get().sceneController?.setAvailableTextures?.(cached.blueprint.slug, cached.textures);
        set({
          activeSlug: cached.blueprint.slug,
          blueprint: cached.blueprint,
          studioState: cached.studioState,
          textures: cached.textures,
          assets: cached.assets,
          referenceUrl: effectiveRef,
          referencePreviewOpen: Boolean(effectiveRef),
          usedMaterialSlots: derived.slots,
          materialSlotCounts: derived.counts,
          hoveredMaterialSlot: null,
          pbrPreviews: {},
          pbrPreviewTextureUrls: {},
          selectedElementId: null,
          selectedElementIds: [],
          selectionAnchorId: null,
          selectedGroupId: null,
          selectedGroupIds: [],
          hoveredElementId: null,
          historyPast: [],
          historyFuture: [],
          canUndo: false,
          canRedo: false,
          isLoading: false,
          errorMessage: null,
        });
        sendWs({ type: 'active_building', slug: cached.blueprint.slug });
        return true;
      }

      const controller = new AbortController();
      runtime.activeLoadAbortController = controller;
      set({ isLoading: true, errorMessage: null });
      try {
        const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}`, {
          signal: controller.signal,
        });
        if (requestId !== runtime.loadBuildingSeq) {
          if (runtime.activeLoadAbortController === controller) {
            runtime.activeLoadAbortController = null;
          }
          return false;
        }
        if (!res.ok) {
          throw new Error(`Не удалось загрузить здание «${slug}» (HTTP ${res.status})`);
        }
        const data = await res.json();
        if (requestId !== runtime.loadBuildingSeq) {
          if (runtime.activeLoadAbortController === controller) {
            runtime.activeLoadAbortController = null;
          }
          return false;
        }
        const bp = parseTrustedServerBlueprint(data.blueprint);
        const st = data.studioState
          ? StudioStateSchema.parse(data.studioState)
          : createDefaultStudioState(bp);
        const serverRef: string | null =
          typeof data.referenceUrl === 'string' && data.referenceUrl.length > 0
            ? data.referenceUrl
            : null;
        const texturesList: string[] = Array.isArray(data.textures) ? data.textures : [];
        const assetsList: string[] = Array.isArray(data.assets) ? data.assets : [];

        if (runtime.activeLoadAbortController === controller) {
          runtime.activeLoadAbortController = null;
        }

        runtime.cacheBuildingResponse(bp.slug, {
          blueprint: bp,
          studioState: st,
          textures: texturesList,
          assets: assetsList,
          referenceUrl: serverRef,
        });

        runtime.baseReferenceFallback = serverRef;
        const effectiveRef = resolveEffectiveReferenceUrl(bp, st, serverRef);

        runtime.batchSnapshot = null;
        runtime.batchDirty = false;
        const derived = deriveUsedMaterialSlotsFromData(bp, st);
        get().sceneController?.setAvailableTextures?.(bp.slug, texturesList);
        set({
          activeSlug: bp.slug,
          blueprint: bp,
          studioState: st,
          textures: texturesList,
          assets: assetsList,
          referenceUrl: effectiveRef,
          referencePreviewOpen: Boolean(effectiveRef),
          usedMaterialSlots: derived.slots,
          materialSlotCounts: derived.counts,
          hoveredMaterialSlot: null,
          pbrPreviews: {},
          pbrPreviewTextureUrls: {},
          selectedElementId: null,
          selectedElementIds: [],
          selectionAnchorId: null,
          selectedGroupId: null,
          selectedGroupIds: [],
          hoveredElementId: null,
          historyPast: [],
          historyFuture: [],
          canUndo: false,
          canRedo: false,
          isLoading: false,
        });
        sendWs({ type: 'active_building', slug: bp.slug });
        return true;
      } catch (err) {
        if (runtime.activeLoadAbortController === controller) {
          runtime.activeLoadAbortController = null;
        }
        if (
          requestId !== runtime.loadBuildingSeq ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return false;
        }
        const message = err instanceof Error ? err.message : String(err);
        set({ isLoading: false, errorMessage: message });
        get().pushToast('error', message);
        return false;
      }
    },

    createNewBuilding: async ({ slug, name, width, depth, cloneFromCurrent }) => {
      try {
        const currentBp = get().blueprint;
        const currentSt = get().studioState;

        let nextBp: BuildingBlueprint;
        if (cloneFromCurrent && currentBp) {
          nextBp = currentSt
            ? createBakedCopyBlueprint(currentBp, currentSt, slug, name)
            : BuildingBlueprintSchema.parse({
                ...cloneState(currentBp),
                slug,
                name,
              });
        } else {
          nextBp = BuildingBlueprintSchema.parse({
            slug,
            name,
            footprint: { width, depth },
            elements: [
              {
                id: 'base-1',
                name: 'Каменный фундамент',
                type: 'masonry_base',
                category: 'structure',
                position: [0, 0, 0],
                params: { width, depth, height: 0.45, grassInset: true },
              },
              {
                id: 'wall-1',
                name: 'Основной корпус',
                type: 'facade_wall',
                category: 'structure',
                position: [0, 0.45, 0],
                params: {
                  width: Math.max(1.4, width - 1.2),
                  height: 2.0,
                  depth: Math.max(1.2, depth - 1.2),
                  openings: {
                    front: [{ rowY: 0.65, count: 2, width: 0.36, height: 0.54, style: 'arched' }],
                  },
                },
              },
            ],
          });
        }

        if (!get().portableMode && runtime.bridgeEnabled && get().bridgeStatus.connected) {
          const res = await fetch(`/api/buildings/${encodeURIComponent(nextBp.slug)}/blueprint`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ blueprint: nextBp, resetUserOverrides: true }),
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            throw new Error(errBody.error || `HTTP ${res.status}`);
          }
          const data = await res.json();
          runtime.invalidateBuildingResponseCache(nextBp.slug);
          get().loadBuildingLocal(
            BuildingBlueprintSchema.parse(data.blueprint),
            StudioStateSchema.parse(data.studioState),
            null,
          );
          sendWs({ type: 'active_building', slug: nextBp.slug });
          await get().fetchBuildings();
        } else {
          const freshState = createDefaultStudioState(nextBp);
          persistPortableBuilding(nextBp);
          persistPortableState(nextBp.slug, freshState);
          syncLocalBuildingsList();
          get().loadBuildingLocal(nextBp, freshState, null);
        }

        get().pushToast('success', `Здание «${name}» создано`);
        return { ok: true };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        get().pushToast('error', `Ошибка создания: ${error}`);
        return { ok: false, error };
      }
    },

    deleteBuilding: async (slug) => {
      const list = get().buildings;
      if (list.length <= 1) {
        const error = 'Нельзя удалить последнее здание';
        get().pushToast('warning', error);
        return { ok: false, error };
      }

      const targetSummary = list.find((b) => b.slug === slug);
      const targetLabel = targetSummary?.name ?? slug;

      if (runtime.saveTimer !== null && get().activeSlug === slug) {
        clearTimeout(runtime.saveTimer);
        runtime.saveTimer = null;
      }

      if (get().portableMode || !runtime.bridgeEnabled) {
        if (!runtime.localBlueprints.has(slug)) {
          const error = `Здание «${slug}» не найдено`;
          get().pushToast('error', error);
          return { ok: false, error };
        }
        runtime.localBlueprints.delete(slug);
        runtime.localStates.delete(slug);
        runtime.localReferences.delete(slug);

        if (get().portableMode) {
          const savedBps = readStorageJson<Record<string, BuildingBlueprint>>(
            STORAGE_BUILDINGS_KEY,
            {},
          );
          delete savedBps[slug];
          writeStorageJson(STORAGE_BUILDINGS_KEY, savedBps);

          const savedSts = readStorageJson<Record<string, StudioState>>(STORAGE_STATES_KEY, {});
          delete savedSts[slug];
          writeStorageJson(STORAGE_STATES_KEY, savedSts);
        }

        syncLocalBuildingsList();
        if (get().activeSlug === slug) {
          const nextSlug = runtime.localBlueprints.keys().next().value ?? null;
          if (nextSlug) {
            await get().loadBuilding(nextSlug);
          }
        }
        get().pushToast('success', `Здание «${targetLabel}» удалено`);
        return { ok: true };
      }

      try {
        const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}`, {
          method: 'DELETE',
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(body.error || `HTTP ${res.status}`);
        }

        runtime.invalidateBuildingResponseCache(slug);
        const nextBuildings: BuildingSummary[] = Array.isArray(body.buildings)
          ? body.buildings
          : get().buildings.filter((b) => b.slug !== slug);
        set({ buildings: nextBuildings });

        if (get().activeSlug === slug) {
          const nextSlug = nextBuildings[0]?.slug ?? null;
          if (nextSlug) {
            await get().loadBuilding(nextSlug);
          }
        }

        get().pushToast('success', `Здание «${targetLabel}» удалено`);
        return { ok: true };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        get().pushToast('error', `Не удалось удалить здание: ${error}`);
        return { ok: false, error };
      }
    },

    saveStudioStateNow: async () => {
      const slug = get().activeSlug;
      const st = get().studioState;
      if (!slug || !st) return;

      if (get().portableMode) {
        persistPortableState(slug, st);
        return;
      }

      if (!runtime.bridgeEnabled) return;

      runtime.invalidateBuildingResponseCache(slug);
      const payload: StudioState = {
        ...st,
        updatedAt: st.updatedAt ?? new Date().toISOString(),
      };
      runtime.lastSentStudioJson = stripUpdatedAt(payload);
      runtime.inFlightSaves++;
      set({ isSaving: true });
      try {
        const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}/studio-state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const body = await res.json().catch(() => null);
          if (body?.studioState?.updatedAt) {
            runtime.lastSavedServerUpdatedAt = body.studioState.updatedAt;
          }
          const curBp = get().blueprint;
          if (curBp && curBp.slug === slug) {
            const savedSt = body?.studioState
              ? (StudioStateSchema.safeParse(body.studioState).data ?? payload)
              : payload;
            runtime.cacheBuildingResponse(slug, {
              blueprint: curBp,
              studioState: savedSt,
              textures: get().textures,
              assets: get().assets,
              referenceUrl: runtime.baseReferenceFallback,
            });
          }
          set({ lastSavedAt: new Date().toISOString() });
        } else {
          const now = Date.now();
          if (now - runtime.lastSaveErrorToastAt > 5000) {
            runtime.lastSaveErrorToastAt = now;
            get().pushToast(
              'warning',
              `Не удалось сохранить правки (HTTP ${res.status})`,
            );
          }
        }
      } catch {
        const now = Date.now();
        if (now - runtime.lastSaveErrorToastAt > 5000) {
          runtime.lastSaveErrorToastAt = now;
          get().pushToast(
            'warning',
            'Нет связи с сервером: автосохранение не выполнено',
          );
        }
      } finally {
        runtime.inFlightSaves = Math.max(0, runtime.inFlightSaves - 1);
        if (runtime.inFlightSaves === 0) {
          set({ isSaving: false });
        }
      }
    },

    registerSceneController: (controller) => {
      set({ sceneController: controller });
      if (controller) {
        const { activeSlug, textures, portableMode } = get();
        controller.setAvailableTextures?.(portableMode ? null : activeSlug, textures);
      }
    },

    uploadReferenceImage: async (file) => {
      if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !file.type.startsWith('image/')) {
        const error = 'Поддерживаются изображения PNG, JPEG и WEBP';
        get().pushToast('warning', error);
        return { ok: false, error };
      }

      const slug = get().activeSlug;
      if (!get().portableMode && runtime.bridgeEnabled && slug && get().bridgeStatus.connected) {
        try {
          const formData = new FormData();
          formData.append('file', file);
          const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}/reference`, {
            method: 'POST',
            body: formData,
          });
          if (res.ok) {
            const data = await res.json();
            const url = String(data.url);
            runtime.baseReferenceFallback = url;
            const cachedRef = runtime.buildingResponseCache.get(slug);
            if (cachedRef) {
              runtime.cacheBuildingResponse(slug, { ...cachedRef, referenceUrl: url });
            }
            get().setReferenceImage(url);
            get().pushToast('success', 'Референс загружен');
            return { ok: true, url };
          }
        } catch {
          // Fall through to local Data URL fallback
        }
      }

      try {
        const dataUrl = await readFileAsDataUrl(file);
        if (slug) {
          runtime.localReferences.set(slug, dataUrl);
        }
        runtime.baseReferenceFallback = dataUrl;
        get().setReferenceImage(dataUrl);
        get().pushToast('success', 'Референс загружен локально');
        return { ok: true, url: dataUrl };
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Не удалось загрузить референс';
        get().pushToast('error', error);
        return { ok: false, error };
      }
    },

    clearReferenceImage: async () => {
      const slug = get().activeSlug;
      if (!get().portableMode && runtime.bridgeEnabled && slug && get().bridgeStatus.connected) {
        try {
          await fetch(`/api/buildings/${encodeURIComponent(slug)}/reference`, {
            method: 'DELETE',
          });
        } catch {
          // Ignore network error, still clear local state
        }
      }
      if (slug) {
        runtime.localReferences.delete(slug);
        const cachedRef = runtime.buildingResponseCache.get(slug);
        if (cachedRef) {
          runtime.cacheBuildingResponse(slug, { ...cachedRef, referenceUrl: null });
        }
      }
      runtime.baseReferenceFallback = null;
      get().setReferenceImage(null);
      get().pushToast('info', 'Референс удалён');
    },

    uploadTexture: async (file) => {
      const slug = get().activeSlug;
      if (!get().portableMode && runtime.bridgeEnabled && slug && get().bridgeStatus.connected) {
        try {
          const formData = new FormData();
          formData.append('file', file);
          const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}/textures`, {
            method: 'POST',
            body: formData,
          });
          if (res.ok) {
            const data = await res.json();
            const nextTextures = get().textures.includes(data.filename)
              ? get().textures
              : [...get().textures, data.filename];
            get().sceneController?.setAvailableTextures?.(slug, nextTextures);
            set({ textures: nextTextures });
            const cached = runtime.buildingResponseCache.get(slug);
            if (cached) {
              runtime.cacheBuildingResponse(slug, { ...cached, textures: nextTextures });
            }
            return { filename: data.filename, url: data.url };
          }
        } catch {
          // Fall through to local data URL fallback
        }
      }
      const dataUrl = await readFileAsDataUrl(file);
      return { filename: file.name, url: dataUrl };
    },

    uploadGlbAsset: async (file) => {
      const slug = get().activeSlug;
      let url: string;
      let filename = file.name;

      if (!get().portableMode && runtime.bridgeEnabled && slug && get().bridgeStatus.connected) {
        try {
          const formData = new FormData();
          formData.append('file', file);
          const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}/assets`, {
            method: 'POST',
            body: formData,
          });
          if (res.ok) {
            const data = await res.json();
            filename = data.filename;
            url = data.url;
            const nextAssets = get().assets.includes(data.filename)
              ? get().assets
              : [...get().assets, data.filename];
            set({ assets: nextAssets });
            const cached = runtime.buildingResponseCache.get(slug);
            if (cached) {
              runtime.cacheBuildingResponse(slug, { ...cached, assets: nextAssets });
            }
          } else {
            url = URL.createObjectURL(file);
          }
        } catch {
          url = URL.createObjectURL(file);
        }
      } else {
        url = URL.createObjectURL(file);
      }

      const cleanName = filename.replace(/\.(glb|gltf)$/i, '');
      const elementId = get().addUserElement({
        id: `glb-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'mesh'}`,
        name: `GLB: ${cleanName}`,
        type: 'glb_mesh',
        category: 'prop',
        position: [0, 0.45, 0],
        params: { url, targetHeight: 1.2, centerBottom: true },
      });
      get().pushToast('success', `Импортирована модель «${filename}»`);
      return { filename, url, elementId };
    },

    bakeCopyToNewBuilding: async (customName) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return { ok: false, error: 'Нет активного чертежа' };

      const existingSlugs = new Set<string>([
        ...get().buildings.map((b) => b.slug),
        ...runtime.localBlueprints.keys(),
        bp.slug,
      ]);
      const { newSlug, newName } = generateCopySlugAndName(bp, existingSlugs, customName);

      try {
        if (!get().portableMode && runtime.bridgeEnabled && get().bridgeStatus.connected) {
          const trimmedCustom = customName?.trim();
          const res = await fetch(`/api/buildings/${encodeURIComponent(bp.slug)}/bake-copy`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...(trimmedCustom ? { newName: trimmedCustom } : {}),
              studioState: st,
            }),
          });
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `HTTP ${res.status}`);
          }
          const data = await res.json();
          const bakedBp = BuildingBlueprintSchema.parse(data.blueprint);
          const freshState = data.studioState
            ? StudioStateSchema.parse(data.studioState)
            : StudioStateSchema.parse({
                ...createDefaultStudioState(bakedBp),
                camera: cloneState(st.camera),
                backdrop: st.backdrop,
                showGrid: st.showGrid,
                buildingRotationY: 0,
              });

          const inheritedRef =
            typeof data.referenceUrl === 'string' && data.referenceUrl.length > 0
              ? data.referenceUrl
              : get().referenceUrl;

          runtime.batchSnapshot = null;
          runtime.batchDirty = false;
          runtime.baseReferenceFallback = inheritedRef;

          const derived = deriveUsedMaterialSlotsFromData(bakedBp, freshState);
          runtime.abortInFlightLoad();
          runtime.invalidateBuildingResponseCache(bakedBp.slug);
          const copiedTextures = [...get().textures];
          get().sceneController?.setAvailableTextures?.(bakedBp.slug, copiedTextures);
          set({
            activeSlug: bakedBp.slug,
            blueprint: bakedBp,
            studioState: freshState,
            textures: copiedTextures,
            referenceUrl: resolveEffectiveReferenceUrl(bakedBp, freshState, inheritedRef),
            usedMaterialSlots: derived.slots,
            materialSlotCounts: derived.counts,
            hoveredMaterialSlot: null,
            pbrPreviews: {},
            pbrPreviewTextureUrls: {},
            selectedElementId: null,
            selectedElementIds: [],
            selectionAnchorId: null,
            selectedGroupId: null,
            selectedGroupIds: [],
            hoveredElementId: null,
            historyPast: [],
            historyFuture: [],
            canUndo: false,
            canRedo: false,
            isLoading: false,
            lastSavedAt: new Date().toISOString(),
          });

          sendWs({ type: 'active_building', slug: bakedBp.slug });
          await get().fetchBuildings();
          get().pushToast(
            'success',
            `Создана запечённая копия «${bakedBp.name}» — исходник сохранён без изменений`,
          );
          return { ok: true, slug: bakedBp.slug, blueprint: bakedBp };
        }

        // Portable / Offline / Local non-destructive bake-as-copy
        // Ensure original stays untouched in local registry
        if (!runtime.localBlueprints.has(bp.slug)) {
          runtime.localBlueprints.set(bp.slug, bp);
        }

        const bakedBp = createBakedCopyBlueprint(bp, st, newSlug, newName);
        const inheritedRef = get().referenceUrl;
        const freshState: StudioState = StudioStateSchema.parse({
          ...createDefaultStudioState(bakedBp),
          camera: cloneState(st.camera),
          backdrop: st.backdrop,
          showGrid: st.showGrid,
          buildingRotationY: 0,
          referenceImage: st.referenceImage !== undefined ? st.referenceImage : undefined,
          updatedAt: new Date().toISOString(),
        });

        persistPortableBuilding(bakedBp);
        persistPortableState(bakedBp.slug, freshState);
        if (inheritedRef) {
          runtime.localReferences.set(bakedBp.slug, inheritedRef);
        }
        syncLocalBuildingsList();

        runtime.batchSnapshot = null;
        runtime.batchDirty = false;
        runtime.baseReferenceFallback = inheritedRef;

        const derived = deriveUsedMaterialSlotsFromData(bakedBp, freshState);
        runtime.abortInFlightLoad();
        get().sceneController?.setAvailableTextures?.(null, []);
        set({
          activeSlug: bakedBp.slug,
          blueprint: bakedBp,
          studioState: freshState,
          referenceUrl: resolveEffectiveReferenceUrl(bakedBp, freshState, inheritedRef),
          usedMaterialSlots: derived.slots,
          materialSlotCounts: derived.counts,
          hoveredMaterialSlot: null,
          pbrPreviews: {},
          pbrPreviewTextureUrls: {},
          selectedElementId: null,
          selectedElementIds: [],
          selectionAnchorId: null,
          selectedGroupId: null,
          selectedGroupIds: [],
          hoveredElementId: null,
          historyPast: [],
          historyFuture: [],
          canUndo: false,
          canRedo: false,
          isLoading: false,
          lastSavedAt: new Date().toISOString(),
        });

        const storage = getSafeStorage();
        if (storage && get().portableMode) {
          try {
            storage.setItem(STORAGE_ACTIVE_SLUG_KEY, bakedBp.slug);
          } catch {
            // ignore
          }
        }

        get().pushToast(
          'success',
          `Создана запечённая копия «${bakedBp.name}» — исходник сохранён без изменений`,
        );
        return { ok: true, slug: bakedBp.slug, blueprint: bakedBp };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        get().pushToast('error', `Не удалось создать запечённую копию: ${error}`);
        return { ok: false, error };
      }
    },

    resetManualEdits: () => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return;

      runtime.invalidateBuildingResponseCache(bp.slug);
      const clean = createDefaultStudioState(bp);
      commitStudioState((current) => ({
        ...current,
        detailLevel: clean.detailLevel,
        buildingRotationY: 0,
        lighting: clean.lighting,
        materialOverrides: {},
        materialLabels: {},
        elementOverrides: {},
        groups: {},
        userAddedElements: [],
      }));
      get().sceneController?.setBuildingRotationY?.(0);
      set({
        selectedElementId: null,
        selectedElementIds: [],
        selectionAnchorId: null,
        selectedGroupId: null,
        selectedGroupIds: [],
      });
      get().pushToast('info', 'Ручные правки сброшены (можно отменить Ctrl+Z)');
    },

    applyBlueprintJson: async (jsonText) => {
      try {
        const parsedRaw = JSON.parse(jsonText);
        const nextBp = BuildingBlueprintSchema.parse(parsedRaw);
        const prevSt = get().studioState;
        const nextSt = prevSt
          ? preserveValidOverrides(nextBp, prevSt)
          : createDefaultStudioState(nextBp);

        if (!get().portableMode && runtime.bridgeEnabled && get().bridgeStatus.connected) {
          const res = await fetch(`/api/buildings/${encodeURIComponent(nextBp.slug)}/blueprint`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ blueprint: nextBp, resetUserOverrides: false }),
          });
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `HTTP ${res.status}`);
          }
        } else {
          persistPortableBuilding(nextBp);
          persistPortableState(nextBp.slug, nextSt);
          syncLocalBuildingsList();
        }

        const liveJsonIds = new Set<string>([
          ...nextBp.elements.map((e) => e.id),
          ...nextSt.userAddedElements.map((e) => e.id),
        ]);
        const effJson = resolveEffectiveGroups(nextBp, nextSt);
        const prevGrps =
          get().selectedGroupIds.length > 0
            ? get().selectedGroupIds
            : get().selectedGroupId
              ? [get().selectedGroupId!]
              : [];
        const nextGrpIds = prevGrps.filter((gid) => Boolean(effJson.groups[gid]));
        const nextGrp = nextGrpIds.length === 1 ? nextGrpIds[0] : null;
        const nextIds =
          nextGrpIds.length > 0
            ? Array.from(
                new Set(
                  nextGrpIds.flatMap((gid) =>
                    collectAllGroupMemberIds(gid, effJson.groups),
                  ),
                ),
              )
            : get().selectedElementIds.filter(
                (id) => liveJsonIds.has(id) && !nextSt.elementOverrides[id]?.deleted,
              );
        const nextPrimary = nextGrpIds.length > 0 ? null : (nextIds[nextIds.length - 1] ?? null);
        const derived = deriveUsedMaterialSlotsFromData(nextBp, nextSt);
        runtime.abortInFlightLoad();
        runtime.invalidateBuildingResponseCache(nextBp.slug);
        set({
          activeSlug: nextBp.slug,
          blueprint: nextBp,
          studioState: nextSt,
          usedMaterialSlots: derived.slots,
          materialSlotCounts: derived.counts,
          selectedGroupId: nextGrp,
          selectedGroupIds: nextGrpIds,
          selectedElementIds: nextIds,
          selectedElementId: nextPrimary,
          selectionAnchorId: nextPrimary,
          isLoading: false,
          lastSavedAt: new Date().toISOString(),
        });
        void get().fetchBuildings();
        get().pushToast('success', 'JSON чертежа применён');
        return { ok: true };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        return { ok: false, error };
      }
    },

    importBlueprintFile: async (file) => {
      try {
        const text = await file.text();
        const parsedRaw = JSON.parse(text);
        const nextBp = BuildingBlueprintSchema.parse(parsedRaw);
        const freshState = createDefaultStudioState(nextBp);

        if (!get().portableMode && runtime.bridgeEnabled && get().bridgeStatus.connected) {
          const res = await fetch(`/api/buildings/${encodeURIComponent(nextBp.slug)}/blueprint`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ blueprint: nextBp, resetUserOverrides: true }),
          });
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `HTTP ${res.status}`);
          }
          const data = await res.json();
          runtime.invalidateBuildingResponseCache(nextBp.slug);
          get().loadBuildingLocal(
            BuildingBlueprintSchema.parse(data.blueprint),
            data.studioState ? StudioStateSchema.parse(data.studioState) : freshState,
            null,
          );
          sendWs({ type: 'active_building', slug: nextBp.slug });
          await get().fetchBuildings();
        } else {
          persistPortableBuilding(nextBp);
          persistPortableState(nextBp.slug, freshState);
          syncLocalBuildingsList();
          get().loadBuildingLocal(nextBp, freshState, null);
        }

        get().pushToast('success', `Чертёж «${nextBp.name}» импортирован`);
        return { ok: true };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        get().pushToast('error', `Ошибка импорта JSON: ${error}`);
        return { ok: false, error };
      }
    },

    exportBlueprintJson: () => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || typeof document === 'undefined') return;

      // Export clean blueprint (baked with current edits if user prefers, or current blueprint)
      const payload = st ? bakeStudioStateIntoBlueprint(bp, st) : bp;
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${bp.slug}.blueprint.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      get().pushToast('success', `Сохранён файл ${bp.slug}.blueprint.json`);
    },

    saveExportToServer: async (filename, content) => {
      if (get().portableMode) {
        return { ok: false, error: 'Недоступно в портативном режиме' };
      }
      try {
        const isJson = filename.toLowerCase().endsWith('.json');
        let dataUrl = content;
        if (isJson && !content.startsWith('data:')) {
          const bytes = new TextEncoder().encode(content);
          let binary = '';
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
          }
          dataUrl = `data:application/json;base64,${btoa(binary)}`;
        }
        const payload: Record<string, string> = { filename, dataUrl };
        if (isJson && !content.startsWith('data:')) {
          payload.text = content;
        }
        const res = await fetch('/api/exports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        const data = await res.json();
        return { ok: true, path: data.path };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}
