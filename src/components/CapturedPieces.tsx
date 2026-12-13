import React, { useMemo } from 'react';
import { Chess } from 'chess.js';
import type { PieceColor } from '../types';
import { MiniPieceSvg, type MiniPieceType } from './FigurineSan';

interface MaterialState {
  // Pieces captured BY White (so Black pieces missing from starting army)
  capturedByWhite: MiniPieceType[];
  // Pieces captured BY Black (so White pieces missing from starting army)
  capturedByBlack: MiniPieceType[];
  // Positive = White leads in material, Negative = Black leads
  materialDiff: number;
}

const START_COUNTS: Record<MiniPieceType, number> = {
  Q: 1,
  R: 2,
  B: 2,
  N: 2,
  P: 8,
  K: 1,
};

const PIECE_VALUES: Record<MiniPieceType, number> = {
  Q: 9,
  R: 5,
  B: 3,
  N: 3,
  P: 1,
  K: 0,
};

const ORDER: MiniPieceType[] = ['Q', 'R', 'B', 'N', 'P'];

export function computeCapturedAndMaterial(fen: string): MaterialState {
  const curW: Record<MiniPieceType, number> = { K: 0, Q: 0, R: 0, B: 0, N: 0, P: 0 };
  const curB: Record<MiniPieceType, number> = { K: 0, Q: 0, R: 0, B: 0, N: 0, P: 0 };

  try {
    const c = new Chess(fen);
    const grid = c.board();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cell = grid[r][f];
        if (!cell) continue;
        const t = cell.type.toUpperCase() as MiniPieceType;
        if (cell.color === 'w') curW[t]++;
        else curB[t]++;
      }
    }
  } catch {
    return { capturedByWhite: [], capturedByBlack: [], materialDiff: 0 };
  }

  let wPoints = 0;
  let bPoints = 0;
  for (const t of ORDER) {
    wPoints += curW[t] * PIECE_VALUES[t];
    bPoints += curB[t] * PIECE_VALUES[t];
  }

  // Show all captured opponent pieces (grouped tightly) so you always see who captured what,
  // plus net material lead (+N) strictly on the leading side.
  const capturedByWhite: MiniPieceType[] = [];
  const capturedByBlack: MiniPieceType[] = [];

  for (const t of ORDER) {
    const missingB = Math.max(0, START_COUNTS[t] - curB[t]);
    const missingW = Math.max(0, START_COUNTS[t] - curW[t]);
    for (let i = 0; i < missingB; i++) capturedByWhite.push(t);
    for (let i = 0; i < missingW; i++) capturedByBlack.push(t);
  }

  return {
    capturedByWhite,
    capturedByBlack,
    materialDiff: wPoints - bPoints,
  };
}

interface CapturedPiecesRowProps {
  fen: string;
  forColor: PieceColor; // player whose row we are rendering
}

export const CapturedPiecesRow: React.FC<CapturedPiecesRowProps> = React.memo(
  ({ fen, forColor }) => {
    const state = useMemo(() => computeCapturedAndMaterial(fen), [fen]);
    const list = forColor === 'w' ? state.capturedByWhite : state.capturedByBlack;
    const advantage =
      forColor === 'w'
        ? state.materialDiff > 0
          ? state.materialDiff
          : 0
        : state.materialDiff < 0
          ? -state.materialDiff
          : 0;

    if (list.length === 0 && advantage === 0) return null;

    // Color of the captured silhouettes (opposite of the player who captured them)
    const capturedColor: PieceColor = forColor === 'w' ? 'b' : 'w';

    return (
      <div className="flex items-center gap-1 min-w-0 shrink overflow-hidden">
        {list.length > 0 && (
          <div className="flex items-center">
            {list.slice(0, 12).map((t, idx) => (
              <span
                key={`${t}-${idx}`}
                className={idx > 0 && list[idx - 1] === t ? '-ml-2' : idx > 0 ? '-ml-0.5' : ''}
              >
                <MiniPieceSvg type={t} color={capturedColor} size={13} />
              </span>
            ))}
          </div>
        )}
        {advantage > 0 && (
          <span className="text-[11px] font-semibold tnums text-ac ml-0.5 shrink-0">
            +{advantage}
          </span>
        )}
      </div>
    );
  }
);
