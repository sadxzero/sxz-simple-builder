import type {
  BlueprintElement,
  CustomMaterialOverride,
  MaterialColorLayer,
  MaterialPbrLayer,
  MaterialSlotName,
  MaterialStylizedLayer,
  ResolvedMaterialLayers,
} from '../../types/blueprint';
import type { StylizedMaterialSpec } from '../../engine/StylizedMaterials';
import type { MaterialSelectionTargetResult } from '../MaterialsTab';
import type { SearchableParameter } from '../paramSearch';

export type ParamGroupTag =
  | 'Сцена'
  | 'Цвет'
  | 'Текстура'
  | 'Эффекты'
  | 'Свет'
  | 'Силуэт'
  | 'Элемент';

export interface SliderParamControl {
  kind: 'slider';
  value: number;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  displayScale?: number;
  suffix?: string;
  roundInt?: boolean;
  epsilon?: number;
  onChange: (val: number) => void;
  onReset: () => void;
}

export interface ToggleParamControl {
  kind: 'toggle';
  value: boolean;
  defaultValue: boolean;
  onChange: (val: boolean) => void;
  onReset: () => void;
}

export interface ColorParamControl {
  kind: 'color';
  value: string;
  defaultValue: string;
  fallback: string;
  onChange: (hex: string) => void;
  onReset: () => void;
}

export interface SelectParamControl {
  kind: 'select';
  value: string;
  defaultValue: string;
  options: Array<{ value: string; label: string }>;
  onChange: (val: string) => void;
  onReset: () => void;
}

export type ParamControl =
  | SliderParamControl
  | ToggleParamControl
  | ColorParamControl
  | SelectParamControl;

export interface LiveParamEntry extends SearchableParameter {
  id: string;
  group: ParamGroupTag;
  control: ParamControl;
}

export interface SelectedElementSearchInfo {
  id: string;
  name: string;
  type: BlueprintElement['type'];
  materialSlot: MaterialSlotName | undefined;
  colorOverride: string | undefined;
  baseParams: Record<string, unknown>;
  paramsPatch: Record<string, unknown> | undefined;
  baseCustomMaterial: CustomMaterialOverride | undefined;
  customMaterial: CustomMaterialOverride | undefined;
}

export type MaterialSearchScope = MaterialSelectionTargetResult['scope'];

export interface ResolvedMaterialSearchContext {
  scope: MaterialSearchScope;
  effectiveSlot: MaterialSlotName;
  rawCurrentOverride: CustomMaterialOverride;
  normCurrent: CustomMaterialOverride;
  slotSpec: StylizedMaterialSpec;
  inheritedColorFallback: string;
  baselineLayers: ResolvedMaterialLayers;
  activeLayers: ResolvedMaterialLayers;
  badgeText: string;
}

export type MaterialLayerKey = 'colorLayer' | 'pbrLayer' | 'stylizedLayer';

export type CommitMatLayerPatchFn = <
  L extends MaterialLayerKey,
  P extends L extends 'colorLayer'
    ? Partial<MaterialColorLayer>
    : L extends 'pbrLayer'
      ? Partial<MaterialPbrLayer>
      : Partial<MaterialStylizedLayer>,
>(
  layerKey: L,
  patch: P,
) => void;

export type ResetMatLayerFieldFn = (layerKey: MaterialLayerKey, field: string) => void;
