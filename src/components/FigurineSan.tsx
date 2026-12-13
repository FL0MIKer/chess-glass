import React from 'react';
import type { PieceColor } from '../types';

export type MiniPieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';

interface MiniPieceSvgProps {
  type: MiniPieceType;
  color?: PieceColor;
  size?: number;
  className?: string;
}

/**
 * Crisp miniature Staunton piece silhouette (12–16px) for Figurine Algebraic Notation
 * and Captured Pieces bar. Pure vector — zero blurry Unicode chess characters.
 */
export const MiniPieceSvg: React.FC<MiniPieceSvgProps> = React.memo(
  ({ type, color = 'w', size = 13, className = '' }) => {
    const isWhite = color === 'w';
    const fill = isWhite ? '#eef0f6' : '#252a38';
    const stroke = isWhite ? 'rgba(15, 18, 26, 0.45)' : 'rgba(220, 226, 238, 0.82)';
    const sw = isWhite ? 1.1 : 1.45;

    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={`inline-block shrink-0 align-[-0.14em] select-none ${className}`}
        aria-hidden="true"
      >
        {type === 'K' && (
          <>
            <path d="M12 2.8v3.6M10.2 4.6h3.6" stroke={isWhite ? '#eef0f6' : stroke} strokeWidth="1.7" strokeLinecap="round" />
            <path
              d="M7.2 19.6h9.6l1.3-6.6c.4-2.1-1.2-3.9-3.2-3.6-1.3.2-2.2 1-2.9 2.1-.7-1.1-1.6-1.9-2.9-2.1-2-.3-3.6 1.5-3.2 3.6l1.3 6.6z"
              fill={fill}
              stroke={stroke}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
            <path d="M6.2 21.4h11.6" stroke={isWhite ? '#eef0f6' : stroke} strokeWidth="1.6" strokeLinecap="round" />
          </>
        )}

        {type === 'Q' && (
          <>
            <circle cx="4.8" cy="7.2" r="1.4" fill={fill} stroke={stroke} strokeWidth="0.9" />
            <circle cx="9.2" cy="5.2" r="1.4" fill={fill} stroke={stroke} strokeWidth="0.9" />
            <circle cx="14.8" cy="5.2" r="1.4" fill={fill} stroke={stroke} strokeWidth="0.9" />
            <circle cx="19.2" cy="7.2" r="1.4" fill={fill} stroke={stroke} strokeWidth="0.9" />
            <path
              d="M6.8 19.5h10.4l1.9-10.2-4.3 4.8L12 7.2 9.2 14.1 4.9 9.3l1.9 10.2z"
              fill={fill}
              stroke={stroke}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
            <path d="M6 21.4h12" stroke={isWhite ? '#eef0f6' : stroke} strokeWidth="1.6" strokeLinecap="round" />
          </>
        )}

        {type === 'R' && (
          <>
            <path
              d="M6.4 4.5h2.6v2.2h1.7V4.5h2.6v2.2h1.7V4.5h2.6v4.6l-1.5 1.4v7.6l1.4 1.6H6.5l1.4-1.6v-7.6L6.4 9.1V4.5z"
              fill={fill}
              stroke={stroke}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
            <path d="M5.6 21.4h12.8" stroke={isWhite ? '#eef0f6' : stroke} strokeWidth="1.6" strokeLinecap="round" />
          </>
        )}

        {type === 'B' && (
          <>
            <circle cx="12" cy="4.2" r="1.5" fill={fill} stroke={stroke} strokeWidth="1" />
            <path
              d="M7.2 19.5h9.6c0-1.6-.9-2.8-2-3.4 2.3-2.2 1.8-6.8-2.8-9.3-4.6 2.5-5.1 7.1-2.8 9.3-1.1.6-2 1.8-2 3.4z"
              fill={fill}
              stroke={stroke}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
            <path d="M6.2 21.4h11.6" stroke={isWhite ? '#eef0f6' : stroke} strokeWidth="1.6" strokeLinecap="round" />
          </>
        )}

        {type === 'N' && (
          <>
            <path
              d="M6.8 20.5h11.4c.1-6.5-1.5-11.2-6.5-13.5l-.6-2.4-2.1 1.8c-1.8 1.2-3.5 3.6-3.9 5.6-.3 1.4.8 2.2 2.2 1.6l2.5-1.2c.3 2.5-2.8 4.4-3 8.1z"
              fill={fill}
              stroke={stroke}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
          </>
        )}

        {type === 'P' && (
          <path
            d="M12 5.2a2.9 2.9 0 0 0-1.7 5.2c-1.2.8-1.9 2.1-1.7 3.5-1.5 1-2.6 2.9-2.6 5.8h12c0-2.9-1.1-4.8-2.6-5.8.2-1.4-.5-2.7-1.7-3.5A2.9 2.9 0 0 0 12 5.2z"
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        )}
      </svg>
    );
  }
);

interface FigurineSanProps {
  san: string;
  color?: PieceColor;
  iconSize?: number;
  className?: string;
}

const PIECE_LETTERS = new Set(['K', 'Q', 'R', 'B', 'N']);

/**
 * Converts standard algebraic notation like "Nxd4", "Bxf7+", "e8=Q#"
 * into sleek Figurine Notation with crisp inline piece SVG icons.
 */
export const FigurineSan: React.FC<FigurineSanProps> = React.memo(
  ({ san, color = 'w', iconSize = 13, className = '' }) => {
    if (!san) return null;

    // Handle promotion suffix like "e8=Q+" or "exd8=N#"
    const promoMatch = san.match(/^(.*)=([QRBN])([+#]?)$/);
    const mainPart = promoMatch ? promoMatch[1] : san;
    const promoPiece = promoMatch ? (promoMatch[2] as MiniPieceType) : null;
    const promoSuffix = promoMatch ? promoMatch[3] : '';

    const firstChar = mainPart[0];
    const hasLeadingPiece = PIECE_LETTERS.has(firstChar);
    const leadPiece = hasLeadingPiece ? (firstChar as MiniPieceType) : null;
    const restText = hasLeadingPiece ? mainPart.slice(1) : mainPart;

    return (
      <span className={`inline-flex items-center gap-[1.5px] tnums ${className}`}>
        {leadPiece && <MiniPieceSvg type={leadPiece} color={color} size={iconSize} />}
        <span>{restText}</span>
        {promoPiece && (
          <>
            <span>=</span>
            <MiniPieceSvg type={promoPiece} color={color} size={iconSize} />
            {promoSuffix && <span>{promoSuffix}</span>}
          </>
        )}
      </span>
    );
  }
);
