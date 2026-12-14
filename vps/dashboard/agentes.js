// Nucleo do monitoramento: cadastro e autenticacao de agentes, recepcao de
// metricas, estado ao vivo (em memoria) e persistencia (SQLite, em lotes).
const { transacao } = require('./db');
const T = require('./tokens');

class ErroApi extends Error {
  constructor(status, codigo, mensagem, extra = {}) {
    super(mensagem || codigo);
    this.status = status;
    this.codigo = codigo;
    this.extra = extra;
  }
}

const SNAPSHOT_MS = 10_000; // cadencia do historico da barra, igual ao heartbeat
const HISTORICO_MAX = 24; // segmentos guardados pra barra
const STREAK_JANELA = 12; // quantos segmentos recentes contam pro streak
const EVENTOS_JANELA_MS = 24 * 60 * 60 * 1000;
const DEDUP_JANELA_MS = 30_000; // mesmo ts (ou ts um pouco menor) = reenvio
const TOKEN_ANT_GRACA_MS = 10 * 60 * 1000; // token antigo continua valendo apos rotacao
const FILA_MAX = 20_000;

const LIMITES_PADRAO = { cpu: 90, ram: 90, disco: 90, amostras: 3, offline_seg: 40 };

function json(v) { return v == null ? null : JSON.stringify(v); }
function desjson(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }

