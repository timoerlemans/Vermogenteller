import { ChartNoAxesCombined, Cloud, CloudAlert, LayoutDashboard, LogOut, PencilLine, Settings2, Wallet, type LucideIcon } from 'lucide-react';
import { logoutUrl } from './logout.ts';
import { routes, type Route } from './routes.ts';
import { saveStatusLabels, saveStatusTone } from './saveStatus.ts';
import type { SaveStatus } from './types/session.ts';

const icons: Record<Route, LucideIcon> = {
  overzicht: LayoutDashboard,
  bijwerken: PencilLine,
  bezittingen: Wallet,
  instellingen: Settings2,
};

export function Brand({ size, className = 'brand' }: { size: number; className?: string }) {
  return <a className={className} href="#overzicht" aria-label="Vermogenteller, overzicht"><span className="brand-mark"><ChartNoAxesCombined size={size} strokeWidth={2.3} /></span><b>vermogenteller<span>.</span></b></a>;
}

/**
 * The main navigation. intercept returns true when it handled a click itself instead of following the link.
 * showLogout shows the link that ends the login session.
 */
export function Sidebar({ route, email, status, intercept, showLogout }: {
  route: Route; email: string; status: SaveStatus; intercept(route: Route): boolean; showLogout: boolean;
}) {
  const tone = saveStatusTone[status];
  const StatusIcon = tone === 'problem' ? CloudAlert : Cloud;
  return <aside className="sidebar">
    <Brand size={23} />
    <nav aria-label="Hoofdnavigatie">{routes.map(({ route: item, title }) => {
      const Icon = icons[item];
      return <a key={item} className={route === item ? 'nav-link active' : 'nav-link'} href={'#' + item}
        aria-current={route === item ? 'page' : undefined}
        onClick={event => {
          if (intercept(item)) {
            event.preventDefault();
          }
        }}><Icon size={20} strokeWidth={1.8} /><span>{title}</span></a>;
    })}</nav>
    <div className={'side-status ' + tone}>
      <span className="side-lock"><StatusIcon size={16} strokeWidth={1.8} /></span>
      <div><b>{saveStatusLabels[status]}</b><span>{email || 'Niet ingelogd'}</span></div>
    </div>
    {showLogout && <a className="side-logout" href={logoutUrl}><LogOut size={16} strokeWidth={1.8} aria-hidden="true" /> Uitloggen</a>}
  </aside>;
}
