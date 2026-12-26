import { describe, expect, it } from 'vitest';
import { resolveViewportClickAction } from '../src/engine/SceneManager';

describe('Viewport smart group-first / drill-down / Ctrl+Click selection (Phase 3)', () => {
  it('selects an ungrouped element directly on normal click', () => {
    expect(
      resolveViewportClickAction({
        hitId: 'el-1',
        hitGroupId: null,
        currentGroupId: null,
        currentSelectedIds: [],
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_element', elementId: 'el-1' });
  });

  it('selects the whole group on first click of any grouped mesh', () => {
    expect(
      resolveViewportClickAction({
        hitId: 'el-1',
        hitGroupId: 'group-1',
        currentGroupId: null,
        currentSelectedIds: [],
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_group', groupId: 'group-1' });
  });

  it('drills down to the individual member on second click when its group is already selected', () => {
    expect(
      resolveViewportClickAction({
        hitId: 'el-1',
        hitGroupId: 'group-1',
        currentGroupId: 'group-1',
        currentSelectedIds: ['el-1', 'el-2'],
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_element', elementId: 'el-1' });
  });

  it('drills down immediately to individual member on Alt+Click', () => {
    expect(
      resolveViewportClickAction({
        hitId: 'el-2',
        hitGroupId: 'group-1',
        currentGroupId: null,
        currentSelectedIds: [],
        shiftKey: false,
        altKey: true,
      }),
    ).toEqual({ kind: 'select_element', elementId: 'el-2' });
  });

  it('toggles element multi-selection on Ctrl+Click and ignores Shift+Click for viewport toggle', () => {
    expect(
      resolveViewportClickAction({
        hitId: 'el-2',
        hitGroupId: 'group-1',
        currentGroupId: null,
        currentSelectedIds: ['el-1'],
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'toggle_element', elementId: 'el-2' });

    // Shift+Click no longer toggles multi-selection in viewport; behaves like a normal click (group-first)
    expect(
      resolveViewportClickAction({
        hitId: 'el-2',
        hitGroupId: 'group-1',
        currentGroupId: null,
        currentSelectedIds: ['el-1'],
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_group', groupId: 'group-1' });
  });

  it('clears selection on empty-space click without Ctrl (even with Shift), and preserves selection when Ctrl is held', () => {
    expect(
      resolveViewportClickAction({
        hitId: null,
        hitGroupId: null,
        currentGroupId: 'group-1',
        currentSelectedIds: ['el-1', 'el-2'],
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'clear' });

    expect(
      resolveViewportClickAction({
        hitId: null,
        hitGroupId: null,
        currentGroupId: null,
        currentSelectedIds: ['el-1'],
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
      }),
    ).toEqual({ kind: 'clear' });

    expect(
      resolveViewportClickAction({
        hitId: null,
        hitGroupId: null,
        currentGroupId: null,
        currentSelectedIds: ['el-1'],
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'noop' });
  });

  it('drills down step-by-step through category group -> custom subgroup -> individual element and keeps sibling editing smooth', () => {
    const chain = ['cat:grp:wing_l', 'sub-1'];
    // 1st click -> outermost category group
    expect(
      resolveViewportClickAction({
        hitId: 'win-1',
        hitGroupChain: chain,
        currentGroupId: null,
        currentSelectedIds: [],
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_group', groupId: 'cat:grp:wing_l' });

    // 2nd click while category is selected -> custom subgroup
    expect(
      resolveViewportClickAction({
        hitId: 'win-1',
        hitGroupChain: chain,
        currentGroupId: 'cat:grp:wing_l',
        currentSelectedIds: ['win-1', 'win-2'],
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_group', groupId: 'sub-1' });

    // 3rd click while subgroup is selected -> individual element
    expect(
      resolveViewportClickAction({
        hitId: 'win-1',
        hitGroupChain: chain,
        currentGroupId: 'sub-1',
        currentSelectedIds: ['win-1', 'win-2'],
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_element', elementId: 'win-1' });

    // Clicking sibling inside the same subgroup stays at element level
    expect(
      resolveViewportClickAction({
        hitId: 'win-2',
        hitGroupChain: chain,
        currentGroupId: null,
        currentSelectedIds: ['win-1'],
        currentMemberGroupId: 'sub-1',
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_element', elementId: 'win-2' });

    // Clicking element in a DIFFERENT category selects that category first
    expect(
      resolveViewportClickAction({
        hitId: 'r-1',
        hitGroupChain: ['cat:grp:wing_r'],
        currentGroupId: null,
        currentSelectedIds: ['win-1'],
        currentMemberGroupId: 'sub-1',
        shiftKey: false,
        altKey: false,
      }),
    ).toEqual({ kind: 'select_group', groupId: 'cat:grp:wing_r' });
  });
});
