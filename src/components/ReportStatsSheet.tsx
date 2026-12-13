import React, { useMemo } from 'react';
import type { ChessComGame, GameReport, MoveQuality } from '../types';
import { formatEval } from '../lib/stockfish';
import { BottomSheet } from './BottomSheet';
import { IconFlip } from './Icons';

interface ReportStatsSheetProps {
  open: boolean;
  game: ChessComGame;
  report: GameReport | null;
  currentPly: number;
  onClose: () => void;
  onJumpToPly: (ply: number) => void;
  onFlipBoard: () => void;
}

export function qualityMeta(q: MoveQuality): { label: string; dot: string } {
  switch (q) {
    case 'brilliant':
      return { label: 'Блестящий', dot: 'var(--ac)' };
    case 'great':
      return { label: 'Отличный', dot: 'var(--ok)' };
    case 'best':
      return { label: 'Лучший', dot: 'var(--ok)' };
    case 'book':
      return { label: 'Книга', dot: 'var(--info)' };
    case 'good':
      return { label: 'Хороший', dot: '#8d96a8' };
    case 'inaccuracy':
      return { label: 'Неточность', dot: 'var(--warn)' };
    case 'mistake':
      return { label: 'Ошибка', dot: '#c78a65' };
    case 'miss':
      return { label: 'Упущено', dot: '#c9886b' };
    case 'blunder':
      return { label: 'Зевок', dot: 'var(--err)' };
  }
}

function phaseDot(grade: 'good' | 'ok' | 'weak'): string {
  if (grade === 'good') return 'var(--ok)';
  if (grade === 'weak') return 'var(--err)';
  return 'var(--warn)';
}

