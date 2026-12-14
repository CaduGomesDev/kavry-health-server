const test = require('node:test');
const assert = require('node:assert');
const { montar } = require('./helpers');
const { abrirBanco } = require('../db');
const { criarIncidentes } = require('../incidentes');
const { criarAlertas } = require('../alertas');
const { criarServico } = require('../agentes');

const amostra = (extra = {}) => ({ cpu: 10, ram: 20, disco: 30, uptime: 100, host: 'srv', ip: '10.0.0.1', so: 'Ubuntu', ...extra });

test('registro exige token de provisionamento valido e de uso unico', async (t) => {
  const s = await montar(); t.after(s.fechar);
  assert.strictEqual((await s.req('POST', '/api/agents/register', { corpo: {} })).status, 401);
  assert.strictEqual((await s.req('POST', '/api/agents/register', { token: 'hsp.0000000000000000.' + 'a'.repeat(43), corpo: {} })).status, 401);

  const p = s.servico.provisionar({ nome: 'Srv' });
  const r = await s.req('POST', '/api/agents/register', { token: p.token, corpo: { host: 'x' } });
  assert.strictEqual(r.status, 201);
  assert.match(r.dados.agent_id, /^[0-9a-f]{16}$/);
  assert.match(r.dados.token, /^hsa\./);

  const deNovo = await s.req('POST', '/api/agents/register', { token: p.token, corpo: {} });
  assert.strictEqual(deNovo.status, 401);
  assert.strictEqual(deNovo.dados.erro, 'token_usado');
});

test('token de provisionamento expirado e token de agente nao servem pra registrar', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const p = s.servico.provisionar({ ttlHoras: 1 });
  s.relogio.t += 2 * 3600 * 1000;
  const r = await s.req('POST', '/api/agents/register', { token: p.token, corpo: {} });
  assert.strictEqual(r.dados.erro, 'token_expirado');

  const ag = await s.novoAgente();
  assert.strictEqual((await s.req('POST', '/api/agents/register', { token: ag.token, corpo: {} })).status, 401);
});

test('tokens nao sao gravados em texto puro', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const p = s.servico.provisionar({});
  const ag = await s.novoAgente();
  const linhas = JSON.stringify([...s.db.prepare('SELECT * FROM provisionamentos').all(), ...s.db.prepare('SELECT * FROM agentes').all()]);
  assert.ok(!linhas.includes(p.token.split('.')[2]));
  assert.ok(!linhas.includes(ag.token.split('.')[2]));
});

test('metricas: autenticacao, validacao e aparecem na lista', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente({ nome: 'Srv A' });

  assert.strictEqual((await s.req('POST', '/api/agents/metrics', { corpo: amostra() })).status, 401);
  assert.strictEqual((await s.req('POST', '/api/agents/metrics', { token: 'lixo', corpo: amostra() })).status, 401);

  const ruim = await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: { cpu: 500, containers: 'x' } });
  assert.strictEqual(ruim.status, 400);
  assert.strictEqual(ruim.dados.erro, 'payload_invalido');
  assert.strictEqual((await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: '{quebrado' })).status, 400);

  const ok = await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra({ rede: { rx: 1000, tx: 500 }, evil: '<script>' }) });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.dados.ok, true);

  const lista = await s.req('GET', '/api/pcs', { basicAuth: true });
  assert.strictEqual(lista.dados.pcs.length, 1);
  const pc = lista.dados.pcs[0];
  assert.strictEqual(pc.nome, 'Srv A');
  assert.strictEqual(pc.online, true);
  assert.strictEqual(pc.cpu, 10);
  assert.deepStrictEqual(pc.rede, { rx: 1000, tx: 500 });
  assert.ok(!('evil' in pc));
});

test('payload grande demais e recusado', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente();
  const r = await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: JSON.stringify({ nome: 'x'.repeat(200_000) }) });
  assert.strictEqual(r.status, 413);
});

test('reenvio do mesmo timestamp nao grava duas vezes', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente();
  const corpo = amostra({ ts: s.relogio.t });
  const a = await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo });
  const b = await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo });
  assert.strictEqual(a.dados.duplicado, false);
  assert.strictEqual(b.dados.duplicado, true);
  s.servico.flush();
  assert.strictEqual(s.db.prepare('SELECT COUNT(*) AS n FROM metricas').get().n, 1);
});

test('relogio do agente errado nao quebra: grava pelo horario do servidor e informa o desvio', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente();
  s.relogio.t += 1000;
  const r = await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra({ ts: s.relogio.t - 3 * 3600 * 1000 }) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.dados.clock_skew_ms, -3 * 3600 * 1000);
  s.servico.flush();
  assert.strictEqual(s.db.prepare('SELECT ts FROM metricas').get().ts, s.relogio.t);
});

