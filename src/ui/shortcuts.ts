import type { TransformMode } from '../store/studioStore';

export interface ShortcutKeyEventLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export interface ShortcutStateSnapshot {
  hasStudioState: boolean;
  selectedGroupId: string | null;
  selectedGroupIds?: readonly string[];
  selectedElementIds: readonly string[];
  exportPopoverOpen: boolean;
}

export type StudioShortcutAction =
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'duplicate_selection' }
  | { type: 'group_selection' }
  | { type: 'ungroup_selection' }
  | { type: 'toggle_vfx_pause' }
  | { type: 'toggle_viewfinder' }
  | { type: 'transform_mode'; mode: TransformMode }
  | { type: 'toggle_grid' }
  | { type: 'toggle_visibility' }
  | { type: 'delete_selection' }
  | { type: 'escape' };

export function isEditableEventTarget(
  target: { tagName?: string; isContentEditable?: boolean } | EventTarget | null,
): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    Boolean(el.isContentEditable)
  );
}

/**
 * Pure layout-independent keyboard shortcut resolver for Studio hotkeys.
 * Uses `KeyboardEvent.code` so shortcuts work across Latin & Cyrillic layouts.
 */
export function resolveStudioShortcut(
  e: ShortcutKeyEventLike,
  state: ShortcutStateSnapshot,
): StudioShortcutAction | null {
  const mod = e.ctrlKey || e.metaKey;
  const groupCount = state.selectedGroupIds
    ? state.selectedGroupIds.length
    : state.selectedGroupId
      ? 1
      : 0;
  const hasSelection = groupCount > 0 || state.selectedElementIds.length > 0;

  if (mod && e.code === 'KeyZ') {
    return e.shiftKey ? { type: 'redo' } : { type: 'undo' };
  }
  if (mod && e.code === 'KeyY') {
    return { type: 'redo' };
  }
  if (mod && (e.code === 'KeyD' || e.code === 'KeyJ')) {
    return hasSelection ? { type: 'duplicate_selection' } : null;
  }
  if (mod && e.code === 'KeyG') {
    if (e.shiftKey) {
      return groupCount === 1 ? { type: 'ungroup_selection' } : null;
    }
    return groupCount >= 2 || (groupCount === 0 && state.selectedElementIds.length >= 2)
      ? { type: 'group_selection' }
      : null;
  }

  if (mod || e.altKey) return null;

  switch (e.code) {
    case 'Space':
      return state.hasStudioState ? { type: 'toggle_vfx_pause' } : null;
    case 'Tab':
      return { type: 'toggle_viewfinder' };
    case 'KeyQ':
      return { type: 'transform_mode', mode: 'select' };
    case 'KeyG':
      return { type: 'transform_mode', mode: 'translate' };
    case 'KeyR':
      return { type: 'transform_mode', mode: 'rotate' };
    case 'KeyS':
      return { type: 'transform_mode', mode: 'scale' };
    case 'KeyM':
      return state.hasStudioState ? { type: 'toggle_grid' } : null;
    case 'KeyH':
      return hasSelection ? { type: 'toggle_visibility' } : null;
    case 'Delete':
    case 'Backspace':
      return hasSelection ? { type: 'delete_selection' } : null;
    case 'Escape':
      return { type: 'escape' };
    default:
      return null;
  }
}
