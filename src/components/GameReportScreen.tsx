import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { AppSettings, ChessComGame, GameReport, PieceColor } from '../types';
import { saveReport } from '../lib/db';
import { generateLevel1BatchNotes } from '../lib/gemini';
import { playChessSound, preloadChessSounds } from '../lib/sound';
import {
  analyzeGameWithStockfish,
  cpToExpectedPoints,
  CURRENT_REPORT_VERSION,
  formatEval,
  stockfishEngine,
} from '../lib/stockfish';
import { CapturedPiecesRow } from './CapturedPieces';
import { ChessBoard } from './ChessBoard';
import { FigurineSan } from './FigurineSan';
import { GameAiSheet } from './GameAiSheet';
import {
  IconArrowRight,
  IconChart,
  IconChevronLeft,
  IconChevronRight,
  IconSpark,
} from './Icons';
import { MoveBadgeIcon } from './MoveBadgeIcon';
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
  isMate: boolean;
}

const NOTABLE_RIBBON_QUALITIES = new Set([
  'brilliant',
  'great',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
]);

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
        isMate: h.san.includes('#'),
        isCheck: h.san.includes('+') && !h.san.includes('#'),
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

  // Move ribbon auto-center refs (scrolls ribbon container directly, never outer page)
  const ribbonContainerRef = useRef<HTMLDivElement | null>(null);
  const ribbonItemRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  // Sandbox exploration state
  const [sandboxFen, setSandboxFen] = useState<string | null>(null);
  const [sandboxLast, setSandboxLast] = useState<[string, string] | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);

  // Stage-2 Live deep Stockfish evaluation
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
      opts: { captured?: boolean; isCastle?: boolean; isCheck?: boolean; isMate?: boolean },
      soft = false
    ) => {
      if (opts.isMate) playChessSound('checkmate', { soft });
      else if (opts.isCheck) playChessSound('check', { soft });
      else if (opts.isCastle) playChessSound('castle', { soft });
      else if (opts.captured) playChessSound('capture', { soft });
      else playChessSound('move', { soft });
    },
    []
  );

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

  useEffect(() => {
    preloadChessSounds();
    return () => cancelCascade();
  }, [cancelCascade]);

  // Smoothly auto-center active move pill inside Move Ribbon container only
  useEffect(() => {
    const container = ribbonContainerRef.current;
    const el = ribbonItemRefs.current[currentPly];
    if (container && el) {
      const targetLeft = el.offsetLeft - container.clientWidth / 2 + el.clientWidth / 2;
      container.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: isCascading ? 'auto' : 'smooth',
      });
    }
  }, [currentPly, isCascading]);

  // Auto-glide to first key moment when cached report exists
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

  // Stage-1 Stockfish 19 scan if report missing or stale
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

  // Level-1 Batch Gemini notes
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

  const analyzedMap = useMemo(() => {
    const map = new Map<number, GameReport['moves'][number]>();
    if (report) {
      for (const m of report.moves) map.set(m.ply, m);
    }
    return map;
  }, [report]);

  const currentAnalyzed = analyzedMap.get(currentPly) || null;
  const currentParsed = currentPly > 0 ? plies[currentPly - 1] || null : null;
  const activeFen = sandboxFen || currentParsed?.fen || startFen;

  // Stage-2 Live Stockfish Deepening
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

  const legalTargets = useMemo(() => {
    if (!selectedSquare) return [];
    try {
      const c = new Chess(activeFen);
      return c.moves({ square: selectedSquare as Square, verbose: true }).map((m) => m.to);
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
            isMate: mv.san.includes('#'),
            isCheck: mv.san.includes('+') && !mv.san.includes('#'),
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeSheet !== 'none') return;
      if (e.key === 'ArrowLeft') stepPly(-1);
      else if (e.key === 'ArrowRight') stepPly(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentPly, sandboxFen, activeSheet]);

  // Eval Bar telemetry (strictly zero-overlap contrast on dominant side)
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

  const whitePct = Math.max(7, Math.min(93, cpToExpectedPoints(displayCp) * 100));
  const evalText = formatEval(displayCp, displayMate);
  const whiteDominant = whitePct >= 50;
  const depthVal = (!isCascading && liveEval?.depth) || report?.depth || 12;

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

  const onBoardBadge =
    !isCascading && !sandboxFen && currentAnalyzed
      ? { square: currentAnalyzed.to, quality: currentAnalyzed.quality }
      : null;

  const topColor: PieceColor = orientation === 'w' ? 'b' : 'w';
  const bottomColor: PieceColor = orientation;
  const playerInfo = (c: PieceColor) =>
    c === game.userColor
      ? { name: 'Вы', rating: game.userRating, isUser: true, color: c }
      : { name: game.opponentName, rating: game.opponentRating, isUser: false, color: c };

  const topPlayer = playerInfo(topColor);
  const bottomPlayer = playerInfo(bottomColor);

  const moveMeta = currentAnalyzed ? qualityMeta(currentAnalyzed.quality) : null;
  const isBlunderMove =
    !sandboxFen &&
    Boolean(
      currentAnalyzed &&
        (currentAnalyzed.quality === 'blunder' || currentAnalyzed.quality === 'mistake')
    );

  const keyTotal = report?.keyMomentPlies.length || 0;
  const currentKeyIdx = report ? report.keyMomentPlies.indexOf(currentPly) : -1;
  const sandboxTurnColor: PieceColor = activeFen.split(' ')[1] === 'b' ? 'b' : 'w';

  return (
    <div className="h-dvh w-full flex flex-col justify-between overflow-hidden pt-safe pb-safe relative z-10 view-enter">
      {/* 1. Compact Header (NO sound icon) */}
      <header className="px-3.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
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

        <div className="flex items-center gap-1.5 shrink-0">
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

      {/* 2. Sleek Top Figurine Move Ribbon (Mini Piece Icons instead of N/B/R/Q/K letters!) */}
      <div className="px-3.5 mt-1 shrink-0">
        <div
          ref={ribbonContainerRef}
          className="lg-nested rounded-full px-1.5 py-1 flex items-center gap-1 overflow-x-auto no-scrollbar"
          role="list"
          aria-label="Лента ходов партии"
        >
          <button
            ref={(el) => {
              ribbonItemRefs.current[0] = el;
            }}
            type="button"
            onClick={() => animateToPly(0)}
            className={`px-2.5 py-1 rounded-full text-[11px] whitespace-nowrap shrink-0 transition-all ${
              !sandboxFen && currentPly === 0
                ? 'bg-ac-soft text-ac border border-ac font-medium'
                : 'text-[#6c7382] hover:text-[#a5acb9]'
            }`}
          >
            Старт
          </button>

          {plies.map((p) => {
            const am = analyzedMap.get(p.ply);
            const active = !sandboxFen && currentPly === p.ply;
            const showIcon = am && NOTABLE_RIBBON_QUALITIES.has(am.quality);
            return (
              <button
                key={p.ply}
                ref={(el) => {
                  ribbonItemRefs.current[p.ply] = el;
                }}
                type="button"
                onClick={() => animateToPly(p.ply)}
                className={`px-2 py-1 rounded-full text-[11.5px] tnums whitespace-nowrap shrink-0 flex items-center gap-1 transition-all ${
                  active
                    ? 'bg-ac-soft text-[#f3f5f9] border border-ac font-medium'
                    : 'text-[#a5acb9] hover:text-[#f3f5f9]'
                }`}
              >
                {p.color === 'w' && (
                  <span className="text-[#6c7382] text-[10.5px]">{p.moveNumber}.</span>
                )}
                <FigurineSan san={p.san} color={p.color} iconSize={13} />
                {showIcon && <MoveBadgeIcon quality={am.quality} size={13} />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Subtle Stockfish Scan Progress Hairline */}
      {analyzing && scanProgress && (
        <div className="px-3.5 shrink-0 mt-1">
          <div className="h-[2px] w-full rounded-full overflow-hidden bg-white/[0.06]">
            <div
              className="h-full bg-ac transition-all duration-200"
              style={{
                width: `${Math.round((scanProgress.done / Math.max(1, scanProgress.total)) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* 3. Center Stage: Near Edge-to-Edge Full-Width Board (px-1.5) + Clean Eval Bar + Captured Pieces */}
      <div className="w-full px-1.5 my-auto py-0.5 shrink-0">
        <div className="w-full max-w-[min(100%,54dvh)] mx-auto space-y-1.5">
          {/* Clean Horizontal Stockfish Eval Bar (Strictly High-Contrast Score Only, Zero Overlap!) */}
          <div className="px-1">
            <div className="h-[20px] w-full rounded-full overflow-hidden relative flex bg-[#151822] border border-white/[0.1] shadow-inner">
              <div
                className="h-full transition-all duration-350 ease-out"
                style={{
                  width: `${whitePct}%`,
                  background: 'linear-gradient(90deg, #dde2ee 0%, #f3f5f9 100%)',
                }}
              />
              {/* Champagne 0.0 Center Tick */}
              <div
                className="absolute top-0 bottom-0 left-1/2 w-[1.5px] -translate-x-1/2 pointer-events-none"
                style={{ background: 'rgba(200, 169, 110, 0.72)' }}
              />
              {/* Score strictly on dominant side — guaranteed 100% readable */}
              <div className="absolute inset-0 px-2.5 flex items-center justify-between text-[11px] font-semibold tnums pointer-events-none">
                <span style={{ color: '#0a0b0e', visibility: whiteDominant ? 'visible' : 'hidden' }}>
                  {evalText}
                </span>
                <span style={{ color: '#f3f5f9', visibility: !whiteDominant ? 'visible' : 'hidden' }}>
                  {evalText}
                </span>
              </div>
            </div>
          </div>

          {/* Top Player Row + Captured Pieces & Material Advantage */}
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-medium shrink-0 ${
                  topPlayer.isUser
                    ? 'text-ac bg-ac-soft border border-ac'
                    : 'bg-[#191d26] border border-white/[0.08] text-[#a5acb9]'
                }`}
              >
                {topPlayer.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="font-medium text-[#dce0e8] truncate max-w-[105px]">
                {topPlayer.name}
              </span>
              <span className="tnums text-[11px] text-[#6c7382] shrink-0">{topPlayer.rating}</span>
              <CapturedPiecesRow fen={activeFen} forColor={topPlayer.color} />
            </div>

            {sandboxFen ? (
              <button
                type="button"
                onClick={exitSandbox}
                className="px-2.5 py-0.5 rounded-full text-[11px] bg-ac-soft text-ac border border-ac shrink-0"
              >
                Сброс
              </button>
            ) : (
              <span className="text-[11px] tnums text-[#6c7382] shrink-0">
                {currentPly}/{plies.length}
              </span>
            )}
          </div>

          {/* Near Edge-to-Edge Pure Graphite Animated Board */}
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
            moveBadge={onBoardBadge}
            arrow={boardArrow}
            selectedSquare={selectedSquare}
            legalTargets={legalTargets}
            animationMs={boardAnimMs}
            onSquareClick={handleSquareClick}
            roundedClass="rounded-[14px]"
          />

          {/* Bottom Player Row + Captured Pieces & Material Advantage */}
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-medium shrink-0 ${
                  bottomPlayer.isUser
                    ? 'text-ac bg-ac-soft border border-ac'
                    : 'bg-[#191d26] border border-white/[0.08] text-[#a5acb9]'
                }`}
              >
                {bottomPlayer.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="font-medium text-[#f3f5f9] truncate max-w-[105px]">
                {bottomPlayer.name}
              </span>
              <span className="tnums text-[11px] text-[#6c7382] shrink-0">
                {bottomPlayer.rating}
              </span>
              <CapturedPiecesRow fen={activeFen} forColor={bottomPlayer.color} />
            </div>

            {currentParsed?.isMate && !sandboxFen ? (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#3a1418]/90 text-[#f08282] border border-[#d15a5a]/60 shrink-0">
                Мат
              </span>
            ) : (
              <span className="text-[11px] tnums text-[#6c7382] shrink-0">
                SF19 · d{depthVal}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 4. Level-1 Move Strip with Figurine Icons & Bespoke Quality Badge */}
      <div className="px-3.5 shrink-0">
        <div className="lg-card px-3.5 py-2.5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {sandboxFen ? (
                <span className="micro-dot bg-ac" />
              ) : currentAnalyzed ? (
                <MoveBadgeIcon quality={currentAnalyzed.quality} size={19} />
              ) : (
                <span className="micro-dot bg-[#7893b0]" />
              )}
              <span className="text-[13px] font-semibold tnums text-[#f3f5f9] flex items-center gap-1 truncate">
                {sandboxFen ? (
                  'Свой вариант'
                ) : currentParsed ? (
                  <>
                    <span className="text-[#6c7382] font-normal">
                      {currentParsed.moveNumber}
                      {currentParsed.color === 'w' ? '.' : '...'}
                    </span>
                    <FigurineSan san={currentParsed.san} color={currentParsed.color} iconSize={14} />
                  </>
                ) : (
                  'Начальная позиция'
                )}
              </span>
              {!sandboxFen && moveMeta && (
                <span className="text-xs text-[#a5acb9] shrink-0">{moveMeta.label}</span>
              )}
            </div>

            <span className="text-xs tnums text-ac shrink-0 flex items-center gap-1 max-w-[46%] truncate">
              {sandboxFen ? (
                liveEval?.bestSan ? (
                  <>
                    <span className="text-[#a5acb9]">Лучше:</span>
                    <FigurineSan san={liveEval.bestSan} color={sandboxTurnColor} iconSize={13} />
                  </>
                ) : (
                  'Считает...'
                )
              ) : currentParsed?.isMate ? (
                'Мат'
              ) : currentAnalyzed?.bestMoveSan &&
                currentAnalyzed.bestMoveSan !== currentAnalyzed.san ? (
                <>
                  <span className="text-[#a5acb9]">Лучше:</span>
                  <FigurineSan
                    san={currentAnalyzed.bestMoveSan}
                    color={currentAnalyzed.color}
                    iconSize={13}
                  />
                </>
              ) : currentAnalyzed ? (
                'Точный ход'
              ) : null}
            </span>
          </div>

          <p className="text-[12.5px] leading-[1.38] text-[#cfd5e2] min-h-[34px] line-clamp-2">
            {sandboxFen
              ? liveEval
                ? `Оценка ветки: ${evalText}. Сильнейший ответ по Stockfish — ${liveEval.bestSan || 'нет ходов'}.`
                : 'Движок оценивает твой вариант в реальном времени...'
              : currentAnalyzed?.aiNote
                ? currentAnalyzed.aiNote
                : analyzing
                  ? 'Stockfish 19 разбирает партию — можно уже листать ходы или двигать фигуры на доске.'
                  : 'Нажми «Разбор», чтобы перейти к ключевым моментам партии.'}
          </p>
        </div>
      </div>

      {/* 5. Clean Apple-Native Bottom Action Bar (Crisp White Primary Button + Frosted Glass Controls) */}
      <div className="px-3.5 grid grid-cols-12 gap-2 shrink-0 pt-2">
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
          className="col-span-5 lg-btn-primary h-12 px-3 text-[13px] flex items-center justify-center gap-2 shadow-[0_6px_22px_rgba(243,245,249,0.12)]"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#C8A96E] shrink-0" />
          <span className="font-medium tracking-tight">Разбор</span>
          {keyTotal > 0 && (
            <span className="tnums text-[11.5px] text-[#555c6b] font-medium">
              {currentKeyIdx >= 0 ? `${currentKeyIdx + 1}/${keyTotal}` : keyTotal}
            </span>
          )}
          <IconArrowRight size={13} className="text-[#0a0b0e]/70 shrink-0" />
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