test('heartbeat mantem o servidor online', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente();
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: ag.token, corpo: {} })).status, 200);
  assert.strictEqual((await s.req('GET', '/api/pcs', { basicAuth: true })).dados.pcs[0].online, true);
});

test('revogacao bloqueia o agente na hora', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente();
  assert.strictEqual((await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra() })).status, 200);
  const rev = await s.req('POST', `/api/admin/agentes/${ag.id}/revogar`, { basicAuth: true, corpo: {} });
  assert.strictEqual(rev.status, 200);
  const r = await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra() });
  assert.strictEqual(r.status, 401);
  assert.strictEqual(r.dados.erro, 'token_revogado');
  assert.strictEqual((await s.req('GET', '/api/pcs', { basicAuth: true })).dados.pcs.length, 0);
});

test('excluir apaga o servidor e o historico dele, sem afetar os outros', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const a = await s.novoAgente({ machine_id: 'a'.repeat(64) });
  const b = await s.novoAgente({ machine_id: 'b'.repeat(64) });
  for (const ag of [a, b]) await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra() });
  s.servico.flush();
  s.relogio.t += 60_000;
  s.servico.avaliarTodos(); // abre incidente de queda nos dois
  await s.req('POST', '/api/agents/metrics', { token: a.token, corpo: amostra({ ts: s.relogio.t }) }); // fica na fila
  const emVoo = s.servico.obter(a.id);

  const url = `/api/admin/agentes/${a.id}`;
  assert.strictEqual((await s.req('DELETE', url, { corpo: {} })).status, 401);
  assert.strictEqual((await s.req('DELETE', url, { basicAuth: true, corpo: {}, headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.strictEqual((await s.req('DELETE', url, { basicAuth: true, corpo: {} })).status, 200);
  assert.deepStrictEqual(s.eventos.at(-1), { removido: a.id });

  // envio que ja tinha sido autenticado nao ressuscita o servidor
  assert.throws(() => s.servico.receberMetricas(emVoo, { cpu: 99 }), { codigo: 'token_revogado' });
  s.servico.flush();
  const total = (tabela, col, id) => s.db.prepare(`SELECT COUNT(*) AS n FROM ${tabela} WHERE ${col} = ?`).get(id).n;
  for (const [tabela, col] of [['agentes', 'id'], ['metricas', 'agente_id'], ['incidentes', 'agente_id'], ['provisionamentos', 'agente_id']]) {
    assert.strictEqual(total(tabela, col, a.id), 0, tabela);
    assert.ok(total(tabela, col, b.id) > 0, tabela);
  }
  assert.deepStrictEqual((await s.req('GET', '/api/pcs', { basicAuth: true })).dados.pcs.map((p) => p.id), [b.id]);
  assert.strictEqual((await s.req('POST', '/api/agents/metrics', { token: a.token, corpo: amostra() })).dados.erro, 'token_invalido');
  assert.strictEqual((await s.req('DELETE', url, { basicAuth: true, corpo: {} })).status, 404);

  // a mesma maquina pode ser cadastrada de novo, como servidor novo
  assert.notStrictEqual((await s.novoAgente({ machine_id: 'a'.repeat(64) })).id, a.id);
});

test('rotacao: token novo funciona, o antigo so durante a carencia', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente();
  const rot = await s.req('POST', '/api/agents/rotate', { token: ag.token, corpo: {} });
  assert.strictEqual(rot.status, 200);
  const novo = rot.dados.token;
  assert.notStrictEqual(novo, ag.token);
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: novo, corpo: {} })).status, 200);
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: ag.token, corpo: {} })).status, 200); // carencia
  s.relogio.t += 11 * 60 * 1000;
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: ag.token, corpo: {} })).status, 401);
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: novo, corpo: {} })).status, 200);
});

test('rotacao pelo admin invalida o token antigo imediatamente', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente();
  const r = await s.req('POST', `/api/admin/agentes/${ag.id}/rotacionar`, { basicAuth: true, corpo: {} });
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: ag.token, corpo: {} })).status, 401);
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: r.dados.token, corpo: {} })).status, 200);
});

test('reinstalacao do mesmo host reaproveita o id e invalida o token antigo', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const machine = 'a'.repeat(64);
  const a = await s.novoAgente({ machine_id: machine });
  const b = await s.novoAgente({ machine_id: machine });
  assert.strictEqual(a.id, b.id);
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: a.token, corpo: {} })).status, 401);
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: b.token, corpo: {} })).status, 200);
  assert.strictEqual(s.servico.listarAdmin().length, 1);
});

