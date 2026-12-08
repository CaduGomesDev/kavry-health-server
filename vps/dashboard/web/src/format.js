export const clamp = (v) => Math.max(0, Math.min(100, v));

export function nivel(v) {
  if (v == null) return 'none';
  if (v >= 90) return 'crit';
  if (v >= 70) return 'warn';
  return 'ok';
}

export function tempo(seg) {
  seg = Math.max(0, Math.floor(seg || 0));
  const d = Math.floor(seg / 86400), h = Math.floor((seg % 86400) / 3600), m = Math.floor((seg % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${seg}s`;
}

export function taxa(b) {
  if (b == null) return '—';
  if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB/s';
  if (b >= 1024) return (b / 1024).toFixed(1) + ' KB/s';
  return Math.round(b) + ' B/s';
}

export function tamanho(b) {
  if (b == null) return '—';
  if (b >= 1e12) return (b / 1e12).toFixed(1) + ' TB';
  if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB';
  return Math.round(b / 1e6) + ' MB';
}

export const pct = (v) => (v == null || v < 0 ? '—' : v.toFixed(1) + '%');

const p2 = (n) => String(n).padStart(2, '0');
export const hhmm = (ms) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export function dataCurta(ms) {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString() ? hhmm(ms) : `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${hhmm(ms)}`;
}
export const dataLonga = (ms, lang) => (ms ? new Date(ms).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US') : '—');

// Estacao de trabalho = Windows/macOS; o resto (Linux etc.) e servidor.
export const ehWorkstation = (pc) => /windows|macos|mac os|darwin/i.test(pc.so || '');
export const tipoMaquina = (pc) => (ehWorkstation(pc) ? 'ws' : 'srv');

export function copiar(texto) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(texto);
  const a = document.createElement('textarea');
  a.value = texto; a.style.position = 'fixed'; a.style.opacity = '0';
  document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove();
  return Promise.resolve();
}

export const PERIODOS = {
  '1h': { ms: 3600e3, passo: 30 },
  '6h': { ms: 6 * 3600e3, passo: 120 },
  '24h': { ms: 24 * 3600e3, passo: 300 },
  '7d': { ms: 7 * 24 * 3600e3, passo: 1800 },
};
