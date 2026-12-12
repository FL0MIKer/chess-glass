import React, { useMemo } from 'react';
import { Chess, type Square } from 'chess.js';
import type { PieceColor } from '../types';
import { ChessPieceSvg } from './ChessPieces';

interface ChessBoardProps {
  fen: string;
  orientation?: PieceColor;
  lastMove?: [string, string] | null;
  isBlunder?: boolean;
  arrow?: [string, string] | null;
  selectedSquare?: string | null;
  legalTargets?: string[];
  hintSquare?: string | null;
  onSquareClick?: (square: string) => void;
  roundedClass?: string;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function squareCenter(sq: string, orientation: PieceColor): { x: number; y: number } {
  const fileIdx = FILES.indexOf(sq[0]);
  const rankNum = parseInt(sq[1], 10);
  const col = orientation === 'w' ? fileIdx : 7 - fileIdx;
  const row = orientation === 'w' ? 8 - rankNum : rankNum - 1;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  orientation = 'w',
  lastMove,
  isBlunder = false,
  arrow,
  selectedSquare,
  legalTargets = [],
  hintSquare,
  onSquareClick,
  roundedClass = 'rounded-[18px]',
}) => {
  const boardMap = useMemo(() => {
    const map = new Map<string, string>();
    try {
      const c = new Chess(fen);
      const grid = c.board();
      for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
          const cell = grid[r][f];
          if (cell) {
            const code = cell.color === 'w' ? cell.type.toUpperCase() : cell.type;
            map.set(cell.square, code);
          }
        }
      }
    } catch {
      // ignore invalid fen
    }
    return map;
  }, [fen]);

  const legalSet = useMemo(() => new Set(legalTargets), [legalTargets]);

  const squares = useMemo(() => {
    const list: Array<{ sq: Square; isLight: boolean; rankLabel?: string; fileLabel?: string }> = [];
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
      x2: b.x - (dx / len) * 26,
      y2: b.y - (dy / len) * 26,
    };
  }, [arrow, orientation]);

  return (
    <div
      className={`relative w-full aspect-square overflow-hidden select-none border border-white/[0.09] ${roundedClass}`}
      style={{ touchAction: 'manipulation' }}
    >
      <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
        {squares.map(({ sq, isLight, rankLabel, fileLabel }) => {
          const piece = boardMap.get(sq);
          const isLast = Boolean(lastMove && (lastMove[0] === sq || lastMove[1] === sq));
          const isSelected = selectedSquare === sq;
          const isTarget = legalSet.has(sq);
          const isHint = hintSquare === sq;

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
              {/* Last Move / Blunder / Selected Wash */}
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
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background: isBlunder
                      ? 'rgba(186, 110, 110, 0.28)'
                      : 'rgba(var(--ac-rgb), 0.22)',
                  }}
                />
              ) : null}

              {/* Hint Ring */}
              {isHint && (
                <span
                  className="absolute inset-1 rounded-lg pointer-events-none"
                  style={{
                    border: '2px solid rgba(var(--ac-rgb), 0.78)',
                    background: 'rgba(var(--ac-rgb), 0.14)',
                  }}
                />
              )}

              {/* Legal Move Indicator */}
              {isTarget && (
                <span
                  className="absolute z-[3] pointer-events-none rounded-full"
                  style={
                    piece
                      ? {
                          inset: '4px',
                          border: '3px solid rgba(var(--ac-rgb), 0.55)',
                        }
                      : {
                          width: '26%',
                          height: '26%',
                          background: 'rgba(var(--ac-rgb), 0.52)',
                        }
                  }
                />
              )}

              {/* Coordinates */}
              {rankLabel && (
                <span className="absolute top-0.5 left-1 text-[9px] leading-none tnums pointer-events-none text-[#f3f5f9]/30">
                  {rankLabel}
                </span>
              )}
              {fileLabel && (
                <span className="absolute bottom-0.5 right-1 text-[9px] leading-none pointer-events-none text-[#f3f5f9]/30">
                  {fileLabel}
                </span>
              )}

              {/* Piece */}
              {piece && <ChessPieceSvg code={piece} />}
            </button>
          );
        })}
      </div>

      {/* Engine Suggestion Arrow Overlay */}
      {arrowCoords && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none z-10"
          viewBox="0 0 800 800"
        >
          <defs>
            <marker
              id="engine-arrow-head"
              markerWidth="6"
              markerHeight="6"
              refX="2.5"
              refY="3"
              orient="auto"
            >
              <path d="M0,0.5 L5,3 L0,5.5 Z" fill="#C8A96E" opacity="0.88" />
            </marker>
          </defs>
          <line
            x1={arrowCoords.x1}
            y1={arrowCoords.y1}
            x2={arrowCoords.x2}
            y2={arrowCoords.y2}
            stroke="#C8A96E"
            strokeWidth="14"
            strokeLinecap="round"
            opacity="0.72"
            markerEnd="url(#engine-arrow-head)"
          />
        </svg>
      )}
    </div>
  );
};
