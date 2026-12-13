import React, { useCallback, useEffect, useRef, useState } from 'react';

interface UseBottomSheetPullOptions {
  isOpen: boolean;
  onDismiss: () => void;
  threshold?: number;
  mobileOnly?: boolean;
}

export function useBottomSheetPull({
  isOpen,
  onDismiss,
  threshold = 84,
  mobileOnly = true,
}: UseBottomSheetPullOptions) {
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);

  useEffect(() => {
    if (!isOpen) {
      setDragY(0);
      setIsDragging(false);
      startYRef.current = null;
    }
  }, [isOpen]);

  const canPull = useCallback(() => {
    if (!mobileOnly) return true;
    return typeof window !== 'undefined' && window.innerWidth < 768;
  }, [mobileOnly]);

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!canPull() || e.touches.length !== 1) return;
      startYRef.current = e.touches[0].clientY;
      startTimeRef.current = performance.now();
      setIsDragging(true);
    },
    [canPull],
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!isDragging || startYRef.current === null || !canPull()) return;
      const dy = e.touches[0].clientY - startYRef.current;
      if (dy > 0) {
        // Gentle elastic resistance above 180px
        const damped = dy > 180 ? 180 + (dy - 180) * 0.45 : dy;
        setDragY(damped);
      } else {
        // Slight rubber-band upward pull capped at -10px
        setDragY(Math.max(-10, dy * 0.2));
      }
    },
    [isDragging, canPull],
  );

  const onTouchEnd = useCallback(() => {
    if (!isDragging) return;
    const elapsed = Math.max(16, performance.now() - startTimeRef.current);
    const velocity = dragY / elapsed;
    const shouldDismiss = dragY >= threshold || (dragY > 36 && velocity > 0.45);

    setIsDragging(false);
    startYRef.current = null;

    if (shouldDismiss) {
      setDragY(0);
      onDismiss();
    } else {
      setDragY(0);
    }
  }, [isDragging, dragY, threshold, onDismiss]);

  const onTouchCancel = useCallback(() => {
    setIsDragging(false);
    startYRef.current = null;
    setDragY(0);
  }, []);

  const sheetStyle: React.CSSProperties | undefined =
    dragY !== 0 || isDragging
      ? {
          transform: `translate3d(0, ${dragY}px, 0)`,
          transition: isDragging
            ? 'none'
            : 'transform 320ms cubic-bezier(0.34, 1.45, 0.64, 1)',
          opacity: dragY > 0 ? Math.max(0.6, 1 - dragY / 420) : 1,
        }
      : {
          transition: 'transform 320ms cubic-bezier(0.34, 1.45, 0.64, 1)',
        };

  return {
    dragY,
    isDragging,
    sheetStyle,
    dragHandlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
  };
}
