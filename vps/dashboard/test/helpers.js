// Monta o servidor inteiro em memoria, com relogio e Telegram falsos.
const path = require('path');
const { abrirBanco } = require('../db');
const { criarIncidentes } = require('../incidentes');
const { criarAlertas } = require('../alertas');
const { criarServico } = require('../agentes');
const { criarApp } = require('../app');

async function montar({ painel = true, https = false, configServico = {}, configApp = {} } = {}) {
  const relogio = { t: 1_800_000_000_000 };
  const agora = () => relogio.t;
  const msgs = [];
  const telegram = { ativo: true, enviar: async (m) => { msgs.push(m); return true; } };
  const db = abrirBanco(':memory:');
  const incidentes = criarIncidentes(db);
  const alertas = criarAlertas({ enviar: telegram.enviar, agora, incidentes });
  const eventos = [];
  let hubRef = null;
  const servico = criarServico({
    db, alertas, incidentes, agora,
    config: { graceMs: 0, ...configServico },
    aoMudar: (v) => { eventos.push(v); if (hubRef) hubRef.publicar(v.removido ? 'removido' : 'agente', v.removido ? { id: v.removido } : v); },
    log: { log() {}, error() {}, warn() {} },
  });
  servico.carregar();
  const { app, hub, parar } = criarApp({
    servico, incidentes, telegram,
    publicDir: path.join(__dirname, '..', 'public'),
    log: { log() {}, error() {}, warn() {} },
    config: {
      dashUser: painel ? 'admin' : '', dashPass: painel ? 'segredo' : '',
      exigirHttps: https, agentDir: path.join(__dirname, '..', '..', '..', 'agent'),
      ...configApp,
    },
  });
  hubRef = hub;
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const basic = 'Basic ' + Buffer.from('admin:segredo').toString('base64');

  async function req(metodo, caminho, { token, corpo, headers = {}, basicAuth = false } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (basicAuth) h.Authorization = basic;
    if (corpo !== undefined) h['Content-Type'] = 'application/json';
    const resp = await fetch(base + caminho, { method: metodo, headers: h, body: corpo === undefined ? undefined : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) });
    let dados = null;
    try { dados = await resp.json(); } catch (e) { /* sem corpo json */ }
    return { status: resp.status, dados, headers: resp.headers };
  }

  // Provisiona e registra um agente; devolve { id, token }.
  async function novoAgente(info = {}) {
    const p = servico.provisionar({ nome: info.nome });
    const r = await req('POST', '/api/agents/register', { token: p.token, corpo: { host: 'h', ...info } });
    if (r.status !== 201) throw new Error('registro falhou: ' + JSON.stringify(r.dados));
    return { id: r.dados.agent_id, token: r.dados.token };
  }

  async function fechar() {
    parar();
    await new Promise((ok) => server.close(ok));
    server.closeAllConnections?.();
  }

  return { relogio, msgs, db, servico, alertas, incidentes, eventos, hub, base, req, basic, novoAgente, fechar };
}

module.exports = { montar };
