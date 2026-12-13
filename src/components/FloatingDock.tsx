import React from 'react';
import { IconGames, IconPractice, IconSpark } from './Icons';

export type MainTab = 'games' | 'practice' | 'coach';

interface FloatingDockProps {
  activeTab: MainTab;
  onSelect: (tab: MainTab) => void;
}

const TABS: Array<{ id: MainTab; label: string; Icon: React.FC<{ size?: number }> }> = [
  { id: 'games', label: 'Партии', Icon: IconGames },
  { id: 'practice', label: 'Практика', Icon: IconPractice },
  { id: 'coach', label: 'Тренер', Icon: IconSpark },
];

export const FloatingDock: React.FC<FloatingDockProps> = ({ activeTab, onSelect }) => {
  const activeIdx = TABS.findIndex((t) => t.id === activeTab);

  return (
    <>
      {/* Deep Protective Bottom Scrim so Scrolling Cards Never Bleed Under Dock */}
      <div
        className="pointer-events-none fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] h-28 z-20"
        style={{
          background:
            'linear-gradient(to top, #0A0B0E 45%, rgba(10, 11, 14, 0.84) 72%, rgba(10, 11, 14, 0) 100%)',
        }}
      />

      {/* Centered Symmetric 3-Tab Glass Capsule */}
      <div
        className="fixed left-1/2 -translate-x-1/2 w-full max-w-[480px] px-6 z-30 flex justify-center pointer-events-none"
        style={{ bottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        <nav className="lg-dock p-1.5 relative grid grid-cols-3 w-full max-w-[312px] pointer-events-auto">
          <div
            className="lg-pill absolute top-1.5 bottom-1.5 left-1.5 w-[calc(33.333%-4px)]"
            style={{ transform: `translateX(${activeIdx * 100}%)` }}
          />
          {TABS.map(({ id, label, Icon }) => {
            const active = id === activeTab;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelect(id)}
                className="relative z-10 py-2 flex flex-col items-center justify-center gap-0.5 transition-colors"
                style={{ color: active ? '#f4f2ee' : 'rgba(255, 255, 255, 0.58)' }}
              >
                <Icon size={17} />
                <span className="text-[11px] font-medium leading-none">{label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </>
  );
};
