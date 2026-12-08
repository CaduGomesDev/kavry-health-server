import { Cpu, MemoryStick, HardDrive, Network, Container, Cog, Globe, Clock, Wifi, AlertTriangle, ArrowUpDown, Bell, BellRing, MoreHorizontal, Server } from 'lucide-react';
import { useState } from 'react';
import { StatusDot, Meter, Badge, CopyButton, cx } from './ui.jsx';
import { pct, taxa, tempo, ehWorkstation, nivel } from '../format.js';
import { agoraServidor, ambienteDe } from '../store.js';
import { useT } from '../i18n.js';
import { ir } from '../hooks.js';

const semSinal = (pc) => Math.max(0, Math.floor((agoraServidor() - pc.ultimoSinal) / 1000));
const INC = ['cpu', 'ram', 'disco'];

export function IncidentBadges({ pc }) {
  const t = useT();
  const ativos = (pc.incidentes || []).filter((x) => INC.includes(x));
  if (!ativos.length) return null;
  return <div className="badges">{ativos.map((x) => <Badge key={x} tone="crit" icon={AlertTriangle}>{t('inc_' + x)}</Badge>)}</div>;
}

function Barra({ icon: Icon, label, value }) {
  return (
    <div className="bz-row">
      <Icon size={16} className="bz-ico" /><span className="bz-lbl">{label}:</span>
      <span className="bz-val">{value == null || value < 0 ? '' : value.toFixed(1).replace('.', ',') + '%'}</span>
      <span className="bz-track">{value != null && value >= 0 && <span className={'lv-' + nivel(value)} style={{ width: Math.max(0, Math.min(100, value)) + '%' }} />}</span>
    </div>
  );
}
function Linha({ icon: Icon, label, children }) {
  return <div className="bz-row"><Icon size={16} className="bz-ico" /><span className="bz-lbl">{label}:</span><span className="bz-val wide">{children}</span></div>;
}

export function ServerCard({ pc }) {
  const t = useT();
  const s = semSinal(pc);
  const abrir = () => ir('/servers/' + encodeURIComponent(pc.id));
  const mb = pc.rede ? (((pc.rede.rx || 0) + (pc.rede.tx || 0)) / 1048576).toFixed(2).replace('.', ',') + ' MB/s' : '';
  return (
    <article className={cx('bz-card', !pc.online && 'is-off')} tabIndex={0} role="link" aria-label={pc.nome}
      onClick={abrir} onKeyDown={(e) => e.key === 'Enter' && abrir()}>
      <header className="bz-head">
        <StatusDot online={pc.online} />
        <span className="bz-name" title={pc.host || ''}>{pc.nome}</span>
        <a href="#/incidents" className="icon-btn sm" onClick={(e) => e.stopPropagation()} title={t('incidents')}><Bell size={16} /></a>
        <span className="icon-btn sm" aria-hidden="true"><MoreHorizontal size={16} /></span>
      </header>
      <IncidentBadges pc={pc} />
      <div className="bz-body">
        <Barra icon={Cpu} label={t('cpu')} value={pc.cpu} />
        <Barra icon={MemoryStick} label={t('memory')} value={pc.ram} />
        <Barra icon={HardDrive} label={t('disk')} value={pc.disco} />
        <Linha icon={Network} label={t('network')}>{mb}</Linha>
        {pc.containers && <Linha icon={Container} label={t('docker')}><span className={pc.containers.rodando < pc.containers.total ? 'txt-warn' : ''}>{pc.containers.rodando}/{pc.containers.total}</span> <span className="dim">{t('running')}</span></Linha>}
        {pc.servicos && <Linha icon={Cog} label={t('services')}>{pc.servicos.qtdInativos ? <span className="txt-warn">{pc.servicos.qtdInativos} {t('down')}: {pc.servicos.inativos.join(', ')}</span> : <>{pc.servicos.total} <span className="dim">{t('active')}</span></>}</Linha>}
        {pc.ip && <Linha icon={Globe} label={t('ip')}><span className="mono">{pc.ip}</span><CopyButton text={pc.ip} /></Linha>}
        <Linha icon={Clock} label={pc.online ? t('uptime') : t('lastSeen')}>{pc.online ? tempo((pc.uptime || 0) + s) : <span className="txt-crit">{tempo(s)} {t('ago')}</span>}</Linha>
        <Linha icon={Wifi} label={t('agent')}><StatusDot online={pc.online} /> {pc.versao || (pc.online ? 'up' : 'down')}</Linha>
      </div>
    </article>
  );
}

