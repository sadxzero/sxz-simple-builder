import { describe, expect, it } from 'vitest';
import { resolveAoDisplayMode } from '../src/engine/SceneManager';

describe('N8AO Debug Mode resolution (Task 3)', () => {
  it('returns Combined when AO is enabled and debug mode is off', () => {
    expect(resolveAoDisplayMode(true, false, false)).toBe('Combined');
  });

  it('returns AO (pure grayscale occlusion map) when AO and debug mode are both enabled', () => {
    expect(resolveAoDisplayMode(true, true, false)).toBe('AO');
  });

  it('returns No AO whenever AO is disabled even if debug mode is checked', () => {
    expect(resolveAoDisplayMode(false, true, false)).toBe('No AO');
    expect(resolveAoDisplayMode(false, false, false)).toBe('No AO');
  });

  it('bypasses AO debug mode during transparent alpha PNG export so difference matting stays intact (Review Focus #2)', () => {
    expect(resolveAoDisplayMode(true, true, true)).toBe('Combined');
    expect(resolveAoDisplayMode(false, true, true)).toBe('No AO');
  });
});
