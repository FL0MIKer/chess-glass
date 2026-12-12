import React, { useEffect, useRef, useState } from 'react';
import type {
  AnalyzedMove,
  AppSettings,
  ChessComGame,
  CoachMessage,
  GameReport,
} from '../types';
import { addMessage, loadMessages } from '../lib/db';
import { askGameCoach } from '../lib/gemini';
import { BottomSheet } from './BottomSheet';
import { IconArrowUp, IconSpark } from './Icons';

interface GameAiSheetProps {
  open: boolean;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  game: ChessComGame;
  report: GameReport | null;
  currentMove: AnalyzedMove | null;
  sandboxInfo: { fen: string; evalText: string; bestSan: string } | null;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenGlobalCoach: () => void;
}

export const GameAiSheet: React.FC<GameAiSheetProps> = ({
  open,
  settings,
  onSettingsUpdated,
  game,
  report,
  currentMove,
  sandboxInfo,
  onClose,
  onOpenSettings,
  onOpenGlobalCoach,
}) => {
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const hasApiKey = settings.apiKeys.some((k) => k.key.trim().length > 0);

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

    const userMsg: CoachMessage = {
      id: `gm-${Date.now()}-u`,
      scope: game.id,
      role: 'user',
      text: clean,
      createdAt: Date.now(),
    };
    const nextHist = [...messages, userMsg];
    setMessages(nextHist);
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
        sandboxInfo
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

  const currentSubtitle = sandboxInfo
    ? `Свой вариант · ${sandboxInfo.evalText}`
    : currentMove
      ? `Ход ${currentMove.moveNumber}${currentMove.color === 'w' ? '.' : '...'} ${currentMove.san}`
      : 'Общий разбор партии';

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Обсудить партию"
      subtitle={currentSubtitle}
      headerRight={<IconSpark className="text-ac" size={17} />}
    >
      {!hasApiKey ? (
        <div className="lg-nested p-4 space-y-3 text-xs leading-relaxed">
          <p className="text-[#dce0e8]">
            Чтобы обсуждать партии и ходы с ИИ-тренером через твой Apps Script прокси, добавь хотя бы один API-ключ Google AI Studio в Настройках.
          </p>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="lg-btn-primary w-full py-2.5 text-xs"
          >
            Открыть настройки ключей
          </button>
        </div>
      ) : !report ? (
        <div className="lg-nested p-4 text-xs text-[#a5acb9]">
          Дождись окончания расчёта Stockfish (несколько секунд), чтобы ИИ опирался на точные оценки.
        </div>
      ) : (
        <>
          {/* Level-2 Warm Human Intro / Game Summary */}
          <div className="lg-nested p-3.5 text-[13px] leading-relaxed text-[#dce0e8] space-y-2">
            {report.aiSummary ? (
              <p>{report.aiSummary}</p>
            ) : (
              <p>
                Партия проанализирована: твоя точность{' '}
                <span className="tnums text-ac font-medium">{report.userAccuracy.toFixed(1)}%</span>
                , оценочный уровень{' '}
                <span className="tnums font-medium">
                  {game.userColor === 'w' ? report.whiteEstimatedElo : report.blackEstimatedElo}
                </span>
                . Спроси меня про любой ход, почему вариант движка сильнее или где ушла инициатива.
              </p>
            )}
          </div>

          {/* Conversation Messages */}
          {messages.length > 0 && (
            <div className="space-y-2.5 max-h-60 overflow-y-auto no-scrollbar">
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
                <div className="lg-nested p-3 text-xs text-[#6c7382]">Тренер думает...</div>
              )}
              <div ref={endRef} />
            </div>
          )}

          {error && (
            <div className="lg-nested px-3 py-2 text-xs text-[#ba6e6e]">{error}</div>
          )}

          {/* Quick Chips */}
          <div className="flex flex-wrap gap-1.5 text-xs">
            <button
              type="button"
              disabled={loading}
              onClick={() => sendQuestion('Разбери эту партию целиком простым языком: что получилось хорошо, а где главный промах?')}
              className="lg-btn-glass px-3 py-1.5 rounded-full text-[#c8ceda]"
            >
              Итог партии
            </button>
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
            {sandboxInfo && (
              <button
                type="button"
                disabled={loading}
                onClick={() => sendQuestion('Оцени мой вариант на доске — рабочая идея или есть опровержение?')}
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
              placeholder="Спросить по партии или ходу..."
              className="bg-transparent flex-1 text-xs text-[#f3f5f9] placeholder:text-[#6c7382] outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="w-7 h-7 rounded-full flex items-center justify-center bg-[#f3f5f9] text-[#0a0b0e] disabled:opacity-40 shrink-0"
            >
              <IconArrowUp size={13} />
            </button>
          </form>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenGlobalCoach();
            }}
            className="lg-btn-glass w-full py-2.5 text-xs text-[#a5acb9] flex items-center justify-center gap-1.5"
          >
            <span>Перейти к Личному тренеру по всем партиям</span>
            <span className="text-ac">→</span>
          </button>
        </>
      )}
    </BottomSheet>
  );
};
