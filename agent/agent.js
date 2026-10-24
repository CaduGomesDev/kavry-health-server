#!/usr/bin/env node
// Health Server Agent: coleta metricas deste servidor e envia por HTTPS REST.
//   node agent.js run                 loop principal (servico systemd / tarefa agendada)
//   node agent.js register --server URL --token TOKEN [--name N] [--services a,b]
//   node agent.js rotate              troca o token deste agente
//   node agent.js check               coleta uma vez e mostra o resultado (diagnostico)
const fs = require('fs');
const os = require('os');
const path = require('path');
const pkg = require('./package.json');
const { criarLog } = require('./src/log');
const { caminhoPadrao, lerConfig, gravarConfig, validarConfig, validarUrlServidor } = require('./src/config');
const { adquirirLock } = require('./src/lock');
const { criarCliente, registrar, calcularEspera } = require('./src/cliente');
const { criarColetor } = require('./src/coletor');

const dorme = (ms, sinal) => new Promise((ok) => {
  const t = setTimeout(ok, ms);
  if (sinal) sinal.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true });
});

function opcoes(args) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) o[args[i].slice(2)] = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true;
  }
  return o;
}

// ---------- loop principal ----------

async function executar({ configPath, fetchFn, coletorFactory = criarColetor, sinal, intervaloOverrideMs } = {}) {
  let cfg = validarConfig(lerConfig(configPath));
  const log = criarLog({
    arquivo: cfg.log_file || (process.platform === 'win32' ? path.join(path.dirname(configPath), 'agent.log') : ''),
    segredos: () => [cfg.token],
  });

  const lock = adquirirLock(cfg.lock_file || path.join(path.dirname(configPath), 'agent.lock'));
  const ctrl = new AbortController();
  const parar = () => ctrl.abort();
  process.once('SIGTERM', parar);
  process.once('SIGINT', parar);
  if (sinal) sinal.addEventListener('abort', parar, { once: true });

  const cliente = criarCliente({ servidor: cfg.server, getToken: () => cfg.token, fetchFn, versao: pkg.version });
  const coletor = coletorFactory({ servicos: cfg.services, docker: cfg.docker, log });
  log.info(`Agente ${pkg.version} iniciado (id ${cfg.agent_id}, servidor ${cfg.server}, intervalo ${cfg.interval_sec}s)`);

  await coletor.aquecer();
  let falhas = 0;
  let caidoDesde = 0;
  let ultimoAviso = 0;
  let enviadas = 0;

  function falhar() {
    if (falhas === 0) caidoDesde = Date.now();
    falhas++;
  }

  // Evita lotar o log durante uma queda longa: avisa na 1a falha e depois a cada 5 min.
  function avisarFalha(msg) {
    const t = Date.now();
    if (falhas === 1 || t - ultimoAviso > 5 * 60_000) { ultimoAviso = t; log.erro(msg); }
  }

  try {
    while (!ctrl.signal.aborted) {
      const inicio = Date.now();
      const intervaloMs = intervaloOverrideMs || cfg.interval_sec * 1000;
      let espera = intervaloMs;

      try {
        const { payload } = await coletor.coletar({ nome: cfg.name });
        let r = await cliente.metricas(payload);
        if (r.status === 400) {
          // payload recusado: manda so o heartbeat pra nao parecer offline, e registra o motivo
          log.erro('Servidor recusou as metricas:', r.dados);
          r = await cliente.heartbeat({ ts: payload.ts, uptime: payload.uptime, host: payload.host, ip: payload.ip, so: payload.so, versao: pkg.version });
        }

        if (r.status === 200) {
          if (falhas > 0) log.info(`Conexao restabelecida apos ${Math.round((Date.now() - caidoDesde) / 1000)}s`);
          falhas = 0;
          enviadas++;
          if (enviadas === 1) log.info('Primeiro envio de metricas concluido');
          if (r.dados && Math.abs(r.dados.clock_skew_ms) > 60_000) log.aviso(`Relogio deste servidor difere ${Math.round(r.dados.clock_skew_ms / 1000)}s do painel: ajuste o NTP`);
          espera = Math.max(1000, intervaloMs - (Date.now() - inicio));
        } else if (r.status === 401) {
          falhar();
          avisarFalha(`Servidor recusou o token (${r.dados && r.dados.erro || 'HTTP 401'}). Se foi revogado ou rotacionado, reinstale ou atualize "token" no config.`);
          // o token pode ter sido trocado no arquivo (rotate manual): recarrega
          espera = calcularEspera(Math.max(falhas, 3), { baseMs: 10_000, maxMs: 300_000 });
          try {
            const novo = lerConfig(configPath);
            if (novo.token && novo.token !== cfg.token) { cfg.token = novo.token; log.info('Token recarregado do config'); espera = 500; }
          } catch (e) { /* mantem o atual */ }
        } else if (r.status === 429) {
          falhar();
          avisarFalha(`Limite de requisicoes atingido; aguardando ${r.retryApos || 30}s`);
          espera = (r.retryApos || 30) * 1000 + Math.random() * 2000;
        } else {
          throw new Error(`HTTP ${r.status}`);
        }
      } catch (e) {
        falhar();
        espera = calcularEspera(falhas);
        avisarFalha(`Falha ao enviar (${e.name === 'TimeoutError' ? 'timeout' : e.message}); nova tentativa em ${Math.round(espera / 1000)}s`);
      }

      // pequeno jitter pra varios agentes nao sincronizarem
      await dorme(espera + Math.random() * Math.min(500, espera * 0.05), ctrl.signal);
    }
  } finally {
    log.info('Agente encerrado');
    process.off('SIGTERM', parar);
    process.off('SIGINT', parar);
    lock.liberar();
  }
}

