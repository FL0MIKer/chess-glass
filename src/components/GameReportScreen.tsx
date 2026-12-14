import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type {
  AppSettings,
  ChessComGame,
  CoachMemory,
  GameReport,
  MoveQuality,
  PieceColor,
  PracticeItem,
} from '../types';
import { saveReport } from '../lib/db';
import { generateLevel1BatchNotes } from '../lib/gemini';
import { buildLocalGameCoachBrief } from '../lib/moveCoach';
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
  IconBolt,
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
  allGames: ChessComGame[];
  allReports: Record<string, GameReport>;
  coachMemory: CoachMemory | null;
  catalog: PracticeItem[];
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onReportReady: (report: GameReport) => void;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenGlobalCoach: () => void;
  onOpenDrill: (item: PracticeItem) => void;
  onAddCustomDrill: (item: PracticeItem) => Promise<void>;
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

function moveCardTone(q: MoveQuality | null): { bar: string; bg: string } {
  switch (q) {
    case 'blunder':
      return { bar: '#d16262', bg: 'rgba(209, 98, 98, 0.08)' };
    case 'miss':
      return { bar: '#cc746e', bg: 'rgba(204, 116, 110, 0.075)' };
    case 'mistake':
      return { bar: '#d0855a', bg: 'rgba(208, 133, 90, 0.075)' };
    case 'inaccuracy':
      return { bar: '#d4ae62', bg: 'rgba(212, 174, 98, 0.07)' };
    case 'brilliant':
      return { bar: '#5ec2b0', bg: 'rgba(94, 194, 176, 0.08)' };
    case 'great':
      return { bar: '#7ba9d9', bg: 'rgba(123, 169, 217, 0.07)' };
    case 'best':
      return { bar: '#6ca889', bg: 'rgba(108, 168, 137, 0.065)' };
    case 'book':
      return { bar: '#dec088', bg: 'rgba(222, 192, 136, 0.055)' };
    default:
      return { bar: 'rgba(255, 255, 255, 0.16)', bg: 'transparent' };
  }
}

/** Strip redundant leading quality prefix AND trailing "Лучше было ..." when header & pill show them */
function stripDuplicatePrefix(note: string, hasBestPill: boolean): string {
  let out = note.replace(
    /^(Зевок|Ошибка|Неточность|Упущенная возможность|Лучший ход|Отличный ход)\s*[:—-]\s*/i,
    ''
  );
  if (hasBestPill) {
    out = out.replace(/\s*Лучше было\s+[^\s.]+\.?\s*$/i, '').trim();
  }
  return out.replace(/^([а-яёa-z])/, (ch) => ch.toUpperCase());
}

