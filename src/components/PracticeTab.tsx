import React, { useMemo, useState } from 'react';
import type {
  AppSettings,
  ChessComGame,
  CoachMemory,
  GameReport,
  PracticeItem,
} from '../types';
import { computeOpeningStats } from '../lib/chessCom';
import { generateCustomPracticeDrill } from '../lib/gemini';
import { BottomSheet } from './BottomSheet';
import { IconSpark } from './Icons';

interface PracticeTabProps {
  catalog: PracticeItem[];
  games: ChessComGame[];
  reports: Record<string, GameReport>;
  coachMemory: CoachMemory | null;
  drillProgress: Record<string, number>;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onSelectDrill: (item: PracticeItem) => void;
  onAddCustomDrill: (item: PracticeItem) => void;
  onOpenSettings: () => void;
}

type PracticeFilter = 'all' | 'trap' | 'white' | 'black' | 'popular' | 'my_openings';

const FILTERS: Array<{ id: PracticeFilter; label: string }> = [
  { id: 'all', label: 'Все' },
  { id: 'trap', label: 'Ловушки' },
  { id: 'white', label: 'Белыми' },
  { id: 'black', label: 'Чёрными' },
  { id: 'popular', label: 'Популярные' },
  { id: 'my_openings', label: 'Мои дебюты' },
];