function criarServico({ db, alertas, incidentes, agora = Date.now, config = {}, aoMudar = () => {}, log = console }) {
  const cfg = {
    limitesPadrao: { ...LIMITES_PADRAO, ...(config.limitesPadrao || {}) },
    toleranciaRelogioMs: config.toleranciaRelogioMs ?? 10 * 60 * 1000,
    retencaoDias: config.retencaoDias ?? 30,
    retencaoIncidentesDias: config.retencaoIncidentesDias ?? 365,
    intervaloSeg: config.intervaloSeg ?? 10,
    maxAgentes: config.maxAgentes ?? 500,
    graceMs: config.graceMs ?? 0,
  };
  const inicioProcesso = agora();

  const mem = new Map(); // id -> estado do agente
  const fila = []; // linhas de metricas aguardando gravacao em lote
  const sujos = new Set(); // ids com campos a gravar na tabela agentes
  let ultimoSnapshot = 0;

  const sql = {
    insAgente: db.prepare('INSERT INTO agentes (id, nome, machine_hash, host, ip, so, versao, token_hash, criado_em) VALUES (?,?,?,?,?,?,?,?,?)'),
    reinstala: db.prepare('UPDATE agentes SET nome=?, host=?, ip=?, so=?, versao=?, token_hash=?, token_ant_hash=NULL, token_ant_expira=NULL WHERE id=?'),
    updToken: db.prepare('UPDATE agentes SET token_hash=?, token_ant_hash=?, token_ant_expira=? WHERE id=?'),
    revoga: db.prepare('UPDATE agentes SET revogado_em=? WHERE id=? AND revogado_em IS NULL'),
    limites: db.prepare('UPDATE agentes SET limites=? WHERE id=?'),
    exclui: ['DELETE FROM metricas WHERE agente_id = ?', 'DELETE FROM incidentes WHERE agente_id = ?', 'DELETE FROM provisionamentos WHERE agente_id = ?', 'DELETE FROM agentes WHERE id = ?'].map((q) => db.prepare(q)),
    estado: db.prepare('UPDATE agentes SET nome=?, host=?, ip=?, so=?, versao=?, ultimo_sinal=?, ultimo_ts=?, estado=? WHERE id=?'),
    todos: db.prepare('SELECT * FROM agentes'),
    insProv: db.prepare('INSERT INTO provisionamentos (id, token_hash, nome, criado_em, expira_em) VALUES (?,?,?,?,?)'),
    getProv: db.prepare('SELECT * FROM provisionamentos WHERE id = ?'),
    usaProv: db.prepare('UPDATE provisionamentos SET usado_em=?, agente_id=? WHERE id=? AND usado_em IS NULL'),
    porMachine: db.prepare('SELECT id FROM agentes WHERE machine_hash = ? AND revogado_em IS NULL'),
    insMetrica: db.prepare('INSERT OR IGNORE INTO metricas (agente_id, ts, cpu, ram, disco, rx, tx, uptime) VALUES (?,?,?,?,?,?,?,?)'),
    podaMetricas: db.prepare('DELETE FROM metricas WHERE rowid IN (SELECT rowid FROM metricas WHERE ts < ? LIMIT 10000)'),
    podaProv: db.prepare('DELETE FROM provisionamentos WHERE expira_em < ?'),
  };

  // ---------- estado em memoria ----------

  function criarEstado(r) {
    const est = desjson(r.estado) || {};
    return {
      id: r.id,
      nome: r.nome,
      host: r.host || '',
      ip: r.ip || '',
      so: r.so || '',
      versao: r.versao || '',
      machineHash: r.machine_hash || null,
      tokenHash: r.token_hash,
      tokenAntHash: r.token_ant_hash || null,
      tokenAntExpira: r.token_ant_expira || 0,
      criadoEm: r.criado_em,
      revogadoEm: r.revogado_em || null,
      ultimoSinal: r.ultimo_sinal || null,
      ultimoTs: r.ultimo_ts || null,
      limites: desjson(r.limites) || {},
      cpu: est.cpu ?? null,
      ram: est.ram ?? null,
      disco: est.disco ?? null,
      rx: est.rx ?? null,
      tx: est.tx ?? null,
      uptime: est.uptime || 0,
      hw: est.hw || null,
      discos: est.discos || [],
      docker: Boolean(est.docker),
      containers: est.containers || [],
      servicos: est.servicos || [],
      relogioMs: est.relogioMs ?? null,
      desde: r.criado_em,
      historico: [],
      eventos: [],
    };
  }

  function carregar() {
    for (const r of sql.todos.all()) mem.set(r.id, criarEstado(r));
    const t = agora();
    for (const q of incidentes.quedasDesde(t - EVENTOS_JANELA_MS)) {
      const a = mem.get(q.agente_id);
      if (!a) continue;
      if (q.inicio > t - EVENTOS_JANELA_MS) a.eventos.push(q.inicio);
      if (q.fim && q.fim > t - EVENTOS_JANELA_MS) a.eventos.push(q.fim);
    }
    for (const v of incidentes.ultimaVolta()) {
      const a = mem.get(v.agente_id);
      if (a && v.fim > a.desde) a.desde = v.fim;
    }
    alertas.restaurar(incidentes.abertos());
  }

  function limitesEfetivos(a) {
    const l = { ...cfg.limitesPadrao };
    for (const [k, v] of Object.entries(a.limites)) if (v !== undefined) l[k] = v;
    return l;
  }

  function estaOnline(a, t = agora()) {
    return a.ultimoSinal != null && t - a.ultimoSinal <= limitesEfetivos(a).offline_seg * 1000;
  }

  function visao(a, t = agora()) {
    const online = estaOnline(a, t);
    const janela = a.historico.slice(-STREAK_JANELA);
    let streak = 0;
    for (let i = janela.length - 1; i >= 0 && janela[i] === online; i--) streak++;

    const rodando = a.containers.filter((c) => c.estado === 'running').length;
    const inativos = a.servicos.filter((s) => !s.ativo).map((s) => s.nome);
    return {
      id: a.id,
      nome: a.nome,
      host: a.host,
      ip: a.ip,
      so: a.so,
      versao: a.versao,
      cpu: a.cpu,
      ram: a.ram,
      disco: a.disco,
      rede: a.rx == null && a.tx == null ? null : { rx: a.rx, tx: a.tx },
      uptime: a.uptime,
      ultimoSinal: a.ultimoSinal,
      desde: a.desde,
      online,
      semSinalSeg: a.ultimoSinal == null ? null : Math.floor((t - a.ultimoSinal) / 1000),
      historico: a.historico,
      eventos24h: a.eventos.filter((e) => t - e <= EVENTOS_JANELA_MS).length,
      streak,
      streakTotal: janela.length,
      containers: a.docker ? { total: a.containers.length, rodando } : null,
      servicos: a.servicos.length ? { total: a.servicos.length, inativos: inativos.slice(0, 5), qtdInativos: inativos.length } : null,
      incidentes: ['offline', 'cpu', 'ram', 'disco'].filter((tp) => alertas.temAberto(a.id, tp)),
    };
  }

  function detalhe(a) {
    return {
      ...visao(a),
      hw: a.hw,
      discos: a.discos,
      containersLista: a.docker ? a.containers : null,
      servicosLista: a.servicos,
      limites: limitesEfetivos(a),
      relogioMs: a.relogioMs,
      criadoEm: a.criadoEm,
      incidentesRecentes: incidentes.recentes(a.id, 20),
    };
  }

  // ---------- cadastro e autenticacao ----------

  function provisionar({ nome, ttlHoras = 24 } = {}) {
    const t = agora();
    const id = T.gerarId();
    const { token, hash } = T.gerarToken(T.PREFIXO_PROV, id);
    const ttl = Math.min(Math.max(Number(ttlHoras) || 24, 1 / 60), 24 * 30);
    const expiraEm = t + ttl * 3600 * 1000;
    sql.insProv.run(id, hash, nome || null, t, expiraEm);
    return { id, token, nome: nome || null, expiraEm };
  }

  function registrar(tokenProv, info) {
    const p = T.interpretar(tokenProv, T.PREFIXO_PROV);
    const prov = p && sql.getProv.get(p.id);
    if (!prov || !T.hashConfere(tokenProv, prov.token_hash)) throw new ErroApi(401, 'token_invalido', 'Token de provisionamento invalido');
    const t = agora();
    if (prov.usado_em) throw new ErroApi(401, 'token_usado', 'Token de provisionamento ja foi usado');
    if (prov.expira_em < t) throw new ErroApi(401, 'token_expirado', 'Token de provisionamento expirou');

    const machineHash = info.machine_id || null;
    const nome = info.nome || prov.nome || info.host || null;

    return transacao(db, () => {
      const existente = machineHash ? sql.porMachine.get(machineHash) : null;
      if (!existente && mem.size >= cfg.maxAgentes) throw new ErroApi(409, 'limite_agentes', 'Limite de servidores atingido');
      const id = existente ? existente.id : T.gerarId();
      if (sql.usaProv.run(t, id, prov.id).changes !== 1) throw new ErroApi(401, 'token_usado', 'Token de provisionamento ja foi usado');

      const { token, hash } = T.gerarToken(T.PREFIXO_AGENTE, id);
      if (existente) {
        const a = mem.get(id);
        const novoNome = nome || a.nome;
        sql.reinstala.run(novoNome, info.host || a.host, info.ip || a.ip, info.so || a.so, info.versao || a.versao, hash, id);
        Object.assign(a, { nome: novoNome, host: info.host || a.host, ip: info.ip || a.ip, so: info.so || a.so, versao: info.versao || a.versao, tokenHash: hash, tokenAntHash: null, tokenAntExpira: 0 });
      } else {
        const nomeFinal = nome || `servidor-${id.slice(0, 6)}`;
        sql.insAgente.run(id, nomeFinal, machineHash, info.host || null, info.ip || null, info.so || null, info.versao || null, hash, t);
        mem.set(id, criarEstado({ id, nome: nomeFinal, machine_hash: machineHash, host: info.host, ip: info.ip, so: info.so, versao: info.versao, token_hash: hash, criado_em: t }));
      }
      return { agenteId: id, token, reinstalado: Boolean(existente) };
    });
  }

  // Devolve { agente } ou { erro }.
  function autenticar(bearer) {
    const p = T.interpretar(bearer, T.PREFIXO_AGENTE);
    const a = p && mem.get(p.id);
    if (!a) return { erro: 'token_invalido' };
    const confere = T.hashConfere(bearer, a.tokenHash) ||
      (a.tokenAntHash && a.tokenAntExpira > agora() && T.hashConfere(bearer, a.tokenAntHash));
    if (!confere) return { erro: 'token_invalido' };
    if (a.revogadoEm) return { erro: 'token_revogado' };
    return { agente: a };
  }

  function rotacionar(a) {
    const { token, hash } = T.gerarToken(T.PREFIXO_AGENTE, a.id);
    const expira = agora() + TOKEN_ANT_GRACA_MS;
    sql.updToken.run(hash, a.tokenHash, expira, a.id);
    a.tokenAntHash = a.tokenHash;
    a.tokenAntExpira = expira;
    a.tokenHash = hash;
    return token;
  }

  // Rotacao iniciada pelo admin: o token antigo para de valer na hora.
  function rotacionarAdmin(id) {
    const a = mem.get(id);
    if (!a || a.revogadoEm) throw new ErroApi(404, 'nao_encontrado', 'Servidor nao encontrado');
    const { token, hash } = T.gerarToken(T.PREFIXO_AGENTE, id);
    sql.updToken.run(hash, null, null, id);
    a.tokenHash = hash;
    a.tokenAntHash = null;
    a.tokenAntExpira = 0;
    return token;
  }

  function revogar(id) {
    const a = mem.get(id);
    if (!a || a.revogadoEm) throw new ErroApi(404, 'nao_encontrado', 'Servidor nao encontrado ou ja revogado');
    const t = agora();
    sql.revoga.run(t, id);
    a.revogadoEm = t;
    alertas.esquecer(a);
    aoMudar({ removido: id });
  }

  // Apaga o servidor e todo o historico dele. Vale tambem para os ja revogados.
  function excluir(id) {
    const a = mem.get(id);
    if (!a) throw new ErroApi(404, 'nao_encontrado', 'Servidor nao encontrado');
    transacao(db, () => { for (const q of sql.exclui) q.run(id); });
    mem.delete(id);
    sujos.delete(id);
    for (let i = fila.length - 1; i >= 0; i--) if (fila[i][0] === id) fila.splice(i, 1);
    a.revogadoEm = a.revogadoEm || agora(); // barra um envio que ja tinha passado pela autenticacao
    alertas.esquecer(a);
    aoMudar({ removido: id });
  }

  function exigirAtivo(a) {
    if (a.revogadoEm) throw new ErroApi(401, 'token_revogado', 'Este agente foi revogado');
  }

  function definirLimites(id, novos) {
    const a = mem.get(id);
    if (!a || a.revogadoEm) throw new ErroApi(404, 'nao_encontrado', 'Servidor nao encontrado');
    a.limites = { ...a.limites, ...novos };
    sql.limites.run(json(a.limites), id);
    return limitesEfetivos(a);
  }

  // ---------- ingestao ----------

  function aplicarInfo(a, v) {
    if (v.nome) a.nome = v.nome;
    if (v.host) a.host = v.host;
    if (v.ip) a.ip = v.ip;
    if (v.so) a.so = v.so;
    if (v.versao) a.versao = v.versao;
    if (v.uptime != null) a.uptime = v.uptime;
  }

  // Marca o sinal e, se o servidor estava dado como offline, avisa a volta na hora.
  function registrarSinal(a, t) {
    a.ultimoSinal = t;
    sujos.add(a.id);
    alertas.avaliar(a, true);
  }

  function relogio(v, t) {
    if (v.ts == null) return { skew: null, confiavel: false };
    const skew = v.ts - t;
    return { skew, confiavel: Math.abs(skew) <= cfg.toleranciaRelogioMs };
  }

  function heartbeat(a, v) {
    exigirAtivo(a);
    const t = agora();
    const { skew } = relogio(v, t);
    aplicarInfo(a, v);
    a.relogioMs = skew;
    registrarSinal(a, t);
    aoMudar(visao(a, t));
    return { ok: true, server_time: t, clock_skew_ms: skew, intervalo_seg: cfg.intervaloSeg };
  }

  function receberMetricas(a, v) {
    exigirAtivo(a);
    const t = agora();
    const { skew } = relogio(v, t);
    a.relogioMs = skew;

    // Reenvio (resposta perdida) ou amostra fora de ordem: confirma sem gravar de novo.
    if (v.ts != null && a.ultimoTs != null && v.ts <= a.ultimoTs && a.ultimoTs - v.ts < DEDUP_JANELA_MS) {
      registrarSinal(a, t);
      return { ok: true, duplicado: true, server_time: t, clock_skew_ms: skew, intervalo_seg: cfg.intervaloSeg };
    }
    if (v.ts != null) a.ultimoTs = v.ts;

    aplicarInfo(a, v);
    a.cpu = v.cpu ?? null;
    a.ram = v.ram ?? null;
    a.disco = v.disco ?? null;
    a.rx = v.rede ? v.rede.rx ?? null : null;
    a.tx = v.rede ? v.rede.tx ?? null : null;
    if (v.hw) a.hw = v.hw;
    a.discos = v.discos || [];
    a.docker = v.docker;
    a.containers = v.containers || [];
    a.servicos = v.servicos || [];

    registrarSinal(a, t);
    // Guarda o horario de recebimento (relogio do servidor): imune a relogio errado no agente.
    const tsGravado = Math.max(t, (a.ultimoGravado || 0) + 1);
    a.ultimoGravado = tsGravado;
    if (fila.length < FILA_MAX) fila.push([a.id, tsGravado, a.cpu, a.ram, a.disco, a.rx, a.tx, a.uptime]);

    alertas.avaliarLimites({ id: a.id, nome: a.nome, cpu: a.cpu, ram: a.ram, disco: a.disco }, limitesEfetivos(a));
    aoMudar(visao(a, t));

    if (fila.length >= 200) flush();
    return { ok: true, duplicado: false, server_time: t, clock_skew_ms: skew, intervalo_seg: cfg.intervaloSeg };
  }

  // ---------- rotinas periódicas ----------

  // Deteccao de queda: roda no backend, independe de haver painel aberto.
  function avaliarTodos() {
    const t = agora();
    const snapshot = t - ultimoSnapshot >= SNAPSHOT_MS;
    if (snapshot) ultimoSnapshot = t;
    const emGrace = t - inicioProcesso < cfg.graceMs;

    for (const a of mem.values()) {
      if (a.revogadoEm || a.ultimoSinal == null) continue;
      const online = estaOnline(a, t);
      let mudou = false;

      // Logo apos subir, da tempo dos agentes se reapresentarem antes de acusar queda.
      if (!(emGrace && !online)) {
        const antes = alertas.temAberto(a.id, 'offline');
        alertas.avaliar(a, online);
        mudou = antes === online; // abriu ou fechou incidente de queda
      }

      if (snapshot) {
        const ult = a.historico[a.historico.length - 1];
        if (a.historico.length > 0 && online !== ult) {
          a.desde = t;
          a.eventos.push(t);
          mudou = true;
        }
        a.historico.push(online);
        if (a.historico.length > HISTORICO_MAX) a.historico.shift();
        a.eventos = a.eventos.filter((e) => t - e <= EVENTOS_JANELA_MS);
      }
      if (mudou) aoMudar(visao(a, t));
    }
  }

  // Grava metricas e estado dos agentes em uma unica transacao.
  function flush() {
    if (!fila.length && !sujos.size) return;
    const linhas = fila.splice(0, fila.length);
    const ids = [...sujos];
    sujos.clear();
    try {
      transacao(db, () => {
        for (const l of linhas) sql.insMetrica.run(...l);
        for (const id of ids) {
          const a = mem.get(id);
          if (!a) continue;
          sql.estado.run(a.nome, a.host, a.ip, a.so, a.versao, a.ultimoSinal, a.ultimoTs,
            json({ cpu: a.cpu, ram: a.ram, disco: a.disco, rx: a.rx, tx: a.tx, uptime: a.uptime, hw: a.hw, discos: a.discos, docker: a.docker, containers: a.containers, servicos: a.servicos, relogioMs: a.relogioMs }),
            id);
        }
      });
    } catch (e) {
      log.error('Falha ao gravar no banco:', e.message);
      // devolve pra fila e tenta de novo no proximo ciclo
      fila.unshift(...linhas.slice(-FILA_MAX));
      for (const id of ids) sujos.add(id);
    }
  }

  function podar() {
    const t = agora();
    let apagadas = 0;
    const corte = t - cfg.retencaoDias * 24 * 3600 * 1000;
    for (let i = 0; i < 100; i++) {
      const n = Number(sql.podaMetricas.run(corte).changes);
      apagadas += n;
      if (n < 10000) break;
    }
    incidentes.podar(t - cfg.retencaoIncidentesDias * 24 * 3600 * 1000);
    sql.podaProv.run(t - 7 * 24 * 3600 * 1000);
    return apagadas;
  }

  // ---------- consultas ----------

  function historico(id, { de, ate, passo } = {}) {
    const t = agora();
    ate = Number.isFinite(ate) ? ate : t;
    de = Number.isFinite(de) ? de : ate - 3600 * 1000;
    de = Math.max(de, t - cfg.retencaoDias * 24 * 3600 * 1000);
    if (de >= ate) return { passoSeg: 0, pontos: [] };
    // no maximo ~1000 pontos, e nunca menos que o intervalo das amostras
    const minimo = Math.ceil((ate - de) / 1000 / 1000);
    const passoSeg = Math.max(Number.isFinite(passo) ? Math.floor(passo) : 0, minimo, cfg.intervaloSeg);
    const bucket = passoSeg * 1000;
    const pontos = db.prepare(
      `SELECT (ts / ?) * ? AS t, AVG(cpu) AS cpu, MAX(cpu) AS cpuMax, AVG(ram) AS ram, AVG(disco) AS disco,
              AVG(rx) AS rx, AVG(tx) AS tx
         FROM metricas WHERE agente_id = ? AND ts BETWEEN ? AND ?
        GROUP BY t ORDER BY t`
    ).all(bucket, bucket, id, de, ate);
    for (const p of pontos) for (const k of Object.keys(p)) if (k !== 't' && p[k] != null) p[k] = Math.round(p[k] * 10) / 10;
    return { passoSeg, pontos };
  }

  function listarVisoes() {
    const t = agora();
    return [...mem.values()]
      .filter((a) => !a.revogadoEm && a.ultimoSinal != null)
      .map((a) => visao(a, t))
      .sort((x, y) => x.nome.localeCompare(y.nome));
  }

  function listarAdmin() {
    return [...mem.values()].map((a) => ({
      id: a.id, nome: a.nome, host: a.host, ip: a.ip, versao: a.versao,
      criadoEm: a.criadoEm, revogadoEm: a.revogadoEm, ultimoSinal: a.ultimoSinal,
      online: !a.revogadoEm && estaOnline(a), limites: limitesEfetivos(a),
    }));
  }

  return {
    ErroApi, carregar,
    provisionar, registrar, autenticar, rotacionar, rotacionarAdmin, revogar, excluir, definirLimites,
    heartbeat, receberMetricas,
    avaliarTodos, flush, podar,
    historico, listarVisoes, listarAdmin,
    obter: (id) => mem.get(id) || null,
    visao, detalhe, limitesEfetivos,
  };
}

module.exports = { criarServico, ErroApi, LIMITES_PADRAO };
