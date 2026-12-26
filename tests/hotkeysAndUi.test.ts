import { describe, expect, it } from 'vitest';
import {
  isEditableEventTarget,
  resolveStudioShortcut,
} from '../src/ui/shortcuts';

describe('Studio keyboard shortcuts (Spacebar VFX pause, Ctrl+G grouping, editable guard)', () => {
  it('maps Space to toggle_vfx_pause outside editable inputs (Review Focus #4)', () => {
    expect(
      resolveStudioShortcut(
        { code: 'Space', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false },
        { hasStudioState: true, selectedGroupId: null, selectedElementIds: [], exportPopoverOpen: false },
      ),
    ).toEqual({ type: 'toggle_vfx_pause' });

    // Button element is NOT an editable text input -> Space still controls animation playback!
    expect(isEditableEventTarget({ tagName: 'BUTTON', isContentEditable: false })).toBe(false);
    // Text/number inputs & contentEditable ARE editable -> Space inserts space normally!
    expect(isEditableEventTarget({ tagName: 'INPUT', isContentEditable: false })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'TEXTAREA', isContentEditable: false })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT', isContentEditable: false })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  it('maps Ctrl+G to group_selection, Ctrl+Shift+G to ungroup_selection, and bare G to translate', () => {
    expect(
      resolveStudioShortcut(
        { code: 'KeyG', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        { hasStudioState: true, selectedGroupId: null, selectedElementIds: ['a', 'b'], exportPopoverOpen: false },
      ),
    ).toEqual({ type: 'group_selection' });

    expect(
      resolveStudioShortcut(
        { code: 'KeyG', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false },
        { hasStudioState: true, selectedGroupId: 'group-1', selectedElementIds: ['a', 'b'], exportPopoverOpen: false },
      ),
    ).toEqual({ type: 'ungroup_selection' });

    expect(
      resolveStudioShortcut(
        { code: 'KeyG', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false },
        { hasStudioState: true, selectedGroupId: null, selectedElementIds: ['a'], exportPopoverOpen: false },
      ),
    ).toEqual({ type: 'transform_mode', mode: 'translate' });
  });

  it('routes Ctrl+D, Ctrl+J, H, and Delete to multi-select/group-aware selection actions', () => {
    const snap = {
      hasStudioState: true,
      selectedGroupId: 'group-1',
      selectedGroupIds: ['group-1'],
      selectedElementIds: ['a', 'b'],
      exportPopoverOpen: false,
    };
    expect(
      resolveStudioShortcut(
        { code: 'KeyD', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        snap,
      ),
    ).toEqual({ type: 'duplicate_selection' });

    expect(
      resolveStudioShortcut(
        { code: 'KeyJ', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        snap,
      ),
    ).toEqual({ type: 'duplicate_selection' });

    // Multi-group Ctrl+J and Ctrl+G merge!
    const multiGroupSnap = {
      hasStudioState: true,
      selectedGroupId: null,
      selectedGroupIds: ['group-1', 'group-2'],
      selectedElementIds: ['a', 'b', 'c'],
      exportPopoverOpen: false,
    };
    expect(
      resolveStudioShortcut(
        { code: 'KeyJ', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        multiGroupSnap,
      ),
    ).toEqual({ type: 'duplicate_selection' });
    expect(
      resolveStudioShortcut(
        { code: 'KeyG', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        multiGroupSnap,
      ),
    ).toEqual({ type: 'group_selection' });
    // Ctrl+Shift+G only ungroups a single selected group
    expect(
      resolveStudioShortcut(
        { code: 'KeyG', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false },
        multiGroupSnap,
      ),
    ).toBeNull();
    // Ctrl+J without selection returns null (App.tsx still calls preventDefault for Downloads tab)
    expect(
      resolveStudioShortcut(
        { code: 'KeyJ', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        {
          hasStudioState: true,
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: [],
          exportPopoverOpen: false,
        },
      ),
    ).toBeNull();

    expect(
      resolveStudioShortcut(
        { code: 'KeyH', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false },
        snap,
      ),
    ).toEqual({ type: 'toggle_visibility' });

    expect(
      resolveStudioShortcut(
        { code: 'Delete', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false },
        snap,
      ),
    ).toEqual({ type: 'delete_selection' });
  });
});
