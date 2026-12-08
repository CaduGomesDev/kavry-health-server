import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { clamp, nivel, copiar } from '../format.js';
import { useT } from '../i18n.js';

export const cx = (...c) => c.filter(Boolean).join(' ');

export function StatusDot({ online, pulse }) {
  return <span className={cx('dot', online ? 'dot-on' : 'dot-off', pulse && online && 'dot-pulse')} aria-hidden="true" />;
}

export function Badge({ tone = 'neutral', children, icon: Icon }) {
  return <span className={cx('badge', 'badge-' + tone)}>{Icon && <Icon size={12} />}{children}</span>;
}

export function Panel({ title, desc, actions, children, className, pad = true }) {
  return (
    <section className={cx('panel', className)}>
      {(title || actions) && <header className="panel-head"><div><h3>{title}</h3>{desc && <p className="panel-desc">{desc}</p>}</div><div className="panel-actions">{actions}</div></header>}
      <div className={pad ? 'panel-body' : ''}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, sub, children }) {
  return (
    <div className="page-header">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {children && <div className="page-header-actions">{children}</div>}
    </div>
  );
}

export function Segmented({ value, onChange, options, label, size }) {
  return (
    <div className={cx('seg', size === 'sm' && 'seg-sm')} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} title={o.title || o.label}
          className={cx(value === o.value && 'on')} onClick={() => onChange(o.value)}>
          {o.icon && <o.icon size={14} />}{o.label && <span>{o.label}</span>}
          {o.count != null && <em>{o.count}</em>}
        </button>
      ))}
    </div>
  );
}

export function Select({ value, onChange, options, label, icon: Icon }) {
  return (
    <label className="select">
      {Icon && <Icon size={14} />}
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Stat({ label, value, sub, icon: Icon, tone, onClick, active }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} className={cx('stat', tone && 'stat-' + tone, active && 'stat-active')} onClick={onClick}>
      <div className="stat-top"><span>{label}</span>{Icon && <Icon size={15} />}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </Tag>
  );
}

export function Meter({ value }) {
  if (value == null || value < 0) return <span className="meter"><span /></span>;
  return <span className="meter"><span className={'lv-' + nivel(value)} style={{ width: clamp(value) + '%' }} /></span>;
}

export function Empty({ icon: Icon, children }) {
  return <div className="empty">{Icon && <Icon size={20} />}<span>{children}</span></div>;
}

export function CopyButton({ text, label }) {
  const t = useT();
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="icon-btn xs" title={label || t('copy')} aria-label={label || t('copy')}
      onClick={(e) => { e.stopPropagation(); copiar(text).then(() => { setOk(true); setTimeout(() => setOk(false), 1200); }); }}>
      {ok ? <Check size={13} className="txt-ok" /> : <Copy size={13} />}
    </button>
  );
}

export function Switch({ checked, onChange, disabled, label }) {
  return (
    <label className={cx('switch', disabled && 'is-disabled')}>
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
    </label>
  );
}

// Esqueleto de carregamento no formato do conteudo.
export function Skeleton({ variant = 'rows', n = 4, altura = 220 }) {
  if (variant === 'chart') {
    return (
      <div className="sk sk-chart" style={{ height: altura }} aria-hidden="true">
        {[64, 40, 72, 52, 80, 46, 68, 58, 76, 50, 62, 70].map((h, i) => <i key={i} style={{ height: h + '%' }} />)}
      </div>
    );
  }
  if (variant === 'cards') {
    return (
      <div className="card-grid" aria-hidden="true">
        {Array.from({ length: n }, (_, i) => (
          <div key={i} className="sk sk-card"><i className="sk-title" />{[1, 2, 3, 4, 5].map((k) => <span key={k}><i /><i /></span>)}</div>
        ))}
      </div>
    );
  }
  return (
    <div className="sk sk-rows" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <span key={i}><i className="sk-dot" /><i /><i /><i /><i /></span>)}
    </div>
  );
}
