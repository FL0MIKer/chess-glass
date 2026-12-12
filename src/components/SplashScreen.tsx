import React, { useEffect, useState } from 'react';
import { IconCrown } from './Icons';

export const SplashScreen: React.FC = () => {
  const [phase, setPhase] = useState<'show' | 'exit' | 'gone'>('show');

  useEffect(() => {
    const t1 = window.setTimeout(() => setPhase('exit'), 520);
    const t2 = window.setTimeout(() => setPhase('gone'), 850);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  if (phase === 'gone') return null;

  return (
    <div
      className={`fixed inset-0 z-[100] bg-[#0a0b0e] flex flex-col items-center justify-center ${
        phase === 'exit' ? 'splash-exit pointer-events-none' : ''
      }`}
    >
      <div
        className="w-64 h-64 rounded-full absolute pointer-events-none"
        style={{
          background:
            'radial-gradient(circle, rgba(200, 169, 110, 0.14) 0%, rgba(10, 11, 14, 0) 68%)',
        }}
      />
      <div className="lg-card w-20 h-20 flex items-center justify-center relative z-10">
        <IconCrown size={34} className="text-ac" />
      </div>
      <div className="mt-4 text-sm font-medium tracking-[0.14em] uppercase text-[#a5acb9]">
        Chess Glass
      </div>
    </div>
  );
};
