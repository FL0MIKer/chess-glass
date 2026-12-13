import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type {
  AppSettings,
  PieceColor,
  PracticeItem,
  PracticePly,
  PracticeWhatIf,
} from '../types';
import { playChessSound, preloadChessSounds } from '../lib/sound';
import { cpToExpectedPoints, formatEval, stockfishEngine } from '../lib/stockfish';
import { BottomSheet } from './BottomSheet';
import { CapturedPiecesRow } from './CapturedPieces';
import { ChessBoard } from './ChessBoard';
import { FigurineSan } from './FigurineSan';
import {
  IconBolt,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconSpark,
} from './Icons';
import { PracticeAiSheet } from './PracticeAiSheet';

interface PracticeScreenProps {
  item: PracticeItem;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onBack: () => void;
  onComplete: (drillId: string) => void;
  onOpenSettings: () => void;
  activeSheet: 'none' | 'brief' | 'ai';
  onSetActiveSheet: (sheet: 'none' | 'brief' | 'ai') => void;
}

type PracticeMode = 'study' | 'drill';

function verdictBadgeStyle(v: PracticeWhatIf['verdict']): { bg: string; fg: string; border: string } {
  if (v === 'still_works') {
    return {
      bg: 'rgba(108, 168, 137, 0.15)',
      fg: '#89c7a6',
      border: 'rgba(108, 168, 137, 0.28)',
    };
  }
  if (v === 'equal') {
    return {
      bg: 'rgba(212, 174, 98, 0.15)',
      fg: '#e6c37a',
      border: 'rgba(212, 174, 98, 0.28)',
    };
  }
  return {
    bg: 'rgba(209, 98, 98, 0.15)',
    fg: '#e8958f',
    border: 'rgba(209, 98, 98, 0.28)',
  };
}

/** Fallback line builder for custom AI-generated drills that only have startFen + steps */
function buildFallbackPlies(item: PracticeItem): { startFen: string; plies: PracticePly[]; trapStartPly: number } {
  if (item.fullLinePlies && item.fullLinePlies.length > 0) {
    return {
      startFen: new Chess().fen(),
      plies: item.fullLinePlies,
      trapStartPly: item.trapStartPly ?? 0,
    };
  }
  const c = new Chess(item.startFen);
  const plies: PracticePly[] = [];
  let idx = 1;
  for (const s of item.steps) {
    try {
      const pm = c.move({
        from: s.playerUci.slice(0, 2),
        to: s.playerUci.slice(2, 4),
        promotion: (s.playerUci[4] as 'q' | 'r' | 'b' | 'n') || undefined,
      });
      if (pm) {
        plies.push({
          ply: idx++,
          moveNumber: Math.ceil((idx - 1) / 2),
          color: pm.color,
          san: pm.san,
          from: pm.from,
          to: pm.to,
          fen: c.fen(),
          captured: Boolean(pm.captured),
          isCastle: pm.san.startsWith('O-O'),
          isMate: pm.san.includes('#'),
          isCheck: pm.san.includes('+') && !pm.san.includes('#'),
          note: s.feedback,
          isTrapMove: true,
        });
      }
      if (s.opponentUci && s.opponentUci.length >= 4) {
        const om = c.move({
          from: s.opponentUci.slice(0, 2),
          to: s.opponentUci.slice(2, 4),
          promotion: (s.opponentUci[4] as 'q' | 'r' | 'b' | 'n') || undefined,
        });
        if (om) {
          plies.push({
            ply: idx++,
            moveNumber: Math.ceil((idx - 1) / 2),
            color: om.color,
            san: om.san,
            from: om.from,
            to: om.to,
            fen: c.fen(),
            captured: Boolean(om.captured),
            isCastle: om.san.startsWith('O-O'),
            isMate: om.san.includes('#'),
            isCheck: om.san.includes('+') && !om.san.includes('#'),
            note: `Ответ соперника: ${om.san}.`,
          });
        }
      }
    } catch {
      break;
    }
  }
  return { startFen: item.startFen, plies, trapStartPly: 0 };
}

