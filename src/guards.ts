import { useEffect, useRef } from 'react';
import { needsOwnLedger, type Route } from './routes.ts';
import type { LedgerSession } from './types/session.ts';

const leaveQuestion = 'Je hebt wijzigingen die nog niet zijn opgeslagen. Wil je deze pagina verlaten zonder op te slaan?';
const startQuestion = 'Je bekijkt nu voorbeeldgegevens. Wil je je eigen administratie starten? Je kunt later terug naar het voorbeeld zolang je nog geen posten hebt.';

/**
 * Whether the example mode may be left for a screen or action that needs a personal ledger: at once, after asking the
 * user, or not at all. While the ledger is loading, or failed to load, own may still change, so nothing is asked.
 */
export function exampleExit({ own, loading, failed }: { own: boolean; loading: boolean; failed: boolean }) {
  if (own) {
    return 'allowed';
  }
  return loading || failed ? 'refused' : 'ask';
}

/** Whether a screen that needs a personal ledger, opened by its address in the example mode, falls back to the overview. */
export function fallsBackToOverview({ own, loading }: { own: boolean; loading: boolean }, route: Route) {
  return !loading && !own && needsOwnLedger(route);
}

/**
 * Leaving the example mode for a personal ledger. isOwn is read by the route guard, which can run before a new value of
 * own has been rendered; leaveExample asks the user first and starts the personal ledger when they agree.
 */
export function useExampleGuard({ own, makeOwn, loading, failed }: { own: boolean; makeOwn(): void; loading: boolean; failed: boolean }) {
  const ownNow = useRef(own);
  ownNow.current = own;

  function startOwn() {
    makeOwn();
    ownNow.current = true;
  }

  function leaveExample() {
    const exit = exampleExit({ own: ownNow.current, loading, failed });
    if (exit === 'refused' || (exit === 'ask' && !window.confirm(startQuestion))) {
      return false;
    }
    if (exit === 'ask') {
      startOwn();
    }
    return true;
  }

  return { isOwn: () => ownNow.current, startOwn, leaveExample };
}

/** Moves a screen that needs a personal ledger, opened by its address in the example mode, to the overview. */
export function useExampleFallback({ own, loading }: { own: boolean; loading: boolean }, route: Route,
  navigate: (next: Route, options: { focus: boolean }) => void) {
  useEffect(() => {
    if (fallsBackToOverview({ own, loading }, route)) {
      // The user opened this address and did not ask to move, so the focus stays where it is.
      navigate('overzicht', { focus: false });
    }
  }, [loading, own, route, navigate]);
}

/**
 * Warns before the page closes while work is not saved, and returns a check whether another screen may be opened that
 * asks the user first: saves keep running on another screen, so only input that is not submitted yet makes that lose something.
 */
export function useLeaveWarning(session: Pick<LedgerSession, 'hasUnsavedInput' | 'hasUnsavedWork'>) {
  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (session.hasUnsavedWork()) {
        event.preventDefault();
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [session]);
  return () => !session.hasUnsavedInput() || window.confirm(leaveQuestion);
}
