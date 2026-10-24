const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { calcularEspera, criarCliente } = require('../src/cliente');
const { validarConfig, validarUrlServidor, gravarConfig, lerConfig } = require('../src/config');
const { adquirirLock } = require('../src/lock');
const { criarLog } = require('../src/log');
const { executar } = require('../agent');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ha-test-')); }

test('backoff: cresce de forma exponencial, respeita o teto e aplica jitter', () => {
  const sem = { aleatorio: () => 1 };
  assert.strictEqual(calcularEspera(1, sem), 2000);
  assert.strictEqual(calcularEspera(2, sem), 4000);
  assert.strictEqual(calcularEspera(5, sem), 32000);
  assert.strictEqual(calcularEspera(30, sem), 300000); // teto
  assert.strictEqual(calcularEspera(3, { aleatorio: () => 0 }), 4000); // metade do teto de 8s
  for (let i = 0; i < 50; i++) {
    const v = calcularEspera(4);
    assert.ok(v >= 8000 && v <= 16000);
  }
});

test('config: https obrigatorio (localhost e allow_insecure excecoes) e limites do intervalo', () => {
  assert.strictEqual(validarUrlServidor('https://painel.exemplo.com/'), 'https://painel.exemplo.com');
  assert.strictEqual(validarUrlServidor('http://localhost:3000'), 'http://localhost:3000');
  assert.throws(() => validarUrlServidor('http://painel.exemplo.com'), /https/);
  assert.doesNotThrow(() => validarUrlServidor('http://10.0.0.5:3000', { allowInsecure: true }));
  assert.throws(() => validarUrlServidor('ftp://x'));
  assert.throws(() => validarUrlServidor('lixo'));

  const base = { server: 'https://a.com', agent_id: 'x', token: 't' };
  assert.strictEqual(validarConfig({ ...base, interval_sec: 1 }).interval_sec, 5);
  assert.strictEqual(validarConfig({ ...base, interval_sec: 9999 }).interval_sec, 300);
  assert.deepStrictEqual(validarConfig({ ...base, services: ['nginx', 'rm -rf /', 5] }).services, ['nginx']);
  assert.throws(() => validarConfig({ server: 'https://a.com' }), /incompleto/);
});

test('config e gravado de forma atomica e legivel', () => {
  const d = tmp();
  const f = path.join(d, 'sub', 'config.json');
  gravarConfig(f, { server: 'https://a.com', agent_id: 'x', token: 'segredo' });
  assert.strictEqual(lerConfig(f).token, 'segredo');
  assert.deepStrictEqual(fs.readdirSync(path.dirname(f)), ['config.json']); // sem .tmp sobrando
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
});

test('instancia unica: segunda instancia e recusada; trava velha e substituida', () => {
  const d = tmp();
  const f = path.join(d, 'agent.lock');
  const a = adquirirLock(f);
  // mesmo processo ja segura a trava; simulamos outra instancia viva com o pid do pai
  fs.writeFileSync(f, JSON.stringify({ pid: process.ppid, boot: Math.round((Date.now() - os.uptime() * 1000) / 1000) }));
  assert.throws(() => adquirirLock(f), /ja esta em execucao/);
  // dono inexistente
  fs.writeFileSync(f, JSON.stringify({ pid: 2 ** 22 + 12345, boot: Math.round((Date.now() - os.uptime() * 1000) / 1000) }));
  const b = adquirirLock(f);
  b.liberar();
  // pid de outro boot (reaproveitado): ignorado
  fs.writeFileSync(f, JSON.stringify({ pid: process.ppid, boot: 1000 }));
  adquirirLock(f).liberar();
  a.liberar();
  assert.ok(!fs.existsSync(f));
});

test('log mascara tokens, inclusive o do config', () => {
  const linhas = [];
  const log = criarLog({ segredos: () => ['meu-segredo-especial'], saida: { log: (l) => linhas.push(l), error: (l) => linhas.push(l) } });
  log.info('token meu-segredo-especial e hsa.0123456789abcdef.' + 'A'.repeat(43));
  log.erro(new Error('falhou com hsp.0123456789abcdef.' + 'B'.repeat(43)));
  const junto = linhas.join('\n');
  assert.ok(!junto.includes('meu-segredo-especial'));
  assert.ok(!/hs[ap]\.0123/.test(junto));
  assert.match(junto, /\*\*\*/);
});

test('cliente nao segue redirecionamento e manda o token no header', async () => {
  let opcoes;
  const c = criarCliente({ servidor: 'https://x', getToken: () => 'TOK', fetchFn: async (u, o) => { opcoes = o; return { status: 200, json: async () => ({ ok: true }), headers: new Headers() }; } });
  await c.metricas({ a: 1 });
  assert.strictEqual(opcoes.redirect, 'error');
  assert.strictEqual(opcoes.headers.Authorization, 'Bearer TOK');
});

// ---------- loop completo com coletor falso ----------

