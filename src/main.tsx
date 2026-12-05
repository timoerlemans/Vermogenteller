import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, FlaskConical, RotateCw } from 'lucide-react';
import { Overview } from './Overview.tsx';
import { AddDialog, Assets, Update } from './Entries.tsx';
import { Settings } from './Settings.tsx';
import { example, exampleDate } from './example.ts';
import { today, type Ledger } from './ledger.ts';
import { MigrationDialog } from './Migration.tsx';
import { routeTitle, useRoute, type Route } from './routes.ts';
import { Brand, Sidebar } from './Sidebar.tsx';
import { UnsavedReport, useToast } from './ui.tsx';
import { useLedger, useMode } from './useLedger.ts';
import './styles.css';

const leaveQuestion = 'Je hebt wijzigingen die nog niet zijn opgeslagen. Wil je deze pagina verlaten zonder op te slaan?';

function App() {
  // Whether the current page holds changes that are not saved yet; a ref so that navigation can read it right away.
  const unsaved = useRef(false);
  const reportUnsaved = useCallback((value: boolean) => { unsaved.current = value; }, []);
  const [route, navigate] = useRoute(() => !unsaved.current || window.confirm(leaveQuestion));
  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (unsaved.current) {
        event.preventDefault();
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
  const { own, makeOwn, showExample } = useMode();
  // On a new device the example mode is still on while a personal ledger already exists.
  const ledger = useLedger({ onLoaded: stored => {
    if (stored.revision > 0) {
      makeOwn();
    }
  } });
  const { state, loading, error, email, legacy } = ledger;
  const [date, setDate] = useState(today);
  const [demoDate, setDemoDate] = useState(exampleDate);
  const [updateDate, setUpdateDate] = useState(today);
  const [add, setAdd] = useState(false);
  const [message, setMessage] = useToast();
  const [settingsVersion, setSettingsVersion] = useState(0);

  function personal(next: Route = 'overzicht') {
    makeOwn();
    navigate(next);
  }

  function begin() {
    if (!own) {
      personal('bezittingen');
    }
    setAdd(true);
  }

  function update(date = today()) {
    if (!own) {
      personal('bijwerken');
    }
    setUpdateDate(date);
    navigate('bijwerken');
  }

  async function save(data: Ledger, notice: string) {
    await ledger.save(data);
    setMessage(notice);
  }

  function intercept(item: Route) {
    if (item === 'bijwerken') {
      update();
      return true;
    }
    if (item === 'instellingen' && !own) {
      personal(item);
      return true;
    }
    return false;
  }

  return <div className="shell">
    <a className="skip-link" href="#inhoud" onClick={event => { event.preventDefault(); document.getElementById('inhoud')?.focus(); }}>Naar inhoud</a>
    <Sidebar route={route} email={email} intercept={intercept} />

    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb"><span>Mijn vermogen</span><span className="crumb-divider">/</span><b>{routeTitle(route)}</b></div>
        <Brand size={20} className="brand mobile-brand" />
        <span className={error ? 'status-pill offline' : 'status-pill'}><i />{error ? 'Niet verbonden' : 'Online opgeslagen'}</span>
      </header>
      <UnsavedReport.Provider value={reportUnsaved}><main id="inhoud" tabIndex={-1}>
        {!own && !loading && <div className="example-banner"><div><FlaskConical size={18} /><span><b>Voorbeeldgegevens</b><small>Bekijk hoe je overzicht eruit kan zien.</small></span></div>
          <button className="text-button" onClick={() => personal()}>Start je administratie <ArrowRight size={16} /></button>
        </div>}
        {own && !loading && !state.data.assets.length && route === 'overzicht' && <button className="text-button example-switch" onClick={showExample}>
          <FlaskConical size={17} /> Bekijk voorbeeldgegevens</button>}
        {loading ? <p role="status" className="loading">Administratie openen…</p>
          : error ? <div className="load-error"><p role="alert" className="error">{error}</p>
            {ledger.expired ? <button className="button primary" onClick={() => location.reload()}>Opnieuw inloggen</button>
              : <button className="button primary" onClick={ledger.retry}><RotateCw size={17} /> Opnieuw proberen</button>}
          </div>
          : route === 'overzicht' ? <Overview data={own ? state.data : example} date={own ? date : demoDate}
            setDate={own ? setDate : setDemoDate} max={own ? today() : exampleDate}
            start={begin} update={() => update()} settings={() => personal('instellingen')} assets={() => navigate('bezittingen')} />
          : route === 'bezittingen' ? <Assets data={own ? state.data : example} add={begin}
            edit={update} save={save} preview={!own} />
          : route === 'bijwerken' ? <Update data={state.data} date={updateDate} setDate={setUpdateDate}
            save={save} add={begin} complete={() => { setDate(updateDate); navigate('overzicht'); }} />
          : <Settings key={settingsVersion} data={state.data}
            save={preferences => save({ ...state.data, preferences }, 'Voorkeuren opgeslagen.')}
            restore={async next => { await save(next, 'Back-up hersteld.'); setDate(today()); setSettingsVersion(version => version + 1); }}
            email={email} />}
      </main></UnsavedReport.Provider>
    </div>
    {add && <AddDialog data={state.data} onClose={() => setAdd(false)} save={save} />}
    {legacy && <MigrationDialog local={legacy} close={ledger.closeMigration} skip={ledger.skipMigration}
      migrate={async () => {
        await ledger.migrate();
        makeOwn();
        setMessage('Lokale administratie overgezet.');
      }} />}
    {message && <div className="toast" role="status">{message}</div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
