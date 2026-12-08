import { useSyncExternalStore } from 'react';
import { getPrefs, setPrefs } from './prefs.js';
import { t } from './i18n.js';

// Estado da frota vindo do servidor: SSE em /api/stream, com polling de /api/pcs como reserva.
const POLL_MS = 4000;
let st = { pcs: new Map(), modo: 'connecting', offset: 0, telegram: null, atualizado: 0, versao: 0 };
const ouvintes = new Set();
let agendado = false, ultimo = 0;

function emitir(imediato) {
  if (imediato) { st = { ...st, versao: st.versao + 1 }; ouvintes.forEach((f) => f()); return; }
  if (agendado) return;
  agendado = true;
  // varios eventos seguidos viram um unico redesenho (no maximo 1 por segundo)
  setTimeout(() => { agendado = false; ultimo = Date.now(); emitir(true); }, Math.max(0, 1000 - (Date.now() - ultimo)));
}

export const agoraServidor = () => Date.now() + st.offset;
export function useFleet() {
  return useSyncExternalStore((f) => { ouvintes.add(f); return () => ouvintes.delete(f); }, () => st);
}

const mudancaListeners = new Set();
export const onMudancaEstado = (f) => { mudancaListeners.add(f); return () => mudancaListeners.delete(f); };
const mudou = (a, b) => !a || a.online !== b.online || (a.incidentes || []).join() !== (b.incidentes || []).join();

function receber(p) {
  const antigo = st.pcs.get(p.id);
  avisar(antigo, p);
  if (mudou(antigo, p) && antigo) mudancaListeners.forEach((f) => f());
  st.pcs.set(p.id, p);
}

function aplicarSnapshot(d) {
  const primeiro = st.pcs.size === 0;
  const novos = new Map();
  for (const p of d.pcs) { if (!primeiro) receber(p); novos.set(p.id, p); }
  st = { ...st, pcs: novos, offset: d.agora - Date.now(), telegram: d.telegram != null ? !!d.telegram : st.telegram, atualizado: Date.now() };
  emitir();
}

let pollTimer = null;
async function poll() {
  try {
    const r = await fetch('/api/pcs', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    aplicarSnapshot(await r.json());
    if (st.modo !== 'live') { st = { ...st, modo: 'polling' }; emitir(true); }
  } catch { st = { ...st, modo: 'down' }; emitir(true); }
}
function iniciarPolling() { if (!pollTimer) { poll(); pollTimer = setInterval(poll, POLL_MS); } }
function pararPolling() { clearInterval(pollTimer); pollTimer = null; }

function iniciarSSE() {
  if (!window.EventSource) return iniciarPolling();
  const fonte = new EventSource('/api/stream');
  fonte.addEventListener('snapshot', (e) => aplicarSnapshot(JSON.parse(e.data)));
  fonte.addEventListener('agente', (e) => { receber(JSON.parse(e.data)); st = { ...st, atualizado: Date.now() }; emitir(); });
  fonte.addEventListener('removido', (e) => { st.pcs.delete(JSON.parse(e.data).id); emitir(); });
  fonte.onopen = () => { st = { ...st, modo: 'live' }; pararPolling(); emitir(true); };
  fonte.onerror = () => {
    st = { ...st, modo: 'polling' }; emitir(true); iniciarPolling();
    if (fonte.readyState === 2) setTimeout(iniciarSSE, 30000); // fechada de vez (401/503)
  };
}

let iniciado = false;
export function iniciar() { if (!iniciado) { iniciado = true; iniciarSSE(); } }

export function setTelegram(v) { st = { ...st, telegram: v }; }

// ---------- notificacoes do navegador ----------
function bip() {
  try {
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = new C(), o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 880; g.gain.setValueAtTime(0.12, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.35);
  } catch { /* sem audio */ }
}
export function notificar(titulo, corpo, forcar) {
  const p = getPrefs();
  if (!forcar && !p.nf) return;
  if (p.nfSom) bip();
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(titulo, { body: corpo, icon: '/icons/icon-192.png?v=4', tag: titulo + corpo }); } catch { /* ignore */ }
  }
}
function avisar(antigo, novo) {
  const p = getPrefs();
  if (!antigo || !p.nf) return;
  const nome = novo.nome || novo.id;
  if (antigo.online && !novo.online && p.nfOffline) notificar('🔴 ' + nome, t('stopped', p.lang));
  if (!antigo.online && novo.online && p.nfOnline) notificar('🟢 ' + nome, t('isBack', p.lang));
  if (p.nfLimite) {
    const antes = antigo.incidentes || [];
    (novo.incidentes || []).forEach((tp) => {
      if (tp !== 'offline' && !antes.includes(tp)) notificar('⚠️ ' + nome, t('inc_' + tp, p.lang) + (novo[tp] != null ? ` (${Math.round(novo[tp])}%)` : ''));
    });
  }
}
export async function pedirPermissao() {
  if ('Notification' in window && Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch { /* ignore */ }
  }
  setPrefs({});
}

// ---------- ambientes (rotulos locais) ----------
export const ambienteDe = (id) => getPrefs().ambientes?.[id] || '';
export function definirAmbiente(id, nome) {
  setPrefs((p) => { const a = { ...(p.ambientes || {}) }; if (nome) a[id] = nome; else delete a[id]; return { ambientes: a }; });
}
