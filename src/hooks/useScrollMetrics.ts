import { useCallback, useEffect, useState } from 'react';

export interface ScrollMetrics {
  scrollY: number;
  isScrolled: boolean;
  showScrollTop: boolean;
  scrollToTop: () => void;
}

export function useScrollMetrics(
  stickyThreshold = 40,
  scrollTopThreshold = 300
): ScrollMetrics {
  const [scrollY, setScrollY] = useState<number>(() =>
    typeof window !== 'undefined' ? window.scrollY : 0
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId: number | null = null;

    const update = () => {
      rafId = null;
      setScrollY(window.scrollY);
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
  }, []);

  const scrollToTop = useCallback(() => {
    if (typeof window === 'undefined') return;
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReduced ? 'auto' : 'smooth',
    });
  }, []);

  return {
    scrollY,
    isScrolled: scrollY > stickyThreshold,
    showScrollTop: scrollY > scrollTopThreshold,
    scrollToTop,
  };
}