export const PracticeTab: React.FC<PracticeTabProps> = ({
  catalog,
  games,
  reports,
  coachMemory,
  drillProgress,
  settings,
  onSettingsUpdated,
  onSelectDrill,
  onAddCustomDrill,
  onOpenSettings,
}) => {
  const [filter, setFilter] = useState<PracticeFilter>('all');
  const [genOpen, setGenOpen] = useState(false);
  const [genTopic, setGenTopic] = useState('');
  const [genLoading, setGenLoading] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const openingStats = useMemo(() => computeOpeningStats(games, reports), [games, reports]);

  // Pick 1 pinned personal recommendation from AI Coach memory or user's openings
  const recommendation = useMemo(() => {
    if (coachMemory?.recommendedPracticeId) {
      const found = catalog.find((c) => c.id === coachMemory.recommendedPracticeId);
      if (found) {
        return {
          item: found,
          reason:
            coachMemory.recommendedPracticeReason ||
            'Рекомендовано тренером на основе твоих последних партий.',
        };
      }
    }

    // Match user's weakest frequent opening if games exist
    const weakest = [...openingStats].sort((a, b) => a.winRate - b.winRate)[0];
    if (weakest) {
      const matched = catalog.find((c) =>
        c.opening.toLowerCase().includes(weakest.openingName.split(' ')[0].toLowerCase())
      );
      if (matched) {
        return {
          item: matched,
          reason: `В «${weakest.openingName}» сейчас ${weakest.winRate}% побед за ${weakest.total} партий. Отработка этой идеи усилит твой результат.`,
        };
      }
    }

    return {
      item: catalog[0],
      reason:
        'Классическая ловушка «Мат Легаля» — учит чувствовать жертву ферзя и типовой прострел по пункту f7 за 3 хода.',
    };
  }, [catalog, coachMemory, openingStats]);

  const filteredItems = useMemo(() => {
    return catalog.filter((item) => {
      if (filter === 'all') return true;
      if (filter === 'trap') return item.category === 'trap';
      if (filter === 'white') return item.side === 'w';
      if (filter === 'black') return item.side === 'b';
      if (filter === 'popular') return item.popular;
      return true;
    });
  }, [catalog, filter]);

  const hasApiKey = settings.apiKeys.some((k) => k.key.trim().length > 0);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genTopic.trim() || genLoading) return;
    setGenLoading(true);
    setGenError(null);
    try {
      const created = await generateCustomPracticeDrill(
        settings,
        onSettingsUpdated,
        genTopic.trim()
      );
      onAddCustomDrill(created);
      setGenTopic('');
      setGenOpen(false);
      onSelectDrill(created);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Не удалось создать тренировку');
    } finally {
      setGenLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden view-enter">
      {/* Header */}
      <header className="px-5 pt-safe pb-3 flex items-center justify-between gap-2 shrink-0">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[#f3f5f9]">Практика</h1>
          <p className="text-xs text-[#6c7382]">Ловушки, дебюты и полезные приёмы</p>
        </div>

        <button
          type="button"
          onClick={() => setGenOpen(true)}
          className="h-9 px-3.5 rounded-full lg-btn-glass text-xs text-ac flex items-center gap-1.5 shrink-0"
        >
          <IconSpark size={13} />
          <span>Через ИИ</span>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto no-scrollbar px-4 pb-28 space-y-3">
        {/* Pinned 1 Personal Recommendation Card */}
        {recommendation.item && (
          <div className="lg-card p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 text-ac font-medium">
                <IconSpark size={13} />
                Совет тренера
              </span>
              <span className="micro-dot bg-ac" />
            </div>
            <p className="text-[13px] leading-relaxed text-[#dce0e8]">{recommendation.reason}</p>
            <button
              type="button"
              onClick={() => onSelectDrill(recommendation.item)}
              className="lg-btn-primary w-full py-2.5 text-xs"
            >
              Отработать · {recommendation.item.title}
            </button>
          </div>
        )}

        {/* Calm Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-3.5 py-1.5 rounded-full whitespace-nowrap transition-all ${
                  active
                    ? 'bg-ac-soft text-ac border border-ac font-medium'
                    : 'lg-btn-glass text-[#a5acb9]'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* My Chess.com Openings View */}
        {filter === 'my_openings' ? (
          openingStats.length === 0 ? (
            <div className="lg-card p-5 text-xs text-[#a5acb9] leading-relaxed text-center">
              Подключи профиль Chess.com во вкладке «Партии», чтобы видеть статистику побед и точности по своим дебютам.
            </div>
          ) : (
            <div className="space-y-2.5">
              {openingStats.map((st) => {
                const dotColor =
                  st.winRate >= 55 ? 'var(--ok)' : st.winRate >= 45 ? 'var(--warn)' : 'var(--err)';
                return (
                  <div key={`${st.openingName}-${st.side}`} className="lg-card p-4 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-medium text-[#f3f5f9] truncate">
                        <span className="micro-dot" style={{ background: dotColor }} />
                        {st.openingName}
                      </span>
                      <span className="tnums text-ac shrink-0 ml-2">{st.winRate}% побед</span>
                    </div>
                    <div className="h-1 rounded-full overflow-hidden bg-white/[0.06]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${st.winRate}%`,
                          background: st.winRate >= 50 ? 'var(--ac)' : 'var(--err)',
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] tnums text-[#6c7382]">
                      <span>
                        {st.total} партий · {st.side === 'w' ? 'Белыми' : 'Чёрными'} ({st.wins}В / {st.draws}Н / {st.losses}П)
                      </span>
                      {st.avgAccuracy !== undefined && <span>Точность {st.avgAccuracy}%</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          /* Unified Calm Catalog of Traps & Openings */
          <div className="space-y-2.5">
            {filteredItems.map((item) => {
              const runs = drillProgress[item.id] || 0;
              const dot =
                item.category === 'trap'
                  ? 'var(--ac)'
                  : item.category === 'opening'
                    ? 'var(--ok)'
                    : 'var(--info)';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectDrill(item)}
                  className="w-full text-left lg-card p-4 hover:bg-white/[0.025] active:scale-[0.985] transition-all space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="micro-dot" style={{ background: dot }} />
                      <span className="text-[13.5px] font-medium text-[#f3f5f9] truncate">
                        {item.title}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#6c7382] shrink-0">
                      {item.side === 'w' ? 'Белыми' : 'Чёрными'}
                    </span>
                  </div>
                  <div className="text-xs text-[#a5acb9] truncate">{item.tagline}</div>
                  <div className="flex items-center justify-between text-[11px] tnums pt-0.5">
                    <span className="text-[#6c7382]">
                      {item.opening} · {item.steps.length} ход.
                    </span>
                    <span className="text-ac">
                      {runs > 0 ? `Пройдено ×${runs}` : item.difficulty}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Custom Trap/Opening via AI Coach Bottom Sheet */}
      <BottomSheet
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title="Новая ловушка через ИИ"
        subtitle="Ходы проверяются на легальность через chess.js"
      >
        {!hasApiKey ? (
          <div className="lg-nested p-4 space-y-3 text-xs leading-relaxed">
            <p className="text-[#dce0e8]">
              Добавь API-ключ Google AI Studio в Настройках, чтобы ИИ-тренер мог собирать для тебя новые интерактивные ловушки и дебюты.
            </p>
            <button
              type="button"
              onClick={() => {
                setGenOpen(false);
                onOpenSettings();
              }}
              className="lg-btn-primary w-full py-2.5 text-xs"
            >
              Открыть настройки
            </button>
          </div>
        ) : (
          <form onSubmit={handleGenerate} className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-xs text-[#a5acb9] block">
                Какую ловушку или дебют хочешь выучить?
              </label>
              <input
                type="text"
                value={genTopic}
                onChange={(e) => setGenTopic(e.target.value)}
                placeholder="Например: Ловушка в Шотландской партии белыми"
                className="lg-input w-full px-3.5 py-3 text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs">
              {[
                'Гамбит Хэллоуин белыми',
                'Ловушка Ноа в Испанской',
                'Ловушка в Лондонской системе',
              ].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setGenTopic(s)}
                  className="lg-btn-glass px-3 py-1.5 rounded-full text-[#a5acb9]"
                >
                  {s}
                </button>
              ))}
            </div>

            {genError && (
              <div className="lg-nested px-3 py-2 text-xs text-[#ba6e6e]">{genError}</div>
            )}

            <button
              type="submit"
              disabled={genLoading || !genTopic.trim()}
              className="lg-btn-primary w-full py-3 text-xs"
            >
              {genLoading ? 'Собираем и проверяем ходы...' : 'Создать тренажёр'}
            </button>
          </form>
        )}
      </BottomSheet>
    </div>
  );
};
