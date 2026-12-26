/**
 * Home and detail scroll the left pane, not the document.
 * Wheel and keys over the fixed right rail still move that pane,
 * unless the gesture starts inside a nested scroller (about list, detail meta).
 * That nested scroller keeps the gesture even at its start or end.
 */

declare global {
  interface Window {
    __ledePaneScroll?: boolean;
  }
}

const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ']);

function leftScroller() {
  return document.querySelector<HTMLElement>('[data-feed-scroll], [data-detail] .stream');
}

function scrollKey(url = location.href) {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

function nestedScroller(target: EventTarget | null, root: HTMLElement) {
  let el = target instanceof Element ? target : null;
  while (el && el !== root && el !== document.body) {
    const overflowY = getComputedStyle(el).overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
      return el as HTMLElement;
    }
    el = el.parentElement;
  }
  return null;
}

function canScroll(el: HTMLElement, deltaY: number) {
  if (deltaY < 0) return el.scrollTop > 0;
  if (deltaY > 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
  return false;
}

function scrollByKey(scroller: HTMLElement, key: string, shift: boolean) {
  const page = scroller.clientHeight * 0.9;
  if (key === 'ArrowDown') scroller.scrollTop += 40;
  else if (key === 'ArrowUp') scroller.scrollTop -= 40;
  else if (key === 'PageDown' || (key === ' ' && !shift)) scroller.scrollTop += page;
  else if (key === 'PageUp' || (key === ' ' && shift)) scroller.scrollTop -= page;
  else if (key === 'Home') scroller.scrollTop = 0;
  else if (key === 'End') scroller.scrollTop = scroller.scrollHeight;
}

export function installPaneScroll() {
  if (typeof window === 'undefined' || window.__ledePaneScroll) return;
  window.__ledePaneScroll = true;

  const saved = new Map<string, number>();
  let restoreNext = false;

  const remember = (url: string) => {
    const scroller = leftScroller();
    if (scroller) saved.set(scrollKey(url), scroller.scrollTop);
  };

  document.addEventListener('astro:before-preparation', (event) => {
    // Traverse updates location before this event, while the outgoing pane is still mounted.
    remember(event.from.href);
    restoreNext = event.navigationType === 'traverse';
  });

  const applyScroll = () => {
    const scroller = leftScroller();
    window.scrollTo(0, 0);
    if (!scroller) return;
    scroller.scrollTop = restoreNext ? (saved.get(scrollKey()) ?? 0) : 0;
    restoreNext = false;
  };

  document.addEventListener('astro:after-swap', () => {
    window.scrollTo(0, 0);
  });
  document.addEventListener('astro:page-load', applyScroll);

  document.addEventListener(
    'wheel',
    (event) => {
      const scroller = leftScroller();
      if (!scroller || event.ctrlKey) return;
      if (scroller.contains(event.target as Node)) return;

      const nested = nestedScroller(event.target, scroller);
      if (nested) {
        // At the start or end, swallow the wheel so it does not chain to the left pane.
        if (!canScroll(nested, event.deltaY)) event.preventDefault();
        return;
      }

      scroller.scrollTop += event.deltaY;
      event.preventDefault();
    },
    { passive: false },
  );

  document.addEventListener('keydown', (event) => {
    if (!SCROLL_KEYS.has(event.key) || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
      if (event.key === ' ' && (tag === 'BUTTON' || tag === 'A')) return;
      const scroller = leftScroller();
      const nested = scroller ? nestedScroller(target, scroller) : null;
      if (nested) return;
    }

    const scroller = leftScroller();
    if (!scroller) return;
    scrollByKey(scroller, event.key, event.shiftKey);
    event.preventDefault();
  });
}
