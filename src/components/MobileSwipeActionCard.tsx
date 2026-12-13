import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, MessageCircle, Printer } from 'lucide-react';

interface MobileSwipeActionCardProps {
  children: React.ReactNode;
  className?: string;
  /** Primary right-swipe quick advance action (emerald crystal pill) */
  rightActionLabel?: string;
  onRightAction?: () => void;
  rightActionDisabled?: boolean;
  /** Left-swipe secondary actions (WhatsApp share + Print Token) */
  whatsappHref?: string;
  onWhatsappShare?: () => void;
  whatsappLabel?: string;
  onPrintAction?: () => void;
  printLabel?: string;
}

export const MobileSwipeActionCard: React.FC<MobileSwipeActionCardProps> = ({
  children,
  className = '',
  rightActionLabel,
  onRightAction,
  rightActionDisabled = false,
  whatsappHref,
  onWhatsappShare,
  whatsappLabel = 'Share',
  onPrintAction,
  printLabel = 'Token',
}) => {
  const [offsetX, setOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startRef = useRef<{ x: number; y: number; baseOffset: number } | null>(null);
  const lockedAxisRef = useRef<'x' | 'y' | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const hasRightAction = Boolean(onRightAction && rightActionLabel && !rightActionDisabled);
  const hasLeftAction = Boolean(whatsappHref || onWhatsappShare || onPrintAction);

  const maxRight = hasRightAction ? 148 : 0;
  const maxLeft =
    hasLeftAction
      ? (whatsappHref || onWhatsappShare ? 90 : 0) + (onPrintAction ? 88 : 0) + 12
      : 0;

  // Close swipe actions when user taps outside
  useEffect(() => {
    if (offsetX === 0) return;
    const handleOutside = (ev: TouchEvent | MouseEvent) => {
      if (cardRef.current && !cardRef.current.contains(ev.target as Node)) {
        setOffsetX(0);
      }
    };
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [offsetX]);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (typeof window === 'undefined' || window.innerWidth >= 768) return;
      if (e.touches.length !== 1 || (!hasRightAction && !hasLeftAction)) return;
      startRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        baseOffset: offsetX,
      };
      lockedAxisRef.current = null;
      setIsDragging(false);
    },
    [hasRightAction, hasLeftAction, offsetX],
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!startRef.current || e.touches.length !== 1) return;
      if (typeof window === 'undefined' || window.innerWidth >= 768) return;

      const dx = e.touches[0].clientX - startRef.current.x;
      const dy = e.touches[0].clientY - startRef.current.y;

      if (lockedAxisRef.current === null) {
        if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.25) {
          lockedAxisRef.current = 'x';
          setIsDragging(true);
        } else {
          lockedAxisRef.current = 'y';
          return;
        }
      }

      if (lockedAxisRef.current !== 'x') return;

      const rawNext = startRef.current.baseOffset + dx;
      const clamped = Math.max(-maxLeft, Math.min(maxRight, rawNext));
      setOffsetX(clamped);
    },
    [maxLeft, maxRight],
  );

  const handleTouchEnd = useCallback(() => {
    if (!startRef.current) return;
    const axis = lockedAxisRef.current;
    startRef.current = null;
    lockedAxisRef.current = null;
    setIsDragging(false);

    if (axis !== 'x') return;

    setOffsetX((prev) => {
      if (hasRightAction && prev >= 48) return maxRight;
      if (hasLeftAction && prev <= -48) return -maxLeft;
      return 0;
    });
  }, [hasRightAction, hasLeftAction, maxRight, maxLeft]);

  const resetSwipe = useCallback(() => setOffsetX(0), []);

  return (
    <div
      ref={cardRef}
      className={`relative md:contents ${className}`}
    >
      {/* Mobile-only hidden action backdrop behind the crystal card */}
      <div
        className={`md:hidden absolute inset-0 rounded-[28px] overflow-hidden flex items-center justify-between px-3 transition-opacity duration-200 ${
          offsetX !== 0 ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={offsetX === 0}
      >
        {/* Left side (revealed by swipe-right): Glowing Emerald Mark Ready / Delivered pill */}
        <div className="flex items-center">
          {hasRightAction && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRightAction?.();
                resetSwipe();
              }}
              className="crystal-capsule h-10 px-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/95 text-white text-[12px] font-bold border border-white/55 shadow-[0_0_22px_rgba(16,185,129,0.58),inset_0_1.5px_1px_rgba(255,255,255,0.75)] whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{rightActionLabel}</span>
            </button>
          )}
        </div>

        {/* Right side (revealed by swipe-left): WhatsApp Share & Print Token pills */}
        <div className="flex items-center gap-2">
          {whatsappHref ? (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.stopPropagation();
                onWhatsappShare?.();
                resetSwipe();
              }}
              className="crystal-capsule h-10 px-3.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-600/90 text-white text-[12px] font-bold border border-white/45 shadow-[0_4px_16px_rgba(5,150,105,0.4),inset_0_1px_1px_rgba(255,255,255,0.65)] whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{whatsappLabel}</span>
            </a>
          ) : onWhatsappShare ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onWhatsappShare();
                resetSwipe();
              }}
              className="crystal-capsule h-10 px-3.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-600/90 text-white text-[12px] font-bold border border-white/45 shadow-[0_4px_16px_rgba(5,150,105,0.4),inset_0_1px_1px_rgba(255,255,255,0.65)] whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{whatsappLabel}</span>
            </button>
          ) : null}

          {onPrintAction && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPrintAction();
                resetSwipe();
              }}
              className="crystal-capsule h-10 px-3.5 inline-flex items-center gap-1.5 rounded-full bg-blue-600/90 text-white text-[12px] font-bold border border-white/45 shadow-[0_4px_16px_rgba(37,99,235,0.42),inset_0_1px_1px_rgba(255,255,255,0.65)] whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>{printLabel}</span>
            </button>
          )}
        </div>
      </div>

      {/* Foreground interactive card content */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClick={() => {
          if (offsetX !== 0) resetSwipe();
        }}
        style={
          offsetX !== 0 || isDragging
            ? {
                transform: `translate3d(${offsetX}px, 0, 0)`,
                transition: isDragging
                  ? 'none'
                  : 'transform 360ms cubic-bezier(0.34, 1.45, 0.64, 1)',
              }
            : {
                transition: 'transform 360ms cubic-bezier(0.34, 1.45, 0.64, 1)',
              }
        }
        className="relative z-10 md:!transform-none"
      >
        {children}
      </div>
    </div>
  );
};
