// Ponta a ponta: servidor real (em memoria) + agente real (coletor real, HTTP real).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { montar } = require('../../vps/dashboard/test/helpers');
const { executar, cmdRegistrar, cmdRotacionar } = require('../agent');
const { lerConfig } = require('../src/config');

test('registro + envio real + rotacao + revogacao', async (t) => {
  const s = await montar();
  s.relogio.t = Date.now(); // o agente usa o relogio real
  t.after(s.fechar);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-e2e-'));
  const configPath = path.join(dir, 'config.json');

  // 1) o admin gera o token de instalacao pelo painel
  const prov = await s.req('POST', '/api/admin/provisionamentos', { basicAuth: true, corpo: { nome: 'E2E' } });
  assert.strictEqual(prov.status, 201);

  // 2) o agente se registra (equivale ao install.sh/install.ps1)
  await cmdRegistrar({ server: s.base, token: prov.dados.token, config: configPath, name: 'Servidor E2E' });
  const cfg = lerConfig(configPath);
  assert.match(cfg.token, /^hsa\./);

  // 3) o mesmo token de instalacao nao registra de novo
  await assert.rejects(cmdRegistrar({ server: s.base, token: prov.dados.token, config: path.join(dir, 'outro.json') }), /token_usado/);

  // 4) loop real por alguns ciclos
  const ctrl = new AbortController();
  const rodando = executar({ configPath, sinal: ctrl.signal, intervaloOverrideMs: 1000 });
  const limite = Date.now() + 20_000;
  let pcs = [];
  while (Date.now() < limite) {
    await new Promise((r) => setTimeout(r, 500));
    pcs = (await s.req('GET', '/api/pcs', { basicAuth: true })).dados.pcs;
    if (pcs.length && pcs[0].rede) break;
  }
  assert.strictEqual(pcs.length, 1);
  assert.strictEqual(pcs[0].nome, 'Servidor E2E');
  assert.strictEqual(pcs[0].online, true);
  assert.ok(pcs[0].cpu >= 0 && pcs[0].ram > 0, 'cpu/ram coletadas');
  assert.ok(pcs[0].host && pcs[0].so);
  s.servico.flush();
  assert.ok(s.db.prepare('SELECT COUNT(*) AS n FROM metricas').get().n >= 1);

  // 5) rotacao de credencial com o agente rodando
  await cmdRotacionar({ config: configPath });
  const depois = lerConfig(configPath);
  assert.notStrictEqual(depois.token, cfg.token);
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: depois.token, corpo: {} })).status, 200);

  // 6) revogacao: o agente passa a ser recusado
  assert.strictEqual((await s.req('POST', `/api/admin/agentes/${cfg.agent_id}/revogar`, { basicAuth: true, corpo: {} })).status, 200);
  assert.strictEqual((await s.req('POST', '/api/agents/heartbeat', { token: depois.token, corpo: {} })).dados.erro, 'token_revogado');

  ctrl.abort();
  await rodando;
  assert.ok(!fs.existsSync(path.join(dir, 'agent.lock')), 'trava liberada ao encerrar');
});
