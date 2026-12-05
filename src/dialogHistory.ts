/** The history a dialog needs; window in the browser, a fake in the tests. */
export type DialogHistoryWindow = {
  history: { readonly state: unknown; pushState(state: unknown, unused: string): void; back(): void };
  addEventListener(type: 'popstate', listener: (event: { state: unknown }) => void): void;
  removeEventListener(type: 'popstate', listener: (event: { state: unknown }) => void): void;
};

/** How many dialogs are open; a dialog's depth tells its history entry apart from that of a dialog it opened. */
let openDialogs = 0;
/** Back steps asked for but not done yet: history.back() moves a moment later, so history.state still lags behind. */
let pendingBacks = 0;

function depthOf(state: unknown) {
  return typeof state === 'object' && state !== null && 'dialog' in state && typeof state.dialog === 'number' ? state.dialog : 0;
}

/**
 * Lets the back button close a dialog, as on Android and in the installed app, instead of leaving the page.
 * Adds a history entry with the same address while the dialog is open. When the user goes back past it, onBack
 * closes the dialog; if it cannot close (it is saving), it returns false and the entry comes back.
 * Returns the function to call when the dialog closes: it removes the entry again if it is still the current one,
 * so a navigation that already left it is not undone. That navigation does leave the dialog's entry behind, so one
 * press of the back button later shows the same page; and after a reload with a dialog open its entry stays too.
 * Both are harmless and rare, so they are left alone.
 */
export function closeOnBack(onBack: () => boolean, win: DialogHistoryWindow = window) {
  const depth = ++openDialogs;
  win.history.pushState({ dialog: depth }, '');
  function onPop(event: { state: unknown }) {
    // Going back from a dialog this one opened lands on this dialog's entry, which leaves this dialog open.
    if (depthOf(event.state) >= depth) {
      return;
    }
    if (!onBack()) {
      win.history.pushState({ dialog: depth }, '');
    }
  }
  win.addEventListener('popstate', onPop);
  return () => {
    openDialogs--;
    win.removeEventListener('popstate', onPop);
    // The entry the history will be on once the pending back steps are done.
    if (depthOf(win.history.state) - pendingBacks === depth) {
      // One listener counts the steps down, one per popstate, however many dialogs asked for one.
      if (pendingBacks++ === 0) {
        const done = () => {
          if (--pendingBacks === 0) {
            win.removeEventListener('popstate', done);
          }
        };
        win.addEventListener('popstate', done);
      }
      win.history.back();
    }
  };
}
