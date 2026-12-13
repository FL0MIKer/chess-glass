import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { AppSettings, ChessComGame, GameReport, PieceColor } from '../types';
import { saveReport } from '../lib/db';
import { generateLevel1BatchNotes } from '../lib/gemini';
import { playChessSound, preloadChessSounds } from '../lib/sound';
import {
  analyzeGameWithStockfish,
  cpToWinProb,
  CURRENT_REPORT_VERSION,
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
  // Ignore old uncalibrated v1 reports so they automatically re-run cleanly
  const validExisting =
    existingReport && (existingReport.reportVersion || 0) >= CURRENT_REPORT_VERSION
      ? existingReport
      : null;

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

  const [report, setReport] = useState<GameReport | null>(validExisting);
  const [analyzing, setAnalyzing] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [currentPly, setCurrentPly] = useState<number>(0);
  const [orientation, setOrientation] = useState<PieceColor>(game.userColor);

  // Fast-forward piece-cascade animation state
  const [isCascading, setIsCascading] = useState(false);
  const [boardAnimMs, setBoardAnimMs] = useState(210);
  const cascadeTimerRef = useRef<number | null>(null);
  const currentPlyRef = useRef(0);
  currentPlyRef.current = currentPly;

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

  const cancelCascade = useCallback(() => {
    if (cascadeTimerRef.current !== null) {
      window.clearTimeout(cascadeTimerRef.current);
      cascadeTimerRef.current = null;
    }
    setIsCascading(false);
    setBoardAnimMs(210);
  }, []);

  const playSoundForMove = useCallback(
    (
      opts: { captured?: boolean; isCastle?: boolean; isCheck?: boolean },
      soft = false
    ) => {
      if (opts.isCheck) playChessSound('check', { soft });
      else if (opts.isCastle) playChessSound('castle', { soft });
      else if (opts.captured) playChessSound('capture', { soft });
      else playChessSound('move', { soft });
    },
    []
  );

  /**
   * Smoothly animate piece-by-piece across intermediate plies when jumping to a key move!
   * Single ply -> crisp 210ms glide.
   * Multi-ply jump -> rapid-fire ~85ms wooden glide cascade right into the key moment.
   */
  const animateToPly = useCallback(
    (targetPlyRaw: number, opts?: { instant?: boolean }) => {
      cancelCascade();
      const target = Math.max(0, Math.min(plies.length, targetPlyRaw));
      setSandboxFen(null);
      setSandboxLast(null);
      setSelectedSquare(null);

      const start = currentPlyRef.current;
      const diff = target - start;
      if (diff === 0) return;

      if (opts?.instant || Math.abs(diff) === 1) {
        setBoardAnimMs(210);
        setCurrentPly(target);
        if (target > 0) {
          const p = plies[target - 1];
          if (p) playSoundForMove(p, false);
        } else {
          playChessSound('move');
        }
        return;
      }

      // Multi-move fast glide cascade (cap max animated steps to 10 so even 40-ply jumps feel snappy)
      const dir = diff > 0 ? 1 : -1;
      const absDiff = Math.abs(diff);
      const maxSteps = 10;
      let cursor = absDiff > maxSteps ? target - dir * maxSteps : start;

      if (cursor !== start) {
        setBoardAnimMs(90);
        setCurrentPly(cursor);
      }

      const stepsRemaining = Math.abs(target - cursor);
      const stepDelay = Math.max(76, Math.min(115, Math.round(620 / Math.max(1, stepsRemaining))));
      setIsCascading(true);
      setBoardAnimMs(Math.max(72, stepDelay - 8));

      const tick = () => {
        cursor += dir;
        const isLast = cursor === target;

        if (isLast) {
          setBoardAnimMs(210);
          setIsCascading(false);
          cascadeTimerRef.current = null;
        }

        setCurrentPly(cursor);
        if (cursor > 0) {
          const p = plies[cursor - 1];
          if (p) playSoundForMove(p, !isLast);
        }

        if (!isLast) {
          cascadeTimerRef.current = window.setTimeout(tick, stepDelay);
        }
      };

      cascadeTimerRef.current = window.setTimeout(tick, cursor !== start ? 70 : 16);
    },
    [cancelCascade, plies, playSoundForMove]
  );

  // Preload acoustic wooden sounds on mount
  useEffect(() => {
    preloadChessSounds();
    return () => cancelCascade();
  }, [cancelCascade]);

  // If valid report already exists on mount, smoothly glide right into its first key moment!
  const initialGlideDoneRef = useRef(false);
  useEffect(() => {
    if (validExisting && !initialGlideDoneRef.current) {
      initialGlideDoneRef.current = true;
      setReport(validExisting);
      const firstKey = validExisting.keyMomentPlies[0] ?? Math.min(plies.length, 1);
      const t = window.setTimeout(() => animateToPly(firstKey), 140);
      return () => window.clearTimeout(t);
    }
  }, [validExisting, plies.length, animateToPly]);

  // Run Stage-1 Stockfish 19 WASM scan if report missing or stale v1
  useEffect(() => {
    if (validExisting) return;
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
        if (rep.keyMomentPlies.length > 0 && currentPlyRef.current === 0) {
          animateToPly(rep.keyMomentPlies[0]);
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
      .catch(() => {});
  }, [report?.gameId, report?.aiBatchDone]);

  const currentAnalyzed = useMemo(
    () => report?.moves.find((m) => m.ply === currentPly) || null,
    [report, currentPly]
  );

  const currentParsed = currentPly > 0 ? plies[currentPly - 1] || null : null;
  const activeFen = sandboxFen || currentParsed?.fen || startFen;

  // Stage-2 Live Stockfish Deepening (depth 18) when paused on a move or in Sandbox
  useEffect(() => {
    if (analyzing || isCascading) return;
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
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stockfishEngine.stopCurrent();
    };
  }, [activeFen, analyzing, isCascading]);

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

  const handleSquareClick = (sq: string) => {
    cancelCascade();
    try {
      const c = new Chess(activeFen);
      if (selectedSquare && selectedSquare !== sq) {
        const mv = c.move({
          from: selectedSquare,
          to: sq,
          promotion: 'q',
        });
        if (mv) {
          setBoardAnimMs(200);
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
    cancelCascade();
    setBoardAnimMs(210);
    setSandboxFen(null);
    setSandboxLast(null);
    setSelectedSquare(null);
    playChessSound('move');
  };

  const stepPly = (delta: number) => {
    if (sandboxFen) {
      exitSandbox();
      return;
    }
    animateToPly(currentPly + delta);
  };

  const jumpNextKeyMoment = () => {
    if (!report || report.keyMomentPlies.length === 0) {
      stepPly(1);
      return;
    }
    const next = report.keyMomentPlies.find((p) => p > currentPly);
    animateToPly(next !== undefined ? next : report.keyMomentPlies[0]);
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

  const displayCp =
    sandboxFen && liveEval
      ? liveEval.cp
      : !isCascading && liveEval
        ? liveEval.cp
        : currentAnalyzed
          ? currentAnalyzed.evalAfter
          : 28;
  const displayMate =
    sandboxFen && liveEval
      ? liveEval.mate
      : !isCascading && liveEval
        ? liveEval.mate
        : currentAnalyzed?.mateAfter;

  const whiteBarPct = Math.max(8, Math.min(92, cpToWinProb(displayCp)));
  const evalBarHeight = orientation === 'w' ? whiteBarPct : 100 - whiteBarPct;
  const evalText = formatEval(displayCp, displayMate);

  const boardArrow: [string, string] | null = useMemo(() => {
    if (isCascading) return null;
    if (sandboxFen) {
      if (liveEval?.bestUci && liveEval.bestUci.length >= 4) {
        return [liveEval.bestUci.slice(0, 2), liveEval.bestUci.slice(2, 4)];
      }
      return null;
    }
    if (
      currentAnalyzed &&
      ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(currentAnalyzed.quality) &&
      currentAnalyzed.bestMoveUci.length >= 4
    ) {
      return [currentAnalyzed.bestMoveUci.slice(0, 2), currentAnalyzed.bestMoveUci.slice(2, 4)];
    }
    return null;
  }, [isCascading, sandboxFen, liveEval, currentAnalyzed]);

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
    Boolean(
      currentAnalyzed &&
        (currentAnalyzed.quality === 'blunder' || currentAnalyzed.quality === 'mistake')
    );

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
      {/* 1. Ultra-Clean Header (NO Sound Icon) */}
      <header className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              cancelCascade();
              onBack();
            }}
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
                    : report.userAccuracy >= 65
                      ? 'var(--warn)'
                      : 'var(--err)'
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

      {/* 2. Center Stage: Players + Vertical Eval Bar + Animated Graphite Board */}
      <div className="space-y-1.5 shrink-0 my-auto py-1">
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
              animationMs={boardAnimMs}
              onSquareClick={handleSquareClick}
            />
          </div>
        </div>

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
              SF19 · d{(!isCascading && liveEval?.depth) || report?.depth || 12}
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
                : 'Нажми «Ключевой ход», чтобы быстро прокрутить партию прямо до решающего момента.'}
        </p>

        {timelineSlots.length > 0 && (
          <div className="flex items-center gap-[3px] pt-0.5">
            {timelineSlots.map((slot) => {
              const active = !sandboxFen && slot.ply === currentPly;
              return (
                <button
                  key={slot.ply}
                  type="button"
                  onClick={() => animateToPly(slot.ply)}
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
        onJumpToPly={(ply) => animateToPly(ply)}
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
