import React from 'react';

interface ChessPieceProps {
  code: string; // 'P','N','B','R','Q','K','p','n','b','r','q','k'
}

/**
 * Tactile architectural Staunton SVG pieces balanced for dark warm-slate boards (#3A404D / #222630).
 * White: warm ivory gradient with slate inner lines.
 * Black: dense solid obsidian gradient (never hollow outlines) with crisp silver rim & shadow.
 */
export const ChessPieceSvg: React.FC<ChessPieceProps> = React.memo(({ code }) => {
  const isW = code === code.toUpperCase();
  const type = code.toLowerCase();
  const gradId = isW ? 'cg-piece-w' : 'cg-piece-b';
  const stroke = isW ? '#1d212b' : 'rgba(232, 236, 245, 0.78)';
  const inner = isW ? '#464d5e' : 'rgba(210, 216, 230, 0.44)';
  const sw = isW ? 1.3 : 1.35;

  return (
    <svg
      viewBox="0 0 45 45"
      className="w-[85%] h-[85%] relative z-[2] pointer-events-none select-none"
      style={{
        filter: isW
          ? 'drop-shadow(0 2.5px 3.5px rgba(0, 0, 0, 0.5))'
          : 'drop-shadow(0 2.5px 4px rgba(0, 0, 0, 0.65))',
      }}
    >
      <defs>
        <linearGradient id="cg-piece-w" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#faf8f3" />
          <stop offset="65%" stopColor="#ece8df" />
          <stop offset="100%" stopColor="#d8d3c8" />
        </linearGradient>
        <linearGradient id="cg-piece-b" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#262b38" />
          <stop offset="55%" stopColor="#161922" />
          <stop offset="100%" stopColor="#0d0f15" />
        </linearGradient>
      </defs>

      {type === 'k' && (
        <>
          <path d="M22.5 11.6V6M20 8h5" stroke={stroke} strokeWidth={sw + 0.2} strokeLinecap="round" />
          <path
            d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5z"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7z"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M12.5 30c5.5-3 14.5-3 20 0M12.5 33.5c5.5-3 14.5-3 20 0"
            stroke={inner}
            strokeWidth={1.15}
            fill="none"
          />
        </>
      )}

      {type === 'q' && (
        <>
          <circle cx="6.5" cy="12" r="2.2" fill={`url(#${gradId})`} stroke={stroke} strokeWidth={sw} />
          <circle cx="14.5" cy="9" r="2.2" fill={`url(#${gradId})`} stroke={stroke} strokeWidth={sw} />
          <circle cx="22.5" cy="8" r="2.2" fill={`url(#${gradId})`} stroke={stroke} strokeWidth={sw} />
          <circle cx="30.5" cy="9" r="2.2" fill={`url(#${gradId})`} stroke={stroke} strokeWidth={sw} />
          <circle cx="38.5" cy="12" r="2.2" fill={`url(#${gradId})`} stroke={stroke} strokeWidth={sw} />
          <path
            d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0"
            stroke={inner}
            strokeWidth={1.15}
            fill="none"
          />
        </>
      )}

      {type === 'r' && (
        <>
          <path
            d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M34 14l-3 3H14l-3-3"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M31 17v12.5H14V17"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M31 29.5l1.5 2.5h-20l1.5-2.5"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M14 17h17M14 29.5h17" stroke={inner} strokeWidth={1.15} />
        </>
      )}

      {type === 'b' && (
        <>
          <g fill={`url(#${gradId})`} stroke={stroke} strokeWidth={sw} strokeLinejoin="round">
            <path d="M9 36c3.4-.97 10.1.43 13.5-2 3.4 2.43 10.1 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.4-.97-10.1.46-13.5-1-3.4 1.46-10.1.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z" />
            <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
            <circle cx="22.5" cy="8" r="2.3" />
          </g>
          <path
            d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5"
            stroke={inner}
            strokeWidth={1.25}
            strokeLinecap="round"
          />
        </>
      )}

      {type === 'n' && (
        <>
          <path
            d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.04-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.99-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.99 2.5-3c1 0 1 3 1 3"
            fill={`url(#${gradId})`}
            stroke={stroke}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <circle cx="15" cy="15.5" r="1.2" fill={isW ? '#1d212b' : 'rgba(232,236,245,0.75)'} />
        </>
      )}

      {type === 'p' && (
        <path
          d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
          fill={`url(#${gradId})`}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinecap="round"
        />
      )}
    </svg>
  );
});