function coletorFalso() {
  return () => ({ aquecer: async () => {}, coletar: async () => ({ payload: { ts: Date.now(), cpu: 5, ram: 5, disco: 5, uptime: 1 } }) });
}
function resp(status, dados = {}, headers = {}) {
  return { status, json: async () => dados, headers: new Headers(headers) };
}

async function rodar({ fetchFn, ate, configExtra = {}, mexerConfig }) {
  const d = tmp();
  const configPath = path.join(d, 'config.json');
  gravarConfig(configPath, { server: 'https://painel.exemplo.com', agent_id: 'abc', token: 'TOKEN-ANTIGO-123456', ...configExtra });
  const ctrl = new AbortController();
  const chamadas = [];
  const envolto = async (url, op) => {
    chamadas.push({ url, op, t: Date.now() });
    if (mexerConfig) mexerConfig(configPath, chamadas.length);
    const r = await fetchFn(url, op, chamadas.length);
    if (ate(chamadas)) ctrl.abort();
    return r;
  };
  const p = executar({ configPath, fetchFn: envolto, coletorFactory: coletorFalso(), sinal: ctrl.signal, intervaloOverrideMs: 20 });
  const timeout = setTimeout(() => ctrl.abort(), 20_000);
  await p;
  clearTimeout(timeout);
  return { chamadas, configPath };
}

test('loop envia metricas periodicamente com o token', async () => {
  const { chamadas } = await rodar({ fetchFn: async () => resp(200, { ok: true }), ate: (c) => c.length >= 3 });
  assert.ok(chamadas.length >= 3);
  assert.ok(chamadas.every((c) => c.url === 'https://painel.exemplo.com/api/agents/metrics'));
  assert.strictEqual(chamadas[0].op.headers.Authorization, 'Bearer TOKEN-ANTIGO-123456');
  assert.ok(!('cpu' in {}) && JSON.parse(chamadas[0].op.body).cpu === 5);
});

test('loop sobrevive a falhas de rede e volta a enviar', async () => {
  let n = 0;
  const { chamadas } = await rodar({
    fetchFn: async () => { n++; if (n <= 2) throw new Error('ECONNREFUSED'); return resp(200); },
    ate: (c) => c.length >= 4,
  });
  assert.ok(chamadas.length >= 4);
  // espera entre falhas segue o backoff (>= 1s depois da primeira falha), sem busy loop
  assert.ok(chamadas[1].t - chamadas[0].t >= 900, `esperou ${chamadas[1].t - chamadas[0].t}ms`);
});

test('429 respeita Retry-After', async () => {
  let n = 0;
  const { chamadas } = await rodar({
    fetchFn: async () => { n++; return n === 1 ? resp(429, {}, { 'Retry-After': '1' }) : resp(200); },
    ate: (c) => c.length >= 2,
  });
  assert.ok(chamadas[1].t - chamadas[0].t >= 950);
});

test('payload recusado (400) cai para heartbeat', async () => {
  const { chamadas } = await rodar({
    fetchFn: async (url) => (url.endsWith('/metrics') ? resp(400, { erro: 'payload_invalido' }) : resp(200)),
    ate: (c) => c.length >= 2,
  });
  assert.ok(chamadas[1].url.endsWith('/api/agents/heartbeat'));
});

test('401 recarrega o token do config (rotacao manual) e segue', async () => {
  const { chamadas } = await rodar({
    fetchFn: async (url, op) => (op.headers.Authorization === 'Bearer TOKEN-NOVO-7654321' ? resp(200) : resp(401, { erro: 'token_invalido' })),
    mexerConfig: (configPath, n) => {
      if (n === 1) { const c = lerConfig(configPath); const { caminho, ...bruto } = c; gravarConfig(configPath, { ...bruto, token: 'TOKEN-NOVO-7654321' }); }
    },
    ate: (c) => c.length >= 3 && c[c.length - 1].op.headers.Authorization.includes('NOVO'),
  });
  assert.ok(chamadas.some((c) => c.op.headers.Authorization.includes('NOVO')));
});

test('duas instancias com o mesmo config: a segunda nao inicia', async () => {
  const d = tmp();
  const configPath = path.join(d, 'config.json');
  gravarConfig(configPath, { server: 'https://painel.exemplo.com', agent_id: 'abc', token: 'TOKEN-123456789' });
  const ctrl = new AbortController();
  const primeira = executar({ configPath, fetchFn: async () => resp(200), coletorFactory: coletorFalso(), sinal: ctrl.signal, intervaloOverrideMs: 50 });
  await new Promise((r) => setTimeout(r, 200));
  // o pai de teste e este mesmo processo: simula dono vivo com pid do pai
  fs.writeFileSync(path.join(d, 'agent.lock'), JSON.stringify({ pid: process.ppid, boot: Math.round((Date.now() - os.uptime() * 1000) / 1000) }));
  await assert.rejects(executar({ configPath, fetchFn: async () => resp(200), coletorFactory: coletorFalso(), sinal: new AbortController().signal }), /ja esta em execucao/);
  ctrl.abort();
  await primeira;
});
