import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AnalyzedMove,
  AppSettings,
  ChessComGame,
  CoachMemory,
  CoachMessage,
  GameCoachBrief,
  GameReport,
  PracticeItem,
} from '../types';
import { addMessage, loadMessages } from '../lib/db';
import { askGameCoach, generateCustomPracticeDrill } from '../lib/gemini';
import { findRecurringContext } from '../lib/moveCoach';
import { BottomSheet } from './BottomSheet';
import { IconArrowUp, IconSpark } from './Icons';

interface GameAiSheetProps {
  open: boolean;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  game: ChessComGame;
  report: GameReport | null;
  coachBrief: GameCoachBrief | null;
  allGames: ChessComGame[];
  allReports: Record<string, GameReport>;
  coachMemory: CoachMemory | null;
  catalog: PracticeItem[];
  currentMove: AnalyzedMove | null;
  sandboxInfo: { fen: string; evalText: string; bestSan: string } | null;
  onJumpToPly: (ply: number) => void;
  onOpenDrill: (item: PracticeItem) => void;
  onAddCustomDrill: (item: PracticeItem) => Promise<void>;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenGlobalCoach: () => void;
}

/** Find a Practice drill matching the game's opening name and user's color */
function matchCatalogDrill(
  openingName: string,
  side: 'w' | 'b',
  catalog: PracticeItem[]
): PracticeItem | null {
  const norm = openingName.toLowerCase();
  const sideMatches = catalog.filter((d) => d.side === side);
  const direct = sideMatches.find((d) => {
    const o = d.opening.toLowerCase();
    const firstWord = o.split(/\s+/)[0];
    return norm.includes(o) || o.includes(norm) || (firstWord.length > 4 && norm.includes(firstWord));
  });
  if (direct) return direct;
  return catalog.find((d) => {
    const o = d.opening.toLowerCase();
    const firstWord = o.split(/\s+/)[0];
    return norm.includes(o) || (firstWord.length > 4 && norm.includes(firstWord));
  }) || null;
}

