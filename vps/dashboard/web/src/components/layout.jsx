import { Search, Sun, Moon, Terminal, Languages, Settings, Siren, Plus } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { usePrefs, setPrefs, temaEfetivo } from '../prefs.js';
import { useFleet } from '../store.js';
import { useT } from '../i18n.js';
import { cx } from './ui.jsx';

const TEMAS = ['dark', 'light', 'terminal'];
const ICO_TEMA = { dark: Moon, light: Sun, terminal: Terminal };

export function Topbar({ busca, setBusca, rota }) {
  const t = useT();
  const prefs = usePrefs();
  const { pcs, modo } = useFleet();
  const alertas = [...pcs.values()].reduce((n, p) => n + (p.incidentes || []).length, 0);
  const ref = useRef();
  useEffect(() => {
    const f = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus(); ref.current?.select(); } };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, []);
  const tema = temaEfetivo(prefs.tema);
  const Ico = ICO_TEMA[tema] || Moon;
  const proxTema = TEMAS[(TEMAS.indexOf(tema) + 1) % TEMAS.length];
  const ROT = { live: 'live', polling: 'polling', down: 'disconnected', connecting: 'connecting' };
  return (
    <header className="topbar">
      <a href="#/" className="brand" aria-label="Kavry Monitor">
        <span className="brand-icon"><svg viewBox="0 0 307 320" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M0 0h122L0 122zM162 0h145L162 145H17zM17 172h145l145 148H162zM0 195l122 125H0z"/></svg></span>
        <span className="brand-txt"><b>Kavry</b> Monitor</span>
      </a>
      <label className="search">
        <Search size={15} />
        <input ref={ref} value={busca} onChange={(e) => { setBusca(e.target.value); if (rota !== '/') location.hash = '/'; }}
          placeholder={t('search')} aria-label={t('search')} />
        <kbd>Ctrl K</kbd>
      </label>
      <div className="topbar-r">
        <span className={cx('conn', 'conn-' + modo)} title={t(ROT[modo])}><i /></span>
        <button type="button" className="icon-btn" onClick={() => setPrefs({ lang: prefs.lang === 'pt' ? 'en' : 'pt' })} title={t('language') + ': ' + prefs.lang.toUpperCase()}>
          <Languages size={18} />
        </button>
        <button type="button" className="icon-btn" onClick={() => setPrefs({ tema: proxTema })} title={t('theme') + ': ' + t(tema)} aria-label={t('theme')}>
          <Ico size={18} />
        </button>
        <a href="#/incidents" className={cx('icon-btn', rota.startsWith('/incidents') && 'on')} title={t('incidents')} aria-label={t('incidents')}>
          <Siren size={18} />{alertas > 0 && <em className="nav-count">{alertas}</em>}
        </a>
        <a href="#/settings" className={cx('icon-btn', 'ico-gear', rota.startsWith('/settings') && 'on')} title={t('settings')} aria-label={t('settings')}>
          <Settings size={18} />
        </a>
        <a href="#/add" className="btn btn-outline"><Plus size={16} /><span>{t('addSystem')}</span></a>
      </div>
    </header>
  );
}
