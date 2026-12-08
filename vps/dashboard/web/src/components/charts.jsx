import { ResponsiveContainer, LineChart, Line, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine } from 'recharts';
import { hhmm, dataCurta, taxa } from '../format.js';
import { useT } from '../i18n.js';
import { Empty } from './ui.jsx';
import { Activity } from 'lucide-react';

export const PALETA = ['#22c55e', '#3b82f6', '#f97316', '#a855f7', '#eab308', '#ec4899', '#14b8a6', '#ef4444', '#8b5cf6', '#06b6d4', '#84cc16', '#f43f5e'];

const eixo = { stroke: 'var(--border)', tick: { fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--mono)' }, tickLine: false };
const fmtT = (janela) => (t) => (janela > 864e5 ? dataCurta(t) : hhmm(t));

function Dica({ active, payload, label, unidade = '%', fmt }) {
  if (!active || !payload?.length) return null;
  const itens = [...payload].filter((p) => p.value != null).sort((a, b) => b.value - a.value);
  return (
    <div className="chart-tip">
      <div className="chart-tip-t">{dataCurta(label)}</div>
      {itens.slice(0, 12).map((p) => (
        <div key={p.dataKey} className="chart-tip-row">
          <i style={{ background: p.color }} /><span>{p.name}</span>
          <b>{fmt ? fmt(p.value) : p.value.toFixed(1) + unidade}</b>
        </div>
      ))}
    </div>
  );
}

// Uma linha por servidor (estilo Grafana). series: { id: pontos[] }, nomes: { id: nome }
export function FleetChart({ series, nomes, chave, janela, altura = 240 }) {
  const t = useT();
  const ids = Object.keys(series).filter((id) => (series[id] || []).length > 1).sort((a, b) => (nomes[a] || a).localeCompare(nomes[b] || b));
  if (!ids.length) return <div style={{ height: altura }} className="chart-empty"><Empty icon={Activity}>{t('noData')}</Empty></div>;
  // junta os pontos por timestamp
  const porT = new Map();
  ids.forEach((id) => series[id].forEach((p) => {
    if (p[chave] == null) return;
    const linha = porT.get(p.t) || { t: p.t };
    linha[id] = p[chave];
    porT.set(p.t, linha);
  }));
  const dados = [...porT.values()].sort((a, b) => a.t - b.t);
  return (
    <ResponsiveContainer width="100%" height={altura}>
      <LineChart data={dados} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <CartesianGrid stroke="var(--grid)" vertical={false} />
        <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} scale="time" tickFormatter={fmtT(janela)} minTickGap={40} {...eixo} />
        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => v + '%'} width={44} {...eixo} axisLine={false} />
        <Tooltip content={<Dica />} cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} />
        <Legend iconType="plainline" iconSize={14} wrapperStyle={{ fontSize: 12, paddingTop: 6 }} formatter={(v) => <span className="legend-txt">{v}</span>} />
        {ids.map((id, i) => (
          <Line key={id} dataKey={id} name={nomes[id] || id} stroke={PALETA[i % PALETA.length]} strokeWidth={1.6}
            dot={false} activeDot={{ r: 3 }} connectNulls isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

// Area de um servidor. linhas: [{ chave, nome, cor }]
export function MetricArea({ pontos, linhas, janela, altura = 200, pctMode = true, limite }) {
  const t = useT();
  if (!pontos || pontos.length < 2) return <div style={{ height: altura }} className="chart-empty"><Empty icon={Activity}>{t('noData')}</Empty></div>;
  const fmt = pctMode ? null : taxa;
  return (
    <ResponsiveContainer width="100%" height={altura}>
      <AreaChart data={pontos} margin={{ top: 8, right: 8, left: pctMode ? -12 : 8, bottom: 0 }}>
        <defs>
          {linhas.map((l) => (
            <linearGradient key={l.chave} id={'g-' + l.chave} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={l.cor} stopOpacity={0.28} />
              <stop offset="100%" stopColor={l.cor} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid stroke="var(--grid)" vertical={false} />
        <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} scale="time" tickFormatter={fmtT(janela)} minTickGap={40} {...eixo} />
        <YAxis domain={pctMode ? [0, 100] : [0, 'auto']} ticks={pctMode ? [0, 25, 50, 75, 100] : undefined}
          tickFormatter={pctMode ? (v) => v + '%' : taxa} width={pctMode ? 44 : 70} {...eixo} axisLine={false} />
        <Tooltip content={<Dica fmt={fmt} />} cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} />
        {limite != null && <ReferenceLine y={limite} stroke="var(--crit)" strokeDasharray="4 4" strokeOpacity={0.6} />}
        {linhas.map((l) => (
          <Area key={l.chave} dataKey={l.chave} name={l.nome} stroke={l.cor} fill={`url(#g-${l.chave})`} strokeWidth={1.6}
            dot={false} activeDot={{ r: 3 }} connectNulls isAnimationActive={false} type="monotone" />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}
