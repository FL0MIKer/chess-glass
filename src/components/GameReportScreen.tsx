import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { AppSettings, ChessComGame, GameReport, PieceColor } from '../types';
import { saveReport } from '../lib/db';
import { generateLevel1BatchNotes } from '../lib/gemini';
import { playChessSound } from '../lib/sound';
import {
  analyzeGameWithStockfish,
  cpToWinProb,
  formatEval,
  stockfishEngine,
} from '../lib/stockfish';
import { ChessBoard } from './ChessBoard';
import { GameAiSheet } from './GameAiSheet';
import {
  IconArrowRight,
  IconChart,
  IconChevronLeft,
  IconChevronRight,
  IconSpark,
} from './Icons';
import { qualityMeta, ReportStatsSheet } from './ReportStatsSheet';

interface GameReportScreenProps {
  game: ChessComGame;
  existingReport: GameReport | null;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onReportReady: (report: GameReport) => void;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenGlobalCoach: () => void;
  activeSheet: 'none' | 'stats' | 'ai';
  onSetActiveSheet: (sheet: 'none' | 'stats' | 'ai') => void;
}

interface ParsedPly {
  ply: number;
  moveNumber: number;
  color: PieceColor;
  san: string;
  from: string;
  to: string;
  fen: string;
  captured: boolean;
  isCastle: boolean;
  isCheck: boolean;
}