export const GameAiSheet: React.FC<GameAiSheetProps> = ({
  open,
  settings,
  onSettingsUpdated,
  game,
  report,
  coachBrief,
  allGames,
  allReports,
  coachMemory,
  catalog,
  currentMove,
  sandboxInfo,
  onJumpToPly,
  onOpenDrill,
  onAddCustomDrill,
  onClose,
  onOpenSettings,
  onOpenGlobalCoach,
}) => {
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [drillLoading, setDrillLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const hasApiKey = settings.apiKeys.some((k) => k.key.trim().length > 0);

  const recurringSummary = useMemo(() => {
    if (!report) return '';
    return findRecurringContext(game, report, allGames, allReports).summaryForPrompt;
  }, [game, report, allGames, allReports]);

  useEffect(() => {
    if (!open) return;
    loadMessages(game.id).then(setMessages).catch(() => {});
  }, [open, game.id]);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, open]);

  const sendQuestion = async (text: string) => {
    const clean = text.trim();
    if (!clean || loading || !report) return;
    setError(null);

    if (!hasApiKey) {
      onClose();
      onOpenSettings();
      return;
    }

    const userMsg: CoachMessage = {
      id: `gm-${Date.now()}-u`,
      scope: game.id,
      role: 'user',
      text: clean,
      createdAt: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    await addMessage(userMsg);

    setLoading(true);
    try {
      const replyText = await askGameCoach(
        settings,
        onSettingsUpdated,
        game,
        report,
        currentMove,
        messages,
        clean,
        sandboxInfo,
        coachMemory,
        recurringSummary
      );
      const aiMsg: CoachMessage = {
        id: `gm-${Date.now()}-a`,
        scope: game.id,
        role: 'assistant',
        text: replyText,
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

  const handleImproveOpening = async () => {
    const matched = matchCatalogDrill(game.openingName, game.userColor, catalog);
    if (matched) {
      onOpenDrill(matched);
      return;
    }
    if (!hasApiKey) {
      sendQuestion(`Как мне лучше играть дебют «${game.openingName}» за ${game.userColor === 'w' ? 'белых' : 'чёрных'} на моём рейтинге?`);
      return;
    }
    setDrillLoading(true);
    setError(null);
    try {
      const topic = `${game.openingName} за ${game.userColor === 'w' ? 'белых' : 'чёрных'} — главный план и ловушки для ~${game.userRating} Эло`;
      const created = await generateCustomPracticeDrill(settings, onSettingsUpdated, topic);
      await onAddCustomDrill(created);
      onOpenDrill(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать тренировку');
    } finally {
      setDrillLoading(false);
    }
  };

  const handleCreateCustomDrillFromTopic = async () => {
    if (!hasApiKey || drillLoading) return;
    setDrillLoading(true);
    setError(null);
    try {
      const topic = `${coachBrief?.suggestedTopic || game.openingName} (${game.userColor === 'w' ? 'белыми' : 'чёрными'}) для ${game.userRating} Эло`;
      const created = await generateCustomPracticeDrill(settings, onSettingsUpdated, topic);
      await onAddCustomDrill(created);
      onOpenDrill(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать тренировку');
    } finally {
      setDrillLoading(false);
    }
  };

  const currentSubtitle = sandboxInfo
    ? `Свой вариант · ${sandboxInfo.evalText}`
    : currentMove
      ? `Ход ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'} ${currentMove.san}`
      : 'Мгновенный разбор тренера';

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Разбор с тренером"
      subtitle={currentSubtitle}
      headerRight={<IconSpark className="text-ac" size={17} />}
    >
      {!report ? (
        <div className="lg-nested p-4 text-xs text-white/[0.68]">
          Дождись окончания расчёта Stockfish (несколько секунд) — сразу появится разбор партии и сравнение с прошлыми играми.
        </div>
      ) : (
        <>
          {/* Instant Cross-Game Coach Review Card (always available right after Stockfish finishes!) */}
          {coachBrief && (
            <div className="lg-nested p-3.5 space-y-2.5 text-[13px] leading-relaxed border border-white/[0.06]">
              {/* 1. Praise */}
              <div className="flex items-start gap-2.5">
                <span className="micro-dot mt-1.5 shrink-0" style={{ background: 'var(--ok)' }} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[#89c7a6]">Удачный момент</span>
                    {coachBrief.praisePly !== undefined && (
                      <button
                        type="button"
                        onClick={() => onJumpToPly(coachBrief.praisePly!)}
                        className="text-[11px] text-ac hover:underline shrink-0"
                      >
                        На доску →
                      </button>
                    )}
                  </div>
                  <p className="text-[#e6e9f0]">{coachBrief.praise}</p>
                </div>
              </div>

              {/* 2. Recurring Alert or Key Blunder */}
              {coachBrief.recurringAlert && (
                <div className="pt-2 border-t border-white/[0.06] flex items-start gap-2.5">
                  <span
                    className="micro-dot mt-1.5 shrink-0"
                    style={{
                      background: coachBrief.linkedGameLabel ? 'var(--err)' : 'var(--warn)',
                    }}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#f09a8b]">
                        {coachBrief.linkedGameLabel ? 'Повторяющаяся ошибка' : 'Главный промах'}
                      </span>
                      {coachBrief.focusPly !== undefined && (
                        <button
                          type="button"
                          onClick={() => onJumpToPly(coachBrief.focusPly!)}
                          className="text-[11px] text-ac hover:underline shrink-0"
                        >
                          Показать ход →
                        </button>
                      )}
                    </div>
                    <p className="text-[#e6e9f0]">{coachBrief.recurringAlert}</p>
                  </div>
                </div>
              )}

              {/* 3. Opening Advice + Direct Next Step Actions */}
              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <p className="text-xs text-white/[0.68]">{coachBrief.openingAdvice}</p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={drillLoading}
                    onClick={handleImproveOpening}
                    className="lg-btn-primary py-2 px-2.5 text-[11.5px] font-semibold text-center disabled:opacity-50"
                  >
                    {drillLoading ? 'Готовлю...' : 'Улучшить этот дебют'}
                  </button>
                  <button
                    type="button"
                    disabled={loading || drillLoading}
                    onClick={() =>
                      sendQuestion(
                        `В партии был дебют «${game.openingName}» (${game.userColor === 'w' ? 'я белыми' : 'я чёрными'}). Предложи 2 простых и надёжных дебютных варианта на замену для ~${game.userRating} Эло — или объясни, как проще играть этот дебют без сложных вариантов.`
                      )
                    }
                    className="lg-btn-glass py-2 px-2.5 text-[11.5px] text-[#e6e9f0] text-center disabled:opacity-50"
                  >
                    Другой дебют
                  </button>
                </div>
              </div>
            </div>
          )}

          {!hasApiKey ? (
            <div className="lg-nested p-3.5 space-y-2.5 text-xs leading-relaxed">
              <p className="text-white/[0.72]">
                Чтобы обсуждать любые варианты с живым тренером Gemini и генерировать новые ловушки в Практику, добавь API-ключ в Настройках.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="lg-btn-glass w-full py-2 text-xs text-ac"
              >
                Открыть настройки ключей
              </button>
            </div>
          ) : (
            <>
              {/* Conversation Messages */}
              {messages.length > 0 && (
                <div className="space-y-2.5 max-h-56 overflow-y-auto no-scrollbar">
                  {messages.map((m) =>
                    m.role === 'user' ? (
                      <div key={m.id} className="flex justify-end">
                        <div
                          className="px-3.5 py-2.5 rounded-[18px] max-w-[85%] text-[13px] leading-relaxed text-[#f3f5f9]"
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
                        className="lg-nested p-3.5 text-[13px] leading-relaxed text-[#e3e7f0] whitespace-pre-line"
                      >
                        {m.text}
                      </div>
                    )
                  )}
                  {loading && (
                    <div className="lg-nested p-3 text-xs text-white/[0.58]">Тренер думает...</div>
                  )}
                  <div ref={endRef} />
                </div>
              )}

              {error && (
                <div className="lg-nested px-3 py-2 text-xs text-[#ba6e6e]">{error}</div>
              )}

              {/* Quick Chips */}
              <div className="flex flex-wrap gap-1.5 text-xs">
                {currentMove && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() =>
                      sendQuestion(
                        `Объясни человеческим языком позицию на ходе ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'}${currentMove.san} — почему лучше было ${currentMove.bestMoveSan || 'сыграть иначе'}?`
                      )
                    }
                    className="lg-btn-glass px-3 py-1.5 rounded-full text-[#c8ceda]"
                  >
                    Разобрать этот ход
                  </button>
                )}
                <button
                  type="button"
                  disabled={drillLoading}
                  onClick={handleCreateCustomDrillFromTopic}
                  className="lg-btn-glass px-3 py-1.5 rounded-full text-ac"
                >
                  + Тренажёр по ошибке
                </button>
                {sandboxInfo && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() =>
                      sendQuestion('Оцени мой вариант на доске — рабочая идея или есть опровержение?')
                    }
                    className="lg-btn-glass px-3 py-1.5 rounded-full text-ac"
                  >
                    Оценить мой вариант
                  </button>
                )}
              </div>

              {/* Input Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendQuestion(input);
                }}
                className="lg-dock px-3 py-1.5 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Спросить по партии или дебюту..."
                  className="bg-transparent flex-1 text-xs text-[#f3f5f9] placeholder:text-white/[0.45] outline-none"
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  className="w-7 h-7 rounded-full flex items-center justify-center bg-[#efece6] text-[#0d0e12] disabled:opacity-40 shrink-0"
                >
                  <IconArrowUp size={13} />
                </button>
              </form>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenGlobalCoach();
            }}
            className="lg-btn-glass w-full py-2.5 text-xs text-white/[0.68] flex items-center justify-center gap-1.5"
          >
            <span>Открыть план роста и Личного тренера</span>
            <span className="text-ac">→</span>
          </button>
        </>
      )}
    </BottomSheet>
  );
};
