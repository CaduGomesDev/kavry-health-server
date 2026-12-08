import { Server, SlidersHorizontal, LayoutGrid, Rows3 } from 'lucide-react';
import { useState } from 'react';
import { useFleet } from '../store.js';
import { useT } from '../i18n.js';
import { usePrefs, setPrefs } from '../prefs.js';
import { useTick } from '../hooks.js';
import { Empty, Segmented, Select, Skeleton } from '../components/ui.jsx';
import { ServerCard, ServerTable } from '../components/servers.jsx';
import { filtrar } from '../filters.jsx';

export default function Servers({ f, setF }) {
  const t = useT();
  const { vista: view, ambientes = {} } = usePrefs();
  const { pcs, atualizado } = useFleet();
  const [filtro, setFiltro] = useState('');
  const [opcoes, setOpcoes] = useState(false);
  useTick();
  const todos = [...pcs.values()].sort((a, b) => a.nome.localeCompare(b.nome));
  const lista = filtrar(todos, { ...f, busca: f.busca || filtro }, ambientes);
  const envs = [...new Set(Object.values(ambientes))].sort();
  const on = todos.filter((p) => p.online).length;
  return (
    <section className="box">
      <div className="box-head">
        <div>
          <h1>{t('allSystems')}</h1>
          <p>{t('allSystemsSub')}</p>
        </div>
        <div className="box-actions">
          <input className="input filter-in" value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder={t('filter')} aria-label={t('filter')} />
          <button type="button" className={'btn btn-outline' + (opcoes ? ' on' : '')} onClick={() => setOpcoes(!opcoes)} aria-expanded={opcoes}>
            <SlidersHorizontal size={15} /><span>{t('view')}</span>
          </button>
        </div>
      </div>
      {opcoes && (
        <div className="filterbar box-filters">
          <Segmented label="View" value={view} onChange={(v) => setPrefs({ vista: v })} options={[
            { value: 'grid', icon: LayoutGrid, label: t('grid') }, { value: 'table', icon: Rows3, label: t('table') }]} />
          <Segmented label={t('status')} value={f.status} onChange={(v) => setF({ ...f, status: v })} options={[
            { value: 'all', label: t('all'), count: todos.length }, { value: 'online', label: t('online'), count: on },
            { value: 'offline', label: t('offline'), count: todos.length - on }]} />
          <Select icon={Server} label={t('type')} value={f.tipo} onChange={(v) => setF({ ...f, tipo: v })}
            options={[{ value: 'all', label: t('type') + ': ' + t('all') }, { value: 'srv', label: t('srv') }, { value: 'ws', label: t('ws') }]} />
          <Select label={t('env')} value={f.amb} onChange={(v) => setF({ ...f, amb: v })}
            options={[{ value: 'all', label: t('env') + ': ' + t('all') }, ...envs.map((e) => ({ value: e, label: e })), { value: '__none', label: t('envNone') }]} />
        </div>
      )}
      {!atualizado && !todos.length ? <Skeleton variant={view === 'table' ? 'rows' : 'cards'} n={4} />
        : !lista.length ? <Empty icon={Server}>{todos.length ? t('noMatch') : t('noSystems')}</Empty>
        : view === 'table' ? <ServerTable pcs={lista} />
        : <div className="card-grid">{lista.map((pc) => <ServerCard key={pc.id} pc={pc} />)}</div>}
    </section>
  );
}