test('leitura de status e historico: so o proprio agente ou o painel', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const a = await s.novoAgente({ nome: 'A' });
  const b = await s.novoAgente({ nome: 'B' });
  await s.req('POST', '/api/agents/metrics', { token: a.token, corpo: amostra({ containers: [{ nome: 'web', estado: 'running' }] }) });

  assert.strictEqual((await s.req('GET', `/api/agents/${a.id}/status`)).status, 401); // sem credencial
  assert.strictEqual((await s.req('GET', `/api/agents/${a.id}/status`, { token: b.token })).status, 403); // token de outro
  const proprio = await s.req('GET', `/api/agents/${a.id}/status`, { token: a.token });
  assert.strictEqual(proprio.status, 200);
  assert.strictEqual(proprio.dados.containersLista[0].nome, 'web');
  assert.strictEqual((await s.req('GET', `/api/agents/${a.id}/status`, { basicAuth: true })).status, 200);

  s.servico.flush();
  const h = await s.req('GET', `/api/agents/${a.id}/metrics?de=${s.relogio.t - 60000}&ate=${s.relogio.t + 60000}`, { token: a.token });
  assert.strictEqual(h.status, 200);
  assert.strictEqual(h.dados.pontos.length, 1);
  assert.strictEqual(h.dados.pontos[0].cpu, 10);
  assert.strictEqual((await s.req('GET', '/api/agents/naoexiste/status', { basicAuth: true })).status, 404);
});

test('HTTPS obrigatorio quando exigido (via X-Forwarded-Proto)', async (t) => {
  const s = await montar({ https: true }); t.after(s.fechar);
  const p = s.servico.provisionar({});
  const sem = await s.req('POST', '/api/agents/register', { token: p.token, corpo: {} });
  assert.strictEqual(sem.status, 400);
  assert.strictEqual(sem.dados.erro, 'https_obrigatorio');
  const com = await s.req('POST', '/api/agents/register', { token: p.token, corpo: {}, headers: { 'X-Forwarded-Proto': 'https' } });
  assert.strictEqual(com.status, 201);
  assert.strictEqual((await s.req('GET', '/healthz')).status, 200);
});

test('rate limit por agente (429 com Retry-After)', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente();
  let ultimo;
  for (let i = 0; i < 31; i++) ultimo = await s.req('POST', '/api/agents/heartbeat', { token: ag.token, corpo: {} });
  assert.strictEqual(ultimo.status, 429);
  assert.ok(Number(ultimo.headers.get('retry-after')) >= 1);
});

test('tokens invalidos em excesso bloqueiam o IP (forca bruta)', async (t) => {
  const s = await montar(); t.after(s.fechar);
  let r;
  for (let i = 0; i < 25; i++) r = await s.req('POST', '/api/agents/metrics', { token: 'hsa.0123456789abcdef.' + 'x'.repeat(43), corpo: {} });
  assert.strictEqual(r.status, 429);
});

test('queda: avisa no Telegram, abre incidente; volta: avisa e fecha', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente({ nome: 'Srv Queda' });
  await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra() });
  s.servico.avaliarTodos();
  assert.deepStrictEqual(s.msgs, []);

  s.relogio.t += 35_000; // ainda dentro dos 40s
  s.servico.avaliarTodos();
  assert.deepStrictEqual(s.msgs, []);

  s.relogio.t += 10_000; // 45s sem sinal
  s.servico.avaliarTodos();
  s.servico.avaliarTodos(); // nao repete
  assert.strictEqual(s.msgs.length, 1);
  assert.match(s.msgs[0], /^🔴 Srv Queda desligou/);
  assert.strictEqual((await s.req('GET', '/api/pcs', { basicAuth: true })).dados.pcs[0].online, false);
  assert.strictEqual(s.incidentes.abertos().length, 1);

  await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra() });
  assert.strictEqual(s.msgs.length, 2);
  assert.match(s.msgs[1], /^🟢 Srv Queda ligou/);
  assert.strictEqual(s.incidentes.abertos().length, 0);
  assert.strictEqual(s.incidentes.recentes(ag.id)[0].tipo, 'offline');
});