const rede = (p) => (p.rede ? (p.rede.rx || 0) + (p.rede.tx || 0) : -1);
const COLS = [
  { k: 'nome', label: 'system', icon: Server, get: (p) => (p.nome || '').toLowerCase() },
  { k: 'cpu', label: 'cpu', icon: Cpu, get: (p) => p.cpu ?? -1 },
  { k: 'ram', label: 'memory', icon: MemoryStick, get: (p) => p.ram ?? -1 },
  { k: 'disco', label: 'disk', icon: HardDrive, get: (p) => p.disco ?? -1 },
  { k: 'docker', label: 'docker', icon: Container, get: (p) => (p.containers ? p.containers.rodando : -1) },
  { k: 'rede', label: 'network', icon: Network, get: rede },
  { k: 'serv', label: 'services', icon: Cog, get: (p) => (p.servicos ? p.servicos.total : -1) },
  { k: 'uptime', label: 'uptime', icon: Clock, get: (p) => (p.online ? p.uptime || 0 : -1) },
  { k: 'agente', label: 'agent', icon: Wifi, get: (p) => p.versao || '' },
];
const kbs = (b) => (b < 0 ? '' : (b / 1024).toFixed(2) + ' KB/s');

function PctCell({ v }) {
  if (v == null || v < 0) return <td />;
  return <td><div className="bt-pct"><span>{v.toFixed(v < 10 ? 2 : 1)}%</span><span className="bt-track"><span className={'lv-' + nivel(v)} style={{ width: Math.max(0, Math.min(100, v)) + '%' }} /></span></div></td>;
}

export function ServerTable({ pcs }) {
  const t = useT();
  const [ord, setOrd] = useState({ k: 'nome', dir: 1 });
  const col = COLS.find((c) => c.k === ord.k);
  const lista = [...pcs].sort((a, b) => { const x = col.get(a), y = col.get(b); return (x > y ? 1 : x < y ? -1 : 0) * ord.dir; });
  const abrir = (pc) => ir('/servers/' + encodeURIComponent(pc.id));
  return (
    <div className="bt-wrap">
      <table className="bt">
        <thead><tr>
          {COLS.map((c) => (
            <th key={c.k} aria-sort={ord.k === c.k ? (ord.dir > 0 ? 'ascending' : 'descending') : 'none'}>
              <button type="button" className={ord.k === c.k ? 'on' : ''} onClick={() => setOrd({ k: c.k, dir: ord.k === c.k ? -ord.dir : c.k === 'nome' ? 1 : -1 })}>
                <c.icon size={16} />{t(c.label)}<ArrowUpDown size={13} className="dim" />
              </button>
            </th>
          ))}
          <th /><th />
        </tr></thead>
        <tbody>
          {lista.map((pc) => {
            const s = semSinal(pc);
            const sv = pc.servicos;
            return (
              <tr key={pc.id} className={cx(!pc.online && 'is-off')} tabIndex={0} onClick={() => abrir(pc)} onKeyDown={(e) => e.key === 'Enter' && abrir(pc)}>
                <td><div className="bt-name"><StatusDot online={pc.online} /><b title={pc.host || ''}>{pc.nome}</b></div><IncidentBadges pc={pc} /></td>
                <PctCell v={pc.cpu} /><PctCell v={pc.ram} /><PctCell v={pc.disco} />
                <td>{pc.containers && <span className="bt-dot"><StatusDot online={pc.containers.rodando === pc.containers.total} />{pc.containers.rodando}/{pc.containers.total}</span>}</td>
                <td className="mono">{kbs(rede(pc))}</td>
                <td>{sv && <span className="bt-dot"><StatusDot online={!sv.qtdInativos} />{sv.total} <span className="dim">(failed: {sv.qtdInativos})</span></span>}</td>
                <td>{pc.online ? tempo((pc.uptime || 0) + s) : <span className="txt-crit">{tempo(s)} {t('ago')}</span>}</td>
                <td><span className="bt-dot"><Wifi size={14} className={pc.online ? 'txt-ok' : 'txt-crit'} />{pc.versao || '—'}</span></td>
                <td className="bt-act"><a href="#/incidents" className="icon-btn sm" onClick={(e) => e.stopPropagation()} title={t('incidents')}>{(pc.incidentes || []).length ? <BellRing size={17} className="txt-crit" /> : <Bell size={17} />}</a></td>
                <td className="bt-act"><span className="icon-btn sm"><MoreHorizontal size={17} /></span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
