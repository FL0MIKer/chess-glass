import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { MoveQuality, PieceColor } from '../types';
import { ChessPieceSvg } from './ChessPieces';
import { MoveBadgeIcon } from './MoveBadgeIcon';

interface ChessBoardProps {
  fen: string;
  orientation?: PieceColor;
  lastMove?: [string, string] | null;
  isBlunder?: boolean;
  moveBadge?: { square: string; quality: MoveQuality } | null;
  arrow?: [string, string] | null;
  selectedSquare?: string | null;
  legalTargets?: string[];
  hintSquare?: string | null;
  animationMs?: number;
  onSquareClick?: (square: string) => void;
  roundedClass?: string;
}

interface TrackedPiece {
  id: number;
  code: string;
  square: string;
  isNew?: boolean;
}

interface CapturedGhost {
  key: string;
  code: string;
  square: string;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function squareToGrid(sq: string, orientation: PieceColor): { row: number; col: number } {
  const fileIdx = FILES.indexOf(sq[0]);
  const rankNum = parseInt(sq[1], 10);
  const col = orientation === 'w' ? fileIdx : 7 - fileIdx;
  const row = orientation === 'w' ? 8 - rankNum : rankNum - 1;
  return { row, col };
}

function squareCenter(sq: string, orientation: PieceColor): { x: number; y: number } {
  const { row, col } = squareToGrid(sq, orientation);
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

function sqDistanceSq(a: string, b: string): number {
  const dx = FILES.indexOf(a[0]) - FILES.indexOf(b[0]);
  const dy = parseInt(a[1], 10) - parseInt(b[1], 10);
  return dx * dx + dy * dy;
}

function inspectPosition(fen: string): {
  map: Map<string, string>;
  inCheckKingSq: string | null;
  matedKingSq: string | null;
  winnerKingSq: string | null;
} {
  const map = new Map<string, string>();
  let whiteKingSq: string | null = null;
  let blackKingSq: string | null = null;
  let inCheckKingSq: string | null = null;
  let matedKingSq: string | null = null;
  let winnerKingSq: string | null = null;

  try {
    const c = new Chess(fen);
    const grid = c.board();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cell = grid[r][f];
        if (cell) {
          const code = cell.color === 'w' ? cell.type.toUpperCase() : cell.type;
          map.set(cell.square, code);
          if (cell.type === 'k') {
            if (cell.color === 'w') whiteKingSq = cell.square;
            else blackKingSq = cell.square;
          }
        }
      }
    }
    if (c.isCheckmate()) {
      matedKingSq = c.turn() === 'w' ? whiteKingSq : blackKingSq;
      winnerKingSq = c.turn() === 'w' ? blackKingSq : whiteKingSq;
    } else if (c.isCheck()) {
      inCheckKingSq = c.turn() === 'w' ? whiteKingSq : blackKingSq;
    }
  } catch {
    // ignore invalid fen
  }

  return { map, inCheckKingSq, matedKingSq, winnerKingSq };
}

