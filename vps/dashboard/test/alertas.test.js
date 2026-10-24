const test = require('node:test');
const assert = require('node:assert');
const { criarAlertas, formatarDuracao } = require('../alertas');
const { criarTelegram } = require('../telegram');

function montar(inicio = 1_000_000) {
  let agora = inicio;
  const msgs = [];
  const alertas = criarAlertas({ enviar: (m) => msgs.push(m), agora: () => agora });
  return { alertas, msgs, avancar: (ms) => { agora += ms; }, hora: () => agora };
}
const pc = (ultimoSinal) => ({ id: 'a', nome: 'PC A', ultimoSinal });

test('avisa uma unica vez quando o PC cai e quando volta', () => {
  const t = montar();
  const sinal = t.hora();
  t.alertas.avaliar(pc(sinal), true);
  assert.strictEqual(t.msgs.length, 0);

  t.avancar(180_000);
  t.alertas.avaliar(pc(sinal), false);
  t.avancar(5_000);
  t.alertas.avaliar(pc(sinal), false); // continua offline: nao repete
  assert.strictEqual(t.msgs.length, 1);
  assert.match(t.msgs[0], /^🔴 PC A desligou/);

  t.avancar(60_000);
  t.alertas.avaliar(pc(t.hora()), true);
  t.alertas.avaliar(pc(t.hora()), true); // continua online: nao repete
  assert.strictEqual(t.msgs.length, 2);
  assert.match(t.msgs[1], /^🟢 PC A ligou/);
});

test('PC que ja esta online nao gera mensagem de volta', () => {
  const t = montar();
  t.alertas.avaliar(pc(t.hora()), true);
  assert.deepStrictEqual(t.msgs, []);
});

test('formatarDuracao', () => {
  assert.strictEqual(formatarDuracao(5_000), '5s');
  assert.strictEqual(formatarDuracao(180_000), '3min');
  assert.strictEqual(formatarDuracao(3_900_000), '1h 5min');
  assert.strictEqual(formatarDuracao(90_000_000), '1d 1h');
});

test('telegram desativado sem token ou chat nao chama a rede', async () => {
  let chamadas = 0;
  const tg = criarTelegram({ token: '', chatId: '1', fetchFn: () => { chamadas++; } });
  assert.strictEqual(tg.ativo, false);
  assert.strictEqual(await tg.enviar('x'), false);
  assert.strictEqual(chamadas, 0);
});

test('telegram envia chat_id e texto', async () => {
  let req;
  const tg = criarTelegram({ token: 'T', chatId: '42', fetchFn: async (url, op) => { req = { url, body: JSON.parse(op.body) }; return { ok: true }; } });
  assert.strictEqual(await tg.enviar('oi'), true);
  assert.strictEqual(req.url, 'https://api.telegram.org/botT/sendMessage');
  assert.strictEqual(req.body.chat_id, '42');
  assert.strictEqual(req.body.text, 'oi');
});

test('telegram tenta de novo em erro 5xx e de rede, mas nao em 4xx', async () => {
  let n = 0;
  const falhaDepoisOk = criarTelegram({ token: 'T', chatId: '1', esperaMs: 1, fetchFn: async () => {
    n++;
    if (n === 1) throw new Error('rede com https://api.telegram.org/botT');
    if (n === 2) return { ok: false, status: 502 };
    return { ok: true };
  } });
  assert.strictEqual(await falhaDepoisOk.enviar('x'), true);
  assert.strictEqual(n, 3);

  let m = 0;
  const erroCliente = criarTelegram({ token: 'T', chatId: '1', esperaMs: 1, fetchFn: async () => { m++; return { ok: false, status: 401 }; } });
  assert.strictEqual(await erroCliente.enviar('x'), false);
  assert.strictEqual(m, 1);
});

test('limite de CPU: so alerta apos N amostras seguidas, uma vez, e avisa a normalizacao', () => {
  const t = montar();
  const lim = { cpu: 90, ram: null, disco: 90, amostras: 3 };
  const p = (cpu) => ({ id: 'a', nome: 'PC A', cpu, ram: 99, disco: 10 });

  t.alertas.avaliarLimites(p(95), lim);
  t.alertas.avaliarLimites(p(95), lim);
  assert.strictEqual(t.msgs.length, 0); // ainda so 2 amostras
  t.alertas.avaliarLimites(p(50), lim); // quebrou a sequencia
  t.alertas.avaliarLimites(p(95), lim);
  t.alertas.avaliarLimites(p(96), lim);
  t.alertas.avaliarLimites(p(97), lim);
  assert.strictEqual(t.msgs.length, 1);
  assert.match(t.msgs[0], /^⚠️ PC A: CPU em 97% \(limite 90%\)/);

  t.alertas.avaliarLimites(p(98), lim); // continua alto: nao repete
  t.alertas.avaliarLimites(p(88), lim); // abaixo do limite mas dentro da histerese: nao normaliza
  assert.strictEqual(t.msgs.length, 1);
  t.alertas.avaliarLimites(p(40), lim);
  assert.strictEqual(t.msgs.length, 2);
  assert.match(t.msgs[1], /^✅ PC A: CPU normalizou \(40%, pico 98%/);
  // ram=99 com limite null (desligado) nunca alerta
  assert.ok(!t.msgs.some((m) => m.includes('RAM')));
});

test('incidentes sao gravados e restaurados sem avisar de novo', () => {
  const abertos = []; const fechados = [];
  const incidentes = {
    abrir: (i) => { abertos.push(i); return abertos.length; },
    fechar: (id, fim) => fechados.push([id, fim]),
  };
  const msgs = [];
  let agora = 1_000_000;
  const a1 = criarAlertas({ enviar: (m) => msgs.push(m), agora: () => agora, incidentes });
  a1.avaliar(pc(900_000), false);
  assert.strictEqual(abertos[0].tipo, 'offline');
  assert.strictEqual(abertos[0].inicio, 900_000);

  // "reinicio": nova instancia recarrega o incidente aberto
  const msgs2 = [];
  const a2 = criarAlertas({ enviar: (m) => msgs2.push(m), agora: () => agora, incidentes });
  a2.restaurar([{ id: 1, agente_id: 'a', tipo: 'offline', inicio: 900_000, pico: null }]);
  a2.avaliar(pc(900_000), false);
  assert.deepStrictEqual(msgs2, []); // ja tinha avisado antes do reinicio
  agora += 60_000;
  a2.avaliar(pc(agora), true);
  assert.match(msgs2[0], /^🟢 PC A ligou/);
  assert.strictEqual(fechados[0][0], 1);
});
