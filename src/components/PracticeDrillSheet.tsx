import React, { useEffect, useMemo, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { PracticeItem } from '../types';
import { playChessSound } from '../lib/sound';
import { BottomSheet } from './BottomSheet';
import { ChessBoard } from './ChessBoard';

interface PracticeDrillSheetProps {
  item: PracticeItem | null;
  onClose: () => void;
  onComplete: (drillId: string) => void;
}

export const PracticeDrillSheet: React.FC<PracticeDrillSheetProps> = ({
  item,
  onClose,
  onComplete,
}) => {
  const [fen, setFen] = useState('');
  const [stepIdx, setStepIdx] = useState(0);
  const [selectedSq, setSelectedSq] = useState<string | null>(null);
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [waitingReply, setWaitingReply] = useState(false);

  const resetDrill = (target: PracticeItem) => {
    setFen(target.startFen);
    setStepIdx(0);
    setSelectedSq(null);
    setLastMove(null);
    setStatusMsg(target.steps[0]?.prompt || '');
    setShowHint(false);
    setCompleted(false);
    setWaitingReply(false);
  };

  useEffect(() => {
    if (item) resetDrill(item);
  }, [item?.id]);

  const currentStep = item ? item.steps[Math.min(stepIdx, item.steps.length - 1)] : null;

  const legalTargets = useMemo(() => {
    if (!selectedSq || !fen || completed || waitingReply) return [];
    try {
      const c = new Chess(fen);
      return c.moves({ square: selectedSq as Square, verbose: true }).map((m) => m.to);
    } catch {
      return [];
    }
  }, [fen, selectedSq, completed, waitingReply]);

  const handleSquareClick = (sq: string) => {
    if (!item || !currentStep || completed || waitingReply) return;

    try {
      const c = new Chess(fen);

      if (selectedSq && selectedSq !== sq) {
        const expectedFrom = currentStep.playerUci.slice(0, 2);
        const expectedTo = currentStep.playerUci.slice(2, 4);
        const expectedPromo = currentStep.playerUci.slice(4) || 'q';

        // Check if legal chess move at all
        const testMove = c.move({
          from: selectedSq,
          to: sq,
          promotion: expectedPromo as 'q' | 'r' | 'b' | 'n',
        });

        if (testMove) {
          if (selectedSq === expectedFrom && sq === expectedTo) {
            // Correct drill move!
            const afterPlayerFen = c.fen();
            setFen(afterPlayerFen);
            setLastMove([testMove.from, testMove.to]);
            setSelectedSq(null);
            setShowHint(false);

            if (testMove.san.includes('#')) {
              playChessSound('checkmate');
            } else if (testMove.san.includes('+')) {
              playChessSound('check');
            } else if (testMove.san.startsWith('O-O')) {
              playChessSound('castle');
            } else if (testMove.captured) {
              playChessSound('capture');
            } else {
              playChessSound('move');
            }

            setStatusMsg(currentStep.feedback);

            // Execute opponent reply if any
            if (currentStep.opponentUci && currentStep.opponentUci.length >= 4) {
              setWaitingReply(true);
              const opUci = currentStep.opponentUci;
              const nextIdx = stepIdx + 1;

              window.setTimeout(() => {
                try {
                  const c2 = new Chess(afterPlayerFen);
                  const om = c2.move({
                    from: opUci.slice(0, 2),
                    to: opUci.slice(2, 4),
                    promotion: (opUci[4] as 'q' | 'r' | 'b' | 'n') || undefined,
                  });
                  if (om) {
                    setFen(c2.fen());
                    setLastMove([om.from, om.to]);
                    playChessSound(om.captured ? 'capture' : 'move');
                  }
                } catch {
                  // ignore
                }
                setWaitingReply(false);
                if (nextIdx >= item.steps.length) {
                  setCompleted(true);
                  playChessSound('success');
                  onComplete(item.id);
                } else {
                  setStepIdx(nextIdx);
                  setStatusMsg(
                    `${currentStep.feedback} ${item.steps[nextIdx].prompt}`
                  );
                }
              }, 430);
            } else {
              const nextIdx = stepIdx + 1;
              if (nextIdx >= item.steps.length) {
                setCompleted(true);
                playChessSound('success');
                onComplete(item.id);
              } else {
                setStepIdx(nextIdx);
              }
            }
            return;
          } else {
            // Legal move, but not the trap/opening move
            playChessSound('error');
            setSelectedSq(null);
            setStatusMsg(`Ход ${testMove.san} упускает идею. Попробуй другой или нажми «Подсказка».`);
            return;
          }
        }
      }

      const piece = c.get(sq as Square);
      if (piece && piece.color === item.side) {
        setSelectedSq(selectedSq === sq ? null : sq);
      } else {
        setSelectedSq(null);
      }
    } catch {
      setSelectedSq(null);
    }
  };

  const hintArrow: [string, string] | null =
    showHint && currentStep && !completed
      ? [currentStep.playerUci.slice(0, 2), currentStep.playerUci.slice(2, 4)]
      : null;

  return (
    <BottomSheet
      open={Boolean(item)}
      onClose={onClose}
      title={item?.title || ''}
      subtitle={
        item
          ? completed
            ? 'Комбинация пройдена'
            : `${item.opening} · Шаг ${stepIdx + 1} из ${item.steps.length}`
          : undefined
      }
      headerRight={
        item ? (
          <span className="px-2.5 py-1 rounded-full text-xs bg-ac-soft text-ac border border-ac">
            {completed ? 'Готово' : item.side === 'w' ? 'Белыми' : 'Чёрными'}
          </span>
        ) : null
      }
    >
      {item && fen && (
        <>
          <div className="max-w-[300px] mx-auto">
            <ChessBoard
              fen={fen}
              orientation={item.side}
              lastMove={lastMove}
              selectedSquare={selectedSq}
              legalTargets={legalTargets}
              arrow={hintArrow}
              hintSquare={showHint && currentStep ? currentStep.playerUci.slice(0, 2) : null}
              onSquareClick={handleSquareClick}
            />
          </div>

          <div className="lg-nested p-3.5 space-y-1.5 text-xs leading-relaxed">
            <p className={completed ? 'text-ac font-medium' : 'text-[#e3e7f0]'}>
              {statusMsg || currentStep?.prompt}
            </p>
            <div className="text-[11px] tnums text-[#6c7382] pt-1 border-t border-white/[0.05]">
              Начало: {item.setupMovesSan}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            {completed ? (
              <>
                <button
                  type="button"
                  onClick={() => resetDrill(item)}
                  className="lg-btn-glass py-2.5"
                >
                  Повторить
                </button>
                <button type="button" onClick={onClose} className="lg-btn-primary py-2.5">
                  Готово
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowHint(true);
                    if (currentStep) {
                      setSelectedSq(currentStep.playerUci.slice(0, 2));
                      setStatusMsg(
                        `Подсказка: сыграй ${currentStep.playerSan} (${currentStep.playerUci.slice(0, 2)} → ${currentStep.playerUci.slice(2, 4)})`
                      );
                    }
                  }}
                  className="lg-btn-glass py-2.5"
                >
                  Подсказка
                </button>
                <button
                  type="button"
                  onClick={() => resetDrill(item)}
                  className="lg-btn-glass py-2.5 text-[#a5acb9]"
                >
                  Сначала
                </button>
              </>
            )}
          </div>
        </>
      )}
    </BottomSheet>
  );
};
