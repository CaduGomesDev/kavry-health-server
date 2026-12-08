import { useState } from 'react';
import { Siren, CircleCheck, Timer, AlertTriangle, Search } from 'lucide-react';
import { useFleet } from '../store.js';
import { useIncidentes, useTick } from '../hooks.js';
import { useT } from '../i18n.js';
import { usePrefs } from '../prefs.js';
import { PageHeader, Panel, Stat, Empty, Badge, Segmented, Select, StatusDot, Skeleton } from '../components/ui.jsx';
import { tempo, dataLonga, tipoMaquina } from '../format.js';

const HORAS = { '24h': 24, '72h': 72, '7d': 168, '30d': 720 };

export default function Incidents() {
  const t = useT();
  const { lang, ambientes = {} } = usePrefs();
  const { pcs } = useFleet();
  useTick();
  const [per, setPer] = useState('72h');
  const [tipo, setTipo] = useState('all');
  const [estado, setEstado] = useState('all');
  const [maq, setMaq] = useState('all');
  const [amb, setAmb] = useState('all');
  const [q, setQ] = useState('');
  const { incidentes, carregado } = useIncidentes(HORAS[per]);
  const envs = [...new Set(Object.values(ambientes))].sort();

  const lista = incidentes.filter((i) => {
    const pc = pcs.get(i.agente_id);
    if (tipo !== 'all' && i.tipo !== tipo) return false;
    if (estado === 'open' && i.fim) return false;
    if (estado === 'resolved' && !i.fim) return false;
    if (maq !== 'all' && (!pc || tipoMaquina(pc) !== maq)) return false;
    if (amb !== 'all' && (ambientes[i.agente_id] || '') !== amb) return false;
    if (q && !(i.nome || i.agente_id || '').toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });
  const abertos = incidentes.filter((i) => !i.fim);
  const resolvidos = incidentes.filter((i) => i.fim);
  const mttr = resolvidos.length ? resolvidos.reduce((s, i) => s + (i.fim - i.inicio), 0) / resolvidos.length / 1000 : null;
  const contar = (k) => incidentes.filter((i) => i.tipo === k).length;

  return (
    <>
      <PageHeader title={t('incidents')} sub={t('incidentsSub')}>
        <Segmented size="sm" label={t('period')} value={per} onChange={setPer} options={Object.keys(HORAS).map((v) => ({ value: v, label: v }))} />
      </PageHeader>
      <div className="stats">
        <Stat label={t('openNow')} value={abertos.length} icon={Siren} tone={abertos.length ? 'crit' : 'ok'} onClick={() => setEstado('open')} active={estado === 'open'} />
        <Stat label={t('resolved')} value={resolvidos.length} icon={CircleCheck} onClick={() => setEstado('resolved')} active={estado === 'resolved'} />
        <Stat label={t('mttr')} value={mttr != null ? tempo(mttr) : '—'} icon={Timer} />
        <Stat label={t('inc_offline')} value={contar('offline')} icon={AlertTriangle} onClick={() => setTipo('offline')} active={tipo === 'offline'} />
      </div>
      <div className="filterbar">
        <label className="search search-sm"><Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('server') + '…'} aria-label={t('server')} /></label>
        <Segmented label={t('state')} value={estado} onChange={setEstado} options={[
          { value: 'all', label: t('all') }, { value: 'open', label: t('openNow'), count: abertos.length }, { value: 'resolved', label: t('resolved') }]} />
        <Select label={t('kind')} value={tipo} onChange={setTipo} options={[{ value: 'all', label: t('kind') + ': ' + t('all') },
          ...['offline', 'cpu', 'ram', 'disco'].map((k) => ({ value: k, label: `${t('inc_' + k)} (${contar(k)})` }))]} />
        <Select label={t('type')} value={maq} onChange={setMaq} options={[{ value: 'all', label: t('type') + ': ' + t('all') }, { value: 'srv', label: t('srv') }, { value: 'ws', label: t('ws') }]} />
        {!!envs.length && <Select label={t('env')} value={amb} onChange={setAmb} options={[{ value: 'all', label: t('env') + ': ' + t('all') }, ...envs.map((e) => ({ value: e, label: e }))]} />}
      </div>
      <Panel pad={false}>
        {lista.length ? (
          <div className="table-wrap flat">
            <table className="table">
              <thead><tr><th>{t('state')}</th><th>{t('server')}</th><th>{t('kind')}</th><th>{t('started')}</th><th>{t('duration')}</th><th>{t('peak')}</th></tr></thead>
              <tbody>{lista.map((i) => {
                const pc = pcs.get(i.agente_id);
                return (
                  <tr key={i.id} tabIndex={0} onClick={() => (location.hash = '/servers/' + encodeURIComponent(i.agente_id))}>
                    <td>{i.fim ? <Badge tone="ok">{t('resolved')}</Badge> : <Badge tone="crit">{t('ongoing')}</Badge>}</td>
                    <td><div className="td-name">{pc && <StatusDot online={pc.online} />}<b>{i.nome || i.agente_id}</b></div></td>
                    <td><Badge tone={i.tipo === 'offline' ? 'crit' : 'warn'} icon={AlertTriangle}>{t('inc_' + i.tipo)}</Badge></td>
                    <td className="mono">{dataLonga(i.inicio, lang)}</td>
                    <td className="mono">{tempo(((i.fim || Date.now()) - i.inicio) / 1000)}</td>
                    <td className="mono">{i.pico != null && i.tipo !== 'offline' ? Math.round(i.pico) + '%' : '—'}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        ) : carregado ? <Empty icon={CircleCheck}>{t('noIncidents')}</Empty> : <Skeleton variant="rows" n={4} />}
      </Panel>
    </>
  );
}