test('/api/incidentes?horas= devolve incidentes da janela com o nome do servidor', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente({ nome: 'Srv Log' });
  const agora = Date.now();
  s.incidentes.abrir({ agenteId: ag.id, tipo: 'offline', inicio: agora - 3_600_000 });
  const velho = s.incidentes.abrir({ agenteId: ag.id, tipo: 'cpu', inicio: agora - 200 * 3_600_000 });
  s.incidentes.fechar(velho, agora - 199 * 3_600_000, 95);

  const r = await s.req('GET', '/api/incidentes?horas=72', { basicAuth: true });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.dados.incidentes.length, 1);
  assert.strictEqual(r.dados.incidentes[0].nome, 'Srv Log');
  assert.strictEqual(r.dados.incidentes[0].tipo, 'offline');
  assert.ok(r.dados.desde < agora - 71 * 3_600_000);
});

test('alerta de CPU alto com limite configurado por servidor', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente({ nome: 'Srv CPU' });
  const lim = await s.req('PUT', `/api/admin/agentes/${ag.id}/limites`, { basicAuth: true, corpo: { cpu: 70, amostras: 2 } });
  assert.strictEqual(lim.dados.limites.cpu, 70);
  await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra({ cpu: 80 }) });
  assert.strictEqual(s.msgs.length, 0);
  s.relogio.t += 10_000;
  await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra({ cpu: 85 }) });
  assert.match(s.msgs[0], /^⚠️ Srv CPU: CPU em 85% \(limite 70%\)/);
  assert.deepStrictEqual((await s.req('GET', '/api/pcs', { basicAuth: true })).dados.pcs[0].incidentes, ['cpu']);
  assert.strictEqual((await s.req('PUT', `/api/admin/agentes/${ag.id}/limites`, { basicAuth: true, corpo: { cpu: 500 } })).status, 400);
});

test('reiniciar o servidor nao repete alerta de queda ja enviado e nao acusa queda no grace', async () => {
  const db = abrirBanco(':memory:');
  const incidentes = criarIncidentes(db);
  let t = 1_800_000_000_000;
  const agora = () => t;
  const log = { log() {}, error() {}, warn() {} };
  const montarSrv = (graceMs) => {
    const msgs = [];
    const alertas = criarAlertas({ enviar: (m) => msgs.push(m), agora, incidentes });
    const servico = criarServico({ db, alertas, incidentes, agora, config: { graceMs }, log });
    servico.carregar();
    return { servico, msgs };
  };

  const a = montarSrv(0);
  const prov = a.servico.provisionar({});
  const { agenteId, token } = a.servico.registrar(prov.token, { host: 'h', nome: 'Persistente' });
  a.servico.receberMetricas(a.servico.autenticar(token).agente, { cpu: 5, ram: 5, disco: 5, docker: false });
  a.servico.flush();
  t += 60_000;
  a.servico.avaliarTodos();
  assert.strictEqual(a.msgs.length, 1); // 🔴 enviado

  // reinicio: dados e incidente aberto vem do banco
  const b = montarSrv(40_000);
  assert.strictEqual(b.servico.listarVisoes().length, 1);
  assert.strictEqual(b.servico.listarVisoes()[0].id, agenteId);
  b.servico.avaliarTodos();
  assert.deepStrictEqual(b.msgs, []);
  assert.ok(b.servico.autenticar(token).agente); // token continua valendo

  // agente volta: avisa a recuperacao
  b.servico.receberMetricas(b.servico.autenticar(token).agente, { cpu: 5, ram: 5, disco: 5, docker: false });
  assert.match(b.msgs[0], /^🟢 Persistente ligou/);

  // servidor novo sem incidente aberto: durante o grace nao acusa queda
  t += 120_000;
  const c = montarSrv(40_000);
  c.servico.avaliarTodos();
  assert.deepStrictEqual(c.msgs, []);
  t += 41_000;
  c.servico.avaliarTodos();
  assert.match(c.msgs[0], /^🔴 Persistente desligou/);
});

function registrarDireto(s, i) {
  const r = s.servico.registrar(s.servico.provisionar({}).token, { nome: `A${i}`, machine_id: i.toString(16).padStart(64, '0') });
  return { id: r.agenteId, token: r.token };
}

test('varios agentes enviando ao mesmo tempo: nada se perde', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const agentes = [];
  for (let i = 0; i < 15; i++) agentes.push(registrarDireto(s, i));
  for (let rodada = 0; rodada < 3; rodada++) {
    s.relogio.t += 10_000;
    const respostas = await Promise.all(agentes.map((a, i) => s.req('POST', '/api/agents/metrics', { token: a.token, corpo: amostra({ cpu: i, ts: s.relogio.t }) })));
    assert.ok(respostas.every((r) => r.status === 200));
  }
  s.servico.flush();
  assert.strictEqual(s.db.prepare('SELECT COUNT(*) AS n FROM metricas').get().n, 45);
  assert.strictEqual((await s.req('GET', '/api/pcs', { basicAuth: true })).dados.pcs.length, 15);
});