// ---------- comandos ----------

async function cmdRegistrar(o) {
  const configPath = o.config || caminhoPadrao();
  const servidor = validarUrlServidor(o.server, { allowInsecure: Boolean(o['allow-insecure']) });
  if (!o.token) throw new Error('informe --token (token de provisionamento)');
  const servicos = typeof o.services === 'string' ? o.services.split(',').map((s) => s.trim()).filter(Boolean) : [];

  const coletor = criarColetor({ servicos: [] });
  const est = await coletor.infoEstatica();
  const nome = typeof o.name === 'string' ? o.name : undefined;
  const r = await registrar({
    servidor, tokenProv: o.token,
    corpo: { nome, host: est.host, ip: est.ip, so: est.so, versao: pkg.version, machine_id: est.machine },
  });
  gravarConfig(configPath, {
    server: servidor,
    agent_id: r.agent_id,
    token: r.token,
    name: nome || os.hostname(),
    interval_sec: 10,
    services: servicos,
    docker: true,
    ...(o['allow-insecure'] ? { allow_insecure: true } : {}),
  });
  console.log(`Agente registrado (id ${r.agent_id}${r.reinstalado ? ', reinstalacao' : ''}). Config salvo em ${configPath}`);
}

async function cmdRotacionar(o) {
  const configPath = o.config || caminhoPadrao();
  const cfg = validarConfig(lerConfig(configPath));
  const cliente = criarCliente({ servidor: cfg.server, getToken: () => cfg.token, versao: pkg.version });
  const r = await cliente.rotacionar();
  if (r.status !== 200 || !r.dados || !r.dados.token) throw new Error(`rotacao recusada (HTTP ${r.status})`);
  const { caminho, ...bruto } = lerConfig(configPath);
  gravarConfig(configPath, { ...bruto, token: r.dados.token });
  console.log('Token rotacionado e gravado no config. O token antigo vale por mais 10 minutos; reinicie o servico do agente.');
}

async function cmdCheck(o) {
  const configPath = o.config || caminhoPadrao();
  let servicos = []; let nome;
  try { const cfg = validarConfig(lerConfig(configPath)); servicos = cfg.services; nome = cfg.name; } catch (e) { /* so coleta */ }
  const coletor = criarColetor({ servicos, log: { aviso: (m) => console.error('aviso:', m) } });
  await coletor.aquecer();
  await dorme(1500);
  const { payload } = await coletor.coletar({ nome });
  console.log(JSON.stringify(payload, null, 2));
}

async function main() {
  const [cmd = 'run', ...resto] = process.argv.slice(2);
  const o = opcoes(resto);
  switch (cmd) {
    case 'run': return executar({ configPath: o.config || caminhoPadrao() });
    case 'register': return cmdRegistrar(o);
    case 'rotate': return cmdRotacionar(o);
    case 'check': return cmdCheck(o);
    case 'version': console.log(pkg.version); return undefined;
    default:
      console.log('Uso: node agent.js <run|register|rotate|check|version> [--config caminho]');
      process.exitCode = 1;
      return undefined;
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Erro:', criarLog().mascarar(e.message));
    process.exit(1);
  });
}

module.exports = { executar, opcoes, cmdRegistrar, cmdRotacionar };
