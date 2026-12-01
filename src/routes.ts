import { useCallback, useEffect, useState } from 'react';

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

/** The current hash route, and a function that navigates to another route and scrolls to the top. */
export function useRoute() {
  const [route, setRoute] = useState(() => routeFromHash(location.hash));
  useEffect(() => {
    function onHash() {
      setRoute(routeFromHash(location.hash));
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const navigate = useCallback((next: Route) => {
    location.hash = next;
    setRoute(next);
    window.scrollTo(0, 0);
  }, []);
  return [route, navigate] as const;
}
