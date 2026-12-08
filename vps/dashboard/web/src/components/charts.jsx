import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from 'recharts';
import { hhmm, dataCurta, taxa } from '../format.js';
import { useT } from '../i18n.js';
import { Skeleton } from './ui.jsx';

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

// Area de um servidor. linhas: [{ chave, nome, cor }]
export function MetricArea({ pontos, linhas, janela, altura = 200, pctMode = true, limite }) {
  const t = useT();
  if (!pontos || pontos.length < 2) return <div className="chart-loading"><Skeleton variant="chart" altura={altura - 22} /><span>{t('noData')}</span></div>;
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
