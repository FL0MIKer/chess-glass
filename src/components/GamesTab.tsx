import React, { useMemo, useState } from 'react';
import type { AppSettings, ChessComGame, GameReport } from '../types';
import { IconSettings, IconSync } from './Icons';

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

function formatRelativeDate(unixSec: number): string {
  if (!unixSec) return '';
  const diffMs = Date.now() - unixSec * 1000;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${Math.max(1, mins)} мин`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ч`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Вчера';
  if (days < 7) return `${days} дн`;
  return new Date(unixSec * 1000).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
  });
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

  const recent20 = games.slice(0, 20);
  const recent20AnalyzedCount = recent20.filter((g) => Boolean(reports[g.id])).length;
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
          <h1 className="text-[20px] font-semibold tracking-tight text-[#f3f5f9]">Партии</h1>
          <p className="text-xs text-[#6c7382] tnums truncate">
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
              <IconSync className={syncing ? 'animate-spin text-ac' : 'text-[#a5acb9]'} size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            className="w-9 h-9 rounded-full lg-btn-glass flex items-center justify-center"
            title="Настройки"
          >
            <IconSettings className="text-[#a5acb9]" size={15} />
          </button>
        </div>
      </header>

      {/* Scrollable Feed */}
      <div className="flex-1 overflow-y-auto no-scrollbar px-4 pb-28 space-y-3">
        {/* Onboarding Card when no games synced yet */}
        {games.length === 0 && (
          <div className="lg-card p-5 space-y-4">
            <div className="space-y-1">
              <div className="text-[15px] font-semibold text-[#f3f5f9]">Загрузи партии с Chess.com</div>
              <p className="text-xs text-[#a5acb9] leading-relaxed">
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
              <div className="lg-nested px-3 py-2 text-xs text-[#ba6e6e]">{syncError}</div>
            )}

            <div className="pt-1 border-t border-white/[0.06] flex items-center justify-between gap-2">
              <span className="text-xs text-[#6c7382]">Или посмотри отчёт прямо сейчас</span>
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

        {/* Sync Error Banner if games already exist */}
        {games.length > 0 && syncError && (
          <div className="lg-nested px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#ba6e6e]">
            <span className="micro-dot bg-[#ba6e6e]" />
            <span className="truncate">{syncError}</span>
          </div>
        )}

        {/* Rating + Batch 20 Card */}
        {games.length > 0 && (
          <div className="lg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs text-[#6c7382]">{primaryLabel} · Chess.com</div>
                <div className="flex items-baseline gap-2.5 mt-0.5">
                  <span className="text-[26px] font-semibold tracking-tight tnums text-[#f3f5f9]">
                    {primaryRating ?? '—'}
                  </span>
                  <span className="text-xs tnums text-[#6c7382]">{games.length} партий</span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-[#6c7382]">Разобрано</div>
                <div className="text-sm font-medium tnums text-[#f3f5f9] mt-0.5">
                  {recent20AnalyzedCount} / {recent20.length}
                </div>
              </div>
            </div>

            {batchState.running ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#a5acb9] truncate pr-2">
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
                <div className="h-1 rounded-full overflow-hidden bg-white/[0.07]">
                  <div
                    className="h-full bg-ac transition-all duration-300"
                    style={{
                      width: `${Math.round((batchState.done / Math.max(1, batchState.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={onStartBatch20}
                disabled={recent20.length === 0 || recent20AnalyzedCount === recent20.length}
                className="lg-btn-glass w-full py-2.5 px-3.5 text-xs flex items-center justify-between"
              >
                <span>
                  {recent20AnalyzedCount === recent20.length
                    ? `Последние ${recent20.length} партий разобраны`
                    : `Разобрать последние ${recent20.length} партий`}
                </span>
                <span className="tnums text-ac">
                  {recent20AnalyzedCount === recent20.length ? 'Готово' : 'Stockfish 19'}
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
                style={{ color: filter === id ? '#f3f5f9' : '#6c7382' }}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Games List */}
        <div className="space-y-2.5">
          {filtered.slice(0, 60).map((g) => {
            const rep = reports[g.id];
            const dotColor =
              g.outcome === 'win'
                ? 'var(--ok)'
                : g.outcome === 'loss'
                  ? 'var(--err)'
                  : 'var(--warn)';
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
                className="w-full text-left lg-card px-4 py-3.5 hover:bg-white/[0.025] active:scale-[0.985] transition-all"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="micro-dot" style={{ background: dotColor }} />
                    <span className="text-[13.5px] font-medium text-[#f3f5f9] truncate">
                      {g.opponentName}
                    </span>
                    <span className="text-xs tnums text-[#6c7382]">{g.opponentRating}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {rep ? (
                      <span className="text-xs tnums font-medium text-ac">
                        {rep.userAccuracy.toFixed(1)}%
                      </span>
                    ) : (
                      <span className="text-xs text-[#6c7382]">Отчёт</span>
                    )}
                  </div>
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[#6c7382]">
                  <span className="truncate">
                    {g.openingName} · {tcLabel} {g.timeControl}
                  </span>
                  <span className="tnums shrink-0">{formatRelativeDate(g.endTime)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
