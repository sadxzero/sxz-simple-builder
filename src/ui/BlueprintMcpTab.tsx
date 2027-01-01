import React, { useEffect, useState } from 'react';
import {
  Copy,
  Check,
  RotateCcw,
  AlertCircle,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { countManualEdits, useStudioStore } from '../store/studioStore';

const MCP_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      'sxz-simple-builder': {
        command: 'npx',
        args: ['tsx', 'mcp-server/index.ts'],
        cwd: '<path-to-repo>',
      },
    },
  },
  null,
  2,
);

export const BlueprintMcpTab: React.FC = React.memo(() => {
  const blueprint = useStudioStore((s) => s.blueprint);
  const buildingsCount = useStudioStore((s) => s.buildings.length);
  const editCount = useStudioStore((s) => countManualEdits(s.blueprint, s.studioState));
  const portableMode = useStudioStore((s) => s.portableMode);
  const bridgeStatus = useStudioStore((s) => s.bridgeStatus);
  const resetManualEdits = useStudioStore((s) => s.resetManualEdits);
  const deleteBuilding = useStudioStore((s) => s.deleteBuilding);
  const applyBlueprintJson = useStudioStore((s) => s.applyBlueprintJson);
  const initBridge = useStudioStore((s) => s.initBridge);

  const [jsonText, setJsonText] = useState('');
  const [jsonDirty, setJsonDirty] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setConfirmingDelete(false);
  }, [blueprint?.slug]);

  useEffect(() => {
    if (!blueprint || jsonDirty) return;
    setJsonText(JSON.stringify(blueprint, null, 2));
    setJsonError(null);
  }, [blueprint, jsonDirty]);

  const copyText = async (text: string, setter: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setter(true);
      window.setTimeout(() => setter(false), 1800);
    } catch {
      useStudioStore.getState().pushToast('warning', 'Не удалось скопировать в буфер обмена');
    }
  };

  const handleApplyJson = async () => {
    setApplying(true);
    setJsonError(null);
    try {
      const res = await applyBlueprintJson(jsonText);
      if (res.ok) {
        setJsonDirty(false);
      } else {
        setJsonError(res.error ?? 'Ошибка валидации JSON');
      }
    } finally {
      setApplying(false);
    }
  };

  const isPortableAppWithMcp = Boolean(
    !portableMode && bridgeStatus.isPortableApp && bridgeStatus.mcpConfigSnippet,
  );
  const activeMcpSnippet = bridgeStatus.mcpConfigSnippet?.trim() || MCP_SNIPPET;

  return (
    <div className="divide-y divide-white/[0.08]">
      {/* Mode & Sync Status */}
      <section className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-[#f3f5f8]">
            {portableMode ? 'Локальный режим' : 'Подключение и проект'}
          </h2>

          {portableMode ? (
            <button
              type="button"
              onClick={() => void initBridge()}
              className="flex items-center gap-1.5 text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer"
              title="Проверить подключение к локальному серверу"
            >
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>Проверить</span>
            </button>
          ) : (
            <span className="text-[13px] text-[#9aa3b2]">
              {bridgeStatus.wsConnected
                ? 'Синхронизация активна'
                : bridgeStatus.connected
                  ? 'HTTP активен'
                  : 'Нет связи'}
            </span>
          )}
        </div>

        {isPortableAppWithMcp && (
          <div className="text-[13px] text-[#3fb97f]">
            Портативное приложение (MCP активен)
          </div>
        )}

        {/* Telemetry Row */}
        <div className="grid grid-cols-2 gap-3 text-[13px]">
          <div>
            <div className="text-[#9aa3b2]">Площадка (Ш × Г)</div>
            <div className="tabular-nums text-[#f3f5f8] font-medium mt-0.5">
              {blueprint ? `${blueprint.footprint.width} × ${blueprint.footprint.depth}` : '-'}
            </div>
          </div>
          <div>
            <div className="text-[#9aa3b2]">
              {portableMode ? 'Активных правок' : 'Клиенты · Правки'}
            </div>
            <div className="tabular-nums text-[#f3f5f8] font-medium mt-0.5">
              {portableMode ? editCount : `${bridgeStatus.connectedClients} · ${editCount}`}
            </div>
          </div>
        </div>

        {portableMode && (
          <p className="text-[13px] text-[#9aa3b2] leading-relaxed">
            Чертежи, копии сцен и референсы сохраняются локально в браузере. Для обмена файлами
            используйте экспорт JSON в меню зданий.
          </p>
        )}

        <button
          type="button"
          disabled={!blueprint || editCount === 0}
          onClick={resetManualEdits}
          className="w-full flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-[14px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#f3f5f8] transition-colors duration-150 disabled:opacity-35 cursor-pointer"
          title="Сбросить ручные правки сцены"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
          <span>Сбросить правки</span>
        </button>

        {!confirmingDelete ? (
          <button
            type="button"
            disabled={!blueprint || buildingsCount <= 1 || deleting}
            onClick={() => setConfirmingDelete(true)}
            className="w-full flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-[14px] font-medium bg-[#1f232b] hover:bg-[#2b1d21] border border-white/[0.08] hover:border-[#e05d5d]/45 text-[#e05d5d] transition-colors duration-150 disabled:opacity-35 cursor-pointer"
            title={
              buildingsCount <= 1
                ? 'Нельзя удалить единственное оставшееся здание'
                : 'Удалить текущее здание'
            }
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>Удалить здание</span>
          </button>
        ) : (
          <div className="p-2.5 rounded-lg bg-[#23191d] border border-[#e05d5d]/40 space-y-2">
            <p className="text-[13px] text-[#f3f5f8] leading-snug">
              Удалить «{blueprint?.name}» без возможности восстановления?
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={deleting || !blueprint}
                onClick={async () => {
                  if (!blueprint) return;
                  setDeleting(true);
                  try {
                    const res = await deleteBuilding(blueprint.slug);
                    if (res.ok) {
                      setConfirmingDelete(false);
                    }
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="h-8 px-2.5 rounded-md text-[13px] font-medium bg-[#d14949] hover:bg-[#be3c3c] text-white transition-colors duration-150 disabled:opacity-45 cursor-pointer"
              >
                {deleting ? 'Удаление...' : 'Подтвердить удаление'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmingDelete(false)}
                className="h-8 px-2.5 rounded-md text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer"
              >
                Отмена
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Server-Mode MCP Config Snippet */}
      {!portableMode && (
        <section className="p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[14px] font-medium text-[#f3f5f8]">Конфиг MCP</h3>
            <button
              type="button"
              onClick={() => void copyText(activeMcpSnippet, setCopiedMcp)}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer"
            >
              {copiedMcp ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#3fb97f]" strokeWidth={1.8} />
                  <span>Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>Копировать</span>
                </>
              )}
            </button>
          </div>
          {isPortableAppWithMcp && (
            <p className="text-[13px] text-[#9aa3b2] leading-snug">
              Путь к Run-MCP.cmd определён автоматически. Скопируйте фрагмент в настройки вашего
              клиента.
            </p>
          )}
          <pre className="font-mono-code p-2.5 rounded-lg bg-[#111317] border border-white/[0.08] text-[13px] text-[#9aa3b2] overflow-x-auto leading-relaxed select-all">
            {activeMcpSnippet}
          </pre>
        </section>
      )}

      {/* Editable Blueprint JSON Inspector */}
      <section className="p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-medium text-[#f3f5f8]">Данные чертежа (JSON)</h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void copyText(jsonText, setCopiedJson)}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer"
            >
              {copiedJson ? (
                <Check className="w-3.5 h-3.5 text-[#3fb97f]" strokeWidth={1.8} />
              ) : (
                <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />
              )}
              <span>Копировать</span>
            </button>
            {jsonDirty && blueprint && (
              <button
                type="button"
                onClick={() => {
                  setJsonText(JSON.stringify(blueprint, null, 2));
                  setJsonDirty(false);
                  setJsonError(null);
                }}
                className="h-7 px-2.5 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
              >
                Отмена
              </button>
            )}
          </div>
        </div>

        <textarea
          value={jsonText}
          onChange={(e) => {
            setJsonText(e.target.value);
            setJsonDirty(true);
          }}
          spellCheck={false}
          rows={12}
          className="font-mono-code w-full p-2.5 rounded-lg bg-[#111317] border border-white/[0.08] focus:border-[#4d88ff] text-[13px] text-[#f3f5f8] outline-none resize-y leading-snug"
        />

        {jsonError && (
          <div className="flex items-start gap-2 text-[13px] text-[#e05d5d]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
            <span className="break-words">{jsonError}</span>
          </div>
        )}

        <button
          type="button"
          disabled={!jsonText.trim() || applying}
          onClick={handleApplyJson}
          className="w-full h-9 rounded-lg text-[14px] font-medium bg-[#4d88ff] hover:bg-[#3c78f2] text-white transition-colors duration-150 disabled:opacity-35 cursor-pointer"
        >
          {applying ? 'Применение...' : 'Применить JSON'}
        </button>
      </section>
    </div>
  );
});
