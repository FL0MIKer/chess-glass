import React, { useEffect, useRef, useState } from 'react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
  footer,
  children,
}) => {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startYRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setDragging(false);
    }
  }, [open]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    startYRef.current = e.clientY;
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (startYRef.current === null) return;
    const dy = Math.max(0, e.clientY - startYRef.current);
    setDragY(dy);
  };

  const handlePointerEnd = () => {
    if (startYRef.current === null) return;
    startYRef.current = null;
    setDragging(false);
    if (dragY > 85) {
      onClose();
    } else {
      setDragY(0);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex justify-center items-end transition-opacity duration-250 ${
        open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
    >
      {/* Dimmed Backdrop */}
      <div onClick={onClose} className="absolute inset-0 bg-black/68 backdrop-blur-[3px]" />

      {/* Sheet Container */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title || 'Панель'}
        className="lg-sheet relative z-10 w-full max-w-[480px] max-h-[88dvh] flex flex-col overflow-hidden"
        style={{
          transform: open ? `translateY(${dragY}px)` : 'translateY(105%)',
          transition: dragging ? 'none' : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* Interactive Drag Handle */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          className="pt-3 pb-2.5 flex justify-center cursor-grab active:cursor-grabbing touch-none shrink-0"
        >
          <div className="w-10 h-1 rounded-full bg-white/25" />
        </div>

        {(title || headerRight) && (
          <div className="px-5 pb-3 flex items-center justify-between gap-2 shrink-0 border-b border-white/[0.05]">
            <div className="min-w-0">
              {title && (
                <h2 className="text-[16px] font-semibold tracking-tight text-[#f4f2ee] truncate">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="text-xs text-white/[0.58] tnums truncate mt-0.5">{subtitle}</p>
              )}
            </div>
            {headerRight && <div className="shrink-0">{headerRight}</div>}
          </div>
        )}

        <div className="px-5 pt-4 pb-5 overflow-y-auto no-scrollbar space-y-5 flex-1">
          {children}
          {!footer && <div className="h-2 pb-safe" />}
        </div>

        {/* Sticky Footer with Soft Top Scrim */}
        {footer && (
          <div
            className="relative shrink-0 px-5 pt-3 pb-safe border-t border-white/[0.06]"
            style={{
              background:
                'linear-gradient(180deg, rgba(16, 18, 24, 0.86) 0%, #101218 40%)',
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