export const PracticeScreen: React.FC<PracticeScreenProps> = ({
  item,
  settings,
  onSettingsUpdated,
  onBack,
  onComplete,
  onOpenSettings,
  activeSheet,
  onSetActiveSheet,
}) => {
  const { startFen, plies: mainPlies, trapStartPly } = useMemo(
    () => buildFallbackPlies(item),
    [item]
  );

  const [mode, setMode] = useState<PracticeMode>('study');

  // Study mode state (full-line + What-If branches + free Sandbox)
  const [activeWhatIf, setActiveWhatIf] = useState<PracticeWhatIf | null>(null);
  const [studyPly, setStudyPly] = useState<number>(trapStartPly);
  const [sandboxFen, setSandboxFen] = useState<string | null>(null);
  const [sandboxLast, setSandboxLast] = useState<[string, string] | null>(null);
  const [studySelected, setStudySelected] = useState<string | null>(null);
  const [boardAnimMs, setBoardAnimMs] = useState(210);

  // Drill mode state (full-size interactive trainer)
  const [drillFen, setDrillFen] = useState(item.startFen);
  const [drillStepIdx, setDrillStepIdx] = useState(0);
  const [drillSelected, setDrillSelected] = useState<string | null>(null);
  const [drillLast, setDrillLast] = useState<[string, string] | null>(null);
  const [drillMsg, setDrillMsg] = useState(item.steps[0]?.prompt || '');
  const [drillHint, setDrillHint] = useState(false);
  const [drillDone, setDrillDone] = useState(false);
  const [waitingReply, setWaitingReply] = useState(false);

  // Live Stockfish 19 eval for Study/What-If/Sandbox
  const [liveEval, setLiveEval] = useState<{
    cp: number;
    mate?: number;
    bestUci: string;
    bestSan: string;
    depth: number;
  } | null>(null);

  const ribbonRef = useRef<HTMLDivElement | null>(null);
  const ribbonBtnsRef = useRef<Record<number, HTMLButtonElement | null>>({});
  const cascadeTimerRef = useRef<number | null>(null);

  const cancelCascade = useCallback(() => {
    if (cascadeTimerRef.current !== null) {
      window.clearTimeout(cascadeTimerRef.current);
      cascadeTimerRef.current = null;
    }
    setBoardAnimMs(210);
  }, []);

  // Build active plies array: either main line OR prefix + What-If alternative branch!
  const activePlies = useMemo(() => {
    if (!activeWhatIf) return mainPlies;
    const prefix = mainPlies.slice(0, activeWhatIf.triggerPly);
    return [...prefix, ...activeWhatIf.branchPlies];
  }, [mainPlies, activeWhatIf]);

  useEffect(() => {
    preloadChessSounds();
    return () => {
      cancelCascade();
      stockfishEngine.stopCurrent();
    };
  }, [cancelCascade]);

  // Reset when item changes
  useEffect(() => {
    cancelCascade();
    setMode('study');
    setActiveWhatIf(null);
    setStudyPly(trapStartPly);
    setSandboxFen(null);
    setSandboxLast(null);
    setStudySelected(null);
    setDrillFen(item.startFen);
    setDrillStepIdx(0);
    setDrillSelected(null);
    setDrillLast(null);
    setDrillMsg(item.steps[0]?.prompt || '');
    setDrillHint(false);
    setDrillDone(false);
    setWaitingReply(false);
  }, [item.id, trapStartPly, item.startFen, item.steps, cancelCascade]);

  const playPlySound = useCallback(
    (p: { isMate?: boolean; isCheck?: boolean; isCastle?: boolean; captured?: boolean }, soft = false) => {
      if (p.isMate) playChessSound('checkmate', { soft });
      else if (p.isCheck) playChessSound('check', { soft });
      else if (p.isCastle) playChessSound('castle', { soft });
      else if (p.captured) playChessSound('capture', { soft });
      else playChessSound('move', { soft });
    },
    []
  );

  // Auto-center active move pill in Study ribbon
  useEffect(() => {
    if (mode !== 'study') return;
    const container = ribbonRef.current;
    const el = ribbonBtnsRef.current[studyPly];
    if (container && el) {
      const targetLeft = el.offsetLeft - container.clientWidth / 2 + el.clientWidth / 2;
      container.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
    }
  }, [studyPly, mode, activeWhatIf]);

  const currentStudyPly = studyPly > 0 ? activePlies[studyPly - 1] || null : null;
  const activeFen =
    mode === 'drill' ? drillFen : sandboxFen || currentStudyPly?.fen || startFen;

  // Live Stockfish 19 evaluation in Study mode (evaluates main line, What-Ifs & Sandbox!)
  useEffect(() => {
    if (mode !== 'study') {
      stockfishEngine.stopCurrent();
      return;
    }
    setLiveEval(null);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const cc = new Chess(activeFen);
      if (cc.isCheckmate()) {
        const loser = cc.turn();
        setLiveEval({
          cp: loser === 'w' ? -1500 : 1500,
          mate: loser === 'w' ? -1 : 1,
          bestUci: '',
          bestSan: '',
          depth: 18,
        });
        return;
      }
      stockfishEngine
        .evaluatePosition(activeFen, 16, (ev) => {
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
  }, [activeFen, mode]);

  const goStudyPly = useCallback(
    (targetRaw: number, sourcePlies?: PracticePly[]) => {
      cancelCascade();
      const list = sourcePlies || activePlies;
      const target = Math.max(0, Math.min(list.length, targetRaw));
      setSandboxFen(null);
      setSandboxLast(null);
      setStudySelected(null);
      setBoardAnimMs(210);
      setStudyPly(target);
      if (target > 0) {
        const p = list[target - 1];
        if (p) playPlySound(p);
      } else {
        playChessSound('move');
      }
    },
    [activePlies, cancelCascade, playPlySound]
  );

  /** Activate a What-If opponent alternative and glide through its moves cleanly! */
  const activateWhatIf = (wf: PracticeWhatIf) => {
    cancelCascade();
    onSetActiveSheet('none');
    setMode('study');
    setSandboxFen(null);
    setSandboxLast(null);
    setStudySelected(null);
    setActiveWhatIf(wf);

    const nextPlies = [...mainPlies.slice(0, wf.triggerPly), ...wf.branchPlies];
    // Start right at the deviation move (triggerPly + 1) and play 1st response cleanly
    const firstDevPly = wf.triggerPly + 1;
    setBoardAnimMs(220);
    setStudyPly(firstDevPly);
    const p1 = nextPlies[firstDevPly - 1];
    if (p1) playPlySound(p1);

    // If there's an immediate counter-move in the branch, glide into it smoothly after 520ms
    if (wf.branchPlies.length >= 2) {
      cascadeTimerRef.current = window.setTimeout(() => {
        const secondPly = wf.triggerPly + 2;
        setStudyPly(secondPly);
        const p2 = nextPlies[secondPly - 1];
        if (p2) playPlySound(p2);
        cascadeTimerRef.current = null;
      }, 520);
    }
  };

  const resetToMainLine = () => {
    cancelCascade();
    setActiveWhatIf(null);
    setSandboxFen(null);
    setSandboxLast(null);
    setStudySelected(null);
    setStudyPly(trapStartPly);
    playChessSound('move');
  };

  const resetDrill = () => {
    setDrillFen(item.startFen);
    setDrillStepIdx(0);
    setDrillSelected(null);
    setDrillLast(null);
    setDrillMsg(item.steps[0]?.prompt || '');
    setDrillHint(false);
    setDrillDone(false);
    setWaitingReply(false);
    playChessSound('move');
  };

  // Legal targets for active mode
  const selectedSq = mode === 'drill' ? drillSelected : studySelected;
  const legalTargets = useMemo(() => {
    if (!selectedSq || (mode === 'drill' && (drillDone || waitingReply))) return [];
    try {
      const c = new Chess(activeFen);
      return c.moves({ square: selectedSq as Square, verbose: true }).map((m) => m.to);
    } catch {
      return [];
    }
  }, [activeFen, selectedSq, mode, drillDone, waitingReply]);

  const handleBoardClick = (sq: string) => {
    if (mode === 'study') {
      cancelCascade();
      try {
        const c = new Chess(activeFen);
        if (studySelected && studySelected !== sq) {
          const mv = c.move({ from: studySelected, to: sq, promotion: 'q' });
          if (mv) {
            setBoardAnimMs(200);
            setSandboxFen(c.fen());
            setSandboxLast([mv.from, mv.to]);
            setStudySelected(null);
            playPlySound({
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
          setStudySelected(studySelected === sq ? null : sq);
        } else {
          setStudySelected(null);
        }
      } catch {
        setStudySelected(null);
      }
      return;
    }

    // Drill Mode click logic
    if (drillDone || waitingReply) return;
    const step = item.steps[Math.min(drillStepIdx, item.steps.length - 1)];
    if (!step) return;

    try {
      const c = new Chess(drillFen);
      if (drillSelected && drillSelected !== sq) {
        const expFrom = step.playerUci.slice(0, 2);
        const expTo = step.playerUci.slice(2, 4);
        const expPromo = step.playerUci.slice(4) || 'q';

        const mv = c.move({
          from: drillSelected,
          to: sq,
          promotion: expPromo as 'q' | 'r' | 'b' | 'n',
        });

        if (mv) {
          if (drillSelected === expFrom && sq === expTo) {
            const afterFen = c.fen();
            setDrillFen(afterFen);
            setDrillLast([mv.from, mv.to]);
            setDrillSelected(null);
            setDrillHint(false);
            playPlySound({
              captured: Boolean(mv.captured),
              isCastle: mv.san.startsWith('O-O'),
              isMate: mv.san.includes('#'),
              isCheck: mv.san.includes('+') && !mv.san.includes('#'),
            });
            setDrillMsg(step.feedback);

            if (step.opponentUci && step.opponentUci.length >= 4) {
              setWaitingReply(true);
              const opUci = step.opponentUci;
              const nextIdx = drillStepIdx + 1;

              window.setTimeout(() => {
                try {
                  const c2 = new Chess(afterFen);
                  const om = c2.move({
                    from: opUci.slice(0, 2),
                    to: opUci.slice(2, 4),
                    promotion: (opUci[4] as 'q' | 'r' | 'b' | 'n') || undefined,
                  });
                  if (om) {
                    setDrillFen(c2.fen());
                    setDrillLast([om.from, om.to]);
                    playPlySound({
                      captured: Boolean(om.captured),
                      isCastle: om.san.startsWith('O-O'),
                      isMate: om.san.includes('#'),
                      isCheck: om.san.includes('+') && !om.san.includes('#'),
                    });
                  }
                } catch {
                  // ignore
                }
                setWaitingReply(false);
                if (nextIdx >= item.steps.length) {
                  setDrillDone(true);
                  playChessSound('success');
                  onComplete(item.id);
                } else {
                  setDrillStepIdx(nextIdx);
                  setDrillMsg(`${step.feedback} ${item.steps[nextIdx].prompt}`);
                }
              }, 440);
            } else {
              const nextIdx = drillStepIdx + 1;
              if (nextIdx >= item.steps.length) {
                setDrillDone(true);
                if (!mv.san.includes('#')) playChessSound('success');
                onComplete(item.id);
              } else {
                setDrillStepIdx(nextIdx);
              }
            }
            return;
          } else {
            playChessSound('error');
            setDrillSelected(null);
            setDrillMsg(`Ход ${mv.san} упускает идею. Попробуй другой или нажми «Подсказка».`);
            return;
          }
        }
      }

      const piece = c.get(sq as Square);
      if (piece && piece.color === item.side) {
        setDrillSelected(drillSelected === sq ? null : sq);
      } else {
        setDrillSelected(null);
      }
    } catch {
      setDrillSelected(null);
    }
  };

  // Eval bar telemetry for Study mode
  const displayCp = liveEval?.cp ?? 20;
  const displayMate = liveEval?.mate;
  const whitePct = Math.max(7, Math.min(93, cpToExpectedPoints(displayCp) * 100));
  const evalText = formatEval(displayCp, displayMate);
  const whiteDominant = whitePct >= 50;

  const currentDrillStep = item.steps[Math.min(drillStepIdx, item.steps.length - 1)] || null;
  const boardArrow: [string, string] | null = useMemo(() => {
    if (mode === 'drill') {
      if (drillHint && currentDrillStep && !drillDone) {
        return [currentDrillStep.playerUci.slice(0, 2), currentDrillStep.playerUci.slice(2, 4)];
      }
      return null;
    }
    if (sandboxFen && liveEval?.bestUci && liveEval.bestUci.length >= 4) {
      return [liveEval.bestUci.slice(0, 2), liveEval.bestUci.slice(2, 4)];
    }
    return null;
  }, [mode, drillHint, currentDrillStep, drillDone, sandboxFen, liveEval]);

  const oppColor: PieceColor = item.side === 'w' ? 'b' : 'w';
  const studyTurnColor: PieceColor = activeFen.split(' ')[1] === 'b' ? 'b' : 'w';

  return (
    <div className="h-dvh w-full flex flex-col justify-between overflow-hidden pt-safe pb-safe relative z-10 view-enter">
      {/* Top Stack: Header + Mode Switcher + Move Ribbon */}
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
              title="Назад к практике"
            >
              <IconChevronLeft size={17} />
            </button>
            <div className="min-w-0">
              <h1 className="text-[14.5px] font-semibold tracking-tight text-[#f4f2ee] truncate leading-tight">
                {item.title}
              </h1>
              <p className="text-[11.5px] text-white/[0.58] truncate mt-0.5">
                {item.opening} · {item.side === 'w' ? 'Белыми' : 'Чёрными'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onSetActiveSheet('brief')}
              className="h-9 px-3 rounded-full lg-btn-glass text-xs text-ac font-medium"
            >
              О ловушке
            </button>
            <button
              type="button"
              onClick={() => onSetActiveSheet('ai')}
              className="w-9 h-9 rounded-full lg-btn-glass flex items-center justify-center relative"
              title="Спросить ИИ-тренера"
            >
              <IconSpark className="text-ac" size={16} />
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-ac" />
            </button>
          </div>
        </header>

        {/* 2. Mode Segmented Control: Обзор | Тренажёр */}
        <div className="px-3.5">
          <div className="lg-segment relative p-1 grid grid-cols-2 text-xs font-medium">
            <div
              className="lg-pill absolute top-1 bottom-1 left-1 w-[calc(50%-4px)]"
              style={{ transform: mode === 'study' ? 'translateX(0%)' : 'translateX(100%)' }}
            />
            <button
              type="button"
              onClick={() => setMode('study')}
              className="relative z-10 py-1.5 text-center transition-colors"
              style={{ color: mode === 'study' ? '#f4f2ee' : 'rgba(255,255,255,0.58)' }}
            >
              Обзор и варианты
            </button>
            <button
              type="button"
              onClick={() => {
                cancelCascade();
                setMode('drill');
              }}
              className="relative z-10 py-1.5 text-center transition-colors"
              style={{ color: mode === 'drill' ? '#f4f2ee' : 'rgba(255,255,255,0.58)' }}
            >
              Тренажёр ({item.steps.length})
            </button>
          </div>
        </div>

        {/* 3. Full Figurine Move Ribbon (in Study Mode) */}
        {mode === 'study' && (
          <div className="px-3.5">
            <div className="lg-nested rounded-full px-1 py-1 overflow-hidden">
              <div
                ref={ribbonRef}
                className="scroll-fade-x px-2 flex items-center gap-1 overflow-x-auto no-scrollbar"
              >
                <button
                  ref={(el) => {
                    ribbonBtnsRef.current[0] = el;
                  }}
                  type="button"
                  onClick={() => goStudyPly(0)}
                  className={`px-2.5 py-1 rounded-full text-[11px] whitespace-nowrap shrink-0 transition-all ${
                    !sandboxFen && studyPly === 0
                      ? 'bg-ac-soft text-ac border border-ac font-medium'
                      : 'text-white/[0.58] hover:text-white'
                  }`}
                >
                  Старт
                </button>
                {activePlies.map((p) => {
                  const active = !sandboxFen && studyPly === p.ply;
                  const isBranchMove = Boolean(activeWhatIf && p.ply > activeWhatIf.triggerPly);
                  return (
                    <button
                      key={`${activeWhatIf?.id || 'main'}-${p.ply}`}
                      ref={(el) => {
                        ribbonBtnsRef.current[p.ply] = el;
                      }}
                      type="button"
                      onClick={() => goStudyPly(p.ply)}
                      className={`px-2 py-1 rounded-full text-[11.5px] tnums whitespace-nowrap shrink-0 flex items-center gap-1 transition-all ${
                        active
                          ? 'bg-ac-soft text-[#f4f2ee] border border-ac font-medium'
                          : isBranchMove
                            ? 'text-ac/90 bg-[#dec088]/[0.07]'
                            : p.isTrapMove
                              ? 'text-[#f4f2ee]'
                              : 'text-white/[0.66]'
                      }`}
                    >
                      {p.color === 'w' && (
                        <span className="text-white/[0.48] text-[10.5px]">{p.moveNumber}.</span>
                      )}
                      <FigurineSan san={p.san} color={p.color} iconSize={13} />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 4. Full-Width Board Stage (Identical Tactile Scale to Game Report!) */}
      <div className="w-full px-1.5 flex-1 flex flex-col justify-start pt-1.5 min-h-0">
        <div className="w-full max-w-[min(100%,49dvh)] mx-auto space-y-1.5">
          {/* Live Horizontal Eval Bar (in Study mode) */}
          {mode === 'study' && (
            <div className="px-0.5">
              <div className="h-[19px] w-full rounded-full overflow-hidden relative flex bg-[#2a2f3a] border border-white/[0.08] shadow-inner">
                <div
                  className="h-full transition-all duration-350 ease-out"
                  style={{
                    width: `${whitePct}%`,
                    background: 'linear-gradient(90deg, #e7e3db 0%, #efece6 100%)',
                  }}
                />
                <div
                  className="absolute top-0 bottom-0 left-1/2 w-[1.5px] -translate-x-1/2 pointer-events-none"
                  style={{ background: 'rgba(222, 192, 136, 0.85)' }}
                />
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
          )}

          {/* Top Bar (Opponent + Captured Pieces + Deviation Reset Pill) */}
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-medium text-white/[0.84]">Соперник</span>
              <CapturedPiecesRow fen={activeFen} forColor={oppColor} />
            </div>

            {mode === 'study' ? (
              sandboxFen ? (
                <button
                  type="button"
                  onClick={() => {
                    setSandboxFen(null);
                    setSandboxLast(null);
                    setStudySelected(null);
                    playChessSound('move');
                  }}
                  className="px-2.5 py-0.5 rounded-full text-[11px] bg-ac-soft text-ac border border-ac shrink-0"
                >
                  Свой ход · Сброс
                </button>
              ) : activeWhatIf ? (
                <button
                  type="button"
                  onClick={resetToMainLine}
                  className="px-2.5 py-0.5 rounded-full text-[11px] bg-ac-soft text-ac border border-ac shrink-0"
                >
                  ← Главная линия
                </button>
              ) : (
                <span className="text-[11px] tnums text-white/[0.58] shrink-0">
                  {studyPly}/{activePlies.length}
                </span>
              )
            ) : (
              <span className="text-[11px] tnums text-ac font-medium shrink-0">
                {drillDone ? 'Пройдено' : `Шаг ${drillStepIdx + 1} из ${item.steps.length}`}
              </span>
            )}
          </div>

          {/* Full-Size High-Contrast Animated Board */}
          <ChessBoard
            fen={activeFen}
            orientation={item.side}
            lastMove={
              mode === 'drill'
                ? drillLast
                : sandboxFen
                  ? sandboxLast
                  : currentStudyPly
                    ? [currentStudyPly.from, currentStudyPly.to]
                    : null
            }
            arrow={boardArrow}
            selectedSquare={selectedSq}
            legalTargets={legalTargets}
            hintSquare={
              mode === 'drill' && drillHint && currentDrillStep && !drillDone
                ? currentDrillStep.playerUci.slice(0, 2)
                : null
            }
            animationMs={boardAnimMs}
            onSquareClick={handleBoardClick}
            roundedClass="rounded-[14px]"
          />

          {/* Bottom Bar (You + Captured Pieces + Live Engine Depth) */}
          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-medium text-[#f4f2ee]">Вы</span>
              <CapturedPiecesRow fen={activeFen} forColor={item.side} />
            </div>

            {mode === 'study' ? (
              <span className="text-[11px] tnums text-white/[0.58] shrink-0">
                {sandboxFen && liveEval?.bestSan ? (
                  <span className="inline-flex items-center gap-1 text-ac">
                    Лучше <FigurineSan san={liveEval.bestSan} color={studyTurnColor} iconSize={12} />
                  </span>
                ) : (
                  `SF19 · d${liveEval?.depth || 16}`
                )}
              </span>
            ) : (
              <span className="text-[11px] text-white/[0.58] shrink-0">
                {item.side === 'w' ? 'Ваш ход белыми' : 'Ваш ход чёрными'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 5. Bottom Explanation Card + What-If Quick Pills + Controls */}
      <div className="px-3.5 space-y-2 shrink-0">
        {mode === 'study' ? (
          <>
            {/* Compact Contextual Card */}
            <div className="lg-card px-3.5 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {activeWhatIf ? (
                    <span
                      className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                      style={{
                        backgroundColor: verdictBadgeStyle(activeWhatIf.verdict).bg,
                        color: verdictBadgeStyle(activeWhatIf.verdict).fg,
                        border: `1px solid ${verdictBadgeStyle(activeWhatIf.verdict).border}`,
                      }}
                    >
                      {activeWhatIf.verdictLabel}
                    </span>
                  ) : sandboxFen ? (
                    <span className="text-xs font-semibold text-ac">Проверка своего варианта</span>
                  ) : currentStudyPly ? (
                    <span className="text-[13px] font-semibold tnums text-[#f4f2ee] flex items-center gap-1">
                      <span className="text-white/[0.52] font-normal">
                        {currentStudyPly.moveNumber}
                        {currentStudyPly.color === 'w' ? '.' : '...'}
                      </span>
                      <FigurineSan
                        san={currentStudyPly.san}
                        color={currentStudyPly.color}
                        iconSize={14}
                      />
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-[#f4f2ee]">Идея ловушки</span>
                  )}
                </div>

                <span className="text-[11px] text-white/[0.52] shrink-0">
                  Двигай фигуры для проверки
                </span>
              </div>

              <p className="text-[12.5px] leading-[1.38] text-white/[0.78] line-clamp-2 min-h-[34px]">
                {sandboxFen
                  ? liveEval
                    ? `Живая оценка Stockfish: ${evalText}. Сильнейший ответ — ${liveEval.bestSan || 'нет ходов'}. Можешь спросить ИИ про эту позицию.`
                    : 'Stockfish оценивает твой вариант...'
                  : currentStudyPly?.note
                    ? currentStudyPly.note
                    : item.goal || item.description}
              </p>

              {/* 1-Tap "What if opponent plays differently?" Pills */}
              {item.whatIfs && item.whatIfs.length > 0 && (
                <div className="scroll-fade-x -mx-1 px-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                  {item.whatIfs.map((wf) => {
                    const isAct = activeWhatIf?.id === wf.id;
                    const vst = verdictBadgeStyle(wf.verdict);
                    return (
                      <button
                        key={wf.id}
                        type="button"
                        onClick={() => activateWhatIf(wf)}
                        className="px-2.5 py-1 rounded-full text-[11px] whitespace-nowrap shrink-0 transition-all"
                        style={
                          isAct
                            ? {
                                backgroundColor: vst.bg,
                                color: vst.fg,
                                border: `1px solid ${vst.border}`,
                                fontWeight: 600,
                              }
                            : {
                                background: 'rgba(26, 29, 38, 0.85)',
                                color: 'rgba(255, 255, 255, 0.78)',
                                border: '1px solid rgba(255, 255, 255, 0.08)',
                              }
                        }
                      >
                        {wf.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Study Navigation Controls */}
            <div className="grid grid-cols-12 gap-2">
              <div className="col-span-4 lg-btn-glass h-12 p-0 grid grid-cols-2 overflow-hidden">
                <button
                  type="button"
                  onClick={() => goStudyPly(studyPly - 1)}
                  disabled={!sandboxFen && studyPly === 0}
                  className="flex items-center justify-center hover:bg-white/[0.06] disabled:opacity-35 border-r border-white/[0.07]"
                  title="Предыдущий ход"
                >
                  <IconChevronLeft size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => goStudyPly(studyPly + 1)}
                  disabled={!sandboxFen && studyPly >= activePlies.length}
                  className="flex items-center justify-center hover:bg-white/[0.06] disabled:opacity-35"
                  title="Следующий ход"
                >
                  <IconChevronRight size={18} />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  cancelCascade();
                  resetDrill();
                  setMode('drill');
                }}
                className="col-span-5 lg-btn-primary h-12 px-3 text-[13px] flex items-center justify-center gap-1.5"
              >
                <IconBolt size={14} className="text-[#9e7d43]" />
                <span className="font-semibold">Тренировать</span>
              </button>

              <button
                type="button"
                onClick={() => onSetActiveSheet('brief')}
                className="col-span-3 lg-btn-glass h-12 text-xs flex items-center justify-center"
              >
                Варианты
              </button>
            </div>
          </>
        ) : (
          /* Drill Mode Card + Controls */
          <>
            <div className="lg-card px-3.5 py-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#f4f2ee] flex items-center gap-1.5">
                  {drillDone && <IconCheck size={14} className="text-[#89c7a6]" />}
                  {drillDone ? 'Комбинация закреплена' : 'Найди лучший ход на доске'}
                </span>
                <span className="text-[11px] tnums text-white/[0.58]">
                  {drillDone ? `${item.steps.length}/${item.steps.length}` : `${drillStepIdx + 1}/${item.steps.length}`}
                </span>
              </div>
              <p
                className={`text-[12.5px] leading-[1.4] min-h-[36px] ${
                  drillDone ? 'text-ac font-medium' : 'text-white/[0.8]'
                }`}
              >
                {drillMsg}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {drillDone ? (
                <>
                  <button type="button" onClick={resetDrill} className="lg-btn-glass h-12 text-xs">
                    Повторить
                  </button>
                  <button type="button" onClick={onBack} className="lg-btn-primary h-12 text-xs">
                    Готово
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setDrillHint(true);
                      if (currentDrillStep) {
                        setDrillSelected(currentDrillStep.playerUci.slice(0, 2));
                        setDrillMsg(
                          `Подсказка: сыграй ${currentDrillStep.playerSan} (${currentDrillStep.playerUci.slice(0, 2)} → ${currentDrillStep.playerUci.slice(2, 4)})`
                        );
                      }
                    }}
                    className="lg-btn-glass h-12 text-xs text-ac"
                  >
                    Подсказка
                  </button>
                  <button type="button" onClick={resetDrill} className="lg-btn-glass h-12 text-xs">
                    Сначала
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>

      {/* Rich Brief, Opponent Logic & What-If Alternatives Bottom Sheet */}
      <BottomSheet
        open={activeSheet === 'brief'}
        onClose={() => onSetActiveSheet('none')}
        title={item.title}
        subtitle={`${item.opening} · ${item.difficulty}`}
      >
        <section className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-white/[0.58]">
            Что это за ловушка
          </div>
          <p className="text-[13px] leading-relaxed text-white/[0.84]">{item.description}</p>
        </section>

        {item.goal && (
          <section className="lg-nested p-3.5 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ac">
              Что мы хотим сделать
            </div>
            <p className="text-[12.5px] leading-relaxed text-white/[0.84]">{item.goal}</p>
          </section>
        )}

        {item.whyOpponentFalls && (
          <section className="lg-nested p-3.5 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/[0.58]">
              Почему соперник так ходит
            </div>
            <p className="text-[12.5px] leading-relaxed text-white/[0.8]">
              {item.whyOpponentFalls}
            </p>
          </section>
        )}

        {item.whatIfs && item.whatIfs.length > 0 && (
          <section className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/[0.58]">
              А если соперник пойдёт иначе?
            </div>
            <div className="space-y-2">
              {item.whatIfs.map((wf) => {
                const vst = verdictBadgeStyle(wf.verdict);
                return (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => activateWhatIf(wf)}
                    className="w-full text-left lg-nested p-3.5 hover:bg-white/[0.04] active:scale-[0.99] transition-all space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#f4f2ee]">{wf.label}</span>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                        style={{
                          backgroundColor: vst.bg,
                          color: vst.fg,
                          border: `1px solid ${vst.border}`,
                        }}
                      >
                        {wf.verdictLabel}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-white/[0.72]">{wf.explanation}</p>
                    <div className="text-[11px] text-ac font-medium">Показать на доске →</div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <button
          type="button"
          onClick={() => onSetActiveSheet('ai')}
          className="lg-btn-primary w-full py-3 text-xs flex items-center justify-center gap-2"
        >
          <IconSpark size={14} className="text-[#9e7d43]" />
          <span>Разобрать другие ответы с ИИ-тренером</span>
        </button>
      </BottomSheet>

      {/* Practice AI Coach Sheet */}
      <PracticeAiSheet
        open={activeSheet === 'ai'}
        settings={settings}
        onSettingsUpdated={onSettingsUpdated}
        item={item}
        currentFen={activeFen}
        currentEvalText={evalText}
        onClose={() => onSetActiveSheet('none')}
        onOpenSettings={onOpenSettings}
      />
    </div>
  );
};
