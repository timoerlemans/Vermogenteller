import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, ChartNoAxesCombined, Cloud, FlaskConical, LayoutDashboard, PencilLine, Settings2, Wallet } from 'lucide-react';
import { Overview } from './Overview.tsx';
import { AddDialog, Assets, Update } from './Entries.tsx';
import { Settings } from './Settings.tsx';
import { example, exampleDate } from './example.ts';
import { blank, today, type Ledger } from './ledger.ts';
import { loadLegacy, migrationMarker, shouldOfferMigration } from './legacy.ts';
import { MigrationDialog } from './Migration.tsx';
import { load, removeOfflineCache, store } from './storage.ts';
import { errorText } from './ui.tsx';
import './styles.css';

const links = [
  { route: 'overzicht', title: 'Overzicht', icon: LayoutDashboard },
  { route: 'bijwerken', title: 'Bijwerken', icon: PencilLine },
  { route: 'bezittingen', title: 'Bezittingen', icon: Wallet },
  { route: 'instellingen', title: 'Instellingen', icon: Settings2 },
] as const;
type Route = typeof links[number]['route'];
function routeFromHash(): Route {
  return links.find(link => '#' + link.route === location.hash)?.route ?? 'overzicht';
}

function App() {
  const [route, setRoute] = useState(routeFromHash);
  const [state, setState] = useState({ revision: 0, data: blank() });
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState('');
  const [own, setOwn] = useState(() => localStorage.getItem('vermogenteller-mode') === 'own');
  const [date, setDate] = useState(today);
  const [demoDate, setDemoDate] = useState(exampleDate);
  const [updateDate, setUpdateDate] = useState(today);
  const [add, setAdd] = useState(false);
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [legacy, setLegacy] = useState<Ledger | null>(null);
  const [settingsVersion, setSettingsVersion] = useState(0);

  useEffect(() => {
    load().then(({ email, ...stored }) => {
      setState(stored);
      setEmail(email);
      // On a new device the example mode is still on while a personal ledger already exists.
      if (stored.revision > 0) {
        localStorage.setItem('vermogenteller-mode', 'own');
        setOwn(true);
      }
      loadLegacy().then(local => {
        if (local && shouldOfferMigration(stored.revision, local, localStorage.getItem(migrationMarker) ?? sessionStorage.getItem(migrationMarker))) { setLegacy(local.data); }
      }).catch(() => {});
    }).catch(error => setStorageError(errorText(error))).finally(() => setLoading(false));
    function onHash() { setRoute(routeFromHash()); window.scrollTo(0, 0); }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => { removeOfflineCache().catch(() => {}); }, []);

  useEffect(() => {
    if (!message) { return; }
    const timer = window.setTimeout(() => setMessage(''), 3500);
    return () => window.clearTimeout(timer);
  }, [message]);

  function navigate(next: Route) {
    location.hash = next;
    setRoute(next);
    window.scrollTo(0, 0);
  }

  function personal(next: Route = 'overzicht') {
    localStorage.setItem('vermogenteller-mode', 'own');
    setOwn(true);
    navigate(next);
  }

  function begin() {
    if (!own) { personal('bezittingen'); }
    setAdd(true);
  }

  function update(date = today()) {
    if (!own) { personal('bijwerken'); }
    setUpdateDate(date);
    navigate('bijwerken');
  }

  async function save(data: Ledger, notice: string) {
    const saved = await store(state.revision, data);
    setState(saved);
    setMessage(notice);
  }

  return <div className="shell">
    <a className="skip-link" href="#inhoud" onClick={event => { event.preventDefault(); document.getElementById('inhoud')?.focus(); }}>Naar inhoud</a>
    <aside className="sidebar">
      <a className="brand" href="#overzicht" aria-label="Vermogenteller, overzicht"><span className="brand-mark"><ChartNoAxesCombined size={23} strokeWidth={2.3} /></span><b>vermogenteller<span>.</span></b></a>
      <nav aria-label="Hoofdnavigatie">{links.map(({ route: item, title, icon: Icon }) =>
        <a key={item} className={route === item ? 'nav-link active' : 'nav-link'} href={'#' + item}
          aria-current={route === item ? 'page' : undefined}
          onClick={event => {
            if (item === 'bijwerken') {
              event.preventDefault();
              update();
            } else if (item === 'instellingen' && !own) {
              event.preventDefault();
              personal(item);
            }
          }}><Icon size={20} strokeWidth={1.8} /><span>{title}</span></a>)}</nav>
      <div className="side-status"><span className="side-lock"><Cloud size={16} strokeWidth={1.8} /></span>
        <div><b>Online opgeslagen</b><span>{email || 'Niet verbonden'}</span></div>
      </div>
    </aside>

    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb"><span>Mijn vermogen</span><span className="crumb-divider">/</span><b>{links.find(link => link.route === route)?.title}</b></div>
        <a className="brand mobile-brand" href="#overzicht" aria-label="Vermogenteller, overzicht"><span className="brand-mark"><ChartNoAxesCombined size={20} strokeWidth={2.3} /></span><b>vermogenteller<span>.</span></b></a>
        <span className={storageError ? 'status-pill offline' : 'status-pill'}><i />{storageError ? 'Niet verbonden' : 'Online opgeslagen'}</span>
      </header>
      <main id="inhoud" tabIndex={-1}>
        {!own && !loading && <div className="example-banner"><div><FlaskConical size={18} /><span><b>Voorbeeldgegevens</b><small>Bekijk hoe je overzicht eruit kan zien.</small></span></div>
          <button className="text-button" onClick={() => personal()}>Start je administratie <ArrowRight size={16} /></button>
        </div>}
        {own && !loading && !state.data.assets.length && route === 'overzicht' && <button className="text-button example-switch" onClick={() => {
          localStorage.removeItem('vermogenteller-mode');
          setOwn(false);
        }}><FlaskConical size={17} /> Bekijk voorbeeldgegevens</button>}
        {loading ? <p role="status" className="loading">Administratie openen…</p>
          : storageError ? <p role="alert" className="error">{storageError}</p>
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
      </main>
    </div>
    {add && <AddDialog data={state.data} onClose={() => setAdd(false)} save={save} />}
    {legacy && <MigrationDialog local={legacy} close={() => setLegacy(null)}
      skip={() => { sessionStorage.setItem(migrationMarker, today()); setLegacy(null); }}
      migrate={async () => {
        setState(await store(state.revision, legacy));
        localStorage.setItem(migrationMarker, today());
        localStorage.setItem('vermogenteller-mode', 'own');
        setOwn(true);
        setLegacy(null);
        setMessage('Lokale administratie overgezet.');
      }} />}
    {message && <div className="toast" role="status">{message}</div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