test('retencao apaga metricas antigas e preserva as recentes', async (t) => {
  const s = await montar({ configServico: { retencaoDias: 30 } }); t.after(s.fechar);
  const ag = await s.novoAgente();
  const dia = 24 * 3600 * 1000;
  const ins = s.db.prepare('INSERT INTO metricas (agente_id, ts, cpu) VALUES (?, ?, 1)');
  ins.run(ag.id, s.relogio.t - 40 * dia);
  ins.run(ag.id, s.relogio.t - 5 * dia);
  assert.strictEqual(s.servico.podar(), 1);
  assert.strictEqual(s.db.prepare('SELECT COUNT(*) AS n FROM metricas').get().n, 1);
});

test('admin: exige login, so JSON same-origin, e fica desativado sem login configurado', async (t) => {
  const s = await montar(); t.after(s.fechar);
  assert.strictEqual((await s.req('POST', '/api/admin/provisionamentos', { corpo: {} })).status, 401);
  const csrf = await s.req('POST', '/api/admin/provisionamentos', { basicAuth: true, headers: { 'Sec-Fetch-Site': 'cross-site' }, corpo: {} });
  assert.strictEqual(csrf.status, 403);
  const semJson = await fetch(s.base + '/api/admin/provisionamentos', { method: 'POST', headers: { Authorization: s.basic, 'Content-Type': 'text/plain' }, body: '{}' });
  assert.strictEqual(semJson.status, 403);

  const ok = await s.req('POST', '/api/admin/provisionamentos', { basicAuth: true, corpo: { nome: 'Novo' } });
  assert.strictEqual(ok.status, 201);
  assert.match(ok.dados.linux, /install\.sh \| sudo bash -s -- --server http:\/\/127\.0\.0\.1:\d+ --token hsp\./);
  assert.match(ok.dados.windows, /install\.ps1/);
  // o token gerado registra um agente
  assert.strictEqual((await s.req('POST', '/api/agents/register', { token: ok.dados.token, corpo: {} })).status, 201);

  const aberto = await montar({ painel: false }); t.after(aberto.fechar);
  const r = await aberto.req('POST', '/api/admin/provisionamentos', { corpo: {} });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(r.dados.erro, 'admin_desativado');
});

test('painel com login: /api/pcs e stream exigem credencial; manifest e publico', async (t) => {
  const s = await montar(); t.after(s.fechar);
  assert.strictEqual((await s.req('GET', '/api/pcs')).status, 401);
  assert.strictEqual((await s.req('GET', '/api/stream')).status, 401);
  assert.strictEqual((await fetch(s.base + '/manifest.json')).status, 200);
  assert.strictEqual((await s.req('GET', '/api/pcs', { basicAuth: true })).status, 200);
});

test('SSE: manda snapshot ao conectar e depois cada mudanca', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const ag = await s.novoAgente({ nome: 'Live' });
  const ctrl = new AbortController();
  const resp = await fetch(s.base + '/api/stream', { headers: { Authorization: s.basic }, signal: ctrl.signal });
  assert.strictEqual(resp.status, 200);
  assert.match(resp.headers.get('content-type'), /text\/event-stream/);
  const leitor = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  async function ate(regex) {
    while (!regex.test(buf)) {
      const { value, done } = await leitor.read();
      if (done) break;
      buf += dec.decode(value);
    }
    return regex.test(buf);
  }
  assert.ok(await ate(/event: snapshot/));
  await s.req('POST', '/api/agents/metrics', { token: ag.token, corpo: amostra({ cpu: 77 }) });
  assert.ok(await ate(/event: agente\ndata: .*"cpu":77/));
  ctrl.abort();
});

test('arquivos do instalador sao servidos com SHA256SUMS', async (t) => {
  const s = await montar(); t.after(s.fechar);
  const sums = await fetch(s.base + '/agent/SHA256SUMS');
  assert.strictEqual(sums.status, 200);
  const txt = await sums.text();
  assert.match(txt, /^[0-9a-f]{64}  agent\.js$/m);
  assert.match(txt, /^[0-9a-f]{64}  install\.sh$/m);
  assert.ok(!/test|node_modules/.test(txt));
  assert.strictEqual((await fetch(s.base + '/agent/agent.js')).status, 200);
  assert.strictEqual((await fetch(s.base + '/agent/nao-existe')).status, 404);
});
