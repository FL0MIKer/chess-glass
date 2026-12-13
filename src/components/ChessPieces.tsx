import React from 'react';

interface ChessPieceProps {
  code: string; // 'P','N','B','R','Q','K','p','n','b','r','q','k'
}

/**
 * Neo Minimal — pure flat 2D modern chess pieces crafted for dark warm-slate boards (#3A404D / #222630).
 * Zero 3D gradients or gloss, seamless monolithic silhouettes, minimal internal accents (0–1 per piece),
 * and a subtle exterior separation rim on Black pieces so they stay bold and legible on dark squares.
 */
export const ChessPieceSvg: React.FC<ChessPieceProps> = React.memo(({ code }) => {
  const isW = code === code.toUpperCase();
  const type = code.toLowerCase();

  const fill = isW ? '#f3f0e8' : '#171b25';
  const outer = isW ? '#161a24' : 'rgba(216, 226, 244, 0.58)';
  const outerW = isW ? 5.2 : 3.6;
  const innerRim = isW ? null : '#0e1118';
  const det = isW ? '#222836' : 'rgba(226, 232, 245, 0.85)';

  const renderSilhouette = () => {
    switch (type) {
      case 'p':
        return (
          <>
            <circle cx="50" cy="32.5" r="14.2" />
            <path d="M 33.5 47.5 Q 50 45 66.5 47.5 C 68.5 48.3 68.5 52.2 66.2 53 Q 50 55 33.8 53 C 31.5 52.2 31.5 48.3 33.5 47.5 Z" />
            <path d="M 37.5 52 C 35 64 27.5 72 22 81 L 78 81 C 72.5 72 65 64 62.5 52 Z" />
            <path d="M 20.5 80.5 L 79.5 80.5 C 82 80.5 83.5 82.6 83.5 85.2 C 83.5 88 81.5 90 78.2 90 L 21.8 90 C 18.5 90 16.5 88 16.5 85.2 C 16.5 82.6 18 80.5 20.5 80.5 Z" />
          </>
        );
      case 'r':
        return (
          <>
            <path d="M 22 18.5 L 35 18.5 L 35 28 L 42.5 28 L 42.5 18.5 L 57.5 18.5 L 57.5 28 L 65 28 L 65 18.5 L 78 18.5 L 78 34.5 L 69.5 41.5 L 30.5 41.5 L 22 34.5 Z" />
            <path d="M 31 41 L 69 41 L 73 73 L 27 73 Z" />
            <path d="M 21.5 72.5 L 78.5 72.5 L 81 80.5 L 19 80.5 Z" />
            <path d="M 18 80 L 82 80 C 84.5 80 86 82.3 86 85.2 C 86 88 84 90 80.5 90 L 19.5 90 C 16 90 14 88 14 85.2 C 14 82.3 15.5 80 18 80 Z" />
          </>
        );
      case 'b':
        return (
          <>
            <circle cx="50" cy="16" r="5.5" />
            <path d="M 50 21 C 31.5 30 26.5 48.5 34.5 63.5 C 36 66 37.5 67 38 69 L 62 69 C 62.5 67 64 66 65.5 63.5 C 73.5 48.5 68.5 30 50 21 Z" />
            <path d="M 32.5 66.5 Q 50 63.8 67.5 66.5 C 69.5 67.4 69.5 71.4 67.5 72.4 Q 50 74.8 32.5 72.4 C 30.5 71.4 30.5 67.4 32.5 66.5 Z" />
            <path d="M 34 72 C 30.5 77 24.5 79 19 82 C 16.8 83.5 16.8 88 20.5 90 L 79.5 90 C 83.2 88 83.2 83.5 81 82 C 75.5 79 69.5 77 66 72 Z" />
          </>
        );
      case 'n':
        return (
          <>
            <path d="M 23.5 81 C 24 67.5 37.5 61 42.5 51.8 C 36 52.5 30.5 56 23.8 56.5 C 19.2 56.8 15.8 53 17.5 47.8 C 20 40.5 28 31 35.8 24.8 L 37.5 14 C 42.5 14.5 46.8 18.2 49.5 21.5 C 52.8 18 56.2 15.5 59.5 15.8 C 60 19.5 58.8 22.8 57.5 24.8 C 73 30.8 82 48.5 78 81 Z" />
            <path d="M 19 80.5 L 81 80.5 C 83.5 80.5 85 82.6 85 85.2 C 85 88 83 90 79.8 90 L 20.2 90 C 17 90 15 88 15 85.2 C 15 82.6 16.5 80.5 19 80.5 Z" />
          </>
        );
      case 'q':
        return (
          <>
            <circle cx="15" cy="27.5" r="5" />
            <circle cx="31" cy="19" r="5" />
            <circle cx="50" cy="14.5" r="5.5" />
            <circle cx="69" cy="19" r="5" />
            <circle cx="85" cy="27.5" r="5" />
            <path d="M 24.5 67 L 15.5 31 L 31.8 49.5 L 31.2 22.5 L 44 47.5 L 50 18.5 L 56 47.5 L 68.8 22.5 L 68.2 49.5 L 84.5 31 L 75.5 67 Z" />
            <path d="M 23.5 65.5 Q 50 61.5 76.5 65.5 L 74.5 74 Q 50 70.5 25.5 74 Z" />
            <path d="M 24.5 73.5 Q 50 70 75.5 73.5 L 80 82.8 C 81 87 79 90 75 90 L 25 90 C 21 90 19 87 20 82.8 Z" />
          </>
        );
      case 'k':
        return (
          <>
            <path d="M 46.2 7 L 53.8 7 L 53.8 13.5 L 61.8 13.5 L 61.8 20 L 53.8 20 L 53.8 27.5 L 46.2 27.5 L 46.2 20 L 38.2 20 L 38.2 13.5 L 46.2 13.5 Z" />
            <path d="M 50 24.5 C 39.5 30 38.5 45 43.5 66 L 56.5 66 C 61.5 45 60.5 30 50 24.5 Z" />
            <path d="M 25.5 66.5 C 19 60 13.5 51.5 14.8 40 C 16 27 32.5 23 45 35.5 L 50 44 L 55 35.5 C 67.5 23 84 27 85.2 40 C 86.5 51.5 81 60 74.5 66.5 Z" />
            <path d="M 24 65.5 Q 50 61.5 76 65.5 L 74.5 74 Q 50 70.5 25.5 74 Z" />
            <path d="M 24.5 73.5 Q 50 70 75.5 73.5 L 80 82.8 C 81 87 79 90 75 90 L 25 90 C 21 90 19 87 20 82.8 Z" />
          </>
        );
      default:
        return null;
    }
  };

  const renderDetails = () => {
    switch (type) {
      case 'r':
        return <line x1="27" y1="35" x2="73" y2="35" strokeWidth="2.4" strokeLinecap="round" />;
      case 'b':
        return <line x1="62" y1="31" x2="48.5" y2="46.5" strokeWidth="4.8" strokeLinecap="round" />;
      case 'n':
        return <circle cx="36.2" cy="35.8" r="2.9" stroke="none" />;
      case 'q':
        return <path d="M 28 69.5 Q 50 66.2 72 69.5" fill="none" strokeWidth="2.5" strokeLinecap="round" />;
      case 'k':
        return (
          <>
            <line x1="50" y1="40" x2="50" y2="60" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M 28 69.5 Q 50 66.2 72 69.5" fill="none" strokeWidth="2.5" strokeLinecap="round" />
          </>
        );
      default:
        return null;
    }
  };

  const silhouette = renderSilhouette();
  const details = renderDetails();

  return (
    <svg
      viewBox="0 0 100 100"
      className="w-[88%] h-[88%] relative z-[2] pointer-events-none select-none"
      style={{
        filter: 'drop-shadow(0 1.5px 2px rgba(0, 0, 0, 0.34))',
      }}
    >
      {/* Pure Flat 2D Exterior Silhouette Outline */}
      <g
        fill={outer}
        stroke={outer}
        strokeWidth={outerW}
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {silhouette}
      </g>
      {innerRim && (
        <g fill={innerRim} stroke={innerRim} strokeWidth={1.5} strokeLinejoin="round">
          {silhouette}
        </g>
      )}
      {/* Pure Flat 2D Solid Fill */}
      <g fill={fill}>{silhouette}</g>
      {/* Minimal Crisp 2D Details */}
      {details && (
        <g fill={det} stroke={det}>
          {details}
        </g>
      )}
    </svg>
  );
});
