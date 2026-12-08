import { useCallback, useEffect, useRef, useState } from 'react';

export interface ScrollMetrics {
  scrollY: number;
  isScrolled: boolean;
  showScrollTop: boolean;
  scrollDirection: 'up' | 'down' | 'idle';
  mobileNavCollapsed: boolean;
  restoreMobileNav: () => void;
  scrollToTop: () => void;
}

export function useScrollMetrics(
  stickyThreshold = 40,
  scrollTopThreshold = 300
): ScrollMetrics {
  const [scrollY, setScrollY] = useState<number>(() =>
    typeof window !== 'undefined' ? window.scrollY : 0
  );
  const [scrollDirection, setScrollDirection] = useState<'up' | 'down' | 'idle'>('idle');
  const [mobileNavCollapsed, setMobileNavCollapsed] = useState<boolean>(false);

  const lastYRef = useRef<number>(typeof window !== 'undefined' ? window.scrollY : 0);
  const downAccumRef = useRef<number>(0);
  const upAccumRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId: number | null = null;

    const update = () => {
      rafId = null;
      const currentY = Math.max(0, window.scrollY);
      const delta = currentY - lastYRef.current;
      lastYRef.current = currentY;
      setScrollY(currentY);

      if (currentY <= stickyThreshold) {
        downAccumRef.current = 0;
        upAccumRef.current = 0;
        setScrollDirection(currentY === 0 ? 'idle' : 'up');
        setMobileNavCollapsed(false);
        return;
      }

      if (delta > 1) {
        downAccumRef.current += delta;
        upAccumRef.current = 0;
        setScrollDirection('down');
        if (currentY > stickyThreshold && downAccumRef.current >= 14) {
          setMobileNavCollapsed(true);
        }
      } else if (delta < -1) {
        upAccumRef.current += Math.abs(delta);
        downAccumRef.current = 0;
        setScrollDirection('up');
        if (upAccumRef.current >= 32) {
          setMobileNavCollapsed(false);
        }
      }
    };

    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(update);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [stickyThreshold]);

  const restoreMobileNav = useCallback(() => {
    downAccumRef.current = 0;
    upAccumRef.current = 0;
    setMobileNavCollapsed(false);
  }, []);

  const scrollToTop = useCallback(() => {
    if (typeof window === 'undefined') return;
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    downAccumRef.current = 0;
    upAccumRef.current = 0;
    setMobileNavCollapsed(false);
    window.scrollTo({
      top: 0,
      behavior: prefersReduced ? 'auto' : 'smooth',
    });
  }, []);

  return {
    scrollY,
    isScrolled: scrollY > stickyThreshold,
    showScrollTop: scrollY > scrollTopThreshold,
    scrollDirection,
    mobileNavCollapsed,
    restoreMobileNav,
    scrollToTop,
  };
}