const CASTLE_ROOK_PAIRS: Array<{
  kingFrom: string;
  kingTo: string;
  rookFrom: string;
  rookTo: string;
}> = [
  { kingFrom: 'e1', kingTo: 'g1', rookFrom: 'h1', rookTo: 'f1' },
  { kingFrom: 'e1', kingTo: 'c1', rookFrom: 'a1', rookTo: 'd1' },
  { kingFrom: 'e8', kingTo: 'g8', rookFrom: 'h8', rookTo: 'f8' },
  { kingFrom: 'e8', kingTo: 'c8', rookFrom: 'a8', rookTo: 'd8' },
];

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  orientation = 'w',
  lastMove,
  isBlunder = false,
  moveBadge = null,
  arrow,
  selectedSquare,
  legalTargets = [],
  hintSquare,
  animationMs = 210,
  onSquareClick,
  roundedClass = 'rounded-[18px]',
}) => {
  const nextIdRef = useRef(1);
  const prevPiecesRef = useRef<TrackedPiece[]>([]);
  const prevFenRef = useRef<string>('');
  const prevOrientationRef = useRef<PieceColor>(orientation);
  const [ghosts, setGhosts] = useState<CapturedGhost[]>([]);

  const orientationChanged = prevOrientationRef.current !== orientation;
  useEffect(() => {
    prevOrientationRef.current = orientation;
  }, [orientation]);

  const posInfo = useMemo(() => inspectPosition(fen), [fen]);

  // Reconcile piece identities synchronously so GPU translate3d glides smoothly
  const { pieces, movingIds, capturedThisFrame } = useMemo(() => {
    const nextMap = posInfo.map;

    if (prevPiecesRef.current.length === 0) {
      const initial: TrackedPiece[] = [];
      nextMap.forEach((code, square) => {
        initial.push({ id: nextIdRef.current++, code, square });
      });
      prevPiecesRef.current = initial;
      prevFenRef.current = fen;
      return {
        pieces: initial,
        movingIds: new Set<number>(),
        capturedThisFrame: [] as CapturedGhost[],
      };
    }

    if (prevFenRef.current === fen) {
      return {
        pieces: prevPiecesRef.current,
        movingIds: new Set<number>(),
        capturedThisFrame: [] as CapturedGhost[],
      };
    }

    const prevList = prevPiecesRef.current;
    const matchedNext = new Set<string>();
    const matchedPrevIds = new Set<number>();
    const result: TrackedPiece[] = [];
    const movedSet = new Set<number>();

    for (const p of prevList) {
      if (nextMap.get(p.square) === p.code) {
        result.push({ id: p.id, code: p.code, square: p.square });
        matchedNext.add(p.square);
        matchedPrevIds.add(p.id);
      }
    }

    const remainingPrev = prevList.filter((p) => !matchedPrevIds.has(p.id));
    const remainingNext: Array<{ square: string; code: string }> = [];
    nextMap.forEach((code, square) => {
      if (!matchedNext.has(square)) remainingNext.push({ square, code });
    });

    const pairExact = (fromSq: string, toSq: string) => {
      const pIdx = remainingPrev.findIndex((p) => p.square === fromSq);
      const nIdx = remainingNext.findIndex((n) => n.square === toSq);
      if (pIdx >= 0 && nIdx >= 0) {
        const p = remainingPrev.splice(pIdx, 1)[0];
        const n = remainingNext.splice(nIdx, 1)[0];
        result.push({ id: p.id, code: n.code, square: n.square });
        movedSet.add(p.id);
        return true;
      }
      return false;
    };

    if (lastMove && lastMove[0] && lastMove[1]) {
      const [from, to] = lastMove;
      pairExact(from, to);
      for (const cs of CASTLE_ROOK_PAIRS) {
        if (from === cs.kingFrom && to === cs.kingTo) {
          pairExact(cs.rookFrom, cs.rookTo);
        }
      }
    }

    const candidatePairs: Array<{ pIdx: number; nIdx: number; dist: number }> = [];
    for (let pi = 0; pi < remainingPrev.length; pi++) {
      for (let ni = 0; ni < remainingNext.length; ni++) {
        if (remainingPrev[pi].code === remainingNext[ni].code) {
          candidatePairs.push({
            pIdx: pi,
            nIdx: ni,
            dist: sqDistanceSq(remainingPrev[pi].square, remainingNext[ni].square),
          });
        }
      }
    }
    candidatePairs.sort((a, b) => a.dist - b.dist);

    const usedP = new Set<number>();
    const usedN = new Set<number>();
    for (const pair of candidatePairs) {
      if (usedP.has(pair.pIdx) || usedN.has(pair.nIdx)) continue;
      usedP.add(pair.pIdx);
      usedN.add(pair.nIdx);
      const p = remainingPrev[pair.pIdx];
      const n = remainingNext[pair.nIdx];
      result.push({ id: p.id, code: n.code, square: n.square });
      movedSet.add(p.id);
    }

    const captured: CapturedGhost[] = [];
    for (let pi = 0; pi < remainingPrev.length; pi++) {
      if (!usedP.has(pi)) {
        const p = remainingPrev[pi];
        captured.push({
          key: `ghost-${p.id}-${Date.now()}`,
          code: p.code,
          square: p.square,
        });
      }
    }

    for (let ni = 0; ni < remainingNext.length; ni++) {
      if (!usedN.has(ni)) {
        const n = remainingNext[ni];
        result.push({
          id: nextIdRef.current++,
          code: n.code,
          square: n.square,
          isNew: true,
        });
      }
    }

    result.sort((a, b) => a.id - b.id);
    prevPiecesRef.current = result;
    prevFenRef.current = fen;
    return { pieces: result, movingIds: movedSet, capturedThisFrame: captured };
  }, [fen, posInfo.map, lastMove?.[0], lastMove?.[1]]);

  useEffect(() => {
    if (capturedThisFrame.length === 0 || capturedThisFrame.length > 2) return;
    setGhosts(capturedThisFrame);
    const t = window.setTimeout(() => setGhosts([]), 165);
    return () => window.clearTimeout(t);
  }, [capturedThisFrame]);

  const legalSet = useMemo(() => new Set(legalTargets), [legalTargets]);
  const pieceAtSquare = useMemo(() => {
    const m = new Set<string>();
    for (const p of pieces) m.add(p.square);
    return m;
  }, [pieces]);

  const squares = useMemo(() => {
    const list: Array<{ sq: Square; isLight: boolean; rankLabel?: string; fileLabel?: string }> =
      [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const fileIdx = orientation === 'w' ? col : 7 - col;
        const rankNum = orientation === 'w' ? 8 - row : row + 1;
        const sq = `${FILES[fileIdx]}${rankNum}` as Square;
        const isLight = (fileIdx + rankNum) % 2 === 1;
        list.push({
          sq,
          isLight,
          rankLabel: col === 0 ? String(rankNum) : undefined,
          fileLabel: row === 7 ? FILES[fileIdx] : undefined,
        });
      }
    }
    return list;
  }, [orientation]);

  const arrowCoords = useMemo(() => {
    if (!arrow || !arrow[0] || !arrow[1] || arrow[0] === arrow[1]) return null;
    const a = squareCenter(arrow[0], orientation);
    const b = squareCenter(arrow[1], orientation);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) return null;
    return {
      x1: a.x,
      y1: a.y,
      x2: b.x - (dx / len) * 28,
      y2: b.y - (dy / len) * 28,
    };
  }, [arrow, orientation]);

  const effectiveMs = orientationChanged ? 0 : animationMs;

  return (
    <div
      className={`relative w-full aspect-square overflow-hidden select-none border border-white/[0.09] ${roundedClass}`}
      style={{ touchAction: 'manipulation' }}
    >
      {/* Layer 1: Static 8x8 Graphite Squares */}
      <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
        {squares.map(({ sq, isLight, rankLabel, fileLabel }) => {
          const isLast = Boolean(lastMove && (lastMove[0] === sq || lastMove[1] === sq));
          const isSelected = selectedSquare === sq;
          const isTarget = legalSet.has(sq);
          const hasPiece = pieceAtSquare.has(sq);
          const isHint = hintSquare === sq;
          const isCheckSq = posInfo.inCheckKingSq === sq;
          const isMatedSq = posInfo.matedKingSq === sq;

          return (
            <button
              key={sq}
              type="button"
              onClick={() => onSquareClick?.(sq)}
              className="relative flex items-center justify-center p-0 border-0 focus:outline-none"
              style={{
                backgroundColor: isLight ? 'var(--sq-light)' : 'var(--sq-dark)',
              }}
            >
              {/* Check / Checkmate King Halo */}
              {(isCheckSq || isMatedSq) && (
                <span
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background: isMatedSq
                      ? 'radial-gradient(circle, rgba(209, 90, 90, 0.56) 0%, rgba(209, 90, 90, 0.14) 72%)'
                      : 'radial-gradient(circle, rgba(209, 90, 90, 0.42) 0%, rgba(209, 90, 90, 0) 75%)',
                  }}
                />
              )}

              {isMatedSq && (
                <span
                  className="absolute inset-1 rounded-full border-2 border-[#d15a5a] pointer-events-none mate-pulse-ring"
                />
              )}

              {isSelected ? (
                <span
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background: 'rgba(var(--ac-rgb), 0.34)',
                    boxShadow: 'inset 0 0 0 2px rgba(var(--ac-rgb), 0.8)',
                  }}
                />
              ) : isLast ? (
                <span
                  className="absolute inset-0 pointer-events-none transition-opacity duration-200"
                  style={{
                    background: isBlunder
                      ? 'rgba(209, 98, 98, 0.34)'
                      : 'rgba(222, 192, 136, 0.28)',
                  }}
                />
              ) : null}

              {isHint && (
                <span
                  className="absolute inset-1 rounded-lg pointer-events-none"
                  style={{
                    border: '2px solid rgba(var(--ac-rgb), 0.78)',
                    background: 'rgba(var(--ac-rgb), 0.14)',
                  }}
                />
              )}

              {isTarget && (
                <span
                  className="absolute z-[12] pointer-events-none rounded-full"
                  style={
                    hasPiece
                      ? {
                          inset: '4px',
                          border: '3px solid rgba(var(--ac-rgb), 0.58)',
                        }
                      : {
                          width: '26%',
                          height: '26%',
                          background: 'rgba(var(--ac-rgb), 0.54)',
                        }
                  }
                />
              )}

              {rankLabel && (
                <span
                  className="absolute top-[2px] left-[3px] text-[10px] font-medium leading-none tnums pointer-events-none"
                  style={{
                    color: isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.6)',
                  }}
                >
                  {rankLabel}
                </span>
              )}
              {fileLabel && (
                <span
                  className="absolute bottom-[2px] right-[3px] text-[10px] font-medium leading-none pointer-events-none"
                  style={{
                    color: isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.6)',
                  }}
                >
                  {fileLabel}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Layer 2: Captured Piece Fade-Out Ghosts */}
      {ghosts.length > 0 && (
        <div className="absolute inset-0 pointer-events-none z-[4]">
          {ghosts.map((g) => {
            const { row, col } = squareToGrid(g.square, orientation);
            return (
              <div
                key={g.key}
                className="absolute top-0 left-0 w-[12.5%] h-[12.5%] flex items-center justify-center"
                style={{ transform: `translate3d(${col * 100}%, ${row * 100}%, 0)` }}
              >
                <div className="w-full h-full flex items-center justify-center piece-capture-out">
                  <ChessPieceSvg code={g.code} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Layer 3: GPU-Accelerated Gliding Chess Pieces */}
      <div className="absolute inset-0 pointer-events-none z-[6]">
        {pieces.map((p) => {
          const { row, col } = squareToGrid(p.square, orientation);
          const isMoving = movingIds.has(p.id);
          const isMatedKing = posInfo.matedKingSq === p.square;
          return (
            <div
              key={p.id}
              className="absolute top-0 left-0 w-[12.5%] h-[12.5%] flex items-center justify-center will-change-transform"
              style={{
                transform: `translate3d(${col * 100}%, ${row * 100}%, 0)`,
                transition:
                  effectiveMs > 0
                    ? `transform ${effectiveMs}ms cubic-bezier(0.22, 1, 0.36, 1)`
                    : 'none',
                zIndex: isMoving ? 15 : 6,
              }}
            >
              <div
                className={`w-full h-full flex items-center justify-center ${
                  isMatedKing ? 'mate-king-defeat' : p.isNew ? 'piece-fade-in' : ''
                }`}
              >
                <ChessPieceSvg code={p.code} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Layer 4: Refined Engine Suggestion Arrow Overlay */}
      {arrowCoords && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none z-[18]"
          viewBox="0 0 800 800"
          style={{ filter: 'drop-shadow(0 2px 5px rgba(0, 0, 0, 0.52))' }}
        >
          <defs>
            <marker
              id="engine-arrow-head"
              markerWidth="6.5"
              markerHeight="6.5"
              refX="2.2"
              refY="3.25"
              orient="auto"
            >
              <path d="M0.4,0.8 L5.8,3.25 L0.4,5.7 L1.5,3.25 Z" fill="#DEC088" opacity="0.95" />
            </marker>
          </defs>
          <line
            x1={arrowCoords.x1}
            y1={arrowCoords.y1}
            x2={arrowCoords.x2}
            y2={arrowCoords.y2}
            stroke="#DEC088"
            strokeWidth="10"
            strokeLinecap="round"
            opacity="0.88"
            markerEnd="url(#engine-arrow-head)"
          />
        </svg>
      )}

      {/* Layer 5: On-Board Move Quality Badge + Checkmate Badges */}
      <div className="absolute inset-0 pointer-events-none z-[22]">
        {/* Move Quality Micro-Badge on destination square */}
        {moveBadge &&
          !posInfo.matedKingSq &&
          (() => {
            const { row, col } = squareToGrid(moveBadge.square, orientation);
            return (
              <div
                key={`${moveBadge.square}-${moveBadge.quality}`}
                className="absolute top-0 left-0 w-[12.5%] h-[12.5%] flex items-start justify-end p-0.5"
                style={{ transform: `translate3d(${col * 100}%, ${row * 100}%, 0)` }}
              >
                <div className="badge-pop -mt-1 -mr-1">
                  <MoveBadgeIcon quality={moveBadge.quality} size={20} />
                </div>
              </div>
            );
          })()}

        {/* Checkmate Defeated King '#' Badge */}
        {posInfo.matedKingSq &&
          (() => {
            const { row, col } = squareToGrid(posInfo.matedKingSq, orientation);
            return (
              <div
                className="absolute top-0 left-0 w-[12.5%] h-[12.5%] flex items-start justify-end p-0.5"
                style={{ transform: `translate3d(${col * 100}%, ${row * 100}%, 0)` }}
              >
                <div className="badge-pop -mt-1 -mr-1 w-5 h-5 rounded-full flex items-center justify-center bg-[#3a1418]/95 border border-[#d15a5a] text-[#f08282] text-[11px] font-bold shadow-md">
                  #
                </div>
              </div>
            );
          })()}

        {/* Checkmate Winning King Champagne Crown Badge */}
        {posInfo.winnerKingSq &&
          (() => {
            const { row, col } = squareToGrid(posInfo.winnerKingSq, orientation);
            return (
              <div
                className="absolute top-0 left-0 w-[12.5%] h-[12.5%] flex items-start justify-end p-0.5"
                style={{ transform: `translate3d(${col * 100}%, ${row * 100}%, 0)` }}
              >
                <div className="badge-pop -mt-1 -mr-1 w-5 h-5 rounded-full flex items-center justify-center bg-[#2e2618]/95 border border-[#C8A96E] text-[#e8cf9d] shadow-md">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 17h14l1.5-8.5L15 12l-3-6-3 6-5.5-3.5L5 17z" />
                  </svg>
                </div>
              </div>
            );
          })()}
      </div>
    </div>
  );
};
