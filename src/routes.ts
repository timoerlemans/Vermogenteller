import { useCallback, useEffect, useRef, useState } from 'react';

export const routes = [
  { route: 'overzicht', title: 'Overzicht' },
  { route: 'bijwerken', title: 'Bijwerken' },
  { route: 'bezittingen', title: 'Bezittingen' },
  { route: 'instellingen', title: 'Instellingen' },
] as const;
export type Route = typeof routes[number]['route'];

export function routeFromHash(hash: string): Route {
  return routes.find(item => '#' + item.route === hash)?.route ?? 'overzicht';
}

export function routeTitle(route: Route) {
  return routes.find(item => item.route === route)!.title;
}

/** The browser tab title of a route, so tabs and the history list can be told apart. */
export function pageTitle(route: Route) {
  return routeTitle(route) + ' · Vermogenteller';
}

function focusQuietly(target: HTMLElement) {
  if (!target.hasAttribute('tabindex')) {
    target.setAttribute('tabindex', '-1');
  }
  // The page has already scrolled to the top, so the focus does not need to scroll it.
  target.focus({ preventScroll: true });
}

// Waits for the heading of a page that is still loading; a next move replaces it.
let headingWatch: MutationObserver | undefined;

/**
 * Moves the focus to the heading of the new page, so a screen reader announces it; falls back to the main region.
 * A screen that is still being fetched gets its heading later: the focus then follows it, unless the user moved it.
 */
function focusPage() {
  headingWatch?.disconnect();
  headingWatch = undefined;
  const main = document.getElementById('inhoud');
  const heading = main?.querySelector<HTMLElement>('h1');
  if (!main || heading) {
    if (heading) { focusQuietly(heading); }
    return;
  }
  focusQuietly(main);
  const watch = new MutationObserver(() => {
    const later = main.querySelector<HTMLElement>('h1');
    if (!later) { return; }
    watch.disconnect();
    if (headingWatch === watch) { headingWatch = undefined; }
    if (document.activeElement === main) { focusQuietly(later); }
  });
  watch.observe(main, { childList: true, subtree: true });
  headingWatch = watch;
}

/** Screens that show and change the personal ledger, so the example mode cannot show them. */
export function needsOwnLedger(route: Route) {
  return route === 'bijwerken' || route === 'instellingen';
}

/** Whether a move from current to next may go ahead; canLeave is only asked when the route really changes. */
export function mayLeave(current: Route, next: Route, canLeave: (next: Route) => boolean) {
  return next === current || canLeave(next);
}

/**
 * The current hash route, and a function that navigates to another route and scrolls to the top.
 * The tab title follows the route; after a move the focus goes to the new page, but not on the first render.
 * canLeave is asked before the route changes, also for links and the back button; returning false keeps the current route.
 * While ready is false the page has no heading yet (it is loading), so the focus waits until it is ready.
 */
export function useRoute(canLeave: (next: Route) => boolean = () => true, ready = true) {
  const [route, setRoute] = useState(() => routeFromHash(location.hash));
  const current = useRef(route);
  const latestCanLeave = useRef(canLeave);
  latestCanLeave.current = canLeave;
  const moved = useRef(false);

  const show = useCallback((next: Route, focus = true) => {
    if (next !== current.current) {
      moved.current = focus;
    }
    current.current = next;
    setRoute(next);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    document.title = pageTitle(route);
    if (moved.current && ready) {
      moved.current = false;
      focusPage();
    }
  }, [route, ready]);

  useEffect(() => {
    function onHash() {
      const next = routeFromHash(location.hash);
      if (next === current.current) {
        return;
      }
      if (!mayLeave(current.current, next, latestCanLeave.current)) {
        // Put the address back without adding a history entry.
        history.replaceState(null, '', '#' + current.current);
        return;
      }
      show(next);
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [show]);

  /** Navigates to next; focus false keeps the focus where it is, for a move the user did not ask for. */
  const navigate = useCallback((next: Route, { focus = true } = {}) => {
    if (!mayLeave(current.current, next, latestCanLeave.current)) {
      return;
    }
    show(next, focus);
    location.hash = next;
  }, [show]);
  return [route, navigate] as const;
}