export const GameReportScreen: React.FC<GameReportScreenProps> = ({
  game,
  existingReport,
  settings,
  onSettingsUpdated,
  onReportReady,
  onBack,
  onOpenSettings,
  onOpenGlobalCoach,
  activeSheet,
  onSetActiveSheet,
}) => {
  // Immediately parse PGN locally so board is usable at 0ms even while Stockfish scans
  const { startFen, plies } = useMemo(() => {
    const c = new Chess();
    try {
      c.loadPgn(game.pgn);
    } catch {
      // fallback empty
    }
    const hist = c.history({ verbose: true });
    const replay = new Chess();
    const sFen = replay.fen();
    const list: ParsedPly[] = [];
    for (let i = 0; i < hist.length; i++) {
      const h = hist[i];
      replay.move(h);
      list.push({
        ply: i + 1,
        moveNumber: Math.floor(i / 2) + 1,
        color: h.color,
        san: h.san,
        from: h.from,
        to: h.to,
        fen: replay.fen(),
        captured: Boolean(h.captured),
        isCastle: h.san.startsWith('O-O'),
        isCheck: h.san.includes('+') || h.san.includes('#'),
      });
    }
    return { startFen: sFen, plies: list };
  }, [game.pgn]);

  const [report, setReport] = useState<GameReport | null>(existingReport);
  const [analyzing, setAnalyzing] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [currentPly, setCurrentPly] = useState<number>(() => {
    if (existingReport && existingReport.keyMomentPlies.length > 0) {
      return existingReport.keyMomentPlies[0];
    }
    return Math.min(plies.length, 1);
  });
  const [orientation, setOrientation] = useState<PieceColor>(game.userColor);

  // Sandbox exploration state
  const [sandboxFen, setSandboxFen] = useState<string | null>(null);
  const [sandboxLast, setSandboxLast] = useState<[string, string] | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);

  // Live deep Stockfish evaluation (stage 2: depth 18 on active move / sandbox)
  const [liveEval, setLiveEval] = useState<{
    cp: number;
    mate?: number;
    bestUci: string;
    bestSan: string;
    depth: number;
  } | null>(null);

  const aiTriggeredRef = useRef(false);

  // Sync incoming cached report if updated externally
  useEffect(() => {
    if (existingReport) setReport(existingReport);
  }, [existingReport]);

  // Run Stage-1 Stockfish WASM scan if report not cached yet
  useEffect(() => {
    if (existingReport) return;
    const signal = { aborted: false };
    setAnalyzing(true);
    setScanProgress({ done: 0, total: plies.length + 1 });

    analyzeGameWithStockfish(
      game,
      12,
      (done, total) => {
        if (!signal.aborted) setScanProgress({ done, total });
      },
      signal
    )
      .then(async (rep) => {
        if (signal.aborted) return;
        await saveReport(rep);
        setReport(rep);
        onReportReady(rep);
        setAnalyzing(false);
        setScanProgress(null);
        if (rep.keyMomentPlies.length > 0) {
          setCurrentPly(rep.keyMomentPlies[0]);
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          setAnalyzing(false);
          setScanProgress(null);
        }
      });

    return () => {
      signal.aborted = true;
      stockfishEngine.stopCurrent();
    };
  }, [game.id]);

  // Fire Level-1 single batch Gemini request once report exists & key is present
  useEffect(() => {
    if (!report || report.aiBatchDone || aiTriggeredRef.current) return;
    const hasKey = settings.apiKeys.some((k) => k.key.trim().length > 0);
    if (!hasKey) return;

    aiTriggeredRef.current = true;
    generateLevel1BatchNotes(settings, onSettingsUpdated, game, report)
      .then(async ({ notes, summary }) => {
        const updated: GameReport = {
          ...report,
          aiSummary: summary || report.aiSummary,
          aiBatchDone: true,
          moves: report.moves.map((m) =>
            notes[m.ply] ? { ...m, aiNote: notes[m.ply] } : m
          ),
        };
        await saveReport(updated);
        setReport(updated);
        onReportReady(updated);
      })
      .catch(() => {
        // Keep deterministic local dry notes silently
      });
  }, [report?.gameId, report?.aiBatchDone]);

  const currentAnalyzed = useMemo(
    () => report?.moves.find((m) => m.ply === currentPly) || null,
    [report, currentPly]
  );

  const currentParsed = currentPly > 0 ? plies[currentPly - 1] || null : null;
  const activeFen = sandboxFen || currentParsed?.fen || startFen;

  // Stage-2 Live Stockfish Deepening (up to depth 18) when idle on a move or in Sandbox!
  useEffect(() => {
    if (analyzing) return;
    setLiveEval(null);
    let cancelled = false;

    const timer = window.setTimeout(() => {
      stockfishEngine
        .evaluatePosition(activeFen, 18, (ev) => {
          if (cancelled) return;
          let bestSan = '';
          if (ev.bestMoveUci && ev.bestMoveUci.length >= 4) {
            try {
              const c = new Chess(activeFen);
              const mv = c.move({
                from: ev.bestMoveUci.slice(0, 2),
                to: ev.bestMoveUci.slice(2, 4),
                promotion: (ev.bestMoveUci[4] as 'q' | 'r' | 'b' | 'n') || undefined,
              });
              bestSan = mv?.san || ev.bestMoveUci;
            } catch {
              bestSan = ev.bestMoveUci;
            }
          }
          setLiveEval({
            cp: ev.cp,
            mate: ev.mate,
            bestUci: ev.bestMoveUci,
            bestSan,
            depth: ev.depth,
          });
        })
        .catch(() => {});
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stockfishEngine.stopCurrent();
    };
  }, [activeFen, analyzing]);

  // Compute legal targets for selected piece
  const legalTargets = useMemo(() => {
    if (!selectedSquare) return [];
    try {
      const c = new Chess(activeFen);
      const moves = c.moves({ square: selectedSquare as Square, verbose: true });
      return moves.map((m) => m.to);
    } catch {
      return [];
    }
  }, [activeFen, selectedSquare]);

  const playSoundForMove = (opts: { captured?: boolean; isCastle?: boolean; isCheck?: boolean }) => {
    if (opts.isCheck) playChessSound('check');
    else if (opts.isCastle) playChessSound('castle');
    else if (opts.captured) playChessSound('capture');
    else playChessSound('move');
  };

  const handleSquareClick = (sq: string) => {
    try {
      const c = new Chess(activeFen);
      if (selectedSquare && selectedSquare !== sq) {
        // Attempt legal move in sandbox mode
        const mv = c.move({
          from: selectedSquare,
          to: sq,
          promotion: 'q',
        });
        if (mv) {
          setSandboxFen(c.fen());
          setSandboxLast([mv.from, mv.to]);
          setSelectedSquare(null);
          playSoundForMove({
            captured: Boolean(mv.captured),
            isCastle: mv.san.startsWith('O-O'),
            isCheck: mv.san.includes('+') || mv.san.includes('#'),
          });
          return;
        }
      }

      const piece = c.get(sq as Square);
      if (piece && piece.color === c.turn()) {
        setSelectedSquare(selectedSquare === sq ? null : sq);
      } else {
        setSelectedSquare(null);
      }
    } catch {
      setSelectedSquare(null);
    }
  };

  const exitSandbox = () => {
    setSandboxFen(null);
    setSandboxLast(null);
    setSelectedSquare(null);
    playChessSound('move');
  };

  const jumpToPly = (targetPly: number) => {
    const clamped = Math.max(0, Math.min(plies.length, targetPly));
    setSandboxFen(null);
    setSandboxLast(null);
    setSelectedSquare(null);
    setCurrentPly(clamped);
    if (clamped > 0) {
      const p = plies[clamped - 1];
      if (p) playSoundForMove(p);
    } else {
      playChessSound('move');
    }
  };

  const stepPly = (delta: number) => {
    if (sandboxFen) {
      exitSandbox();
      return;
    }
    jumpToPly(currentPly + delta);
  };

  const jumpNextKeyMoment = () => {
    if (!report || report.keyMomentPlies.length === 0) {
      stepPly(1);
      return;
    }
    const next = report.keyMomentPlies.find((p) => p > currentPly);
    jumpToPly(next !== undefined ? next : report.keyMomentPlies[0]);
  };

  // Keyboard arrows on desktop
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeSheet !== 'none') return;
      if (e.key === 'ArrowLeft') stepPly(-1);
      else if (e.key === 'ArrowRight') stepPly(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentPly, sandboxFen, activeSheet]);

  // Derived visual telemetry
  const displayCp =
    sandboxFen && liveEval
      ? liveEval.cp
      : liveEval
        ? liveEval.cp
        : currentAnalyzed
          ? currentAnalyzed.evalAfter
          : 20;
  const displayMate =
    sandboxFen && liveEval
      ? liveEval.mate
      : liveEval
        ? liveEval.mate
        : currentAnalyzed?.mateAfter;

  const whiteBarPct = Math.max(8, Math.min(92, cpToWinProb(displayCp)));
  const evalBarHeight = orientation === 'w' ? whiteBarPct : 100 - whiteBarPct;
  const evalText = formatEval(displayCp, displayMate);

  // Arrow: show missed best move arrow on inaccuracies/mistakes/blunders, or live engine suggestion in sandbox
  const boardArrow: [string, string] | null = useMemo(() => {
    if (sandboxFen) {
      if (liveEval?.bestUci && liveEval.bestUci.length >= 4) {
        return [liveEval.bestUci.slice(0, 2), liveEval.bestUci.slice(2, 4)];
      }
      return null;
    }
    if (
      currentAnalyzed &&
      ['inaccuracy', 'mistake', 'blunder'].includes(currentAnalyzed.quality) &&
      currentAnalyzed.bestMoveUci.length >= 4
    ) {
      return [currentAnalyzed.bestMoveUci.slice(0, 2), currentAnalyzed.bestMoveUci.slice(2, 4)];
    }
    return null;
  }, [sandboxFen, liveEval, currentAnalyzed]);

  const topColor: PieceColor = orientation === 'w' ? 'b' : 'w';
  const bottomColor: PieceColor = orientation;
  const playerInfo = (c: PieceColor) =>
    c === game.userColor
      ? { name: 'Вы', rating: game.userRating, isUser: true }
      : { name: game.opponentName, rating: game.opponentRating, isUser: false };

  const topPlayer = playerInfo(topColor);
  const bottomPlayer = playerInfo(bottomColor);

  const moveMeta = currentAnalyzed ? qualityMeta(currentAnalyzed.quality) : null;
  const isBlunderMove =
    !sandboxFen &&
    Boolean(currentAnalyzed && (currentAnalyzed.quality === 'blunder' || currentAnalyzed.quality === 'mistake'));

  // Scrubber timeline dots (downsample cleanly to <= 24 bars while preserving key moments)
  const timelineSlots = useMemo(() => {
    if (!report || report.moves.length === 0) return [];
    const total = report.moves.length;
    if (total <= 24) return report.moves;
    const step = total / 24;
    const picked = new Map<number, (typeof report.moves)[number]>();
    for (let i = 0; i < 24; i++) {
      const idx = Math.min(total - 1, Math.floor(i * step));
      picked.set(report.moves[idx].ply, report.moves[idx]);
    }
    for (const kp of report.keyMomentPlies) {
      const m = report.moves.find((x) => x.ply === kp);
      if (m) picked.set(kp, m);
    }
    return Array.from(picked.values()).sort((a, b) => a.ply - b.ply);
  }, [report]);

  return (
    <div className="h-dvh w-full flex flex-col justify-between overflow-hidden px-4 pt-safe pb-safe relative z-10 view-enter">
      {/* 1. Compact Header — Strictly NO Sound Icon (kept clean per user preference) */}
      <header className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="w-9 h-9 rounded-full lg-btn-glass flex items-center justify-center shrink-0"
            title="Назад к партиям"
          >
            <IconChevronLeft size={17} />
          </button>
          <div className="min-w-0">
            <h1 className="text-[14.5px] font-semibold tracking-tight text-[#f3f5f9] truncate leading-tight">
              {game.openingName}
            </h1>
            <p className="text-[11px] text-[#6c7382] tnums truncate mt-0.5">
              {game.timeControl} · vs {game.opponentName}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Accuracy Pill -> opens Stats Sheet */}
          <button
            type="button"
            onClick={() => onSetActiveSheet('stats')}
            className="h-9 px-3 rounded-full lg-btn-glass flex items-center gap-1.5 text-xs tnums"
            title="Открыть сводку и график"
          >
            <span
              className="micro-dot"
              style={{
                background: report
                  ? report.userAccuracy >= 80
                    ? 'var(--ok)'
                    : 'var(--warn)'
                  : 'var(--ac)',
              }}
            />
            <span className="font-medium text-ac">
              {report
                ? `${report.userAccuracy.toFixed(1)}%`
                : scanProgress
                  ? `${Math.round((scanProgress.done / Math.max(1, scanProgress.total)) * 100)}%`
                  : '...'}
            </span>
          </button>

          {/* Circular Glass AI Coach Button (Level-2 Game Sheet) */}
          <button
            type="button"
            onClick={() => onSetActiveSheet('ai')}
            className="w-9 h-9 rounded-full lg-btn-glass flex items-center justify-center relative"
            title="Обсудить партию с ИИ"
          >
            <IconSpark className="text-ac" size={16} />
            <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-ac" />
          </button>
        </div>
      </header>

      {/* Subtle Stockfish Scan Progress Hairline */}
      {analyzing && scanProgress && (
        <div className="h-[2px] w-full rounded-full overflow-hidden bg-white/[0.06] shrink-0">
          <div
            className="h-full bg-ac transition-all duration-200"
            style={{
              width: `${Math.round((scanProgress.done / Math.max(1, scanProgress.total)) * 100)}%`,
            }}
          />
        </div>
      )}

      {/* 2. Center Stage: Players + Vertical Eval Bar + Pure Graphite Board */}
      <div className="space-y-1.5 shrink-0 my-auto py-1">
        {/* Top Player Row */}
        <div className="flex items-center justify-between px-0.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-medium shrink-0 ${
                topPlayer.isUser
                  ? 'text-ac bg-ac-soft border border-ac'
                  : 'bg-[#191d26] border border-white/[0.08] text-[#a5acb9]'
              }`}
            >
              {topPlayer.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="font-medium text-[#dce0e8] truncate">{topPlayer.name}</span>
            <span className="tnums text-[#6c7382]">{topPlayer.rating}</span>
          </div>

          {sandboxFen ? (
            <button
              type="button"
              onClick={exitSandbox}
              className="px-2.5 py-0.5 rounded-full text-[11px] bg-ac-soft text-ac border border-ac"
            >
              Свой вариант · Сброс
            </button>
          ) : (
            <span className="text-[11px] tnums text-[#6c7382]">
              {currentPly} / {plies.length}
            </span>
          )}
        </div>

        {/* Vertical Eval Bar + Board */}
        <div className="flex items-stretch gap-2">
          <div className="w-2 rounded-full overflow-hidden flex flex-col justify-end relative shrink-0 bg-[#161922] border border-white/[0.07]">
            <div
              className="w-full transition-all duration-300 ease-out rounded-full"
              style={{
                height: `${evalBarHeight}%`,
                background:
                  orientation === 'w'
                    ? 'linear-gradient(180deg, #f3f5f9 0%, #cfd5e2 100%)'
                    : 'linear-gradient(180deg, #333949 0%, #1c202a 100%)',
              }}
            />
            <div
              className="absolute inset-x-0 top-1/2 h-px"
              style={{ background: 'rgba(200, 169, 110, 0.55)' }}
            />
          </div>

          <div className="flex-1 min-w-0">
            <ChessBoard
              fen={activeFen}
              orientation={orientation}
              lastMove={
                sandboxFen
                  ? sandboxLast
                  : currentParsed
                    ? [currentParsed.from, currentParsed.to]
                    : null
              }
              isBlunder={isBlunderMove}
              arrow={boardArrow}
              selectedSquare={selectedSquare}
              legalTargets={legalTargets}
              onSquareClick={handleSquareClick}
            />
          </div>
        </div>

        {/* Bottom Player Row + Live Stockfish Eval Pill */}
        <div className="flex items-center justify-between px-0.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-medium shrink-0 ${
                bottomPlayer.isUser
                  ? 'text-ac bg-ac-soft border border-ac'
                  : 'bg-[#191d26] border border-white/[0.08] text-[#a5acb9]'
              }`}
            >
              {bottomPlayer.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="font-medium text-[#f3f5f9] truncate">{bottomPlayer.name}</span>
            <span className="tnums text-[#6c7382]">{bottomPlayer.rating}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] tnums text-[#6c7382]">
              SF19 · d{liveEval?.depth || report?.depth || 12}
            </span>
            <span className="tnums px-2.5 py-0.5 rounded-full text-xs font-medium bg-ac-soft text-ac border border-ac">
              {evalText}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Level-1 Move Strip (Ultra-Dry, Crisp, Fixed Compact Height) */}
      <div className="lg-card p-3.5 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="micro-dot"
              style={{
                background: sandboxFen ? 'var(--ac)' : moveMeta ? moveMeta.dot : 'var(--info)',
              }}
            />
            <span className="text-[13px] font-semibold tnums text-[#f3f5f9] truncate">
              {sandboxFen
                ? 'Свой вариант'
                : currentParsed
                  ? `${currentParsed.moveNumber}${currentParsed.color === 'w' ? '.' : '...'} ${currentParsed.san}`
                  : 'Начальная позиция'}
            </span>
            {!sandboxFen && moveMeta && (
              <span className="text-xs text-[#a5acb9] shrink-0">{moveMeta.label}</span>
            )}
          </div>

          <span className="text-xs tnums text-ac shrink-0 truncate max-w-[44%]">
            {sandboxFen
              ? liveEval?.bestSan
                ? `Лучше: ${liveEval.bestSan}`
                : 'Считает...'
              : currentAnalyzed?.bestMoveSan && currentAnalyzed.bestMoveSan !== currentAnalyzed.san
                ? `Лучше: ${currentAnalyzed.bestMoveSan}`
                : currentAnalyzed
                  ? 'Точный ход'
                  : ''}
          </span>
        </div>

        <p className="text-[12.5px] leading-[1.42] text-[#cfd5e2] min-h-[35px] line-clamp-2">
          {sandboxFen
            ? liveEval
              ? `Оценка ветки: ${evalText}. Сильнейший ответ по Stockfish — ${liveEval.bestSan || 'нет ходов'}.`
              : 'Движок оценивает твой вариант в реальном времени...'
            : currentAnalyzed?.aiNote
              ? currentAnalyzed.aiNote
              : analyzing
                ? 'Stockfish 19 разбирает партию — можно уже листать ходы или двигать фигуры на доске.'
                : 'Выбери ход стрелками или нажми «Ключевой ход», чтобы перейти к переломному моменту.'}
        </p>

        {/* Compact Timeline Scrubber */}
        {timelineSlots.length > 0 && (
          <div className="flex items-center gap-[3px] pt-0.5">
            {timelineSlots.map((slot) => {
              const active = !sandboxFen && slot.ply === currentPly;
              return (
                <button
                  key={slot.ply}
                  type="button"
                  onClick={() => jumpToPly(slot.ply)}
                  className="flex-1 h-1.5 rounded-full transition-all"
                  style={{
                    background: active
                      ? 'var(--ac)'
                      : slot.isKeyMoment
                        ? qualityMeta(slot.quality).dot
                        : 'rgba(255,255,255,0.12)',
                    opacity: active ? 1 : 0.72,
                  }}
                  title={`${slot.moveNumber}${slot.color === 'w' ? '.' : '...'}${slot.san}`}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Fixed Thumb-Reachable Bottom Controls */}
      <div className="grid grid-cols-12 gap-2 shrink-0 pt-2">
        <button
          type="button"
          onClick={() => stepPly(-1)}
          disabled={!sandboxFen && currentPly === 0}
          className="col-span-2 lg-btn-glass h-12 flex items-center justify-center"
          title="Предыдущий ход"
        >
          <IconChevronLeft size={18} />
        </button>

        <button
          type="button"
          onClick={jumpNextKeyMoment}
          className="col-span-5 lg-btn-primary h-12 text-xs flex items-center justify-center gap-1.5"
        >
          <span>Ключевой ход</span>
          <IconArrowRight size={14} />
        </button>

        <button
          type="button"
          onClick={() => stepPly(1)}
          disabled={!sandboxFen && currentPly >= plies.length}
          className="col-span-2 lg-btn-glass h-12 flex items-center justify-center"
          title="Следующий ход"
        >
          <IconChevronRight size={18} />
        </button>

        <button
          type="button"
          onClick={() => onSetActiveSheet('stats')}
          className="col-span-3 lg-btn-glass h-12 text-xs flex items-center justify-center gap-1.5"
          title="График и статистика"
        >
          <IconChart size={15} />
          <span>Сводка</span>
        </button>
      </div>

      {/* Stats Bottom Sheet */}
      <ReportStatsSheet
        open={activeSheet === 'stats'}
        game={game}
        report={report}
        currentPly={currentPly}
        onClose={() => onSetActiveSheet('none')}
        onJumpToPly={jumpToPly}
        onFlipBoard={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
      />

      {/* Level-2 Game AI Discussion Sheet */}
      <GameAiSheet
        open={activeSheet === 'ai'}
        settings={settings}
        onSettingsUpdated={onSettingsUpdated}
        game={game}
        report={report}
        currentMove={currentAnalyzed}
        sandboxInfo={
          sandboxFen
            ? {
                fen: sandboxFen,
                evalText,
                bestSan: liveEval?.bestSan || '',
              }
            : null
        }
        onClose={() => onSetActiveSheet('none')}
        onOpenSettings={onOpenSettings}
        onOpenGlobalCoach={onOpenGlobalCoach}
      />
    </div>
  );
};
