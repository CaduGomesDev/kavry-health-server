import { useSyncExternalStore } from 'react';

// Mesma chave do painel antigo: quem ja tinha preferencias salvas nao perde nada.
const KEY = 'kravy-prefs';
const PADRAO = {
  lang: 'en', tema: 'dark', nf: false, nfOffline: true, nfOnline: true, nfLimite: true, nfSom: true,
  vista: 'table', sidebar: true, periodo: '1h', ambientes: {},
};

let estado = { ...PADRAO, ...(() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })() };
const ouvintes = new Set();

export function getPrefs() { return estado; }
export function setPrefs(parcial) {
  estado = { ...estado, ...(typeof parcial === 'function' ? parcial(estado) : parcial) };
  try { localStorage.setItem(KEY, JSON.stringify(estado)); } catch { /* modo privado */ }
  ouvintes.forEach((f) => f());
}
export function usePrefs() {
  return useSyncExternalStore((f) => { ouvintes.add(f); return () => ouvintes.delete(f); }, getPrefs);
}

const mq = window.matchMedia?.('(prefers-color-scheme: light)');
export function temaEfetivo(t = estado.tema) {
  return t === 'auto' ? (mq?.matches ? 'light' : 'dark') : t;
}
export function aplicarTema() {
  const t = temaEfetivo();
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = t === 'light' ? '#fafafa' : t === 'terminal' ? '#060b0e' : '#0b0b0c';
}
mq?.addEventListener?.('change', aplicarTema);
ouvintes.add(aplicarTema);
