import React, { useMemo, useRef, useState } from 'react';
import type { ApiKeySlot, AppSettings } from '../types';
import { DEFAULT_PROXY_URL, exportFullBackup, importFullBackup } from '../lib/db';
import { testGeminiKey } from '../lib/gemini';
import { playChessSound, setSoundEnabled } from '../lib/sound';
import { BottomSheet } from './BottomSheet';
import { IconCheck, IconEye, IconEyeOff, IconPlus } from './Icons';

interface SettingsSheetProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onSyncAccount: (username: string) => void;
  onReloadAllData: () => void;
}

const SectionHeading: React.FC<{ title: string; right?: string }> = ({ title, right }) => (
  <div className="flex items-center justify-between px-0.5 mb-2">
    <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/[0.58]">
      {title}
    </h3>
    {right && <span className="text-[11px] tnums text-white/[0.48]">{right}</span>}
  </div>
);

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
  const [visibleSlotCount, setVisibleSlotCount] = useState(1);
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
      setShowKeyIdx(null);

      // Show only filled slots (minimum 1 slot visible; empty backup slots stay collapsed)
      const highestFilled = settings.apiKeys.reduce(
        (max, s, idx) => (s.key.trim() ? idx + 1 : max),
        1
      );
      setVisibleSlotCount(Math.max(1, highestFilled));
    }
  }, [open, settings]);

  const visibleIndices = useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i < 3; i++) {
      if (i < visibleSlotCount || slots[i].key.trim().length > 0 || i === activeIdx) {
        out.push(i);
      }
    }
    return out;
  }, [visibleSlotCount, slots, activeIdx]);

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
    if (!s.key.trim() || s.status === 'empty') return 'rgba(255, 255, 255, 0.24)';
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
      footer={
        <div className="space-y-2">
          {feedback && (
            <div className="text-xs text-ac text-center tnums">{feedback}</div>
          )}
          <button
            type="button"
            onClick={handleSave}
            className="lg-btn-primary w-full py-3 text-[13px]"
          >
            Сохранить настройки
          </button>
        </div>
      }
    >
      {/* Section 1: Chess.com Profile */}
      <section>
        <SectionHeading title="Профиль Chess.com" />
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Никнейм на Chess.com"
          className="lg-input w-full px-3.5 py-2.5 text-sm"
          autoCapitalize="none"
          autoCorrect="off"
        />
      </section>

      {/* Section 2: Audio */}
      <section>
        <SectionHeading title="Аудио" />
        <div className="lg-nested px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <div className="text-[13px] font-medium text-[#f4f2ee]">Звуки ходов и взятий</div>
            <div className="text-[11.5px] text-white/[0.58] mt-0.5">
              Студийное дерево · офлайн
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !sound;
              setSound(next);
              setSoundEnabled(next);
              if (next) playChessSound('move');
            }}
            aria-pressed={sound}
            className={`w-12 h-7 rounded-full p-1 transition-colors flex items-center shrink-0 ${
              sound ? 'bg-ac justify-end' : 'bg-white/12 justify-start'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-[#f4f2ee] block shadow-sm" />
          </button>
        </div>
      </section>

      {/* Section 3: AI Connection (Compact Collapsible Key Slots + Large Touch Targets) */}
      <section className="space-y-3">
        <SectionHeading title="Подключение ИИ" right="Авторотация при 429" />

        <div className="space-y-2.5">
          {visibleIndices.map((idx) => {
            const slot = slots[idx];
            const isTesting = testingIdx === idx;
            const isVerified = Boolean(slot.key.trim() && slot.lastChecked && slot.status === 'ok');
            const isErr = Boolean(slot.key.trim() && slot.status === 'error');
            const isShown = showKeyIdx === idx;

            return (
              <div key={slot.id} className="lg-nested p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    className="flex items-center gap-2 text-left min-w-0 py-0.5"
                  >
                    <span className="micro-dot" style={{ background: slotDotColor(slot) }} />
                    <span
                      className={`text-xs truncate ${
                        activeIdx === idx
                          ? 'text-[#f4f2ee] font-semibold'
                          : 'text-white/[0.68]'
                      }`}
                    >
                      {slot.label}
                      {activeIdx === idx ? ' · активный' : ''}
                    </span>
                  </button>

                  {/* Compact Pill Check Button with Clear State & Touch Target */}
                  <button
                    type="button"
                    disabled={!slot.key.trim() || isTesting}
                    onClick={() => handleTestKey(idx)}
                    className="h-7 px-3 rounded-full text-[11px] font-medium transition-all flex items-center gap-1 shrink-0 disabled:opacity-35"
                    style={
                      isVerified
                        ? {
                            background: 'rgba(108, 168, 137, 0.16)',
                            color: '#89c7a6',
                            border: '1px solid rgba(108, 168, 137, 0.3)',
                          }
                        : isErr
                          ? {
                              background: 'rgba(209, 98, 98, 0.16)',
                              color: '#e88e8e',
                              border: '1px solid rgba(209, 98, 98, 0.3)',
                            }
                          : {
                              background: 'rgba(222, 192, 136, 0.14)',
                              color: '#dec088',
                              border: '1px solid rgba(222, 192, 136, 0.28)',
                            }
                    }
                  >
                    {isTesting ? (
                      'Проверка...'
                    ) : isVerified ? (
                      <>
                        <IconCheck size={12} />
                        <span>Ок</span>
                      </>
                    ) : isErr ? (
                      'Ошибка'
                    ) : (
                      'Проверить'
                    )}
                  </button>
                </div>

                {/* Input with Eye Toggle Button Embedded Inside */}
                <div className="relative flex items-center">
                  <input
                    type={isShown ? 'text' : 'password'}
                    value={slot.key}
                    onChange={(e) => updateSlotKey(idx, e.target.value)}
                    placeholder="AIzaSy... (ключ Google AI Studio)"
                    className="lg-input w-full pl-3 pr-10 py-2.5 text-xs font-mono"
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKeyIdx(isShown ? null : idx)}
                    className="absolute right-1 w-8 h-8 rounded-lg flex items-center justify-center text-white/[0.58] hover:text-[#f4f2ee] transition-colors"
                    title={isShown ? 'Скрыть ключ' : 'Показать ключ'}
                  >
                    {isShown ? <IconEyeOff size={15} /> : <IconEye size={15} />}
                  </button>
                </div>

                {slot.lastError && (
                  <div className="text-[11px] text-[#e88e8e] truncate">{slot.lastError}</div>
                )}
              </div>
            );
          })}

          {/* Collapsed Backup Key Button */}
          {visibleIndices.length < 3 && (
            <button
              type="button"
              onClick={() => setVisibleSlotCount((c) => Math.min(3, Math.max(c + 1, visibleIndices.length + 1)))}
              className="w-full py-2.5 px-3.5 rounded-[14px] border border-dashed border-white/[0.12] hover:border-white/[0.22] hover:bg-white/[0.02] text-xs text-white/[0.68] flex items-center justify-center gap-1.5 transition-colors tnums"
            >
              <IconPlus size={14} className="text-ac" />
              <span>Добавить резервный ключ ({visibleIndices.length}/3)</span>
            </button>
          )}
        </div>

        {/* Proxy URL */}
        <div className="space-y-1.5 pt-1">
          <label className="text-[11.5px] text-white/[0.58] block px-0.5">
            Apps Script прокси (без VPN)
          </label>
          <input
            type="url"
            value={proxyUrl}
            onChange={(e) => setProxyUrl(e.target.value)}
            className="lg-input w-full px-3 py-2 text-[11px] font-mono text-white/[0.72]"
          />
        </div>
      </section>

      {/* Section 4: Models Routing */}
      <section>
        <SectionHeading title="Модели" />
        <div className="lg-nested p-3.5 space-y-2 text-xs">
          <div className="flex justify-between gap-2">
            <span className="text-white/[0.58]">Ходы (быстро)</span>
            <span className="font-mono text-[#f4f2ee]">gemini-3.5-flash-lite</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-white/[0.58]">Разбор партии</span>
            <span className="font-mono text-[#f4f2ee]">gemini-3-flash-preview</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-white/[0.58]">Личный тренер</span>
            <span className="font-mono text-ac">gemini-4-hydrogen</span>
          </div>
        </div>
      </section>

      {/* Section 5: Local Backup */}
      <section>
        <SectionHeading title="Резервная копия" />
        <div className="grid grid-cols-2 gap-2.5 text-xs">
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
      </section>
    </BottomSheet>
  );
};
