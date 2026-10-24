const fs = require('fs');
const path = require('path');
const { criarTelegram } = require('./telegram');
const { criarAlertas } = require('./alertas');
const { abrirBanco } = require('./db');
const { criarIncidentes } = require('./incidentes');
const { criarServico } = require('./agentes');
const { criarApp } = require('./app');

const env = process.env;
const num = (v, padrao) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : padrao);
// "off"/vazio desliga o limite; numero liga.
const limite = (v, padrao) => (v === undefined || v === '' ? padrao : /^(off|0)$/i.test(v) ? null : num(v, padrao));

const PORT = num(env.PORT, 3000);
// Segundos sem sinal ate dar o servidor como offline (substitui o antigo TIMEOUT_MIN).
const OFFLINE_SEG = num(env.OFFLINE_SEG, 40);
const DATA_DIR = env.DATA_DIR || path.join(__dirname, 'data');
const PRODUCAO = env.NODE_ENV === 'production';

const telegram = criarTelegram({
  token: env.TELEGRAM_BOT_TOKEN || '',
  chatId: env.TELEGRAM_CHAT_ID || '',
});

const db = abrirBanco(path.join(DATA_DIR, 'health.db'));
const incidentes = criarIncidentes(db);
const alertas = criarAlertas({ enviar: telegram.enviar, incidentes });

let hub = null; // preenchido depois de criar o app
const servico = criarServico({
  db, alertas, incidentes,
  config: {
    limitesPadrao: {
      cpu: limite(env.LIMITE_CPU, 90),
      ram: limite(env.LIMITE_RAM, 90),
      disco: limite(env.LIMITE_DISCO, 90),
      amostras: num(env.LIMITE_AMOSTRAS, 3),
      offline_seg: OFFLINE_SEG,
    },
    retencaoDias: num(env.RETENCAO_DIAS, 30),
    retencaoIncidentesDias: num(env.RETENCAO_INCIDENTES_DIAS, 365),
    intervaloSeg: 10,
    graceMs: OFFLINE_SEG * 1000, // apos subir, espera os agentes se reapresentarem
  },
  aoMudar: (v) => {
    if (!hub) return;
    if (v.removido) hub.publicar('removido', { id: v.removido });
    else hub.publicar('agente', v);
  },
});
servico.carregar();

const agentDirPadrao = [path.join(__dirname, 'agent'), path.join(__dirname, '..', '..', 'agent')].find((d) => fs.existsSync(d));
const { app, hub: hubSse, parar } = criarApp({
  servico, incidentes, telegram,
  publicDir: path.join(__dirname, 'public'),
  config: {
    // Se definidos, o painel inteiro exige login (HTTP Basic).
    dashUser: env.DASHBOARD_USER || '',
    dashPass: env.DASHBOARD_PASS || '',
    exigirHttps: env.ALLOW_INSECURE_HTTP === '1' ? false : PRODUCAO,
    trustProxy: /^\d+$/.test(env.TRUST_PROXY || '') ? Number(env.TRUST_PROXY) : (env.TRUST_PROXY || 1),
    publicUrl: env.PUBLIC_URL || '',
    agentDir: env.AGENT_DIR || agentDirPadrao,
  },
});
hub = hubSse;

const timers = [
  setInterval(() => servico.avaliarTodos(), 5000),
  setInterval(() => servico.flush(), 2000),
  setInterval(() => {
    try { servico.podar(); } catch (e) { console.error('Falha ao podar metricas:', e.message); }
  }, 60 * 60 * 1000),
];
setTimeout(() => { try { servico.podar(); } catch (e) { /* tenta de novo na proxima hora */ } }, 30_000).unref();

const server = app.listen(PORT, () => {
  console.log(`Dashboard ouvindo na porta ${PORT}`);
  console.log(`Alertas no Telegram: ${telegram.ativo ? 'ativos' : 'desativados'}`);
  if (!env.DASHBOARD_USER || !env.DASHBOARD_PASS) {
    console.warn('AVISO: painel sem login (DASHBOARD_USER/DASHBOARD_PASS); a API de administracao fica desativada.');
  }
});
// Timeouts: conexoes lentas ou presas nao ficam abertas pra sempre (SSE nao e afetado).
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 65_000;

function encerrar() {
  timers.forEach(clearInterval);
  parar();
  servico.flush();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);
