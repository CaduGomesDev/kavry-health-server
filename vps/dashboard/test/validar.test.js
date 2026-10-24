const test = require('node:test');
const assert = require('node:assert');
const { validarMetricas, validarRegistro, validarLimites } = require('../validar');

test('metricas validas passam e campos desconhecidos somem', () => {
  const r = validarMetricas({ cpu: 12.345, ram: 40, disco: 0, uptime: 10, nome: 'a\u0000b', x: 1, containers: [{ nome: 'web', estado: 'running' }] });
  assert.ok(r.ok);
  assert.strictEqual(r.valor.cpu, 12.35);
  assert.strictEqual(r.valor.nome, 'ab');
  assert.ok(!('x' in r.valor));
  assert.strictEqual(r.valor.docker, true);
});

test('metricas invalidas sao rejeitadas', () => {
  for (const ruim of [
    null, [], 'x', { cpu: -1 }, { cpu: 101 }, { ram: 'alto' }, { cpu: NaN }, { uptime: -5 },
    { containers: 'x' }, { containers: [1] }, { containers: [{ estado: 'running' }] },
    { containers: new Array(201).fill({ nome: 'a', estado: 'running' }) },
    { discos: [{ usado: 5 }] }, { rede: 'x' }, { servicos: new Array(51).fill({ nome: 'a' }) },
  ]) {
    assert.strictEqual(validarMetricas(ruim).ok, false, JSON.stringify(ruim));
  }
});

test('registro valida machine_id', () => {
  assert.ok(validarRegistro({ host: 'a', machine_id: 'b'.repeat(64) }).ok);
  assert.strictEqual(validarRegistro({ machine_id: 'curto' }).ok, false);
  assert.strictEqual(validarRegistro('x').ok, false);
});

test('limites: null desliga, fora da faixa rejeita', () => {
  assert.deepStrictEqual(validarLimites({ cpu: null, ram: 80 }).valor, { cpu: null, ram: 80 });
  assert.strictEqual(validarLimites({ cpu: 0 }).ok, false);
  assert.strictEqual(validarLimites({ offline_seg: 5 }).ok, false);
});
