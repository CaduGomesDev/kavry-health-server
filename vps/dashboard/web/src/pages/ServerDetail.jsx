import { useRef, useState } from 'react';
import { ArrowLeft, Cpu, MemoryStick, HardDrive, Network, Clock, Server, AlertTriangle, Container, Cog, Gauge, Layers, Trash2 } from 'lucide-react';
import { useFleet, agoraServidor, ambienteDe, definirAmbiente, removerLocal } from '../store.js';
import { useT } from '../i18n.js';
import { usePrefs } from '../prefs.js';
import { ir, useSeries, useStatus, useTick } from '../hooks.js';
import { PageHeader, Panel, Stat, Empty, StatusDot, Badge, CopyButton, Meter, Segmented, Skeleton, cx } from '../components/ui.jsx';
import { MetricArea } from '../components/charts.jsx';
import { IncidentBadges } from '../components/servers.jsx';
import { PeriodSelect } from '../filters.jsx';
import { PERIODOS, nivel, pct, taxa, tempo, tamanho, dataLonga, ehWorkstation } from '../format.js';

function Rows({ rows }) {
  return <dl className="kv">{rows.filter(Boolean).map(([k, v, warn]) => <div key={k} className={cx(warn && 'is-warn')}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

const OPC_AMOSTRAS = [1, 3, 5, 10];
const OPC_OFFLINE = [20, 40, 60, 120, 300];
const fmtSeg = (v) => (v >= 60 ? v / 60 + 'min' : v + 's');
const comAtual = (l, v) => (v != null && !l.includes(Number(v)) ? [...l, Number(v)].sort((a, b) => a - b) : l);

function Limites({ id, limites }) {
  const t = useT();
  const [v, setV] = useState(limites);
  const [msg, setMsg] = useState('');
  const set = (k, x) => { setV({ ...v, [k]: Number(x) }); setMsg(''); };
  async function salvar(e) {
    e.preventDefault(); setMsg('');
    try {
      const body = Object.fromEntries(['cpu', 'ram', 'disco', 'amostras', 'offline_seg'].map((k) => [k, Number(v[k])]));
      const r = await fetch('/api/admin/agentes/' + encodeURIComponent(id) + '/limites', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (r.ok) { setV(d.limites); setMsg(t('saved')); }
      else setMsg(d.erro === 'admin_desativado' ? t('adminNeeded') : d.mensagem || t('genFail'));
    } catch { setMsg(t('unreachable')); }
  }
  return (
    <form className="limits" onSubmit={salvar}>
      {[['cpu', 'CPU'], ['ram', t('memory')], ['disco', t('disk')]].map(([k, l]) => (
        <label key={k} className="lim-slider">
          <span className="lim-top"><span>{l}</span><b className={'mono lv-txt-' + nivel(v[k])}>{v[k]}%</b></span>
          <input type="range" min="1" max="100" step="1" value={v[k] ?? 90} onChange={(e) => set(k, e.target.value)}
            style={{ '--p': (v[k] ?? 90) + '%' }} aria-label={l} />
        </label>
      ))}
      <div className="lim-opt"><span>{t('samples')}</span>
        <Segmented size="sm" label={t('samples')} value={Number(v.amostras)} onChange={(x) => set('amostras', x)}
          options={comAtual(OPC_AMOSTRAS, v.amostras).map((n) => ({ value: n, label: String(n) }))} />
      </div>
      <div className="lim-opt"><span>{t('offlineAfter')}</span>
        <Segmented size="sm" label={t('offlineAfter')} value={Number(v.offline_seg)} onChange={(x) => set('offline_seg', x)}
          options={comAtual(OPC_OFFLINE, v.offline_seg).map((n) => ({ value: n, label: fmtSeg(n) }))} />
      </div>
      <div className="limits-foot"><button className="btn btn-sm">{t('save')}</button><span className="dim sm">{msg}</span></div>
    </form>
  );
}

function Ambiente({ id }) {
  const t = useT();
  usePrefs();
  const [v, setV] = useState(ambienteDe(id));
  return (
    <label className="env-edit" title={t('envHint')}>
      <Layers size={14} />
      <input value={v} placeholder={t('envPlaceholder')} maxLength={24} aria-label={t('env')}
        onChange={(e) => setV(e.target.value)} onBlur={() => definirAmbiente(id, v.trim())}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </label>
  );
}

function Excluir({ id, nome }) {
  const t = useT();
  const dlg = useRef(null);
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState('');
  async function excluir() {
    setEnviando(true); setMsg('');
    try {
      const r = await fetch('/api/admin/agentes/' + encodeURIComponent(id), { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await r.json().catch(() => ({}));
      // nao_encontrado: ja foi excluido em outra aba
      if (r.ok || d.erro === 'nao_encontrado') { definirAmbiente(id, ''); removerLocal(id); ir('/servers'); return; }
      setMsg(d.erro === 'admin_desativado' ? t('adminNeeded') : d.mensagem || t('delFail'));
    } catch { setMsg(t('unreachable')); }
    setEnviando(false);
  }
  return (
    <>
      <button type="button" className="btn btn-sm btn-danger" onClick={() => { setMsg(''); dlg.current.showModal(); }}><Trash2 size={14} />{t('del')}</button>
      <dialog ref={dlg} className="confirm" aria-labelledby="del-titulo">
        <h3 id="del-titulo">{t('delTitle')} {nome}?</h3>
        <p>{t('delHint')}</p>
        <p className="dim">{t('delAgent')}</p>
        {msg && <p className="txt-crit" role="alert">{msg}</p>}
        <div className="confirm-foot">
          <button type="button" className="btn" autoFocus disabled={enviando} onClick={() => dlg.current.close()}>{t('cancel')}</button>
          <button type="button" className="btn btn-danger" disabled={enviando} onClick={excluir}>{enviando ? t('deleting') : t('del')}</button>
        </div>
      </dialog>
    </>
  );
}

export default function ServerDetail({ id }) {
  const t = useT();
  const { lang, periodo } = usePrefs();
  const { pcs } = useFleet();
  useTick();
  const pc = pcs.get(id);
  const [st, erro] = useStatus(id);
  const series = useSeries([id], periodo, { max: 1 });
  const pontos = series[id] || [];
  const janela = PERIODOS[periodo].ms;
  const d = { ...(st || {}), ...(pc || {}) };

  if (!d.id) return <><a className="back" href="#/servers"><ArrowLeft size={14} />{t('back')}</a>{erro ? <Empty icon={Server}>{t('notFound')}</Empty> : <Skeleton variant="rows" n={5} />}</>;

  const s = Math.max(0, Math.floor((agoraServidor() - d.ultimoSinal) / 1000));
  const hw = d.hw || {};
  const lim = d.limites || {};
  return (
    <>
      <section className="box detail-box"><PageHeader title={<span className="title-dot"><StatusDot online={d.online} pulse />{d.nome}</span>}
        sub={<span className="detail-sub">
          <span>{d.host}</span>{d.ip && <span className="mono">{d.ip}<CopyButton text={d.ip} /></span>}
          <span>{d.so}</span><span>{ehWorkstation(d) ? t('ws') : t('srv')}</span>{d.versao && <span className="mono">agent v{d.versao}</span>}
        </span>}>
        <Ambiente id={id} />
        <PeriodSelect />
        <Excluir id={id} nome={d.nome} />
      </PageHeader>
      <IncidentBadges pc={d} /></section>

      <div className="stats">
        <Stat label={t('cpu')} value={pct(d.cpu)} icon={Cpu} sub={<Meter value={d.cpu} />} />
        <Stat label={t('memory')} value={pct(d.ram)} icon={MemoryStick} sub={<Meter value={d.ram} />} />
        <Stat label={t('disk')} value={pct(d.disco)} icon={HardDrive} sub={<Meter value={d.disco} />} />
        <Stat label={t('network')} value={d.rede ? taxa((d.rede.rx || 0) + (d.rede.tx || 0)) : '—'} icon={Network}
          sub={d.rede && <span className="mono">↓{taxa(d.rede.rx)} ↑{taxa(d.rede.tx)}</span>} />
        {d.online
          ? <Stat label={t('uptime')} value={tempo((d.uptime || 0) + s)} icon={Clock} sub={d.eventos24h != null && `${d.eventos24h} ${t('events24')}`} />
          : <Stat label={t('lastSeen')} value={tempo(s)} tone="crit" icon={Clock} sub={dataLonga(d.ultimoSinal, lang)} />}
      </div>

      <div className="grid-2">
        <Panel title={t('fleetCpu')} desc={t('cpuDesc')}><MetricArea pontos={pontos} janela={janela} limite={lim.cpu}
          linhas={[{ chave: 'cpu', nome: 'avg', cor: '#22c55e' }, { chave: 'cpuMax', nome: 'max', cor: '#4ade8055' }]} /></Panel>
        <Panel title={t('fleetRam')} desc={t('memDesc')}><MetricArea pontos={pontos} janela={janela} limite={lim.ram} linhas={[{ chave: 'ram', nome: t('memory'), cor: '#3b82f6' }]} /></Panel>
        <Panel title={t('disk')} desc={t('diskDesc')}><MetricArea pontos={pontos} janela={janela} limite={lim.disco} linhas={[{ chave: 'disco', nome: t('disk'), cor: '#a855f7' }]} /></Panel>
        <Panel title={t('network')} desc={t('netDesc')}><MetricArea pontos={pontos} janela={janela} pctMode={false}
          linhas={[{ chave: 'rx', nome: t('rx'), cor: '#14b8a6' }, { chave: 'tx', nome: t('tx'), cor: '#eab308' }]} /></Panel>
      </div>

      <div className="grid-3">
        <Panel title={t('hardware')}>
          <Rows rows={[
            hw.cpu_modelo && [t('cpu'), hw.cpu_modelo],
            hw.nucleos && ['Threads', hw.nucleos],
            hw.ram_total && [t('memory'), tamanho(hw.ram_total)],
            [t('os'), d.so || '—'],
            d.criadoEm && ['Added', dataLonga(d.criadoEm, lang)],
            d.relogioMs != null && Math.abs(d.relogioMs) > 60000 && [t('clockOff'), tempo(Math.abs(d.relogioMs) / 1000), true],
          ]} />
          {!!d.discos?.length && (<>
            <h4 className="sub-h"><HardDrive size={13} />{t('disks')}</h4>
            <div className="disk-list">
              {d.discos.map((x) => (
                <div key={x.ponto}><span className="mono">{x.ponto}</span><Meter value={x.usado} />
                  <span className="mono dim">{x.usado != null ? Math.round(x.usado) + '% ' + t('of') + ' ' : ''}{tamanho(x.total)}</span></div>
              ))}
            </div>
          </>)}
        </Panel>
        <Panel title={<><Container size={14} /> {t('containers')}{d.containersLista && <span className="count">{d.containersLista.length}</span>}
          {' · '}<Cog size={14} /> {t('services')}</>} pad={false}>
          <ul className="svc-list">
            {(d.containersLista || []).slice(0, 40).map((c) => (
              <li key={'c' + c.nome}><StatusDot online={c.estado === 'running'} /><span>{c.nome}</span><span className="dim mono">{c.estado}</span></li>
            ))}
            {(d.servicosLista || []).map((x) => (
              <li key={'s' + x.nome}><StatusDot online={x.ativo} /><span>{x.nome}</span><span className="dim mono">{x.ativo ? 'active' : 'inactive'}</span></li>
            ))}
            {!d.containersLista?.length && !d.servicosLista?.length && <li className="dim">{t('none')}</li>}
          </ul>
        </Panel>
        <Panel title={<><Gauge size={14} /> {t('limits')}</>}>
          {st?.limites ? <Limites key={id} id={id} limites={st.limites} /> : <Skeleton variant="rows" n={3} />}
        </Panel>
      </div>

      <Panel title={t('recentIncidents')} pad={false}>
        {d.incidentesRecentes?.length ? (
          <table className="table">
            <thead><tr><th>{t('kind')}</th><th>{t('started')}</th><th>{t('duration')}</th><th>{t('peak')}</th></tr></thead>
            <tbody>{d.incidentesRecentes.map((i) => (
              <tr key={i.id}>
                <td><Badge tone={i.fim ? 'neutral' : 'crit'} icon={AlertTriangle}>{t('inc_' + i.tipo)}</Badge></td>
                <td className="mono">{dataLonga(i.inicio, lang)}</td>
                <td className="mono">{i.fim ? tempo((i.fim - i.inicio) / 1000) : <span className="txt-crit">{t('ongoing')}</span>}</td>
                <td className="mono">{i.pico != null ? Math.round(i.pico) + '%' : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <Empty>{t('noIncidents')}</Empty>}
      </Panel>
    </>
  );
}
