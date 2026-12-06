import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, FlaskConical, RotateCw } from 'lucide-react';
import { Assets, Update } from './Entries.tsx';
import { AddDialog } from './entries/AddDialog.tsx';
import { Settings } from './Settings.tsx';
import { example, exampleDate } from './example.ts';
import { today } from './clock.ts';
import { MigrationDialog } from './Migration.tsx';
import { canLogout } from './logout.ts';
import { needsOwnLedger, routeFromHash, routeTitle, useRoute, type Route } from './routes.ts';
import { Brand, Sidebar } from './Sidebar.tsx';
import { ToastRegion, UnsavedReport, useToast } from './ui.tsx';
import { useLedger, useMode } from './useLedger.ts';
import { saveStatusLabels, saveStatusTone } from './saveStatus.ts';
import './styles.css';
import type { Change, LoadFailure } from './types/session.ts';

// The overview holds the charts, so the chart library is only fetched by a screen that shows it.
const loadOverview = () => import('./Overview.tsx');
// A page that opens on the overview starts the fetch now, instead of after the first render.
if (routeFromHash(location.hash) === 'overzicht') { loadOverview().catch(() => {}); }
const Overview = lazy(() => loadOverview().then(module => ({ default: module.Overview })));

/** Catches a screen that could not be fetched, for example after a new version replaced its files, and offers a reload. */
class ScreenBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(error);
  }
  render() {
    return this.state.failed
      ? <div className="load-error"><p role="alert" className="error">Dit scherm kon niet worden geladen.</p>
        <button className="button primary" onClick={() => location.reload()}><RotateCw size={17} /> Pagina vernieuwen</button></div>
      : this.props.children;
  }
}

const leaveQuestion = 'Je hebt wijzigingen die nog niet zijn opgeslagen. Wil je deze pagina verlaten zonder op te slaan?';
const startQuestion = 'Je bekijkt nu voorbeeldgegevens. Wil je je eigen administratie starten? Je kunt later terug naar het voorbeeld zolang je nog geen posten hebt.';

/** Why the ledger did not load, with the way out: log in again after an expired session, otherwise try again. */
function LoadError({ failure, retry }: { failure: LoadFailure; retry(): void }) {
  return <div className="load-error"><p role="alert" className="error">{failure.message}</p>
    {failure.action === 'login'
      // Reloading the page lets Access show its login page, since the page itself sits behind Access.
      ? <button className="button primary" onClick={() => location.reload()}>Opnieuw inloggen</button>
      : failure.action === 'reload'
      ? <button className="button primary" onClick={() => location.reload()}><RotateCw size={17} /> Pagina vernieuwen</button>
      : <button className="button primary" onClick={retry}><RotateCw size={17} /> Opnieuw proberen</button>}
  </div>;
}

