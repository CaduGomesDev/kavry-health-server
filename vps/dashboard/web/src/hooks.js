import { useEffect, useState, useSyncExternalStore, useRef } from 'react';
import { agoraServidor, onMudancaEstado } from './store.js';
import { PERIODOS } from './format.js';

// ---------- rota por hash: #/servers/abc ----------
const lerRota = () => (location.hash.replace(/^#/, '') || '/').split('?')[0];
export function useRoute() {
  return useSyncExternalStore((f) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, lerRota);
}
export const ir = (r) => { location.hash = r; };

// Re-render periodico para tempos relativos ("visto ha 40s").
export function useTick(ms = 5000) {
  const [, set] = useState(0);
  useEffect(() => { const i = setInterval(() => !document.hidden && set((n) => n + 1), ms); return () => clearInterval(i); }, [ms]);
}

function useIntervalo(fn, ms, deps) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => {
    ref.current();
    const i = setInterval(() => !document.hidden && ref.current(), ms);
    const vis = () => !document.hidden && ref.current();
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', vis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

// Series de /api/agents/:id/metrics para varios agentes (no maximo `max`).
export function useSeries(ids, periodo, { max = 12, ms = 30000 } = {}) {
  const [series, set] = useState({});
  const chave = ids.slice(0, max).join(',');
  useIntervalo(async () => {
    const { ms: janela, passo } = PERIODOS[periodo] || PERIODOS['1h'];
    const ate = agoraServidor(), de = ate - janela;
    const out = {};
    await Promise.all(chave.split(',').filter(Boolean).map(async (id) => {
      try {
        const r = await fetch(`/api/agents/${encodeURIComponent(id)}/metrics?de=${de}&ate=${ate}&passo=${passo}`, { cache: 'no-store' });
        if (r.ok) out[id] = (await r.json()).pontos || [];
      } catch { /* mantem vazio */ }
    }));
    set((ant) => { const n = {}; for (const id of chave.split(',')) n[id] = out[id] || ant[id] || []; return n; });
  }, ms, [chave, periodo]);
  return series;
}

export function useStatus(id) {
  const [st, set] = useState(null);
  const [erro, setErro] = useState(false);
  useIntervalo(async () => {
    try {
      const r = await fetch(`/api/agents/${encodeURIComponent(id)}/status`, { cache: 'no-store' });
      if (r.status === 404) return setErro(true);
      if (r.ok) { set(await r.json()); setErro(false); }
    } catch { /* tenta no proximo ciclo */ }
  }, 15000, [id]);
  return [st, erro];
}

// /api/incidentes?horas=N; recarrega no ciclo e quando algum servidor muda de estado.
export function useIncidentes(horas, ms = 8000) {
  const [d, set] = useState({ incidentes: [], desde: 0, carregado: false });
  const carregar = useRef();
  carregar.current = async () => {
    try {
      const r = await fetch(`/api/incidentes?horas=${horas}`, { cache: 'no-store' });
      if (r.ok) { const j = await r.json(); set({ incidentes: j.incidentes || [], desde: j.desde, carregado: true }); }
    } catch { /* mantem */ }
  };
  useIntervalo(() => carregar.current(), ms, [horas]);
  useEffect(() => {
    let tm = null;
    const off = onMudancaEstado(() => { if (!tm) tm = setTimeout(() => { tm = null; carregar.current(); }, 1500); });
    return () => { off(); clearTimeout(tm); };
  }, []);
  return d;
}
