import { useEffect, type RefObject } from 'react';

export interface ScrollableElementLike {
  scrollWidth: number;
  clientWidth: number;
  scrollLeft: number;
  parentElement: ScrollableElementLike | null;
}

export function findHorizontalScrollableAncestor(
  start: EventTarget | null,
  root: HTMLElement | null,
  getOverflowX: (el: HTMLElement) => string = (el) => window.getComputedStyle(el).overflowX
): HTMLElement | null {
  let curr = start instanceof HTMLElement ? start : start instanceof Node ? start.parentElement : null;
  while (curr && curr !== root) {
    const overflowX = getOverflowX(curr);
    if ((overflowX === 'auto' || overflowX === 'scroll') && curr.scrollWidth > curr.clientWidth + 1) {
      return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}

export function canElementScrollHorizontally(el: ScrollableElementLike, deltaX: number): boolean {
  if (el.scrollWidth <= el.clientWidth + 1) return false;
  if (deltaX < 0) return el.scrollLeft > 0;
  if (deltaX > 0) return el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
  return false;
}

export function shouldPreventHorizontalSwipe(params: {
  deltaX: number;
  deltaY: number;
  ctrlOrMeta: boolean;
  scrollableAncestor: ScrollableElementLike | null;
}): boolean {
  const { deltaX, deltaY, ctrlOrMeta, scrollableAncestor } = params;
  if (ctrlOrMeta) return false;
  if (Math.abs(deltaX) === 0 || Math.abs(deltaX) <= Math.abs(deltaY)) return false;
  if (!scrollableAncestor) return true;
  return !canElementScrollHorizontally(scrollableAncestor, deltaX);
}

/**
 * Prevents accidental two-finger horizontal trackpad swipes from triggering
 * browser back/forward history navigation inside Admin pages while preserving
 * vertical scrolling, pinch-zoom, and intentional horizontal scrolling inside
 * wide tables, charts, and tab strips.
 */
export function usePreventHorizontalSwipeNavigation(containerRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverscrollX = html.style.overscrollBehaviorX;
    const prevBodyOverscrollX = body.style.overscrollBehaviorX;

    html.style.overscrollBehaviorX = 'none';
    body.style.overscrollBehaviorX = 'none';

    const el = containerRef.current;
    const onWheel = (e: WheelEvent) => {
      if (!el) return;
      const scrollable = findHorizontalScrollableAncestor(e.target, el);
      if (
        shouldPreventHorizontalSwipe({
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          ctrlOrMeta: e.ctrlKey || e.metaKey,
          scrollableAncestor: scrollable,
        })
      ) {
        e.preventDefault();
      }
    };

    el?.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el?.removeEventListener('wheel', onWheel);
      html.style.overscrollBehaviorX = prevHtmlOverscrollX;
      body.style.overscrollBehaviorX = prevBodyOverscrollX;
    };
  }, [containerRef]);
}
