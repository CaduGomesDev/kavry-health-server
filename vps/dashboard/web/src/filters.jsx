import { Layers, LayoutGrid, Rows3, Server } from 'lucide-react';
import { Segmented, Select } from './components/ui.jsx';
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

export function FilterBar({ f, setF, pcs, showView }) {
  const t = useT();
  const { view, ambientes = {} } = usePrefs();
  const envs = [...new Set(Object.values(ambientes))].sort();
  const on = pcs.filter((p) => p.online).length;
  return (
    <div className="filterbar">
      <Segmented label={t('status')} value={f.status} onChange={(v) => setF({ ...f, status: v })} options={[
        { value: 'all', label: t('all'), count: pcs.length },
        { value: 'online', label: t('online'), count: on },
        { value: 'offline', label: t('offline'), count: pcs.length - on },
      ]} />
      <Select icon={Server} label={t('type')} value={f.tipo} onChange={(v) => setF({ ...f, tipo: v })}
        options={[{ value: 'all', label: t('type') + ': ' + t('all') }, { value: 'srv', label: t('srv') }, { value: 'ws', label: t('ws') }]} />
      <Select icon={Layers} label={t('env')} value={f.amb} onChange={(v) => setF({ ...f, amb: v })}
        options={[{ value: 'all', label: t('env') + ': ' + t('all') }, ...envs.map((e) => ({ value: e, label: e })), { value: '__none', label: t('envNone') }]} />
      <span className="grow" />
      {showView && (
        <Segmented label="View" value={view} onChange={(v) => setPrefs({ view: v })} options={[
          { value: 'grid', icon: LayoutGrid, title: t('grid') }, { value: 'table', icon: Rows3, title: t('table') },
        ]} />
      )}
    </div>
  );
}

