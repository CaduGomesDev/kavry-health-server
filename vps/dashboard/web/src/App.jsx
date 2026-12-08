import { useState, useEffect, lazy, Suspense } from 'react';
import { Topbar } from './components/layout.jsx';
import { useRoute } from './hooks.js';
import { usePrefs } from './prefs.js';
import Servers from './pages/Servers.jsx';

const ServerDetail = lazy(() => import('./pages/ServerDetail.jsx'));
const Incidents = lazy(() => import('./pages/Incidents.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const AddSystem = lazy(() => import('./pages/AddSystem.jsx'));

export default function App() {
  const rota = useRoute();
  const { lang } = usePrefs();
  const [f, setF] = useState({ status: 'all', tipo: 'all', amb: 'all' });
  const [busca, setBusca] = useState('');
  useEffect(() => { document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en'; }, [lang]);
  useEffect(() => { window.scrollTo(0, 0); }, [rota]);

  let pagina;
  const m = rota.match(/^\/servers\/(.+)$/);
  if (m) pagina = <ServerDetail key={m[1]} id={decodeURIComponent(m[1])} />;
  else if (rota === '/' || rota.startsWith('/servers')) pagina = <Servers f={{ ...f, busca }} setF={({ busca: _b, ...r }) => setF(r)} />;
  else if (rota.startsWith('/incidents')) pagina = <Incidents />;
  else if (rota.startsWith('/settings')) pagina = <Settings />;
  else if (rota.startsWith('/add')) pagina = <AddSystem />;
  else pagina = <Servers f={{ ...f, busca }} setF={({ busca: _b, ...r }) => setF(r)} />;

  return (
    <div className="app">
      <Topbar busca={busca} setBusca={setBusca} rota={rota} />
        <main className="content"><Suspense fallback={null}>{pagina}</Suspense></main>
    </div>
  );
}
