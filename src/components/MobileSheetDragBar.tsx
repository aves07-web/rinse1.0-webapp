import React from 'react';

interface MobileSheetDragBarProps {
  dragHandlers?: {
    onTouchStart: (e: React.TouchEvent) => void;
    onTouchMove: (e: React.TouchEvent) => void;
    onTouchEnd: () => void;
    onTouchCancel: () => void;
  };
  onDismiss?: () => void;
  className?: string;
}

export const MobileSheetDragBar: React.FC<MobileSheetDragBarProps> = ({
  dragHandlers,
  onDismiss,
  className = '',
}) => {
  return (
    <div
      {...dragHandlers}
      onClick={(e) => {
        // Tapping the drag bar only dismisses if not dragged; accidental taps avoided unless explicit
        e.stopPropagation();
      }}
      onDoubleClick={onDismiss}
      aria-hidden="true"
      className={`md:hidden w-full pt-2.5 pb-1.5 flex items-center justify-center touch-none select-none cursor-grab active:cursor-grabbing shrink-0 ${className}`}
    >
      <span className="w-11 h-1.5 rounded-full bg-slate-400/55 dark:bg-white/40 border border-white/40 shadow-[inset_0_1px_1px_rgba(255,255,255,0.75)]" />
    </div>
  );
};
