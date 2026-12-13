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
import { MiniPieceSvg, type MiniPieceType } from './FigurineSan';
import { IconArrowRight, IconCheck, IconSpark } from './Icons';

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

function pluralMoves(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ход`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} хода`;
  return `${n} ходов`;
}

function difficultyPillStyle(d: PracticeItem['difficulty']): {
  bg: string;
  fg: string;
  border: string;
} {
  if (d === 'Базовый') {
    return {
      bg: 'rgba(108, 168, 137, 0.14)',
      fg: '#89c7a6',
      border: 'rgba(108, 168, 137, 0.24)',
    };
  }
  if (d === 'Средний') {
    return {
      bg: 'rgba(212, 174, 98, 0.14)',
      fg: '#e6c37a',
      border: 'rgba(212, 174, 98, 0.24)',
    };
  }
  return {
    bg: 'rgba(209, 98, 98, 0.14)',
    fg: '#e8958f',
    border: 'rgba(209, 98, 98, 0.24)',
  };
}

function badgePieceForItem(item: PracticeItem): MiniPieceType {
  if (item.category === 'trap') return 'N';
  if (item.category === 'opening') return 'B';
  return 'Q';
}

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

  const recommendation = useMemo(() => {
    if (coachMemory?.recommendedPracticeId) {
      const found = catalog.find((c) => c.id === coachMemory.recommendedPracticeId);
      if (found) {
        return {
          item: found,
          reason:
            coachMemory.recommendedPracticeReason ||
            'Рекомендовано тренером на основе твоих последних партий.',
          winRate: undefined as number | undefined,
          openingLabel: found.opening,
        };
      }
    }

    const weakest = [...openingStats].sort((a, b) => a.winRate - b.winRate)[0];
    if (weakest) {
      const matched = catalog.find((c) =>
        c.opening.toLowerCase().includes(weakest.openingName.split(' ')[0].toLowerCase())
      );
      if (matched) {
        return {
          item: matched,
          reason: `За ${weakest.total} партий здесь сейчас ${weakest.winRate}% побед. Отработка ключевой идеи поможет перехватить инициативу.`,
          winRate: weakest.winRate,
          openingLabel: weakest.openingName,
        };
      }
    }

    return {
      item: catalog[0],
      reason:
        'Классическая жертва ферзя против связки на g4 — учит видеть типовой тактический удар по пункту f7 за 3 хода.',
      winRate: undefined as number | undefined,
      openingLabel: catalog[0]?.opening || '',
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
          <h1 className="text-[20px] font-semibold tracking-tight text-[#f4f2ee]">Практика</h1>
          <p className="text-xs text-white/[0.58] mt-0.5">Ловушки, дебюты и полезные приёмы</p>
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

      <div className="flex-1 overflow-y-auto no-scrollbar px-4 pb-32 space-y-3.5">
        {/* Highlighted Warm Gradient AI Coach Recommendation Card (no lone dot!) */}
        {recommendation.item && (
          <div
            className="rounded-[24px] p-4 space-y-3 relative overflow-hidden"
            style={{
              background:
                'linear-gradient(145deg, rgba(222, 192, 136, 0.13) 0%, rgba(22, 24, 32, 0.94) 58%, rgba(18, 20, 26, 0.98) 100%)',
              border: '1px solid rgba(222, 192, 136, 0.24)',
              boxShadow:
                'inset 0 1px 0 rgba(255, 245, 224, 0.16), 0 12px 30px rgba(0, 0, 0, 0.34)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-ac">
                <IconSpark size={13} />
                Совет тренера
              </span>
              <span className="text-[11px] text-white/[0.58] tnums">
                {pluralMoves(recommendation.item.steps.length)}
              </span>
            </div>

            <div className="space-y-1">
              <div className="text-[15px] font-semibold text-[#f4f2ee] leading-snug">
                {recommendation.item.title}
              </div>
              <p className="text-[12.5px] leading-relaxed text-white/[0.72]">
                {recommendation.reason}
              </p>
            </div>

            {/* Visual Winrate Progress Indicator when tied to user's opening stats */}
            {recommendation.winRate !== undefined && (
              <div className="space-y-1.5 pt-0.5">
                <div className="flex items-center justify-between text-[11px] tnums">
                  <span className="text-white/[0.62]">{recommendation.openingLabel}</span>
                  <span
                    className="font-medium"
                    style={{
                      color: recommendation.winRate < 45 ? '#e8958f' : '#e6c37a',
                    }}
                  >
                    {recommendation.winRate}% побед
                  </span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden bg-white/[0.08]">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.max(6, recommendation.winRate)}%`,
                      background:
                        recommendation.winRate < 45
                          ? 'linear-gradient(90deg, #d16262, #e8958f)'
                          : 'linear-gradient(90deg, #c8a96e, #dec088)',
                    }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => onSelectDrill(recommendation.item)}
              className="lg-btn-primary w-full py-2.5 px-4 text-[13px] flex items-center justify-center gap-2"
            >
              <span>
                {recommendation.item.category === 'trap'
                  ? 'Отработать ловушку'
                  : 'Отработать дебют'}
              </span>
              <IconArrowRight size={14} className="text-[#0d0e12]/75" />
            </button>
          </div>
        )}

        {/* Edge-Faded Horizontal Filter Chips */}
        <div className="scroll-fade-x -mx-1 px-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs">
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
                    : 'lg-btn-glass text-white/[0.68]'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* My Chess.com Openings Stats */}
        {filter === 'my_openings' ? (
          openingStats.length === 0 ? (
            <div className="lg-card p-5 text-xs text-white/[0.64] leading-relaxed text-center">
              Подключи профиль Chess.com во вкладке «Партии», чтобы видеть статистику побед и точности по своим дебютам.
            </div>
          ) : (
            <div className="lg-group divide-y divide-white/[0.06]">
              {openingStats.map((st) => {
                const winColor =
                  st.winRate >= 55 ? '#89c7a6' : st.winRate >= 45 ? '#e6c37a' : '#e8958f';
                return (
                  <div key={`${st.openingName}-${st.side}`} className="p-4 space-y-2">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="flex items-center gap-2 font-medium text-[#f4f2ee] truncate">
                        <span
                          className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                          style={
                            st.side === 'w'
                              ? { backgroundColor: '#efece6' }
                              : {
                                  backgroundColor: '#1a1d26',
                                  border: '1px solid rgba(255,255,255,0.48)',
                                }
                          }
                        />
                        <span className="truncate">{st.openingName}</span>
                      </span>
                      <span className="tnums font-semibold shrink-0" style={{ color: winColor }}>
                        {st.winRate}% побед
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden bg-white/[0.07]">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${st.winRate}%`, backgroundColor: winColor }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11.5px] tnums text-white/[0.58]">
                      <span>
                        {st.total} партий · {st.side === 'w' ? 'Белыми' : 'Чёрными'} ({st.wins}В /{' '}
                        {st.draws}Н / {st.losses}П)
                      </span>
                      {st.avgAccuracy !== undefined && (
                        <span className="text-ac">Точность {st.avgAccuracy}%</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          /* Refined Practice Cards with Left Piece/Progress Badge & Semantic Difficulty Pills */
          <div className="space-y-2.5">
            {filteredItems.map((item) => {
              const runs = drillProgress[item.id] || 0;
              const diffStyle = difficultyPillStyle(item.difficulty);
              const pieceType = badgePieceForItem(item);

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectDrill(item)}
                  className="w-full text-left lg-card p-3.5 hover:bg-white/[0.03] active:scale-[0.985] transition-all flex items-start gap-3"
                >
                  {/* Left Visual Piece + Side/Progress Badge (replaces identical gold dots!) */}
                  <div
                    className="w-10 h-10 rounded-[13px] flex items-center justify-center relative shrink-0 mt-0.5"
                    style={{
                      background:
                        item.side === 'w'
                          ? 'rgba(239, 236, 230, 0.1)'
                          : 'rgba(26, 29, 38, 0.9)',
                      border:
                        item.side === 'w'
                          ? '1px solid rgba(239, 236, 230, 0.2)'
                          : '1px solid rgba(255, 255, 255, 0.1)',
                    }}
                  >
                    <MiniPieceSvg type={pieceType} color={item.side} size={20} />
                    {runs > 0 && (
                      <span
                        className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center bg-[#183327] border border-[#6ca889] text-[#89c7a6]"
                        title={`Пройдено ×${runs}`}
                      >
                        <IconCheck size={10} />
                      </span>
                    )}
                  </div>

                  {/* Card Body */}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13.5px] font-semibold text-[#f4f2ee] truncate">
                        {item.title}
                      </span>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                        style={{
                          backgroundColor: diffStyle.bg,
                          color: diffStyle.fg,
                          border: `1px solid ${diffStyle.border}`,
                        }}
                      >
                        {item.difficulty}
                      </span>
                    </div>

                    <div className="text-xs text-white/[0.66] truncate">{item.tagline}</div>

                    <div className="flex items-center justify-between text-[11.5px] tnums pt-0.5 text-white/[0.58]">
                      <span className="truncate">
                        {item.opening} · {pluralMoves(item.steps.length)}
                      </span>
                      <span className="shrink-0 ml-2">
                        {runs > 0 ? (
                          <span className="text-[#89c7a6] font-medium">×{runs}</span>
                        ) : (
                          <span>{item.side === 'w' ? 'Белыми' : 'Чёрными'}</span>
                        )}
                      </span>
                    </div>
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
            <p className="text-white/[0.82]">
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
              <label className="text-xs text-white/[0.68] block">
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
                  className="lg-btn-glass px-3 py-1.5 rounded-full text-white/[0.68]"
                >
                  {s}
                </button>
              ))}
            </div>

            {genError && (
              <div className="lg-nested px-3 py-2 text-xs text-[#e88989]">{genError}</div>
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
