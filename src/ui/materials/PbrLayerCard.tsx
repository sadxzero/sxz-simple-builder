import React from 'react';
import type {
  CustomMaterialOverride,
  CustomTextureParamPatch,
  MaterialPbrBlendMode,
  MaterialPbrLayer,
  MaterialSlotName,
} from '../../types/blueprint';
import { TexturePBRPanel } from '../TexturePBRPanel';
import type { MaterialEditScope } from './materialHelpers';

export interface PbrLayerCardProps {
  title: string;
  effectiveScope: MaterialEditScope;
  effectiveSlot: MaterialSlotName;
  effectiveSlotLabel: string;
  activeSlot: MaterialSlotName;
  displayPbrLayer: MaterialPbrLayer;
  displayBasePbrLayer: MaterialPbrLayer;
  colorLayerEnabled: boolean;
  isTextureInherited: boolean;
  sceneTexturedCount: number;
  selectedGroupId: string | null;
  selectedGroupMemberIds: readonly string[];
  selectedElementId: string | null;
  isMultiElement: boolean;
  isMultiGroup: boolean;
  batchElementIds: readonly string[];
  onToggleEnabled: (enabled: boolean) => void;
  onChangeTexture: (nextTex: CustomMaterialOverride['texture']) => void;
  onPatchTextureParams: ((patch: CustomTextureParamPatch) => void) | undefined;
  onChangeBlendMode: (blendMode: MaterialPbrBlendMode) => void;
  onResetBlendMode: () => void;
  onChangeTintStrength: (tintStrength: number) => void;
  onResetTintStrength: () => void;
  onUploadFile: (file: File) => Promise<{ filename: string; url: string }>;
  onBeginBatch: () => void;
  onEndBatch: () => void;
}

export const PbrLayerCard: React.FC<PbrLayerCardProps> = React.memo(
  ({
    title,
    effectiveScope,
    effectiveSlot,
    effectiveSlotLabel,
    activeSlot,
    displayPbrLayer,
    displayBasePbrLayer,
    colorLayerEnabled,
    isTextureInherited,
    sceneTexturedCount,
    selectedGroupId,
    selectedGroupMemberIds,
    selectedElementId,
    isMultiElement,
    isMultiGroup,
    batchElementIds,
    onToggleEnabled,
    onChangeTexture,
    onPatchTextureParams,
    onChangeBlendMode,
    onResetBlendMode,
    onChangeTintStrength,
    onResetTintStrength,
    onUploadFile,
    onBeginBatch,
    onEndBatch,
  }) => {
    const targetKey =
      effectiveScope === 'group' && selectedGroupId
        ? (selectedGroupMemberIds[0] ?? `group:${selectedGroupId}`)
        : effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds[0]
          ? batchElementIds[0]
          : effectiveScope === 'element' && selectedElementId
            ? selectedElementId
            : activeSlot;

    const altKeys =
      effectiveScope === 'group' && selectedGroupId
        ? [
            ...selectedGroupMemberIds.slice(1, 3),
            `group:${selectedGroupId}`,
            ...(isTextureInherited ? [`slot:${effectiveSlot}`] : []),
          ]
        : effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds[0]
          ? [
              ...batchElementIds.slice(1, 3),
              ...(isTextureInherited ? [`slot:${effectiveSlot}`] : []),
            ]
          : effectiveScope === 'element' && selectedElementId
            ? [
                `element:${selectedElementId}`,
                `${selectedElementId}:${effectiveSlot}`,
                ...(isTextureInherited ? [`slot:${effectiveSlot}`] : []),
              ]
            : [`slot:${activeSlot}`];

    return (
      <section>
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
            <input
              type="checkbox"
              checked={displayPbrLayer.enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
              className="studio-check shrink-0"
              aria-label={title}
            />
            <span className="text-[15px] font-semibold text-[#f3f5f8] truncate">
              {title}
            </span>
          </label>
          <span className="text-[13px] text-[#9aa3b2] shrink-0">
            {displayPbrLayer.enabled
              ? displayPbrLayer.texture
                ? displayPbrLayer.blendMode === 'replace'
                  ? 'Замена'
                  : 'Умножение'
                : 'Не задана'
              : 'Выкл'}
          </span>
        </div>

        {displayPbrLayer.enabled && (
          <div className="px-4 pb-4 space-y-2.5">
            {isTextureInherited && (
              <div className="text-[13px] text-[#9aa3b2]">
                {effectiveScope === 'group'
                  ? `Унаследована текстура слота «${effectiveSlotLabel}» (изменения применятся ко всей группе)`
                  : isMultiElement || isMultiGroup
                    ? `Унаследована текстура слота «${effectiveSlotLabel}» (изменения применятся ко всем ${batchElementIds.length} эл.)`
                    : `Унаследована текстура слота «${effectiveSlotLabel}» (изменения применятся только к элементу)`}
              </div>
            )}
            <TexturePBRPanel
              embedded
              lockTextureFile={effectiveScope === 'scene'}
              texturedTargetCount={effectiveScope === 'scene' ? sceneTexturedCount : undefined}
              targetKey={targetKey}
              altKeys={altKeys}
              texture={displayPbrLayer.texture}
              blendMode={displayPbrLayer.blendMode}
              tintStrength={displayPbrLayer.tintStrength}
              defaultBlendMode={displayBasePbrLayer.blendMode}
              defaultTintStrength={displayBasePbrLayer.tintStrength}
              colorLayerEnabled={colorLayerEnabled}
              onChangeTexture={onChangeTexture}
              onPatchTextureParams={onPatchTextureParams}
              onChangeBlendMode={onChangeBlendMode}
              onResetBlendMode={onResetBlendMode}
              onChangeTintStrength={onChangeTintStrength}
              onResetTintStrength={onResetTintStrength}
              onUploadFile={onUploadFile}
              onBeginBatch={onBeginBatch}
              onEndBatch={onEndBatch}
            />
          </div>
        )}
      </section>
    );
  },
);
