import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import Home from './pages/Home';
import Belt from './pages/Belt';

const Studio = lazy(() => import('./pages/Studio'));
const Cam = lazy(() => import('./pages/Cam'));

export type Route = 'home' | 'kayis' | 'studyo' | 'cam';

const ROUTES: Route[] = ['home', 'kayis', 'studyo', 'cam'];

function readRoute(): Route {
  const r = window.location.hash.replace(/^#\/?/, '') as Route;
  return ROUTES.includes(r) ? r : 'home';
}

export const go = (r: Route) => {
  window.location.hash = r === 'home' ? '/' : `/${r}`;
};

const NAV: { route: Route; label: string; icon: ReactNode }[] = [
  {
    route: 'kayis',
    label: 'Kayış',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="7" cy="12" r="4" />
        <circle cx="17.5" cy="12" r="2.5" />
        <path d="M7 7.6 17.5 9.2M7 16.4l10.5-1.6" />
      </svg>
    ),
  },
  {
    route: 'studyo',
    label: 'Stüdyo',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
        <path d="M4 7.5 12 12l8-4.5M12 12v9" />
      </svg>
    ),
  },
  {
    route: 'cam',
    label: 'CAM',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 3h6v6l-1.5 2h-3L9 9z" />
        <path d="M12 11v5m-1 0h2l-1 2.5z" />
        <path d="M3 21h18" />
      </svg>
    ),
  },
];

export default function App() {
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    const on = () => {
      setRoute(readRoute());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  return (
    <div className="app">
      <nav className="rail" aria-label="Araçlar">
        <a href="#/" className="rail-mark" aria-label="BALTools ana sayfa">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="11" className="mark-ring" />
            <path d="M16 11.5l3.9 2.25v4.5L16 20.5l-3.9-2.25v-4.5z" className="mark-hex" />
          </svg>
        </a>
        <ul>
          {NAV.map((n) => (
            <li key={n.route}>
              <a href={`#/${n.route}`} aria-current={route === n.route ? 'page' : undefined}>
                {n.icon}
                <span>{n.label}</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="rail-credit">
          Powered by
          <br />
          <strong>BALTA10213</strong>
        </p>
      </nav>

      <main className="main">
        {route === 'home' && <Home />}
        {route === 'kayis' && <Belt />}
        {route === 'studyo' && (
          <Suspense fallback={<div className="page loading">Stüdyo yükleniyor…</div>}>
            <Studio />
          </Suspense>
        )}
        {route === 'cam' && (
          <Suspense fallback={<div className="page loading">CAM yükleniyor…</div>}>
            <Cam />
          </Suspense>
        )}
        {route !== 'studyo' && route !== 'cam' && (
          <footer className="footer">
            <span>BALTools</span>
            <span>
              Powered by <strong>BALTA10213</strong>
            </span>
          </footer>
        )}
      </main>
    </div>
  );
}
