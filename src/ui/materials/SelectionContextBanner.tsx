import React from 'react';
import { Folder, Layers, Sparkles, Sun, Waves } from 'lucide-react';
import {
  MATERIAL_SLOT_NAMES,
  type ElementGroup,
  type MaterialSlotName,
} from '../../types/blueprint';
import { isCategoryGroupId } from '../../engine/groupTransform';
import type { MaterialEditScope, SelectedMaterialElement } from './materialHelpers';

export interface SelectionContextBannerProps {
  effectiveScope: MaterialEditScope;
  isSharedSlotScopeActive: boolean;
  isProceduralSingleElement: boolean;
  selectedGroup: ElementGroup | null;
  selectedElement: SelectedMaterialElement | null;
  isMultiGroup: boolean;
  ctxTargetTitle: string;
  selectionSlot: MaterialSlotName | null;
  selectionSlotMixed: boolean;
  ctxSlotLabel: string;
  ctxSlotCount: number;
  ctxSlotSwatch: string;
  getSlotLabel: (slot: MaterialSlotName) => string;
  onOpenProceduralElement: () => void;
  onReassignSelectionSlot: (nextSlot: MaterialSlotName) => void;
  onSelectSharedSlotScope: () => void;
  onSelectUniqueScope: () => void;
}

export const SelectionContextBanner: React.FC<SelectionContextBannerProps> = React.memo(
  ({
    effectiveScope,
    isSharedSlotScopeActive,
    isProceduralSingleElement,
    selectedGroup,
    selectedElement,
    isMultiGroup,
    ctxTargetTitle,
    selectionSlot,
    selectionSlotMixed,
    ctxSlotLabel,
    ctxSlotCount,
    ctxSlotSwatch,
    getSlotLabel,
    onOpenProceduralElement,
    onReassignSelectionSlot,
    onSelectSharedSlotScope,
    onSelectUniqueScope,
  }) => (
    <section className="p-3 space-y-2.5 bg-[#181b21]/80">
      {isProceduralSingleElement && selectedElement ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 text-[13px]">
              {selectedElement.type === 'energy_vfx' ? (
                <Sparkles className="w-3.5 h-3.5 text-[#58c4ff] shrink-0" strokeWidth={1.6} />
              ) : selectedElement.type === 'light_glow' ? (
                <Sun className="w-3.5 h-3.5 text-[#ffbe55] shrink-0" strokeWidth={1.6} />
              ) : selectedElement.type === 'particle_vfx' ? (
                <Sparkles className="w-3.5 h-3.5 text-[#ffd966] shrink-0" strokeWidth={1.6} />
              ) : (
                <Waves className="w-3.5 h-3.5 text-[#52e1ff] shrink-0" strokeWidth={1.6} />
              )}
              <span className="text-[#9aa3b2] shrink-0">Выбрано:</span>
              <span className="font-medium text-[#f3f5f8] truncate">{ctxTargetTitle}</span>
            </div>
            <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">
              {selectedElement.type}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenProceduralElement}
            className="w-full h-7 px-2.5 rounded-md text-[13px] font-medium bg-[#272c36] hover:bg-[#2f3340] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/35 transition-colors cursor-pointer"
          >
            {selectedElement.type === 'energy_vfx'
              ? 'Открыть настройки VFX'
              : selectedElement.type === 'light_glow'
                ? 'Открыть настройки свечения'
                : selectedElement.type === 'particle_vfx'
                  ? 'Открыть настройки частиц'
                  : 'Открыть настройки воды'}
          </button>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 text-[13px]">
              {selectedGroup ? (
                selectedGroup.source === 'category' || isCategoryGroupId(selectedGroup.id) ? (
                  <Folder className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
                ) : (
                  <Layers className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
                )
              ) : isMultiGroup ? (
                <Layers className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
              ) : null}
              <span className="text-[#9aa3b2] shrink-0">Выбрано:</span>
              <span className="font-medium text-[#f3f5f8] truncate">{ctxTargetTitle}</span>
            </div>
          </div>

          {selectionSlot !== null && (
            <>
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <span className="flex items-center gap-1.5 text-[#9aa3b2] min-w-0">
                  <span>Материал:</span>
                  <span
                    className="w-2.5 h-2.5 rounded-full ring-1 ring-inset ring-white/25 shrink-0"
                    style={{ backgroundColor: ctxSlotSwatch }}
                  />
                  <span className="text-[#f3f5f8] font-medium truncate">
                    {selectionSlotMixed ? `Смешанные (${ctxSlotLabel}…)` : ctxSlotLabel}
                  </span>
                </span>
                <select
                  value={selectionSlotMixed ? '' : selectionSlot}
                  onChange={(e) => {
                    const next = e.target.value as MaterialSlotName;
                    if (next) onReassignSelectionSlot(next);
                  }}
                  aria-label="Сменить слот материала для выбранного"
                  className="h-6 px-1.5 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] shrink-0"
                >
                  {selectionSlotMixed && (
                    <option value="" className="bg-[#181b21] text-[#9aa3b2]">
                      Назначить…
                    </option>
                  )}
                  {MATERIAL_SLOT_NAMES.map((slot) => (
                    <option key={slot} value={slot} className="bg-[#181b21] text-[#f3f5f8]">
                      {getSlotLabel(slot)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={onSelectSharedSlotScope}
                  className={`min-h-[30px] px-2 py-1 rounded-md text-[13px] font-medium leading-tight text-center transition-colors cursor-pointer ${
                    isSharedSlotScopeActive
                      ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-white/[0.10]'
                      : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                  }`}
                  title={`Редактировать общий материал «${ctxSlotLabel}» для всех объектов в этом слоте`}
                >
                  Общий материал «{ctxSlotLabel}» ({ctxSlotCount} об.)
                </button>
                <button
                  type="button"
                  onClick={onSelectUniqueScope}
                  className={`min-h-[30px] px-2 py-1 rounded-md text-[13px] font-medium leading-tight text-center transition-colors cursor-pointer ${
                    effectiveScope === 'group' || effectiveScope === 'element'
                      ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/40'
                      : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                  }`}
                  title="Создать или изменить уникальный локальный материал только для выбранного"
                >
                  Уникальный для выбранного
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  ),
);