function App() {
  // Read by the route guard, which can run before a new value of own has been rendered.
  const ownNow = useRef(false);
  const { own, makeOwn, showExample } = useMode();
  // On a new device the example mode is still on while a personal ledger already exists.
  const ledger = useLedger({ own, onLoaded: stored => {
    if (stored.revision > 0) {
      makeOwn();
    }
  } });
  const { session, state, loading, loadError, email, legacy, status } = ledger;
  ownNow.current = own;
  // Saves keep running on another page, so only input that is not submitted yet makes leaving a page lose something.
  const [route, navigate] = useRoute(next => (!session.hasUnsavedInput() || window.confirm(leaveQuestion))
    && (!needsOwnLedger(next) || confirmLeaveExample()), !loading && !loadError);
  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (session.hasUnsavedWork()) {
        event.preventDefault();
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [session]);
  const [date, setDate] = useState(today);
  const [demoDate, setDemoDate] = useState(exampleDate);
  const [updateDate, setUpdateDate] = useState(today);
  const [add, setAdd] = useState(false);
  const [toast, showToast] = useToast();
  // Leaving the page through the logout link warns about unsaved work like any other way of leaving.
  const showLogout = canLogout({ own, email, hostname: location.hostname });
  const [settingsVersion, setSettingsVersion] = useState(0);

  function startOwn() {
    makeOwn();
    ownNow.current = true;
  }

  function personal(next: Route = 'overzicht') {
    startOwn();
    navigate(next);
  }

  /**
   * Whether the example mode may be left for a screen or action that needs a personal ledger; asks the user first.
   * While the ledger is loading, or failed to load, own may still change, so nothing is asked and nothing happens.
   */
  function confirmLeaveExample() {
    if (ownNow.current) {
      return true;
    }
    if (loading || loadError || !window.confirm(startQuestion)) {
      return false;
    }
    startOwn();
    return true;
  }

  // A screen that needs a personal ledger, opened by its address in the example mode, falls back to the overview.
  useEffect(() => {
    if (!loading && !own && needsOwnLedger(route)) {
      // The user opened this address and did not ask to move, so the focus stays where it is.
      navigate('overzicht', { focus: false });
    }
  }, [loading, own, route, navigate]);

  function begin() {
    if (!ownNow.current) {
      if (!confirmLeaveExample()) {
        return;
      }
      navigate('bezittingen');
    }
    setAdd(true);
  }

  function update(date = today()) {
    setUpdateDate(date);
    navigate('bijwerken');
  }

  async function save(change: Change, notice: string, basedOn?: number) {
    await ledger.save(change, basedOn);
    showToast(notice);
  }

  function intercept(item: Route) {
    if (item === 'bijwerken') {
      update();
      return true;
    }
    return false;
  }

  return <UnsavedReport.Provider value={session.reportInput}><div className="shell">
    <a className="skip-link" href="#inhoud" onClick={event => { event.preventDefault(); document.getElementById('inhoud')?.focus(); }}>Naar inhoud</a>
    <Sidebar route={route} email={email} status={status} intercept={intercept} showLogout={showLogout} />

    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb"><span>Mijn vermogen</span><span className="crumb-divider">/</span><b>{routeTitle(route)}</b></div>
        <Brand size={20} className="brand mobile-brand" />
        <span className={'status-pill ' + saveStatusTone[status]}><i />{saveStatusLabels[status]}</span>
      </header>
      <main id="inhoud" tabIndex={-1}>
        {!own && !loading && <div className="example-banner"><div><FlaskConical size={18} /><span><b>Voorbeeldgegevens</b><small>Bekijk hoe je overzicht eruit kan zien.</small></span></div>
          <button className="text-button" onClick={() => personal()}>Start je administratie <ArrowRight size={16} /></button>
        </div>}
        {own && !loading && !state.data.assets.length && route === 'overzicht' && <button className="text-button example-switch" onClick={showExample}>
          <FlaskConical size={17} /> Bekijk voorbeeldgegevens</button>}
        {loading ? <p role="status" className="loading">Administratie openen…</p>
          : loadError ? <LoadError failure={loadError} retry={ledger.retry} />
          : route === 'overzicht' ? <ScreenBoundary><Suspense fallback={<p role="status" className="loading">Overzicht laden…</p>}>
            <Overview data={own ? state.data : example} date={own ? date : demoDate}
              setDate={own ? setDate : setDemoDate} max={own ? today() : exampleDate}
              start={begin} update={() => update()} settings={() => navigate('instellingen')} assets={() => navigate('bezittingen')} />
          </Suspense></ScreenBoundary>
          : route === 'bezittingen' ? <Assets data={own ? state.data : example} add={begin}
            edit={update} save={save} preview={!own} />
          : route === 'bijwerken' ? <Update data={state.data} date={updateDate} setDate={setUpdateDate}
            save={save} add={begin} complete={() => { setDate(updateDate); navigate('overzicht'); }} />
          : <Settings key={settingsVersion} data={state.data} revision={state.revision}
            save={(change, notice) => save(current => ({ ...current, preferences: change(current.preferences, current) }), notice)}
            // A restore replaces the version the user compared it with, and is refused once that version is no longer the newest.
            restore={async (next, basedOn, notice) => {
              await save(next, notice, basedOn);
              setDate(today());
              setSettingsVersion(version => version + 1);
            }}
            email={email} showLogout={showLogout} />}
      </main>
    </div>
    {add && <AddDialog data={state.data} onClose={() => setAdd(false)} save={save} />}
    {legacy && <MigrationDialog local={legacy} email={email} close={ledger.closeMigration} skip={ledger.skipMigration}
      migrate={async () => {
        await ledger.migrate();
        makeOwn();
        showToast('Lokale administratie overgezet.');
      }}
      deleteLocal={async () => {
        await ledger.deleteLocalCopy();
        showToast('Lokale kopie verwijderd.');
      }} />}
    <ToastRegion toast={toast} />
  </div></UnsavedReport.Provider>;
}

createRoot(document.getElementById('root')!).render(<App />);
