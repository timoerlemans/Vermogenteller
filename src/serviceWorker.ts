// Registers the service worker of the app shell (src/sw.ts) and finds out whether the open page is still the newest
// version. Only a production build has a service worker and a version.
import { useEffect, useState } from 'react';
import { readStored, writeStored } from './browser.ts';
import { wasUpdated } from './shell/policy.ts';

/** The version of the page, which the build writes into index.html; null in development. */
function pageVersion() {
  const version = document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content;
  return version && !version.startsWith('__') ? version : null;
}

/** The version of the shell of a service worker, or null when it does not answer in time. */
function workerVersion(worker: ServiceWorker) {
  return new Promise<string | null>(resolve => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(null), 3000);
    channel.port1.onmessage = event => {
      window.clearTimeout(timer);
      resolve(typeof event.data === 'string' ? event.data : null);
    };
    worker.postMessage('version', [channel.port2]);
  });
}

const checkEvery = 60 * 60 * 1000;

/**
 * Registers the service worker and reports true once a newer shell took over than the one of the open page, so the app
 * can offer a reload. The browser looks for a new version on every visit; an open app also asks every hour and when
 * it comes back into view.
 */
export function useNewVersion() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const page = pageVersion();
    if (!page || !('serviceWorker' in navigator)) {
      return;
    }
    const container = navigator.serviceWorker;
    let registration: ServiceWorkerRegistration | undefined;
    // The first install also takes over the page, with the version of the page itself; that offers nothing.
    const onChange = async () => {
      const version = container.controller && await workerVersion(container.controller);
      if (version && version !== page) {
        setAvailable(true);
      }
    };
    const check = () => {
      if (document.visibilityState === 'visible') {
        registration?.update().catch(() => {});
      }
    };
    container.addEventListener('controllerchange', onChange);
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, checkEvery);
    container.register('./sw.js').then(value => { registration = value; }, () => {});
    return () => {
      container.removeEventListener('controllerchange', onChange);
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
    };
  }, []);
  return available;
}

const seenKey = 'vermogenteller:version';

/**
 * Whether this page is a newer version than the one this browser showed before, and remembers this one. Not on the
 * first visit, so a new installation shows nothing.
 */
export function updatedSinceLastVisit() {
  const current = pageVersion();
  const updated = wasUpdated(readStored(seenKey), current);
  if (current) {
    writeStored(seenKey, current);
  }
  return updated;
}