export const GameReportScreen: React.FC<GameReportScreenProps> = ({
  game,
  existingReport,
  allGames,
  allReports,
  coachMemory,
  catalog,
  settings,
  onSettingsUpdated,
  onReportReady,
  onBack,
  onOpenSettings,
  onOpenGlobalCoach,
  onOpenDrill,
  onAddCustomDrill,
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

  // Sandbox / Show-Moves preview state
  const [sandboxFen, setSandboxFen] = useState<string | null>(null);
  const [sandboxLast, setSandboxLast] = useState<[string, string] | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [previewLabel, setPreviewLabel] = useState<string | null>(null);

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
      setPreviewLabel(null);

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

  useEffect(() => {
    if (!report || report.aiBatchDone || aiTriggeredRef.current) return;
    const hasKey = settings.apiKeys.some((k) => k.key.trim().length > 0);
    if (!hasKey) return;

    aiTriggeredRef.current = true;
    generateLevel1BatchNotes(
      settings,
      onSettingsUpdated,
      game,
      report,
      allGames,
      allReports,
      coachMemory
    )
      .then(async ({ notes, summary, coachReview }) => {
        const updated: GameReport = {
          ...report,
          aiSummary: summary || report.aiSummary,
          coachReview,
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
          setPreviewLabel(null);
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

  /** Preview the engine's recommended best move directly on the board when clicking the pill! */
  const handlePreviewBestMove = () => {
    cancelCascade();
    try {
      if (sandboxFen && liveEval?.bestUci && liveEval.bestUci.length >= 4) {
        const c = new Chess(sandboxFen);
        const mv = c.move({
          from: liveEval.bestUci.slice(0, 2),
          to: liveEval.bestUci.slice(2, 4),
          promotion: (liveEval.bestUci[4] as 'q' | 'r' | 'b' | 'n') || 'q',
        });
        if (mv) {
          setBoardAnimMs(210);
          setSandboxFen(c.fen());
          setSandboxLast([mv.from, mv.to]);
          setSelectedSquare(null);
          playSoundForMove({
            captured: Boolean(mv.captured),
            isCastle: mv.san.startsWith('O-O'),
            isMate: mv.san.includes('#'),
            isCheck: mv.san.includes('+') && !mv.san.includes('#'),
          });
        }
        return;
      }

      if (currentAnalyzed && currentAnalyzed.bestMoveUci.length >= 4) {
        const c = new Chess(currentAnalyzed.fenBefore);
        const uci = currentAnalyzed.bestMoveUci;
        const mv = c.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: (uci[4] as 'q' | 'r' | 'b' | 'n') || 'q',
        });
        if (mv) {
          setBoardAnimMs(220);
          setSandboxFen(c.fen());
          setSandboxLast([mv.from, mv.to]);
          setSelectedSquare(null);
          playSoundForMove({
            captured: Boolean(mv.captured),
            isCastle: mv.san.startsWith('O-O'),
            isMate: mv.san.includes('#'),
            isCheck: mv.san.includes('+') && !mv.san.includes('#'),
          });
        }
      }
    } catch {
      // ignore
    }
  };

  const exitSandbox = () => {
    cancelCascade();
    setBoardAnimMs(210);
    setSandboxFen(null);
    setSandboxLast(null);
    setSelectedSquare(null);
    setPreviewLabel(null);
    playChessSound('move');
  };

  /** Chess.com-style animated "Show Moves" line preview (refutation for blunders, best PV for misses) */
  const previewLineData = useMemo(() => {
    if (sandboxFen || !currentAnalyzed) return null;
    const isError = ['blunder', 'mistake'].includes(currentAnalyzed.quality);
    const isMissOrInacc = ['miss', 'inaccuracy'].includes(currentAnalyzed.quality);
    if (!isError && !isMissOrInacc) return null;

    const useRefutation = isError && (currentAnalyzed.refutationUci?.length || 0) > 0;
    const startFenLine = useRefutation ? currentAnalyzed.fenAfter : currentAnalyzed.fenBefore;
    const uciSeq = useRefutation
      ? currentAnalyzed.refutationUci!.slice(0, 3)
      : (currentAnalyzed.bestPvUci || (currentAnalyzed.bestMoveUci ? [currentAnalyzed.bestMoveUci] : [])).slice(0, 3);

    if (uciSeq.length === 0) return null;
    try {
      const c = new Chess(startFenLine);
      const frames: Array<{
        fen: string;
        from: string;
        to: string;
        san: string;
        captured: boolean;
        isCastle: boolean;
        isCheck: boolean;
        isMate: boolean;
      }> = [];
      for (const u of uciSeq) {
        if (!u || u.length < 4) break;
        const mv = c.move({
          from: u.slice(0, 2) as Square,
          to: u.slice(2, 4) as Square,
          promotion: (u[4] as 'q' | 'r' | 'b' | 'n') || undefined,
        });
        if (!mv) break;
        frames.push({
          fen: c.fen(),
          from: mv.from,
          to: mv.to,
          san: mv.san,
          captured: Boolean(mv.captured),
          isCastle: mv.san.startsWith('O-O'),
          isMate: mv.san.includes('#'),
          isCheck: mv.san.includes('+') && !mv.san.includes('#'),
        });
      }
      if (frames.length === 0) return null;
      return {
        title: useRefutation ? 'Как наказывает соперник' : 'Лучшая линия',
        lineStr: frames.map((f) => f.san).join(' '),
        frames,
      };
    } catch {
      return null;
    }
  }, [sandboxFen, currentAnalyzed]);

  const handleShowMoves = () => {
    if (!previewLineData) return;
    cancelCascade();
    const { frames, title, lineStr } = previewLineData;
    setSelectedSquare(null);
    setPreviewLabel(`${title}: ${lineStr}`);

    let idx = 0;
    const playFrame = () => {
      const f = frames[idx];
      if (!f) return;
      setBoardAnimMs(220);
      setSandboxFen(f.fen);
      setSandboxLast([f.from, f.to]);
      playSoundForMove(f, idx < frames.length - 1);
      idx++;
      if (idx < frames.length) {
        cascadeTimerRef.current = window.setTimeout(playFrame, 560);
      } else {
        cascadeTimerRef.current = null;
      }
    };
    playFrame();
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

  // Eval Bar telemetry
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

  // Eval delta badge for current move (mover's perspective, e.g. -3.4)
  const evalDeltaPawns = useMemo(() => {
    if (sandboxFen || !currentAnalyzed) return null;
    const beforeMover =
      currentAnalyzed.color === 'w' ? currentAnalyzed.evalBefore : -currentAnalyzed.evalBefore;
    const afterMover =
      currentAnalyzed.color === 'w' ? currentAnalyzed.evalAfter : -currentAnalyzed.evalAfter;
    const diff = (afterMover - beforeMover) / 100;
    if (Math.abs(diff) < 0.35) return null;
    return diff;
  }, [sandboxFen, currentAnalyzed]);

  const hasClickableBest = sandboxFen
    ? Boolean(liveEval?.bestSan)
    : Boolean(
        !currentParsed?.isMate &&
          currentAnalyzed?.bestMoveSan &&
          currentAnalyzed.bestMoveSan !== currentAnalyzed.san
      );

  const cardTone = moveCardTone(sandboxFen ? null : currentAnalyzed?.quality ?? null);
  const cleanMoveNote = currentAnalyzed?.aiNote
    ? stripDuplicatePrefix(currentAnalyzed.aiNote, hasClickableBest)
    : '';

  const keyTotal = report?.keyMomentPlies.length || 0;
  const currentKeyIdx = report ? report.keyMomentPlies.indexOf(currentPly) : -1;
  const sandboxTurnColor: PieceColor = activeFen.split(' ')[1] === 'b' ? 'b' : 'w';
  const activeCoachBrief = useMemo(
    () =>
      report
        ? report.coachReview || buildLocalGameCoachBrief(game, report, allGames, allReports)
        : null,
    [report, game, allGames, allReports]
  );

  return (
    <div className="h-dvh w-full flex flex-col justify-between overflow-hidden pt-safe pb-safe relative z-10 view-enter">
      {/* Top Tight Stack: Header + Edge-Faded Move Ribbon */}
      <div className="shrink-0 space-y-2">
        {/* 1. Compact Header */}
        <header className="px-3.5 flex items-center justify-between gap-2">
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
              <h1 className="text-[14.5px] font-semibold tracking-tight text-[#f4f2ee] truncate leading-tight">
                {game.openingName}
              </h1>
              <p className="text-[11.5px] text-white/[0.58] tnums truncate mt-0.5">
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
              className="h-9 px-3 rounded-full lg-btn-glass flex items-center gap-1.5 relative border border-[#dec088]/25"
              title="Разбор с тренером"
            >
              <IconSpark className="text-ac" size={14} />
              <span className="text-[11.5px] font-medium text-[#f4f2ee]">Тренер</span>
              {activeCoachBrief && (
                <span className="w-1.5 h-1.5 rounded-full bg-ac animate-pulse" />
              )}
            </button>
          </div>
        </header>

        {/* 2. Edge-Faded Figurine Move Ribbon */}
        <div className="px-3.5">
          <div className="lg-nested rounded-full px-1 py-1 overflow-hidden">
            <div
              ref={ribbonContainerRef}
              className="scroll-fade-x px-2 flex items-center gap-1 overflow-x-auto no-scrollbar"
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
                    : 'text-white/[0.58] hover:text-white/90'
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
                        ? 'bg-ac-soft text-[#f4f2ee] border border-ac font-medium'
                        : 'text-white/[0.72] hover:text-[#f4f2ee]'
                    }`}
                  >
                    {p.color === 'w' && (
                      <span className="text-white/[0.5] text-[10.5px]">{p.moveNumber}.</span>
                    )}
                    <FigurineSan san={p.san} color={p.color} iconSize={13} />
                    {showIcon && <MoveBadgeIcon quality={am.quality} size={13} />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Subtle Scan Progress Line */}
        {analyzing && scanProgress && (
          <div className="px-3.5">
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
      </div>

      {/* 3. Board Stage (Snugly anchored right below Move Ribbon — zero dead void) */}
      <div className="w-full px-1.5 flex-1 flex flex-col justify-start pt-2 min-h-0">
        <div className="w-full max-w-[min(100%,53dvh)] mx-auto space-y-1.5">
          {/* High-Contrast Horizontal Eval Bar (Warm Ivory vs Slate-Graphite #2A2F3A) */}
          <div className="px-0.5">
            <div className="h-[20px] w-full rounded-full overflow-hidden relative flex bg-[#2a2f3a] border border-white/[0.08] shadow-inner">
              <div
                className="h-full transition-all duration-350 ease-out"
                style={{
                  width: `${whitePct}%`,
                  background: 'linear-gradient(90deg, #e7e3db 0%, #efece6 100%)',
                }}
              />
              {/* Crisp 0.0 Center Tick */}
              <div
                className="absolute top-0 bottom-0 left-1/2 w-[1.5px] -translate-x-1/2 pointer-events-none"
                style={{ background: 'rgba(222, 192, 136, 0.85)' }}
              />
              {/* Dominant-Side Score Readout */}
              <div className="absolute inset-0 px-2.5 flex items-center justify-between text-[11px] font-semibold tnums pointer-events-none">
                <span style={{ color: '#0d0e12', visibility: whiteDominant ? 'visible' : 'hidden' }}>
                  {evalText}
                </span>
                <span style={{ color: '#f4f2ee', visibility: !whiteDominant ? 'visible' : 'hidden' }}>
                  {evalText}
                </span>
              </div>
            </div>
          </div>

          {/* Top Player Row + Captured Pieces & Material */}
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-medium shrink-0 ${
                  topPlayer.isUser
                    ? 'text-ac bg-ac-soft border border-ac'
                    : 'bg-[#1a1d26] border border-white/[0.08] text-white/75'
                }`}
              >
                {topPlayer.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="font-medium text-[#f4f2ee]/90 truncate max-w-[105px]">
                {topPlayer.name}
              </span>
              <span className="tnums text-[11px] text-white/[0.58] shrink-0">
                {topPlayer.rating}
              </span>
              <CapturedPiecesRow fen={activeFen} forColor={topPlayer.color} />
            </div>

            {sandboxFen ? (
              <button
                type="button"
                onClick={exitSandbox}
                className="px-2.5 py-0.5 rounded-full text-[11px] bg-ac-soft text-ac border border-ac shrink-0"
              >
                {previewLabel ? 'Вернуться' : 'Сброс'}
              </button>
            ) : (
              <span className="text-[11px] tnums text-white/[0.58] shrink-0">
                {currentPly}/{plies.length}
              </span>
            )}
          </div>

          {/* Near Edge-to-Edge High-Contrast Warm Slate Board */}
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

          {/* Bottom Player Row + Captured Pieces & Material */}
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-medium shrink-0 ${
                  bottomPlayer.isUser
                    ? 'text-ac bg-ac-soft border border-ac'
                    : 'bg-[#1a1d26] border border-white/[0.08] text-white/75'
                }`}
              >
                {bottomPlayer.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="font-medium text-[#f4f2ee] truncate max-w-[105px]">
                {bottomPlayer.name}
              </span>
              <span className="tnums text-[11px] text-white/[0.58] shrink-0">
                {bottomPlayer.rating}
              </span>
              <CapturedPiecesRow fen={activeFen} forColor={bottomPlayer.color} />
            </div>

            {currentParsed?.isMate && !sandboxFen && (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#3a1418]/90 text-[#f08282] border border-[#d16262]/60 shrink-0">
                Мат
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Stack: Semantic Move Explanation Card + Visually Separated Navigation */}
      <div className="px-3.5 space-y-2 shrink-0">
        {/* 4. Semantic Move Explanation Card (Left Accent Bar + Delta Pill + Clickable Best Move Pill) */}
        <div
          className="relative overflow-hidden rounded-[20px] border border-white/[0.06] px-3.5 py-2.5 space-y-1.5"
          style={{
            background: `linear-gradient(90deg, ${cardTone.bg} 0%, rgba(18, 20, 26, 0.94) 55%)`,
          }}
        >
          {/* Thin 3px Left Semantic Indicator Bar */}
          <div
            className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full transition-colors duration-250"
            style={{ backgroundColor: cardTone.bar }}
          />

          <div className="flex items-center justify-between gap-1.5 pl-1">
            <div className="flex items-center gap-1 min-w-0">
              {sandboxFen ? (
                <span className="micro-dot bg-ac shrink-0" />
              ) : currentAnalyzed ? (
                <MoveBadgeIcon quality={currentAnalyzed.quality} size={17} />
              ) : (
                <span className="micro-dot bg-[#7ca4cc] shrink-0" />
              )}

              <span className="text-[12.5px] font-semibold tnums text-[#f4f2ee] flex items-center gap-0.5 shrink-0">
                {sandboxFen ? (
                  previewLabel ? (
                    'Показ линии'
                  ) : (
                    'Свой вариант'
                  )
                ) : currentParsed ? (
                  <>
                    <span className="text-white/[0.52] font-normal">
                      {currentParsed.moveNumber}
                      {currentParsed.color === 'w' ? '.' : '...'}
                    </span>
                    <FigurineSan san={currentParsed.san} color={currentParsed.color} iconSize={13} />
                  </>
                ) : (
                  'Старт'
                )}
              </span>

              {!sandboxFen && moveMeta && (
                <span className="text-[11.5px] text-white/[0.64] truncate">{moveMeta.label}</span>
              )}

              {/* Compact Eval Delta Badge */}
              {evalDeltaPawns !== null && (
                <span
                  className="text-[10.5px] font-medium tnums px-1 py-[1px] rounded-md shrink-0"
                  style={{
                    background:
                      evalDeltaPawns < 0
                        ? 'rgba(209, 98, 98, 0.16)'
                        : 'rgba(108, 168, 137, 0.16)',
                    color: evalDeltaPawns < 0 ? '#f08c8c' : '#89c7a6',
                  }}
                >
                  {evalDeltaPawns > 0 ? '+' : ''}
                  {evalDeltaPawns.toFixed(1)}
                </span>
              )}
            </div>

            {/* Right Pills: Show Moves (Chess.com style) + Clickable Best-Move */}
            <div className="flex items-center gap-1 shrink-0">
              {previewLineData && !sandboxFen && (
                <button
                  type="button"
                  onClick={handleShowMoves}
                  className="px-2 py-0.5 rounded-full text-[11px] bg-white/[0.06] border border-white/[0.12] text-[#f4f2ee] hover:bg-white/[0.11] active:scale-95 transition-all shrink-0"
                  title="Разыграть вариант на доске"
                >
                  Показать
                </button>
              )}

              {hasClickableBest ? (
                <button
                  type="button"
                  onClick={handlePreviewBestMove}
                  className="px-2 py-0.5 rounded-full text-[11px] tnums bg-[#1a1d26] border border-[#dec088]/30 text-ac hover:bg-[#dec088]/15 active:scale-95 transition-all flex items-center gap-1 shrink-0"
                  title="Показать лучший ход на доске"
                >
                  <span className="text-white/[0.58] text-[10px]">Лучше</span>
                  <FigurineSan
                    san={sandboxFen ? liveEval!.bestSan : currentAnalyzed!.bestMoveSan}
                    color={sandboxFen ? sandboxTurnColor : currentAnalyzed!.color}
                    iconSize={12}
                    className="font-medium text-ac"
                  />
                </button>
              ) : currentParsed?.isMate && !sandboxFen ? (
                <span className="text-xs text-ac font-medium shrink-0">Мат</span>
              ) : currentAnalyzed && !sandboxFen ? (
                <span className="text-[11px] text-[#89c7a6] shrink-0">Точно</span>
              ) : null}
            </div>
          </div>

          <p className="pl-1 text-[12.5px] leading-[1.38] text-white/[0.76] min-h-[34px] line-clamp-2">
            {sandboxFen
              ? previewLabel
                ? `${previewLabel}${liveEval ? ` (${evalText})` : ''}`
                : liveEval
                  ? `Оценка ветки ${evalText}. Нажми на пилюлю справа, чтобы посмотреть ответ движка.`
                  : 'Движок оценивает твой вариант в реальном времени...'
              : cleanMoveNote
                ? cleanMoveNote
                : analyzing
                  ? 'Stockfish 19 разбирает партию — можно уже листать ходы или двигать фигуры.'
                  : 'Нажми «Разбор», чтобы перейти к ключевым моментам партии.'}
          </p>
        </div>

        {/* 5. Visually Separated Navigation Bar: [ < | > ] + [ ⚡ Разбор 6/10 ] + [ Сводка ] */}
        <div className="grid grid-cols-12 gap-2">
          {/* Cohesive Stepper Pair (< | >) cleanly separated from Key-Moments CTA */}
          <div className="col-span-4 lg-btn-glass h-12 p-0 grid grid-cols-2 overflow-hidden">
            <button
              type="button"
              onClick={() => stepPly(-1)}
              disabled={!sandboxFen && currentPly === 0}
              className="flex items-center justify-center hover:bg-white/[0.06] active:bg-white/[0.1] disabled:opacity-35 transition-colors border-r border-white/[0.07]"
              title="Предыдущий ход"
            >
              <IconChevronLeft size={18} />
            </button>
            <button
              type="button"
              onClick={() => stepPly(1)}
              disabled={!sandboxFen && currentPly >= plies.length}
              className="flex items-center justify-center hover:bg-white/[0.06] active:bg-white/[0.1] disabled:opacity-35 transition-colors"
              title="Следующий ход"
            >
              <IconChevronRight size={18} />
            </button>
          </div>

          {/* Warm Ivory Primary CTA with Bolt Marker (zero competing arrows!) */}
          <button
            type="button"
            onClick={jumpNextKeyMoment}
            className="col-span-5 lg-btn-primary h-12 px-3 text-[13px] flex items-center justify-center gap-1.5"
          >
            <IconBolt size={14} className="text-[#9e7d43] shrink-0" />
            <span className="font-semibold tracking-tight">Разбор</span>
            {keyTotal > 0 && (
              <span className="tnums text-[11.5px] text-[#0d0e12]/60 font-medium">
                {currentKeyIdx >= 0 ? `${currentKeyIdx + 1}/${keyTotal}` : keyTotal}
              </span>
            )}
          </button>

          {/* Secondary Stats Sheet Button */}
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
        coachBrief={activeCoachBrief}
        allGames={allGames}
        allReports={allReports}
        coachMemory={coachMemory}
        catalog={catalog}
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
        onJumpToPly={(ply) => {
          onSetActiveSheet('none');
          animateToPly(ply);
        }}
        onOpenDrill={onOpenDrill}
        onAddCustomDrill={onAddCustomDrill}
        onClose={() => onSetActiveSheet('none')}
        onOpenSettings={onOpenSettings}
        onOpenGlobalCoach={onOpenGlobalCoach}
      />
    </div>
  );
};
