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

/** Moves the focus to the heading of the new page, so a screen reader announces it; falls back to the main region. */
function focusPage() {
  const target = document.querySelector<HTMLElement>('#inhoud h1') ?? document.getElementById('inhoud');
  if (!target) {
    return;
  }
  if (!target.hasAttribute('tabindex')) {
    target.setAttribute('tabindex', '-1');
  }
  target.focus();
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
 */
export function useRoute(canLeave: (next: Route) => boolean = () => true) {
  const [route, setRoute] = useState(() => routeFromHash(location.hash));
  const current = useRef(route);
  const latestCanLeave = useRef(canLeave);
  latestCanLeave.current = canLeave;
  const moved = useRef(false);

  const show = useCallback((next: Route) => {
    current.current = next;
    moved.current = true;
    setRoute(next);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    document.title = pageTitle(route);
    if (moved.current) {
      moved.current = false;
      focusPage();
    }
  }, [route]);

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

  const navigate = useCallback((next: Route) => {
    if (!mayLeave(current.current, next, latestCanLeave.current)) {
      return;
    }
    show(next);
    location.hash = next;
  }, [show]);
  return [route, navigate] as const;
}
