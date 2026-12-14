import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  ChessComGame,
  CoachMemory,
  CoachMessage,
  GameReport,
  PracticeItem,
} from '../types';
import { addMessage, clearMessages, loadMessages, saveCoachMemory } from '../lib/db';
import {
  askPersonalCoach,
  generateCustomPracticeDrill,
  synthesizeCoachMemory,
} from '../lib/gemini';
import { buildLocalGrowthProfile } from '../lib/moveCoach';
import { BottomSheet } from './BottomSheet';
import { IconArrowUp, IconSpark, IconTrash } from './Icons';

interface CoachTabProps {
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  games: ChessComGame[];
  reports: Record<string, GameReport>;
  catalog: PracticeItem[];
  memory: CoachMemory | null;
  onMemoryUpdated: (next: CoachMemory) => void;
  onSelectDrill: (item: PracticeItem) => void;
  onAddCustomDrill: (item: PracticeItem) => Promise<void>;
  onOpenSettings: () => void;
}

export const CoachTab: React.FC<CoachTabProps> = ({
  settings,
  onSettingsUpdated,
  games,
  reports,
  catalog,
  memory,
  onMemoryUpdated,
  onSelectDrill,
  onAddCustomDrill,
  onOpenSettings,
}) => {
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [synthLoading, setSynthLoading] = useState(false);
  const [drillLoading, setDrillLoading] = useState(false);
  const [focusExpanded, setFocusExpanded] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const hasApiKey = settings.apiKeys.some((k) => k.key.trim().length > 0);
  const analyzedCount = Object.keys(reports).length;
  const growthProfile = useMemo(
    () => buildLocalGrowthProfile(games, reports, settings.playerRatings),
    [games, reports, settings.playerRatings]
  );

  const handlePracticeWeakOpening = async () => {
    const weak = growthProfile.weakestOpening;
    if (!weak) return;
    const norm = weak.openingName.toLowerCase();
    const matched =
      catalog.find((d) => {
        const o = d.opening.toLowerCase();
        const w = o.split(/\s+/)[0];
        return d.side === weak.side && (norm.includes(o) || (w.length > 4 && norm.includes(w)));
      }) || null;

    if (matched) {
      onSelectDrill(matched);
      return;
    }
    if (!hasApiKey) {
      sendMessage(
        `В дебюте «${weak.openingName}» (${weak.side === 'w' ? 'белыми' : 'чёрными'}) у меня ${weak.winRate}% побед из ${weak.total} партий. Как мне его усилить на ${growthProfile.currentElo} Эло?`
      );
      return;
    }
    setDrillLoading(true);
    setError(null);
    try {
      const created = await generateCustomPracticeDrill(
        settings,
        onSettingsUpdated,
        `${weak.openingName} за ${weak.side === 'w' ? 'белых' : 'чёрных'} — план и ловушки для ${growthProfile.currentElo} Эло`
      );
      await onAddCustomDrill(created);
      onSelectDrill(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать тренировку');
    } finally {
      setDrillLoading(false);
    }
  };

  useEffect(() => {
    loadMessages('global').then(setMessages).catch(() => {});
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const sendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || loading) return;
    setError(null);

    const userMsg: CoachMessage = {
      id: `coach-${Date.now()}-u`,
      scope: 'global',
      role: 'user',
      text: clean,
      createdAt: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    await addMessage(userMsg);

    setLoading(true);
    try {
      const reply = await askPersonalCoach(
        settings,
        onSettingsUpdated,
        games,
        reports,
        memory,
        messages,
        clean
      );
      const aiMsg: CoachMessage = {
        id: `coach-${Date.now()}-a`,
        scope: 'global',
        role: 'assistant',
        text: reply,
        createdAt: Date.now(),
      };
      await addMessage(aiMsg);
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка запроса к Gemini');
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshMemory = async () => {
    if (synthLoading || !hasApiKey) return;
    setSynthLoading(true);
    setError(null);
    try {
      const next = await synthesizeCoachMemory(
        settings,
        onSettingsUpdated,
        games,
        reports,
        catalog.map((c) => ({ id: c.id, title: c.title, opening: c.opening }))
      );
      await saveCoachMemory(next);
      onMemoryUpdated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить профиль тренера');
    } finally {
      setSynthLoading(false);
    }
  };

  const handleClearChat = async () => {
    await clearMessages('global');
    setMessages([]);
    setMemoryOpen(false);
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden view-enter">
      {/* Header */}
      <header className="px-5 pt-safe pb-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-tight text-[#f4f2ee]">Тренер</h1>
          <p className="text-xs tnums text-white/[0.58] truncate mt-0.5">
            Gemini 4 Hydrogen · в памяти {analyzedCount}{' '}
            {analyzedCount === 1 ? 'партия' : analyzedCount < 5 && analyzedCount > 0 ? 'партии' : 'партий'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setMemoryOpen(true)}
          className="h-9 px-3 rounded-full lg-btn-glass text-xs text-white/[0.72] flex items-center gap-1.5 shrink-0"
        >
          <span className="micro-dot bg-ac" />
          <span>Память</span>
        </button>
      </header>

      {/* Messages Viewport */}
      <div className="flex-1 overflow-y-auto no-scrollbar px-4 pb-3 space-y-3 text-[13.5px] leading-relaxed">
        {/* Collapsible Personal Growth Plan (700 -> 900+ Elo without daily schedules) */}
        {(growthProfile.priorities.length > 0 || growthProfile.weakestOpening) && (
          <div className="lg-card p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[13.5px] font-semibold text-[#f4f2ee]">Фокус роста</span>
                <span className="px-2 py-0.5 rounded-full text-[10.5px] tnums font-medium bg-ac-soft text-ac border border-[#dec088]/30">
                  {growthProfile.currentElo} → {growthProfile.targetElo} Эло
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFocusExpanded((v) => !v)}
                className="text-[11px] text-white/[0.58] hover:text-white shrink-0"
              >
                {focusExpanded ? 'Свернуть' : 'Развернуть'}
              </button>
            </div>

            {focusExpanded && (
              <div className="space-y-2 pt-0.5">
                {growthProfile.priorities.map((pr) => (
                  <div
                    key={pr.id}
                    className="lg-nested px-3 py-2 flex items-start justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <span
                        className="micro-dot mt-1.5 shrink-0"
                        style={{
                          background:
                            pr.tone === 'err'
                              ? 'var(--err)'
                              : pr.tone === 'ok'
                                ? 'var(--ok)'
                                : 'var(--warn)',
                        }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#f4f2ee]">{pr.title}</div>
                        <p className="text-[11.5px] text-white/[0.64] leading-snug mt-0.5">
                          {pr.detail}
                        </p>
                      </div>
                    </div>
                    <span className="text-[10.5px] tnums text-white/[0.58] shrink-0 mt-0.5">
                      {pr.badge}
                    </span>
                  </div>
                ))}

                {growthProfile.weakestOpening && (
                  <div className="lg-nested px-3 py-2.5 space-y-2 border border-[#dec088]/20">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-white/[0.78] truncate">
                        Дебют ({growthProfile.weakestOpening.side === 'w' ? 'белыми' : 'чёрными'}):{' '}
                        <span className="font-medium text-[#f4f2ee]">
                          {growthProfile.weakestOpening.openingName}
                        </span>
                      </span>
                      <span className="text-[11px] tnums text-ac shrink-0">
                        {growthProfile.weakestOpening.winRate}% ({growthProfile.weakestOpening.wins}/
                        {growthProfile.weakestOpening.total})
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={drillLoading}
                        onClick={handlePracticeWeakOpening}
                        className="lg-btn-primary py-1.5 px-2 text-[11px] font-semibold text-center disabled:opacity-50"
                      >
                        {drillLoading ? 'Готовлю...' : 'Улучшить дебют'}
                      </button>
                      <button
                        type="button"
                        disabled={loading || !hasApiKey}
                        onClick={() =>
                          sendMessage(
                            `В дебюте «${growthProfile.weakestOpening!.openingName}» (${growthProfile.weakestOpening!.side === 'w' ? 'белыми' : 'чёрными'}) у меня ${growthProfile.weakestOpening!.winRate}% побед. Подбери 2 простых, надёжных дебюта на замену под ${growthProfile.currentElo} Эло и объясни их главную идею.`
                          )
                        }
                        className="lg-btn-glass py-1.5 px-2 text-[11px] text-[#e6e9f0] text-center disabled:opacity-45"
                      >
                        Подобрать замену
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!hasApiKey ? (
          <div className="lg-card p-5 space-y-3 text-xs leading-relaxed">
            <div className="flex items-center gap-2 text-ac font-medium">
              <IconSpark size={14} />
              <span>Подключи Google AI Studio</span>
            </div>
            <p className="text-[#dce0e8]">
              Твой личный тренер работает через твой Apps Script прокси (без VPN) и помнит историю твоих разобранных партий. Добавь хотя бы один API-ключ в Настройках.
            </p>
            <button
              type="button"
              onClick={onOpenSettings}
              className="lg-btn-primary w-full py-2.5 text-xs"
            >
              Настроить API-ключи
            </button>
          </div>
        ) : (
          <>
            {/* Welcome / Memory Summary Bubble */}
            <div className="lg-card p-4 space-y-2">
              <div className="text-[11px] font-medium text-ac">Личный тренер</div>
              <p className="text-[#e3e7f0]">
                {memory?.summaryText
                  ? memory.summaryText
                  : analyzedCount > 0
                    ? `Привет! Вижу ${analyzedCount} разобранных партий с Chess.com. Можем обсудить твои повторяющиеся ошибки, подобрать острые ловушки под твой рейтинг или наметить план, как быстрее вырасти.`
                    : 'Привет! Как только загрузишь партии с Chess.com и прогонишь последние 20 через Stockfish, я соберу твой подробный профиль ошибок. А пока можем просто поговорить про дебюты, ловушки или разобрать любую позицию.'}
              </p>
            </div>

            {messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div
                    className="px-3.5 py-2.5 rounded-[20px] max-w-[84%] text-[#f3f5f9] whitespace-pre-line"
                    style={{
                      background: 'rgba(200, 169, 110, 0.16)',
                      border: '1px solid rgba(200, 169, 110, 0.28)',
                    }}
                  >
                    {m.text}
                  </div>
                </div>
              ) : (
                <div
                  key={m.id}
                  className="lg-card p-4 space-y-1.5 text-[#e3e7f0] whitespace-pre-line view-enter"
                >
                  <div className="text-[11px] font-medium text-ac">Личный тренер</div>
                  <p>{m.text}</p>
                </div>
              )
            )}

            {loading && (
              <div className="lg-card p-3.5 text-xs text-[#6c7382]">Тренер печатает...</div>
            )}
            {error && (
              <div className="lg-nested px-3.5 py-2.5 text-xs text-[#ba6e6e]">{error}</div>
            )}
            <div ref={endRef} />
          </>
        )}
      </div>

      {/* Quick Prompts + Glass Composer pinned cleanly above Floating Dock */}
      {hasApiKey && (
        <div className="px-4 pb-28 pt-1.5 space-y-2 shrink-0">
          <div className="scroll-fade-x -mx-1 px-2 flex gap-1.5 overflow-x-auto no-scrollbar text-xs">
            {[
              'В чём мои главные ошибки по последним партиям?',
              'Подбери хитрую ловушку за чёрных на 1.e4',
              'Как мне быстрее пробить следующий порог рейтинга?',
            ].map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => sendMessage(q)}
                className="lg-btn-glass px-3 py-1.5 rounded-full whitespace-nowrap text-white/[0.76]"
              >
                {q}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(input);
            }}
            className="lg-dock px-3.5 py-2 flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Написать тренеру..."
              className="bg-transparent flex-1 text-xs text-[#f4f2ee] placeholder:text-white/[0.45] outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="w-7 h-7 rounded-full flex items-center justify-center bg-[#efece6] text-[#0d0e12] disabled:opacity-40 shrink-0"
            >
              <IconArrowUp size={13} />
            </button>
          </form>
        </div>
      )}

      {/* Coach Memory Profile Bottom Sheet */}
      <BottomSheet
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        title="Память тренера"
        subtitle={`Разобрано партий: ${analyzedCount}`}
        headerRight={
          messages.length > 0 ? (
            <button
              type="button"
              onClick={handleClearChat}
              className="w-8 h-8 rounded-full lg-btn-glass flex items-center justify-center text-[#a5acb9]"
              title="Очистить историю чата"
            >
              <IconTrash size={14} />
            </button>
          ) : null
        }
      >
        {memory ? (
          <div className="space-y-2.5 text-xs leading-relaxed">
            {memory.strengths.length > 0 && (
              <div className="lg-nested p-3.5 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-[#6c7382]">
                  Сильные стороны
                </div>
                <ul className="space-y-1 text-[#dce0e8]">
                  {memory.strengths.map((s, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="micro-dot mt-1.5" style={{ background: 'var(--ok)' }} />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {memory.weaknesses.length > 0 && (
              <div className="lg-nested p-3.5 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-[#6c7382]">
                  Зоны роста
                </div>
                <ul className="space-y-1 text-[#dce0e8]">
                  {memory.weaknesses.map((w, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="micro-dot mt-1.5" style={{ background: 'var(--err)' }} />
                      <span>{w}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {memory.recurringPatterns.length > 0 && (
              <div className="lg-nested p-3.5 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-[#6c7382]">
                  Повторяющиеся паттерны
                </div>
                <ul className="space-y-1 text-[#c4cad6]">
                  {memory.recurringPatterns.map((p, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="micro-dot mt-1.5 bg-ac" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="lg-nested p-4 text-xs text-[#a5acb9] leading-relaxed">
            Профиль ещё не собран. Проанализируй партии во вкладке «Партии» и нажми «Обновить память тренера».
          </div>
        )}

        <button
          type="button"
          disabled={synthLoading || !hasApiKey || analyzedCount === 0}
          onClick={handleRefreshMemory}
          className="lg-btn-primary w-full py-3 text-xs"
        >
          {synthLoading
            ? 'Анализируем твои партии...'
            : 'Обновить память тренера по партиям'}
        </button>
      </BottomSheet>
    </div>
  );
};
