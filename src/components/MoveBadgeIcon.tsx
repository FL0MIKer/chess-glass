import React from 'react';
import type { MoveQuality } from '../types';

interface MoveBadgeIconProps {
  quality: MoveQuality;
  size?: number;
  className?: string;
}

interface BadgeStyle {
  bg: string;
  ring: string;
  fg: string;
  label: string;
}

export const MOVE_QUALITY_STYLES: Record<MoveQuality, BadgeStyle> = {
  brilliant: {
    bg: 'rgba(24, 52, 50, 0.94)',
    ring: '#5ec2b0',
    fg: '#7de0ce',
    label: 'Блестящий',
  },
  great: {
    bg: 'rgba(24, 40, 58, 0.94)',
    ring: '#7ba9d9',
    fg: '#9fc8f0',
    label: 'Отличный',
  },
  best: {
    bg: 'rgba(23, 45, 36, 0.94)',
    ring: '#6ca889',
    fg: '#89c7a6',
    label: 'Лучший',
  },
  book: {
    bg: 'rgba(46, 38, 25, 0.94)',
    ring: '#c8a96e',
    fg: '#dfc38d',
    label: 'Книга',
  },
  good: {
    bg: 'rgba(28, 34, 38, 0.92)',
    ring: '#7e938a',
    fg: '#a3b5ad',
    label: 'Хороший',
  },
  inaccuracy: {
    bg: 'rgba(50, 40, 20, 0.95)',
    ring: '#cfa85a',
    fg: '#e6c37a',
    label: 'Неточность',
  },
  mistake: {
    bg: 'rgba(54, 32, 22, 0.95)',
    ring: '#d0855a',
    fg: '#e8a279',
    label: 'Ошибка',
  },
  miss: {
    bg: 'rgba(54, 27, 29, 0.95)',
    ring: '#cc746e',
    fg: '#e8958f',
    label: 'Упущено',
  },
  blunder: {
    bg: 'rgba(58, 20, 24, 0.96)',
    ring: '#d15a5a',
    fg: '#f08282',
    label: 'Зевок',
  },
};

export const MoveBadgeIcon: React.FC<MoveBadgeIconProps> = React.memo(
  ({ quality, size = 18, className = '' }) => {
    const st = MOVE_QUALITY_STYLES[quality];

    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={`shrink-0 select-none ${className}`}
        style={{ filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.45))' }}
        aria-label={st.label}
      >
        {/* Frosted Circular Glass Disc */}
        <circle cx="12" cy="12" r="10.5" fill={st.bg} stroke={st.ring} strokeWidth="1.45" />
        {/* Subtle Top Rim Highlight */}
        <path
          d="M5.8 6.4A9.2 9.2 0 0 1 18.2 6.4"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="0.9"
          strokeLinecap="round"
        />

        {/* Crisp Bespoke Vector Glyphs */}
        {quality === 'brilliant' && (
          <g stroke={st.fg} strokeWidth="2.1" strokeLinecap="round">
            <line x1="9.2" y1="6.8" x2="9.2" y2="13.2" />
            <circle cx="9.2" cy="16.6" r="1.15" fill={st.fg} stroke="none" />
            <line x1="14.8" y1="6.8" x2="14.8" y2="13.2" />
            <circle cx="14.8" cy="16.6" r="1.15" fill={st.fg} stroke="none" />
          </g>
        )}

        {quality === 'great' && (
          <g stroke={st.fg} strokeWidth="2.3" strokeLinecap="round">
            <line x1="12" y1="6.5" x2="12" y2="13.5" />
            <circle cx="12" cy="16.9" r="1.25" fill={st.fg} stroke="none" />
          </g>
        )}

        {quality === 'best' && (
          <path
            d="M12 6.2l1.65 3.65 3.95.45-2.95 2.7.78 3.9L12 15.05 8.57 16.9l.78-3.9-2.95-2.7 3.95-.45L12 6.2z"
            fill={st.fg}
          />
        )}

        {quality === 'book' && (
          <g stroke={st.fg} strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 8.2c-1.4-1-3.3-1.2-4.8-.8v7.6c1.5-.4 3.4-.2 4.8.8" />
            <path d="M12 8.2c1.4-1 3.3-1.2 4.8-.8v7.6c-1.5-.4-3.4-.2-4.8.8" />
            <line x1="12" y1="8.2" x2="12" y2="15.8" />
          </g>
        )}

        {quality === 'good' && (
          <path
            d="M7.6 12.3l2.8 2.9 6-6.2"
            stroke={st.fg}
            strokeWidth="2.15"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {quality === 'inaccuracy' && (
          <g stroke={st.fg} strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round">
            <path d="M7.1 9.1a2.2 2.2 0 0 1 4.1 1c0 1.4-1.8 1.7-1.8 3" />
            <circle cx="9.4" cy="16.6" r="1.05" fill={st.fg} stroke="none" />
            <line x1="15.4" y1="7.2" x2="15.4" y2="13.2" />
            <circle cx="15.4" cy="16.6" r="1.05" fill={st.fg} stroke="none" />
          </g>
        )}

        {quality === 'mistake' && (
          <g stroke={st.fg} strokeWidth="2.15" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9.3 9.2a2.7 2.7 0 0 1 5.2.9c0 1.7-2.5 2-2.5 3.4" />
            <circle cx="12" cy="16.9" r="1.2" fill={st.fg} stroke="none" />
          </g>
        )}

        {quality === 'miss' && (
          <g stroke={st.fg} strokeWidth="2.15" strokeLinecap="round">
            <line x1="8.5" y1="8.5" x2="15.5" y2="15.5" />
            <line x1="15.5" y1="8.5" x2="8.5" y2="15.5" />
          </g>
        )}

        {quality === 'blunder' && (
          <g stroke={st.fg} strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6.4 9.2a1.95 1.95 0 0 1 3.7.75c0 1.25-1.65 1.55-1.65 2.75" />
            <circle cx="8.45" cy="16.4" r="1.0" fill={st.fg} stroke="none" />
            <path d="M13.3 9.2a1.95 1.95 0 0 1 3.7.75c0 1.25-1.65 1.55-1.65 2.75" />
            <circle cx="15.35" cy="16.4" r="1.0" fill={st.fg} stroke="none" />
          </g>
        )}
      </svg>
    );
  }
);
