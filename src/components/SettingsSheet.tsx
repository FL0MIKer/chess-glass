import React, { useRef, useState } from 'react';
import type { ApiKeySlot, AppSettings } from '../types';
import { DEFAULT_PROXY_URL, exportFullBackup, importFullBackup } from '../lib/db';
import { testGeminiKey } from '../lib/gemini';
import { playChessSound, setSoundEnabled } from '../lib/sound';
import { BottomSheet } from './BottomSheet';

interface SettingsSheetProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onSyncAccount: (username: string) => void;
  onReloadAllData: () => void;
}

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  settings,
  onClose,
  onSaveSettings,
  onSyncAccount,
  onReloadAllData,
}) => {
  const [username, setUsername] = useState(settings.chessUsername);
  const [proxyUrl, setProxyUrl] = useState(settings.proxyUrl || DEFAULT_PROXY_URL);
  const [slots, setSlots] = useState<[ApiKeySlot, ApiKeySlot, ApiKeySlot]>(settings.apiKeys);
  const [activeIdx, setActiveIdx] = useState(settings.activeKeyIndex);
  const [sound, setSound] = useState(settings.soundEnabled);
  const [testingIdx, setTestingIdx] = useState<number | null>(null);
  const [showKeyIdx, setShowKeyIdx] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (open) {
      setUsername(settings.chessUsername);
      setProxyUrl(settings.proxyUrl || DEFAULT_PROXY_URL);
      setSlots(settings.apiKeys);
      setActiveIdx(settings.activeKeyIndex);
      setSound(settings.soundEnabled);
      setFeedback(null);
    }
  }, [open, settings]);

  const updateSlotKey = (idx: number, val: string) => {
    const next = slots.map((s, i) =>
      i === idx
        ? {
            ...s,
            key: val,
            status: val.trim() ? (s.status === 'empty' ? 'ok' : s.status) : 'empty',
            lastError: undefined,
          }
        : s
    ) as [ApiKeySlot, ApiKeySlot, ApiKeySlot];
    setSlots(next);
  };

  const handleTestKey = async (idx: number) => {
    const keyVal = slots[idx].key.trim();
    if (!keyVal) return;
    setTestingIdx(idx);
    setFeedback(null);
    const res = await testGeminiKey(proxyUrl, keyVal);
    const next = slots.map((s, i) =>
      i === idx
        ? {
            ...s,
            status: res.ok
              ? 'ok'
              : res.status === 429
                ? 'rate_limited'
                : 'error',
            lastChecked: Date.now(),
            lastError: res.ok ? undefined : res.message,
          }
        : s
    ) as [ApiKeySlot, ApiKeySlot, ApiKeySlot];
    setSlots(next);
    setTestingIdx(null);
    setFeedback(res.ok ? `Ключ #${idx + 1} подтверждён` : `Ключ #${idx + 1}: ${res.message}`);
  };

  const handleSave = () => {
    const cleanedUser = username.trim();
    const next: AppSettings = {
      ...settings,
      chessUsername: cleanedUser,
      proxyUrl: proxyUrl.trim() || DEFAULT_PROXY_URL,
      apiKeys: slots,
      activeKeyIndex: activeIdx,
      soundEnabled: sound,
    };
    setSoundEnabled(sound);
    onSaveSettings(next);
    if (cleanedUser && cleanedUser.toLowerCase() !== settings.chessUsername.toLowerCase()) {
      onSyncAccount(cleanedUser);
    }
    onClose();
  };

  const handleExport = async () => {
    try {
      const json = await exportFullBackup();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `chess-glass-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback('Резервная копия сохранена');
    } catch {
      setFeedback('Ошибка экспорта');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importFullBackup(text);
      onReloadAllData();
      setFeedback('Данные восстановлены из копии');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка импорта');
    } finally {
      e.target.value = '';
    }
  };

  const slotDotColor = (s: ApiKeySlot) => {
    if (!s.key.trim() || s.status === 'empty') return 'var(--text-4)';
    if (s.status === 'ok') return 'var(--ok)';
    if (s.status === 'rate_limited') return 'var(--warn)';
    return 'var(--err)';
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Настройки"
      subtitle="Локальное PWA · IndexedDB"
    >
      {/* Chess.com Account */}
      <div className="space-y-2">
        <label className="text-xs text-[#a5acb9] block">Никнейм Chess.com</label>
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="username"
          className="lg-input w-full px-3.5 py-2.5 text-sm"
          autoCapitalize="none"
          autoCorrect="off"
        />
      </div>

      {/* Sound Setting (Cleanly lives here instead of Report header) */}
      <div className="lg-nested p-3.5 flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-[#f3f5f9]">Звуки ходов и взятий</div>
          <div className="text-[11px] text-[#6c7382] mt-0.5">Деревянные фигуры · офлайн</div>
        </div>
        <button
          type="button"
          onClick={() => {
            const next = !sound;
            setSound(next);
            setSoundEnabled(next);
            if (next) playChessSound('move');
          }}
          className={`w-12 h-7 rounded-full p-1 transition-colors flex items-center ${
            sound ? 'bg-ac justify-end' : 'bg-white/10 justify-start'
          }`}
        >
          <span className="w-5 h-5 rounded-full bg-[#f3f5f9] block shadow-sm" />
        </button>
      </div>

      {/* 3 Gemini API Key Slots */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-[#a5acb9]">Ключи Google AI Studio (3 слота)</span>
          <span className="text-[#6c7382]">Авторотация при 429</span>
        </div>

        <div className="space-y-2">
          {slots.map((slot, idx) => (
            <div key={slot.id} className="lg-nested p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className="flex items-center gap-2 text-left"
                >
                  <span className="micro-dot" style={{ background: slotDotColor(slot) }} />
                  <span className={activeIdx === idx ? 'text-[#f3f5f9] font-medium' : 'text-[#a5acb9]'}>
                    {slot.label}
                    {activeIdx === idx ? ' · активный' : ''}
                  </span>
                </button>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowKeyIdx(showKeyIdx === idx ? null : idx)}
                    className="text-[11px] text-[#6c7382] hover:text-[#a5acb9]"
                  >
                    {showKeyIdx === idx ? 'Скрыть' : 'Показать'}
                  </button>
                  <button
                    type="button"
                    disabled={!slot.key.trim() || testingIdx === idx}
                    onClick={() => handleTestKey(idx)}
                    className="text-[11px] text-ac disabled:opacity-40"
                  >
                    {testingIdx === idx ? 'Проверка...' : 'Проверить'}
                  </button>
                </div>
              </div>

              <input
                type={showKeyIdx === idx ? 'text' : 'password'}
                value={slot.key}
                onChange={(e) => updateSlotKey(idx, e.target.value)}
                placeholder="AIzaSy..."
                className="lg-input w-full px-3 py-2 text-xs font-mono"
                autoComplete="off"
              />
              {slot.lastError && (
                <div className="text-[11px] text-[#ba6e6e] truncate">{slot.lastError}</div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Apps Script Proxy URL & Model Routing Info */}
      <div className="space-y-2">
        <label className="text-xs text-[#a5acb9] block">Apps Script прокси (без VPN)</label>
        <input
          type="url"
          value={proxyUrl}
          onChange={(e) => setProxyUrl(e.target.value)}
          className="lg-input w-full px-3 py-2 text-[11px] font-mono text-[#a5acb9]"
        />
        <div className="lg-nested p-3 space-y-1 text-[11px]">
          <div className="flex justify-between text-[#6c7382]">
            <span>Ходы (быстро)</span>
            <span className="font-mono text-[#dce0e8]">gemini-3.5-flash-lite</span>
          </div>
          <div className="flex justify-between text-[#6c7382]">
            <span>Партия</span>
            <span className="font-mono text-[#dce0e8]">gemini-3-flash-preview</span>
          </div>
          <div className="flex justify-between text-[#6c7382]">
            <span>Личный тренер</span>
            <span className="font-mono text-ac">gemini-4-hydrogen</span>
          </div>
        </div>
      </div>

      {/* Local Backup Export / Import */}
      <div className="space-y-2">
        <div className="text-xs text-[#a5acb9]">Резервная копия данных</div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <button type="button" onClick={handleExport} className="lg-btn-glass py-2.5">
            Экспорт JSON
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="lg-btn-glass py-2.5"
          >
            Импорт JSON
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={handleImportFile}
        />
      </div>

      {feedback && (
        <div className="lg-nested px-3 py-2 text-xs text-ac text-center">{feedback}</div>
      )}

      <button type="button" onClick={handleSave} className="lg-btn-primary w-full py-3 text-xs">
        Сохранить настройки
      </button>
    </BottomSheet>
  );
};