export const ReportStatsSheet: React.FC<ReportStatsSheetProps> = ({
  open,
  game,
  report,
  currentPly,
  onClose,
  onJumpToPly,
  onFlipBoard,
}) => {
  const curve = useMemo(() => {
    if (!report || report.moves.length === 0) return null;
    const w = 320;
    const h = 88;
    const mid = 46;
    const pts = report.moves.map((m, i) => {
      const x =
        report.moves.length === 1
          ? w / 2
          : 10 + (i / (report.moves.length - 1)) * (w - 20);
      const clamped = Math.max(-600, Math.min(600, m.evalAfter));
      const y = mid - (clamped / 600) * 35;
      return { x, y, m };
    });

    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const cx = ((pts[i].x + pts[i + 1].x) / 2).toFixed(1);
      d += ` C ${cx} ${pts[i].y.toFixed(1)}, ${cx} ${pts[i + 1].y.toFixed(1)}, ${pts[i + 1].x.toFixed(1)} ${pts[i + 1].y.toFixed(1)}`;
    }
    const area = `${d} L ${pts[pts.length - 1].x.toFixed(1)} ${mid} L ${pts[0].x.toFixed(1)} ${mid} Z`;
    const activePt = pts.find((p) => p.m.ply === currentPly) || null;
    return { w, h, mid, pts, d, area, activePt };
  }, [report, currentPly]);

  const movePairs = useMemo(() => {
    if (!report) return [];
    const pairs: Array<{
      num: number;
      w?: (typeof report.moves)[number];
      b?: (typeof report.moves)[number];
    }> = [];
    for (const m of report.moves) {
      let row = pairs[m.moveNumber - 1];
      if (!row) {
        row = { num: m.moveNumber };
        pairs[m.moveNumber - 1] = row;
      }
      if (m.color === 'w') row.w = m;
      else row.b = m;
    }
    return pairs.filter(Boolean);
  }, [report]);

  const whiteName = game.userColor === 'w' ? 'Вы' : game.opponentName;
  const blackName = game.userColor === 'b' ? 'Вы' : game.opponentName;

  const outcomeBadge =
    game.outcome === 'win' ? 'Победа' : game.outcome === 'loss' ? 'Поражение' : 'Ничья';

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Сводка партии"
      subtitle={`${game.openingName} · Stockfish 19`}
      headerRight={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onFlipBoard();
              onClose();
            }}
            className="w-8 h-8 rounded-full lg-btn-glass flex items-center justify-center text-[#a5acb9]"
            title="Перевернуть доску"
          >
            <IconFlip size={14} />
          </button>
          <span className="px-2.5 py-1 rounded-full text-xs bg-ac-soft text-ac border border-ac">
            {outcomeBadge}
          </span>
        </div>
      }
    >
      {!report ? (
        <div className="lg-nested p-4 text-xs text-[#a5acb9] text-center">
          Идёт расчёт партии движком Stockfish 19...
        </div>
      ) : (
        <>
          {/* Accuracy & Estimated Game Rating */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="lg-nested p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#a5acb9]">
                <span className="truncate">{whiteName}</span>
                <span
                  className="micro-dot"
                  style={{
                    background: report.whiteAccuracy >= 80 ? 'var(--ok)' : 'var(--warn)',
                  }}
                />
              </div>
              <div className="text-2xl font-semibold tnums text-[#f3f5f9]">
                {report.whiteAccuracy.toFixed(1)}
                <span className="text-xs font-normal text-[#6c7382] ml-0.5">%</span>
              </div>
              <div className="flex justify-between text-xs pt-1 border-t border-white/[0.06]">
                <span className="text-[#6c7382]">Уровень</span>
                <span className="tnums font-medium text-ac">{report.whiteEstimatedElo}</span>
              </div>
            </div>

            <div className="lg-nested p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#a5acb9]">
                <span className="truncate">{blackName}</span>
                <span
                  className="micro-dot"
                  style={{
                    background: report.blackAccuracy >= 80 ? 'var(--ok)' : 'var(--warn)',
                  }}
                />
              </div>
              <div className="text-2xl font-semibold tnums text-[#f3f5f9]">
                {report.blackAccuracy.toFixed(1)}
                <span className="text-xs font-normal text-[#6c7382] ml-0.5">%</span>
              </div>
              <div className="flex justify-between text-xs pt-1 border-t border-white/[0.06]">
                <span className="text-[#6c7382]">Уровень</span>
                <span className="tnums font-medium text-[#a5acb9]">
                  {report.blackEstimatedElo}
                </span>
              </div>
            </div>
          </div>

          {/* Clickable Apple Stocks Style Evaluation Curve */}
          {curve && (
            <div className="lg-nested p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#a5acb9]">График оценки</span>
                <span className="text-[#6c7382]">Нажми на точку хода</span>
              </div>
              <svg className="w-full h-22 overflow-visible" viewBox={`0 0 ${curve.w} ${curve.h}`}>
                <defs>
                  <linearGradient id="sheetEvalGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#C8A96E" stopOpacity="0.3" />
                    <stop offset="100%" stopColor="#C8A96E" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <line
                  x1="6"
                  y1={curve.mid}
                  x2={curve.w - 6}
                  y2={curve.mid}
                  stroke="rgba(255,255,255,0.09)"
                  strokeDasharray="3 3"
                />
                {curve.activePt && (
                  <line
                    x1={curve.activePt.x}
                    y1="8"
                    x2={curve.activePt.x}
                    y2={curve.h - 6}
                    stroke="rgba(255,255,255,0.14)"
                  />
                )}
                <path d={curve.area} fill="url(#sheetEvalGrad)" />
                <path
                  d={curve.d}
                  fill="none"
                  stroke="#C8A96E"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                {curve.pts
                  .filter((p) => p.m.isKeyMoment || p.m.ply === currentPly)
                  .map((p) => {
                    const isActive = p.m.ply === currentPly;
                    return (
                      <g
                        key={p.m.ply}
                        onClick={() => {
                          onJumpToPly(p.m.ply);
                          onClose();
                        }}
                        className="cursor-pointer"
                      >
                        <circle cx={p.x} cy={p.y} r="12" fill="transparent" />
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={isActive ? 4.5 : 3}
                          fill={isActive ? '#C8A96E' : qualityMeta(p.m.quality).dot}
                          stroke={isActive ? '#f3f5f9' : 'none'}
                          strokeWidth="1.5"
                        />
                      </g>
                    );
                  })}
              </svg>
            </div>
          )}

          {/* Move Classification Breakdown (Muted Micro-Dots Only) */}
          <div className="lg-nested p-3.5 space-y-2 text-xs">
            <div className="flex justify-between text-[11px] text-[#6c7382] pb-1 border-b border-white/[0.05]">
              <span>Классификация ходов</span>
              <span className="flex gap-6">
                <span className="w-6 text-right">Бел.</span>
                <span className="w-6 text-right">Чёрн.</span>
              </span>
            </div>
            {(
              [
                ['Блестящий', 'var(--ac)', report.whiteCounts.brilliant, report.blackCounts.brilliant],
                ['Отличный', 'var(--ok)', report.whiteCounts.great, report.blackCounts.great],
                ['Лучший', 'var(--ok)', report.whiteCounts.best, report.blackCounts.best],
                ['Книга', 'var(--info)', report.whiteCounts.book, report.blackCounts.book],
                ['Неточность', 'var(--warn)', report.whiteCounts.inaccuracy, report.blackCounts.inaccuracy],
                ['Ошибка', '#c78a65', report.whiteCounts.mistake, report.blackCounts.mistake],
                ['Упущенная возможность', '#c9886b', report.whiteCounts.miss || 0, report.blackCounts.miss || 0],
                ['Зевок', 'var(--err)', report.whiteCounts.blunder, report.blackCounts.blunder],
              ] as Array<[string, string, number, number]>
            ).map(([label, dot, wc, bc]) => (
              <div key={label} className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[#d6dbe5]">
                  <span className="micro-dot" style={{ background: dot }} />
                  {label}
                </span>
                <span className="flex gap-6 tnums">
                  <span className="w-6 text-right text-[#f3f5f9]">{wc}</span>
                  <span className="w-6 text-right text-[#a5acb9]">{bc}</span>
                </span>
              </div>
            ))}
          </div>

          {/* Phases */}
          <div className="grid grid-cols-3 gap-2 text-xs">
            {(
              [
                ['Дебют', report.userPhases.opening],
                ['Миттель', report.userPhases.middlegame],
                ['Эндшпиль', report.userPhases.endgame],
              ] as Array<[string, 'good' | 'ok' | 'weak']>
            ).map(([title, grade]) => (
              <div
                key={title}
                className="lg-nested px-3 py-2.5 flex items-center justify-between"
              >
                <span className="text-[#a5acb9]">{title}</span>
                <span className="micro-dot" style={{ background: phaseDot(grade) }} />
              </div>
            ))}
          </div>

          {/* Full Algebraic Move List */}
          <div className="space-y-1.5">
            <div className="text-xs text-[#6c7382]">Все ходы партии</div>
            <div className="lg-nested p-2 space-y-1 max-h-56 overflow-y-auto no-scrollbar">
              {movePairs.map((pair) => (
                <div
                  key={pair.num}
                  className="grid grid-cols-12 items-center gap-1 text-xs tnums"
                >
                  <span className="col-span-2 text-center text-[#6c7382]">{pair.num}.</span>
                  {[pair.w, pair.b].map((mv, i) =>
                    mv ? (
                      <button
                        key={mv.ply}
                        type="button"
                        onClick={() => {
                          onJumpToPly(mv.ply);
                          onClose();
                        }}
                        className={`col-span-5 px-2.5 py-1.5 rounded-xl flex items-center justify-between transition-colors ${
                          mv.ply === currentPly
                            ? 'bg-ac-soft border border-ac text-[#f3f5f9]'
                            : 'hover:bg-white/[0.04] text-[#d6dbe5]'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <span
                            className="micro-dot"
                            style={{ background: qualityMeta(mv.quality).dot }}
                          />
                          <span className="font-medium">{mv.san}</span>
                        </span>
                        <span className="text-[11px] text-[#6c7382]">
                          {formatEval(mv.evalAfter, mv.mateAfter)}
                        </span>
                      </button>
                    ) : (
                      <span key={i} className="col-span-5" />
                    )
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </BottomSheet>
  );
};
