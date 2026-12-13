import React, { useEffect, useRef, useState } from 'react';
import type { AppSettings, CoachMessage, PracticeItem } from '../types';
import { addMessage, loadMessages } from '../lib/db';
import { askPracticeCoach } from '../lib/gemini';
import { BottomSheet } from './BottomSheet';
import { IconArrowUp, IconSpark } from './Icons';

interface PracticeAiSheetProps {
  open: boolean;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  item: PracticeItem;
  currentFen: string;
  currentEvalText: string;
  onClose: () => void;
  onOpenSettings: () => void;
}

export const PracticeAiSheet: React.FC<PracticeAiSheetProps> = ({
  open,
  settings,
  onSettingsUpdated,
  item,
  currentFen,
  currentEvalText,
  onClose,
  onOpenSettings,
}) => {
  const scope = `practice:${item.id}`;
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const hasApiKey = settings.apiKeys.some((k) => k.key.trim().length > 0);

  useEffect(() => {
    if (!open) return;
    loadMessages(scope).then(setMessages).catch(() => {});
  }, [open, scope]);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, open]);

  const sendQuestion = async (text: string) => {
    const clean = text.trim();
    if (!clean || loading) return;
    setError(null);

    const userMsg: CoachMessage = {
      id: `pr-${Date.now()}-u`,
      scope,
      role: 'user',
      text: clean,
      createdAt: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    await addMessage(userMsg);

    setLoading(true);
    try {
      const reply = await askPracticeCoach(
        settings,
        onSettingsUpdated,
        item,
        currentFen,
        currentEvalText,
        messages,
        clean
      );
      const aiMsg: CoachMessage = {
        id: `pr-${Date.now()}-a`,
        scope,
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

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={`ИИ-разбор · ${item.title}`}
      subtitle={`Оценка на доске: ${currentEvalText}`}
      headerRight={<IconSpark className="text-ac" size={16} />}
    >
      {!hasApiKey ? (
        <div className="lg-nested p-4 space-y-3 text-xs leading-relaxed">
          <p className="text-white/[0.8]">
            Добавь API-ключ Google AI Studio в Настройках, чтобы спрашивать у тренера любые «а если соперник пойдёт иначе?» по этой ловушке.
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
      ) : (
        <>
          <div className="lg-nested p-3.5 text-[13px] leading-relaxed text-white/[0.8]">
            Можешь спросить про любой ход соперника, как наказать его отклонение, или передвинуть фигуры на доске и спросить, работает ли ловушка в твоём варианте.
          </div>

          {messages.length > 0 && (
            <div className="space-y-2.5 max-h-60 overflow-y-auto no-scrollbar">
              {messages.map((m) =>
                m.role === 'user' ? (
                  <div key={m.id} className="flex justify-end">
                    <div
                      className="px-3.5 py-2.5 rounded-[18px] max-w-[85%] text-[13px] leading-relaxed text-[#f4f2ee]"
                      style={{
                        background: 'rgba(222, 192, 136, 0.16)',
                        border: '1px solid rgba(222, 192, 136, 0.28)',
                      }}
                    >
                      {m.text}
                    </div>
                  </div>
                ) : (
                  <div
                    key={m.id}
                    className="lg-nested p-3.5 text-[13px] leading-relaxed text-white/[0.86] whitespace-pre-line"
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

          {error && <div className="lg-nested px-3 py-2 text-xs text-[#e88e8e]">{error}</div>}

          <div className="flex flex-wrap gap-1.5 text-xs">
            {[
              'Расскажи простыми словами суть этой ловушки',
              'Что делать, если соперник её знает и уклонится?',
              'Оцени текущую позицию на доске',
            ].map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => sendQuestion(q)}
                className="lg-btn-glass px-3 py-1.5 rounded-full text-white/[0.76]"
              >
                {q}
              </button>
            ))}
          </div>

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
              placeholder="Спросить про ловушку или вариант..."
              className="bg-transparent flex-1 text-xs text-[#f4f2ee] placeholder:text-white/[0.42] outline-none"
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
    </BottomSheet>
  );
};
