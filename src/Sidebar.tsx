import { ChartNoAxesCombined, Cloud, CloudAlert, LayoutDashboard, PencilLine, Settings2, Wallet, type LucideIcon } from 'lucide-react';
import { routes, type Route } from './routes.ts';
import { isSaveProblem, saveStatusLabels, type SaveStatus } from './saveStatus.ts';

const icons: Record<Route, LucideIcon> = {
  overzicht: LayoutDashboard,
  bijwerken: PencilLine,
  bezittingen: Wallet,
  instellingen: Settings2,
};

export function Brand({ size, className = 'brand' }: { size: number; className?: string }) {
  return <a className={className} href="#overzicht" aria-label="Vermogenteller, overzicht"><span className="brand-mark"><ChartNoAxesCombined size={size} strokeWidth={2.3} /></span><b>vermogenteller<span>.</span></b></a>;
}

/** The main navigation. intercept returns true when it handled a click itself instead of following the link. */
export function Sidebar({ route, email, status, intercept }: {
  route: Route; email: string; status: SaveStatus; intercept(route: Route): boolean;
}) {
  const StatusIcon = isSaveProblem(status) ? CloudAlert : Cloud;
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
    <div className={isSaveProblem(status) ? 'side-status problem' : 'side-status'}>
      <span className="side-lock"><StatusIcon size={16} strokeWidth={1.8} /></span>
      <div><b>{saveStatusLabels[status]}</b><span>{email || 'Niet ingelogd'}</span></div>
    </div>
  </aside>;
}
