import React from 'react';
import { Pause, Play, ChevronLeft, ChevronRight } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableNumber } from './EditableNumber';

export const VFX_FPS = 24;
export const VFX_MAX_FRAME = 47;

export const VfxPlaybackControls: React.FC<{ compact?: boolean }> = React.memo(
  ({ compact = false }) => {
    const vfxPaused = useStudioStore((s) => s.studioState?.vfxPaused ?? false);
    const vfxFrame = useStudioStore((s) => s.studioState?.vfxFrame ?? 0);
    const setVfxPaused = useStudioStore((s) => s.setVfxPaused);
    const setVfxFrame = useStudioStore((s) => s.setVfxFrame);

    const timeLabel = `${(vfxFrame / VFX_FPS).toFixed(2)}с`;
    const frameModified = isParamModified(vfxFrame, 0, 0.5);
    const pct = (vfxFrame / VFX_MAX_FRAME) * 100;

    return (
      <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-[#f3f5f8] truncate">
            Анимация эффектов
          </span>

          <button
            type="button"
            onClick={() => setVfxPaused(!vfxPaused)}
            className={`h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
              vfxPaused
                ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#f3f5f8]'
                : 'bg-[#1f232b] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8]'
            }`}
            title={
              vfxPaused
                ? 'Возобновить анимацию (Space)'
                : 'Поставить анимацию на паузу (Space)'
            }
          >
            {vfxPaused ? (
              <>
                <Play className="w-3.5 h-3.5 text-[#4d88ff]" strokeWidth={1.8} />
                <span>Старт</span>
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" strokeWidth={1.8} />
                <span>Пауза</span>
              </>
            )}
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-[#9aa3b2]">Кадр для рендера</span>
            <div className="flex items-center gap-1">
              <EditableNumber
                value={vfxFrame}
                min={0}
                max={VFX_MAX_FRAME}
                step={1}
                decimals={0}
                prefix="#"
                onChange={(v) => setVfxFrame(Math.round(v))}
                ariaLabel="Кадр для рендера"
                widthClass="w-11"
              />
              <span className="tabular-nums text-[#9aa3b2] text-[13px]">
                {timeLabel}
              </span>
              <ParamResetButton
                modified={frameModified}
                onReset={() => setVfxFrame(0, { pause: vfxPaused })}
                label="Кадр для рендера"
                defaultLabel="#0"
                paramId="vfx.frame"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVfxFrame((vfxFrame + VFX_MAX_FRAME) % (VFX_MAX_FRAME + 1))}
              className="h-7 w-7 rounded-md bg-[#111317] border border-white/[0.08] hover:border-white/[0.16] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer shrink-0"
              title="Предыдущий кадр"
              aria-label="Предыдущий кадр эффектов"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.6} />
            </button>

            <input
              type="range"
              min={0}
              max={VFX_MAX_FRAME}
              step={1}
              value={vfxFrame}
              style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
              onChange={(e) => setVfxFrame(parseInt(e.target.value, 10))}
              className="studio-slider flex-1"
              aria-label="Кадр анимации эффектов для рендера"
            />

            <button
              type="button"
              onClick={() => setVfxFrame((vfxFrame + 1) % (VFX_MAX_FRAME + 1))}
              className="h-7 w-7 rounded-md bg-[#111317] border border-white/[0.08] hover:border-white/[0.16] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer shrink-0"
              title="Следующий кадр"
              aria-label="Следующий кадр эффектов"
            >
              <ChevronRight className="w-4 h-4" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </div>
    );
  },
);
