import React, { useCallback } from 'react';
import { Box, Folder, Layers, Palette, Pentagon } from 'lucide-react';
import {
  ELEMENT_CATEGORIES,
  MATERIAL_SLOT_NAMES,
  type ArchDetailVariant,
  type ElementCategory,
  type ElementGroup,
  type MaterialSlotName,
} from '../../types/blueprint';
import { isCategoryGroupId } from '../../engine/groupTransform';
import { useStudioStore } from '../../store/studioStore';
import { EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import {
  CATEGORY_META,
  NON_CONVERTIBLE_TO_POLYGON,
  type ArchDetailSliderSpec,
  type OutlinerElementItem,
} from './elementSpecs';
import { ElementTransformPanel } from './ElementTransformPanel';
import { ElementParamsEditor } from './ElementParamsEditor';

export interface SelectedElementPanelProps {
  selectedElement: OutlinerElementItem | null;
  parentGroup?: ElementGroup | null;
  getSlotLabel: (slot: MaterialSlotName) => string;
  deformSection?: React.ReactNode;
  getArchDetailSliders: (variant: ArchDetailVariant) => ArchDetailSliderSpec[];
}

export const SelectedElementPanel: React.FC<SelectedElementPanelProps> = React.memo(
  ({ selectedElement, parentGroup, getSlotLabel, deformSection, getArchDetailSliders }) => {
    const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
    const resetElementOverrideField = useStudioStore((s) => s.resetElementOverrideField);
    const setElementMaterialSlot = useStudioStore((s) => s.setElementMaterialSlot);
    const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
    const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);
    const setActiveTab = useStudioStore((s) => s.setActiveTab);
    const setSelectedGroup = useStudioStore((s) => s.setSelectedGroup);
    const convertElementToPolygonMesh = useStudioStore((s) => s.convertElementToPolygonMesh);

    const patchElementParams = useCallback(
      (patch: Record<string, unknown>, opts?: { recordHistory?: boolean }) => {
        if (!selectedElement) return;
        const nextPatch: Record<string, unknown> = {
          ...(selectedElement.paramsPatch ?? {}),
          ...patch,
        };
        applyElementOverride(selectedElement.id, { paramsPatch: nextPatch }, opts);
      },
      [selectedElement, applyElementOverride],
    );

    const resetElementParamKey = useCallback(
      (key: string) => {
        if (!selectedElement) return;
        const nextPatch: Record<string, unknown> = {
          ...(selectedElement.paramsPatch ?? {}),
        };
        delete nextPatch[key];
        applyElementOverride(selectedElement.id, {
          paramsPatch: Object.keys(nextPatch).length > 0 ? nextPatch : undefined,
        });
      },
      [selectedElement, applyElementOverride],
    );

    const nameModified = selectedElement ? selectedElement.name !== selectedElement.baseName : false;
    const categoryModified = selectedElement
      ? isParamModified(selectedElement.category, selectedElement.baseCategory)
      : false;
    const minDetailModified = selectedElement
      ? isParamModified(selectedElement.minDetail, selectedElement.baseMinDetail, 0.5)
      : false;

    return (
      <div className="border-t border-white/[0.08] bg-[#181b21] p-3 space-y-3 shrink-0 max-h-[54%] overflow-y-auto">
        {!selectedElement ? (
          <div className="flex items-center gap-2 py-2 text-[13px] text-[#9aa3b2]">
            <Box className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>
              Клик: выбрать · Ctrl+Клик: мультивыбор · Shift+Клик: диапазон · Ctrl+G: группа
            </span>
          </div>
        ) : (
          <>
            {parentGroup && (
              <button
                type="button"
                onClick={() => setSelectedGroup(parentGroup.id)}
                className="w-full flex items-center justify-between gap-2 h-6 px-2 rounded-md bg-[#4d88ff]/[0.10] hover:bg-[#4d88ff]/[0.16] border border-[#4d88ff]/25 text-[13px] text-[#a6c4fa] transition-colors cursor-pointer"
                title="Выбрать всю группу целиком"
              >
                <span className="flex items-center gap-1.5 truncate">
                  {parentGroup.source === 'category' || isCategoryGroupId(parentGroup.id) ? (
                    <Folder className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                  ) : (
                    <Layers className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                  )}
                  <span className="truncate">
                    {parentGroup.source === 'category' || isCategoryGroupId(parentGroup.id)
                      ? `В категории «${parentGroup.name}»`
                      : parentGroup.parentGroupId
                        ? `В подгруппе «${parentGroup.name}»`
                        : `В группе «${parentGroup.name}»`}
                  </span>
                </span>
                <span className="shrink-0 font-medium text-[#dce8ff]">Выбрать группу</span>
              </button>
            )}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={selectedElement.name}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v.trim()) {
                        applyElementOverride(selectedElement.id, {
                          name: v === selectedElement.baseName ? undefined : v,
                        });
                      }
                    }}
                    className="w-full min-w-0 bg-transparent text-[13px] font-medium text-[#f3f5f8] border-b border-transparent focus:border-[#4d88ff] outline-none pb-0.5"
                  />
                  <ParamResetButton
                    modified={nameModified}
                    onReset={() => resetElementOverrideField(selectedElement.id, 'name')}
                    label="Название"
                    defaultLabel={selectedElement.baseName}
                    paramId="element.name"
                  />
                </div>
                <div className="flex items-center gap-1.5 mt-0.5 text-[13px] tabular-nums text-[#9aa3b2]">
                  <span className="text-[#9aa3b2]">{selectedElement.type}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-[#f3f5f8] font-sans shrink-0">
                    <span
                      className="w-2 h-2 rounded-full ring-1 ring-inset ring-white/25 shrink-0"
                      style={{ backgroundColor: selectedElement.materialSwatch }}
                    />
                    <span>{selectedElement.materialLabel}</span>
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('materials')}
                className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#f3f5f8] shrink-0 transition-colors cursor-pointer"
                title="Перейти к материалу элемента"
              >
                <Palette className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.5} />
                <span>Материал</span>
              </button>
            </div>

            {/* Direct material slot badge + reassignment */}
            {selectedElement.type !== 'energy_vfx' &&
              selectedElement.type !== 'water_surface' &&
              selectedElement.type !== 'light_glow' &&
              selectedElement.type !== 'particle_vfx' &&
              selectedElement.materialSlot && (
                <label className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="flex items-center gap-1.5 text-[#9aa3b2] shrink-0">
                    <span
                      className="w-2.5 h-2.5 rounded-[3px] ring-1 ring-inset ring-white/25 shrink-0"
                      style={{ backgroundColor: selectedElement.materialSwatch }}
                    />
                    <span>Материал</span>
                    <ParamResetButton
                      modified={selectedElement.hasMaterialSlotOverride}
                      onReset={() => setElementMaterialSlot(selectedElement.id, null)}
                      label="Слот материала"
                      defaultLabel={
                        selectedElement.baseMaterialSlot
                          ? getSlotLabel(selectedElement.baseMaterialSlot)
                          : undefined
                      }
                      paramId="element.materialSlot"
                    />
                  </span>
                  <select
                    value={selectedElement.materialSlot}
                    onChange={(e) =>
                      setElementMaterialSlot(
                        selectedElement.id,
                        e.target.value as MaterialSlotName,
                      )
                    }
                    className="h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] max-w-[160px]"
                    aria-label="Слот материала элемента"
                  >
                    {MATERIAL_SLOT_NAMES.map((slot) => (
                      <option key={slot} value={slot} className="bg-[#181b21] text-[#f3f5f8]">
                        {getSlotLabel(slot)}
                      </option>
                    ))}
                  </select>
                </label>
              )}

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Категория</span>
                  <ParamResetButton
                    modified={categoryModified}
                    onReset={() => resetElementOverrideField(selectedElement.id, 'category')}
                    label="Категория"
                    defaultLabel={CATEGORY_META[selectedElement.baseCategory].full}
                    paramId="element.category"
                  />
                </span>
                <select
                  value={selectedElement.category}
                  onChange={(e) => {
                    const nextCat = e.target.value as ElementCategory;
                    applyElementOverride(selectedElement.id, {
                      category: nextCat === selectedElement.baseCategory ? undefined : nextCat,
                    });
                  }}
                  className="w-full h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff]"
                >
                  {ELEMENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} className="bg-[#181b21] text-[#f3f5f8]">
                      {CATEGORY_META[cat].full}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2] truncate">Мин. детализация</span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <EditableNumber
                      value={selectedElement.minDetail}
                      min={0}
                      max={100}
                      step={5}
                      decimals={0}
                      suffix="%"
                      onChange={(nextDetail) => {
                        const rounded = Math.round(nextDetail);
                        applyElementOverride(selectedElement.id, {
                          minDetail:
                            rounded === selectedElement.baseMinDetail ? undefined : rounded,
                        });
                      }}
                      ariaLabel="Мин. детализация"
                      widthClass="w-11"
                    />
                    <ParamResetButton
                      modified={minDetailModified}
                      onReset={() => resetElementOverrideField(selectedElement.id, 'minDetail')}
                      label="Мин. детализация"
                      defaultLabel={`${selectedElement.baseMinDetail}%`}
                      paramId="element.minDetail"
                    />
                  </div>
                </div>
                <div className="h-7 flex items-center">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={selectedElement.minDetail}
                    style={{ '--slider-pct': `${selectedElement.minDetail}%` } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) => {
                      const nextDetail = Number(e.target.value);
                      applyElementOverride(selectedElement.id, {
                        minDetail:
                          nextDetail === selectedElement.baseMinDetail ? undefined : nextDetail,
                      });
                    }}
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>

            <ElementTransformPanel
              selectedElement={selectedElement}
              deformSection={deformSection}
            />

            <ElementParamsEditor
              selectedElement={selectedElement}
              patchElementParams={patchElementParams}
              resetElementParamKey={resetElementParamKey}
              getArchDetailSliders={getArchDetailSliders}
            />

            {/* Convert any mesh generator into editable polygon_mesh */}
            {!NON_CONVERTIBLE_TO_POLYGON.has(selectedElement.type) && (
              <div className="pt-2.5 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => convertElementToPolygonMesh(selectedElement.id)}
                  className="w-full h-7 px-2.5 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#f3f5f8] hover:text-[#f3f5f8] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  title="Извлечь текущую 3D-геометрию элемента в редактируемый polygon_mesh"
                >
                  <Pentagon className="w-3.5 h-3.5 text-[#4d88ff]" strokeWidth={1.5} />
                  <span>Конвертировать в полигоны</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  },
);
