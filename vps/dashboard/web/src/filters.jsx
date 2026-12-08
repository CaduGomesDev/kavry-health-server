import { Segmented } from './components/ui.jsx';
import { useT } from './i18n.js';
import { usePrefs, setPrefs } from './prefs.js';
import { tipoMaquina } from './format.js';

export function filtrar(pcs, { busca, status, tipo, amb }, ambientes) {
  const q = (busca || '').trim().toLowerCase();
  return pcs.filter((pc) => {
    if (status === 'online' && !pc.online) return false;
    if (status === 'offline' && pc.online) return false;
    if (tipo !== 'all' && tipoMaquina(pc) !== tipo) return false;
    if (amb !== 'all' && (ambientes[pc.id] || '') !== (amb === '__none' ? '' : amb)) return false;
    if (!q) return true;
    return [pc.nome, pc.host, pc.ip, pc.so, ambientes[pc.id]].some((v) => (v || '').toLowerCase().includes(q));
  });
}

export function PeriodSelect() {
  const t = useT();
  const { periodo } = usePrefs();
  return <Segmented size="sm" label={t('period')} value={periodo} onChange={(v) => setPrefs({ periodo: v })}
    options={['1h', '6h', '24h', '7d'].map((v) => ({ value: v, label: v }))} />;
}

