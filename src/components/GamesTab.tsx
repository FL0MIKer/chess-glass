import React, { useMemo, useState } from 'react';
import type { AppSettings, ChessComGame, GameReport } from '../types';
import { IconBolt, IconChevronRight, IconSettings, IconSync } from './Icons';

interface GamesTabProps {
  settings: AppSettings;
  games: ChessComGame[];
  reports: Record<string, GameReport>;
  syncing: boolean;
  syncError: string | null;
  batchState: { running: boolean; done: number; total: number; currentName?: string };
  onSync: (username?: string) => void;
  onStartBatch20: () => void;
  onStopBatch: () => void;
  onSelectGame: (game: ChessComGame) => void;
  onOpenSettings: () => void;
  onLoadSampleGame: () => void;
}

type FilterMode = 'all' | 'rapid' | 'blitz';

function getDateBucket(unixSec: number): 'Сегодня' | 'Вчера' | 'Ранее' {
  if (!unixSec) return 'Ранее';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86400 * 1000;
  const ts = unixSec * 1000;
  if (ts >= startToday) return 'Сегодня';
  if (ts >= startYesterday) return 'Вчера';
  return 'Ранее';
}

function formatShortTime(unixSec: number, bucket: string): string {
  if (!unixSec) return '';
  const d = new Date(unixSec * 1000);
  if (bucket === 'Сегодня' || bucket === 'Вчера') {
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

export const GamesTab: React.FC<GamesTabProps> = ({
  settings,
  games,
  reports,
  syncing,
  syncError,
  batchState,
  onSync,
  onStartBatch20,
  onStopBatch,
  onSelectGame,
  onOpenSettings,
  onLoadSampleGame,
}) => {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [quickUsername, setQuickUsername] = useState(settings.chessUsername || '');

  const filtered = useMemo(() => {
    return games.filter((g) => {
      if (filter === 'rapid') return g.timeClass === 'rapid';
      if (filter === 'blitz') return g.timeClass === 'blitz' || g.timeClass === 'bullet';
      return true;
    });
  }, [games, filter]);

  const groupedSections = useMemo(() => {
    const map: Record<'Сегодня' | 'Вчера' | 'Ранее', ChessComGame[]> = {
      Сегодня: [],
      Вчера: [],
      Ранее: [],
    };
    for (const g of filtered.slice(0, 60)) {
      map[getDateBucket(g.endTime)].push(g);
    }
    return (['Сегодня', 'Вчера', 'Ранее'] as const)
      .filter((label) => map[label].length > 0)
      .map((label) => ({ label, items: map[label] }));
  }, [filtered]);

  const recent20 = games.slice(0, 20);
  const recent20AnalyzedCount = recent20.filter((g) => Boolean(reports[g.id])).length;
  const recent20Pct =
    recent20.length > 0 ? Math.round((recent20AnalyzedCount / recent20.length) * 100) : 0;

  const primaryRating =
    settings.playerRatings?.rapid ||
    settings.playerRatings?.blitz ||
    games[0]?.userRating ||
    null;
  const primaryLabel = settings.playerRatings?.rapid
    ? 'Рапид'
    : settings.playerRatings?.blitz
      ? 'Блиц'
      : 'Рейтинг';

  const filterIdx = filter === 'all' ? 0 : filter === 'rapid' ? 1 : 2;

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    if (quickUsername.trim()) {
      onSync(quickUsername.trim());
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden view-enter">
      {/* Header */}
      <header className="px-5 pt-safe pb-3 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-tight text-[#f4f2ee]">Партии</h1>
          <p className="text-xs text-white/[0.58] tnums truncate mt-0.5">
            {settings.chessUsername ? `Chess.com · @${settings.chessUsername}` : 'Подключи профиль Chess.com'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {settings.chessUsername && (
            <button
              type="button"
              onClick={() => onSync()}
              disabled={syncing}
              className="w-9 h-9 rounded-full lg-btn-glass flex items-center justify-center"
              title="Обновить партии с Chess.com"
            >
              <IconSync className={syncing ? 'animate-spin text-ac' : 'text-white/75'} size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            className="w-9 h-9 rounded-full lg-btn-glass flex items-center justify-center"
            title="Настройки"
          >
            <IconSettings className="text-white/75" size={15} />
          </button>
        </div>
      </header>

      {/* Scrollable Feed with Deep Bottom Clearance */}
      <div className="flex-1 overflow-y-auto no-scrollbar px-4 pb-32 space-y-3.5">
        {/* Onboarding Card when no games synced yet */}
        {games.length === 0 && (
          <div className="lg-card p-5 space-y-4">
            <div className="space-y-1">
              <div className="text-[15px] font-semibold text-[#f4f2ee]">
                Загрузи партии с Chess.com
              </div>
              <p className="text-xs text-white/[0.66] leading-relaxed">
                Укажи свой никнейм — приложение за секунду заберёт историю партий без авторизации и сохранит локально.
              </p>
            </div>

            <form onSubmit={handleConnect} className="space-y-2.5">
              <input
                type="text"
                value={quickUsername}
                onChange={(e) => setQuickUsername(e.target.value)}
                placeholder="Никнейм Chess.com (например, Hikaru)"
                className="lg-input w-full px-3.5 py-3 text-sm"
                autoCapitalize="none"
                autoCorrect="off"
              />
              <button
                type="submit"
                disabled={syncing || !quickUsername.trim()}
                className="lg-btn-primary w-full py-3 text-xs"
              >
                {syncing ? 'Загружаем архив...' : 'Подключить и загрузить'}
              </button>
            </form>

            {syncError && (
              <div className="lg-nested px-3 py-2 text-xs text-[#e88989]">{syncError}</div>
            )}

            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
              <span className="text-xs text-white/[0.58]">Или посмотри отчёт прямо сейчас</span>
              <button
                type="button"
                onClick={onLoadSampleGame}
                className="text-xs font-medium text-ac hover:underline"
              >
                Открыть пример
              </button>
            </div>
          </div>
        )}

        {/* Sync Error Banner */}
        {games.length > 0 && syncError && (
          <div className="lg-nested px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#e88989]">
            <span className="micro-dot bg-[#d16262]" />
            <span className="truncate">{syncError}</span>
          </div>
        )}

        {/* Hero Rating Card + Accent Stockfish 19 Batch CTA */}
        {games.length > 0 && (
          <div className="lg-card p-4 space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs text-white/[0.58]">{primaryLabel} · Chess.com</div>
                <div className="flex items-baseline gap-2.5 mt-0.5">
                  <span className="text-[28px] font-semibold tracking-tight leading-none tnums text-[#f4f2ee]">
                    {primaryRating ?? '—'}
                  </span>
                  <span className="text-xs tnums text-white/[0.58]">{games.length} партий</span>
                </div>
              </div>

              <div className="text-right min-w-[82px]">
                <div className="text-[11px] text-white/[0.58]">Разобрано</div>
                <div className="text-sm font-semibold tnums text-[#f4f2ee] mt-0.5">
                  {recent20AnalyzedCount} / {recent20.length}
                </div>
                {/* Thin Progress Bar Directly Under 0 / 20 Counter */}
                <div className="h-[3px] w-full rounded-full overflow-hidden bg-white/[0.08] mt-1.5">
                  <div
                    className="h-full rounded-full bg-ac transition-all duration-400"
                    style={{ width: `${recent20Pct}%` }}
                  />
                </div>
              </div>
            </div>

            {batchState.running ? (
              <div className="lg-nested p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-white/[0.78] tnums truncate pr-2">
                    Анализ {batchState.done} из {batchState.total}
                    {batchState.currentName ? ` · ${batchState.currentName}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={onStopBatch}
                    className="text-ac shrink-0 font-medium"
                  >
                    Стоп
                  </button>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden bg-white/[0.08]">
                  <div
                    className="h-full bg-ac transition-all duration-300"
                    style={{
                      width: `${Math.round((batchState.done / Math.max(1, batchState.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            ) : recent20AnalyzedCount === recent20.length ? (
              <div className="lg-nested py-2.5 px-3.5 text-xs flex items-center justify-between text-white/[0.72]">
                <span>Последние {recent20.length} партий разобраны</span>
                <span className="text-[#89c7a6] font-medium">Готово</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={onStartBatch20}
                disabled={recent20.length === 0}
                className="lg-btn-accent w-full py-3 px-3.5 text-[13px] flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-2 truncate">
                  <IconBolt size={15} className="shrink-0" />
                  <span className="truncate">Разобрать последние {recent20.length} партий</span>
                </span>
                <span className="tnums text-[11px] font-semibold px-2 py-0.5 rounded-full bg-black/15 text-[#0d0e12] shrink-0">
                  Stockfish 19
                </span>
              </button>
            )}
          </div>
        )}

        {/* Segmented Filter */}
        {games.length > 0 && (
          <div className="lg-segment relative p-1 grid grid-cols-3 text-xs font-medium">
            <div
              className="lg-pill absolute top-1 bottom-1 left-1 w-[calc(33.333%-3px)]"
              style={{ transform: `translateX(${filterIdx * 100}%)` }}
            />
            {(
              [
                ['all', 'Все'],
                ['rapid', 'Рапид'],
                ['blitz', 'Блиц'],
              ] as Array<[FilterMode, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className="relative z-10 py-1.5 text-center transition-colors"
                style={{ color: filter === id ? '#f4f2ee' : 'rgba(255, 255, 255, 0.58)' }}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Date-Grouped Unified Sections with Delicate Hairline Dividers */}
        {groupedSections.map((section) => (
          <div key={section.label} className="space-y-1.5">
            <div className="px-2 text-[11px] font-medium uppercase tracking-wider text-white/[0.54]">
              {section.label}
            </div>

            <div className="lg-group divide-y divide-white/[0.06]">
              {section.items.map((g) => {
                const rep = reports[g.id];
                const badge =
                  g.outcome === 'win'
                    ? {
                        letter: 'W',
                        bg: 'rgba(108, 168, 137, 0.16)',
                        fg: '#89c7a6',
                        border: 'rgba(108, 168, 137, 0.28)',
                      }
                    : g.outcome === 'loss'
                      ? {
                          letter: 'L',
                          bg: 'rgba(209, 98, 98, 0.16)',
                          fg: '#e88e8e',
                          border: 'rgba(209, 98, 98, 0.26)',
                        }
                      : {
                          letter: 'D',
                          bg: 'rgba(212, 174, 98, 0.15)',
                          fg: '#e6c37a',
                          border: 'rgba(212, 174, 98, 0.26)',
                        };

                const tcLabel =
                  g.timeClass === 'rapid'
                    ? 'Рапид'
                    : g.timeClass === 'blitz'
                      ? 'Блиц'
                      : g.timeClass === 'bullet'
                        ? 'Пуля'
                        : 'Заочная';

                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onSelectGame(g)}
                    className="w-full text-left px-3.5 py-3 flex items-center gap-3 hover:bg-white/[0.03] active:bg-white/[0.05] transition-colors"
                  >
                    {/* Instant Outcome Mini-Badge (W / L / D) */}
                    <span
                      className="w-7 h-7 rounded-[9px] flex items-center justify-center text-[11px] font-semibold tnums shrink-0"
                      style={{
                        backgroundColor: badge.bg,
                        color: badge.fg,
                        border: `1px solid ${badge.border}`,
                      }}
                    >
                      {badge.letter}
                    </span>

                    {/* Middle Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {/* User Side Color Indicator Square */}
                        <span
                          className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                          title={g.userColor === 'w' ? 'Вы играли белыми' : 'Вы играли чёрными'}
                          style={
                            g.userColor === 'w'
                              ? { backgroundColor: '#efece6' }
                              : {
                                  backgroundColor: '#1a1d26',
                                  border: '1px solid rgba(255, 255, 255, 0.48)',
                                }
                          }
                        />
                        <span className="text-[13.5px] font-medium text-[#f4f2ee] truncate">
                          {g.opponentName}
                        </span>
                        <span className="text-xs tnums text-white/[0.58] shrink-0">
                          {g.opponentRating}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-white/[0.58] truncate">
                        <span className="truncate">{g.openingName}</span>
                        <span className="opacity-50">·</span>
                        <span className="tnums shrink-0">
                          {tcLabel} {g.timeControl}
                        </span>
                      </div>
                    </div>

                    {/* Right: Accuracy % if analyzed, else clean lightweight chevron › */}
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        {rep ? (
                          <div className="text-xs font-semibold tnums text-ac">
                            {rep.userAccuracy.toFixed(1)}%
                          </div>
                        ) : null}
                        <div className="text-[11px] tnums text-white/[0.54]">
                          {formatShortTime(g.endTime, section.label)}
                        </div>
                      </div>
                      <IconChevronRight size={15} className="text-white/[0.38] shrink-0" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
