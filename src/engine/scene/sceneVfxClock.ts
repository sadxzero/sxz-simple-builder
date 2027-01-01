import * as THREE from 'three';

function getNowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Manages quantized 24 FPS VFX playback, frame stepping, and tab visibility
 * pause/resume offset tracking so water, particles, and energy VFX never jump.
 */
export class SceneVfxClock {
  private updaters: Array<(timeSec: number) => void> = [];
  private startMs: number = getNowMs();
  private hiddenAtMs: number | null = null;
  private lastTickMs: number | null = null;
  private paused: boolean = false;
  private frame: number = 0;
  private lastRenderedFrame: number = -1;

  public get isPaused(): boolean {
    return this.paused;
  }

  public get currentFrame(): number {
    return this.frame;
  }

  public hasUpdaters(): boolean {
    return this.updaters.length > 0;
  }

  public hasLiveVfx(): boolean {
    return this.updaters.length > 0 && !this.paused;
  }

  public clear(): void {
    this.updaters = [];
    this.lastRenderedFrame = -1;
  }

  public collectFromActiveGroups(
    activeElementGroups: ReadonlyMap<string, { cacheKey: string; group: THREE.Group }>,
  ): void {
    this.updaters = [];
    for (const entry of activeElementGroups.values()) {
      if (typeof entry.group.userData?.vfxUpdate === 'function' && entry.group.visible) {
        this.updaters.push(entry.group.userData.vfxUpdate as (timeSec: number) => void);
      }
    }
    this.lastRenderedFrame = -1;
  }

  public invalidateRenderedFrame(): void {
    this.lastRenderedFrame = -1;
  }

  public onContextRestored(): void {
    this.lastTickMs = getNowMs();
  }

  /**
   * Handles document visibilitychange. Shifts `startMs` by the hidden duration on resume
   * so animated effects continue seamlessly. Returns `true` if a render frame should be requested.
   */
  public handleVisibilityChange(isHidden: boolean): boolean {
    const nowMs = getNowMs();
    if (isHidden) {
      if (this.hiddenAtMs === null) {
        this.hiddenAtMs = nowMs;
      }
      return false;
    }
    if (this.hiddenAtMs !== null) {
      const hiddenMs = Math.max(0, nowMs - this.hiddenAtMs);
      this.startMs += hiddenMs;
      this.hiddenAtMs = null;
    }
    this.lastTickMs = nowMs;
    return this.updaters.length > 0 && !this.paused;
  }

  /**
   * Advances or syncs VFX updaters for the current animation frame.
   * Returns `true` if any VFX frame changed and requires compositing.
   */
  public tick(): boolean {
    if (this.updaters.length === 0) return false;
    if (this.paused) {
      this.lastTickMs = null;
      if (this.lastRenderedFrame !== this.frame) {
        const tSec = this.frame / 24;
        for (let i = 0; i < this.updaters.length; i++) {
          this.updaters[i](tSec);
        }
        this.lastRenderedFrame = this.frame;
        return true;
      }
      return false;
    }

    // Quantized 24 FPS monotonic playback with clamped delta so tab switches or
    // background throttling never cause water/particles/energy VFX to jump!
    const nowMs = getNowMs();
    if (this.lastTickMs !== null) {
      const dtMs = nowMs - this.lastTickMs;
      if (dtMs > 250) {
        this.startMs += dtMs - 1000 / 24;
      }
    }
    this.lastTickMs = nowMs;
    const frameIdx = Math.max(0, Math.floor(((nowMs - this.startMs) / 1000) * 24));
    if (frameIdx !== this.lastRenderedFrame) {
      const tSec = frameIdx / 24;
      for (let i = 0; i < this.updaters.length; i++) {
        this.updaters[i](tSec);
      }
      this.lastRenderedFrame = frameIdx;
      return true;
    }
    return false;
  }

  public syncPlaybackState(vfxPaused: boolean, vfxFrame: number): void {
    const nextPaused = Boolean(vfxPaused);
    const nextFrame = Math.max(0, Math.min(47, Math.round(vfxFrame ?? 0)));
    if (
      nextPaused !== this.paused ||
      nextFrame !== this.frame ||
      this.lastRenderedFrame === -1
    ) {
      this.paused = nextPaused;
      this.frame = nextFrame;
      if (this.updaters.length > 0 && this.paused) {
        this.lastTickMs = null;
        const tSec = this.frame / 24;
        for (let i = 0; i < this.updaters.length; i++) {
          this.updaters[i](tSec);
        }
        this.lastRenderedFrame = this.frame;
      } else {
        this.lastTickMs = getNowMs();
        this.lastRenderedFrame = -1;
      }
    }
  }

  public applyCurrentFrame(): void {
    if (this.updaters.length === 0) {
      this.lastRenderedFrame = this.frame;
      return;
    }
    const exportTimeSec = this.frame / 24;
    for (let i = 0; i < this.updaters.length; i++) {
      this.updaters[i](exportTimeSec);
    }
    this.lastRenderedFrame = this.frame;
  }

  public setManualFrameState(paused: boolean, frame: number): void {
    this.paused = paused;
    this.frame = frame;
  }

  public restoreAfterManualCapture(prevPaused: boolean, prevFrame: number): void {
    this.paused = prevPaused;
    this.frame = prevFrame;
    this.lastRenderedFrame = -1;
    if (this.updaters.length > 0 && this.paused) {
      const tSec = this.frame / 24;
      for (let i = 0; i < this.updaters.length; i++) {
        this.updaters[i](tSec);
      }
      this.lastRenderedFrame = this.frame;
    }
  }
}
