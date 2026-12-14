// Rotas HTTP: API dos agentes (Bearer), API do painel, SSE e arquivos do instalador.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const T = require('./tokens');
const { ErroApi } = require('./agentes');
const { criarLimitador } = require('./limitador');
const { validarRegistro, validarMetricas, validarLimites } = require('./validar');

const ID_VALIDO = /^[0-9a-f]{16}$/;
const MAX_SSE = 100;

function igual(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Arquivos do agente servidos aos instaladores: relpath -> { abs, hash }.
function indexarAgente(dir) {
  const arquivos = new Map();
  if (!dir || !fs.existsSync(dir)) return arquivos;
  const ignorar = new Set(['node_modules', 'test', '.git']);
  (function varrer(atual, rel) {
    for (const ent of fs.readdirSync(atual, { withFileTypes: true })) {
      if (ignorar.has(ent.name) || ent.name.startsWith('.') || ent.name.endsWith('.test.js')) continue;
      const abs = path.join(atual, ent.name);
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) varrer(abs, r);
      else if (ent.isFile()) arquivos.set(r, { abs, hash: crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex') });
    }
  })(dir, '');
  return arquivos;
}

function criarApp({ servico, incidentes, telegram, config, publicDir, log = console }) {
  const cfg = {
    dashUser: '', dashPass: '', exigirHttps: true, trustProxy: 1, publicUrl: '', agentDir: '',
    ...config,
  };
  const painelProtegido = Boolean(cfg.dashUser && cfg.dashPass);

  const limFalha = criarLimitador({ max: 20, janelaMs: 60_000 }); // credenciais erradas, por IP
  const limRegistro = criarLimitador({ max: 10, janelaMs: 60_000 }); // tentativas de registro, por IP
  const limAgente = criarLimitador({ max: 30, janelaMs: 60_000 }); // heartbeat+metricas, por agente
  const limAdmin = criarLimitador({ max: 60, janelaMs: 60_000 }); // operacoes de admin, por IP

  const arquivosAgente = indexarAgente(cfg.agentDir);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', cfg.trustProxy);

  // ---------- SSE ----------
  const clientes = new Set();
  const hub = {
    get total() { return clientes.size; },
    publicar(evento, dados) {
      if (!clientes.size) return;
      const msg = `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
      for (const res of clientes) res.write(msg);
    },
    fechar() { for (const res of clientes) res.end(); clientes.clear(); },
  };
  const keepalive = setInterval(() => { for (const res of clientes) res.write(': ping\n\n'); }, 20_000);
  keepalive.unref();

  // ---------- helpers ----------
  const rota = (fn) => (req, res, next) => {
    try {
      const r = fn(req, res, next);
      if (r && typeof r.catch === 'function') r.catch(next);
    } catch (e) { next(e); }
  };
  const json = express.json({ limit: '128kb' });

  function erroJson(res, status, codigo, mensagem, extra = {}) {
    return res.status(status).json({ erro: codigo, mensagem, ...extra });
  }

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // Arquivos publicos do agente (nao tem segredo): os instaladores baixam daqui.
  app.get('/agent/SHA256SUMS', (req, res) => {
    res.type('text/plain').set('Cache-Control', 'no-cache')
      .send([...arquivosAgente].map(([rel, a]) => `${a.hash}  ${rel}`).join('\n') + '\n');
  });
  app.get('/agent/*', (req, res) => {
    const a = arquivosAgente.get(req.params[0]);
    if (!a) return res.sendStatus(404);
    res.type(path.extname(a.abs) === '.json' ? 'application/json' : 'text/plain').set('Cache-Control', 'no-cache').send(fs.readFileSync(a.abs));
  });

  // ---------- autenticacao do painel (Basic, opcional) ----------
  const PUBLICOS = /^\/(manifest\.json|logo\.svg|icons\/[\w.-]+)$/;

  function painelAuth(req, res, next) {
    if (!painelProtegido) return next();
    const bloqueio = limFalha.bloqueado(req.ip);
    if (bloqueio.bloqueado) return res.set('Retry-After', bloqueio.retryApos).sendStatus(429);
    const [tipo, cred] = (req.headers.authorization || '').split(' ');
    if (tipo === 'Basic' && cred) {
      const dec = Buffer.from(cred, 'base64').toString('utf8');
      const i = dec.indexOf(':');
      if (i >= 0 && igual(dec.slice(0, i), cfg.dashUser) && igual(dec.slice(i + 1), cfg.dashPass)) return next();
      limFalha.falha(req.ip);
    }
    res.set('WWW-Authenticate', 'Basic realm="Health Server", charset="UTF-8"').sendStatus(401);
  }

  // ---------- API dos agentes ----------
  const agentes = express.Router();

  agentes.use((req, res, next) => {
    if (cfg.exigirHttps && !req.secure) {
      return erroJson(res, 400, 'https_obrigatorio', 'Esta API so aceita HTTPS (o proxy deve enviar X-Forwarded-Proto)');
    }
    next();
  });

  function autenticarAgente(req, res, next) {
    const bloqueio = limFalha.bloqueado(req.ip);
    if (bloqueio.bloqueado) return res.set('Retry-After', bloqueio.retryApos) && erroJson(res, 429, 'muitas_tentativas', 'Muitas tentativas invalidas');
    const r = servico.autenticar(T.extrairBearer(req));
    if (r.erro) {
      limFalha.falha(req.ip);
      return erroJson(res, 401, r.erro, r.erro === 'token_revogado' ? 'Este agente foi revogado' : 'Token invalido');
    }
    const lim = limAgente.tentar(r.agente.id);
    if (!lim.ok) return res.set('Retry-After', lim.retryApos) && erroJson(res, 429, 'limite_taxa', 'Muitas requisicoes', { retry_apos: lim.retryApos });
    req.agente = r.agente;
    next();
  }

  agentes.post('/register', (req, res, next) => {
    const bloqueio = limFalha.bloqueado(req.ip);
    const lim = limRegistro.tentar(req.ip);
    if (bloqueio.bloqueado || !lim.ok) {
      return res.set('Retry-After', lim.retryApos) && erroJson(res, 429, 'limite_taxa', 'Muitas tentativas de registro');
    }
    next();
  }, express.json({ limit: '8kb' }), rota((req, res) => {
    const v = validarRegistro(req.body);
    if (!v.ok) return erroJson(res, 400, 'payload_invalido', 'Payload invalido', { detalhes: v.erros });
    let r;
    try {
      r = servico.registrar(T.extrairBearer(req), v.valor);
    } catch (e) {
      if (e instanceof ErroApi && e.status === 401) limFalha.falha(req.ip);
      throw e;
    }
    log.log(`Agente registrado: ${r.agenteId}${r.reinstalado ? ' (reinstalacao)' : ''}`);
    res.status(201).json({ agent_id: r.agenteId, token: r.token, reinstalado: r.reinstalado, intervalo_seg: 10, server_time: Date.now() });
  }));

  agentes.post('/heartbeat', autenticarAgente, json, rota((req, res) => {
    const v = validarMetricas(req.body || {});
    if (!v.ok) return erroJson(res, 400, 'payload_invalido', 'Payload invalido', { detalhes: v.erros });
    res.json(servico.heartbeat(req.agente, v.valor));
  }));

  agentes.post('/metrics', autenticarAgente, json, rota((req, res) => {
    const v = validarMetricas(req.body);
    if (!v.ok) return erroJson(res, 400, 'payload_invalido', 'Payload invalido', { detalhes: v.erros });
    res.json(servico.receberMetricas(req.agente, v.valor));
  }));

  agentes.post('/rotate', autenticarAgente, rota((req, res) => {
    const token = servico.rotacionar(req.agente);
    log.log(`Token rotacionado: ${req.agente.id}`);
    res.json({ token, server_time: Date.now() });
  }));

  // Leitura: o proprio agente (Bearer) ou quem passa pelo login do painel.
  function leituraAgente(req, res, next) {
    if (!ID_VALIDO.test(req.params.id)) return erroJson(res, 404, 'nao_encontrado', 'Servidor nao encontrado');
    const bearer = T.extrairBearer(req);
    if (!bearer) return painelAuth(req, res, next);
    const r = servico.autenticar(bearer);
    if (r.erro) {
      limFalha.falha(req.ip);
      return erroJson(res, 401, r.erro, 'Token invalido');
    }
    if (r.agente.id !== req.params.id) return erroJson(res, 403, 'proibido', 'Token de outro servidor');
    next();
  }
  function obterAgente(req, res) {
    const a = servico.obter(req.params.id);
    if (!a || a.revogadoEm || a.ultimoSinal == null) { erroJson(res, 404, 'nao_encontrado', 'Servidor nao encontrado'); return null; }
    return a;
  }

  agentes.get('/:id/status', leituraAgente, rota((req, res) => {
    const a = obterAgente(req, res);
    if (a) res.json(servico.detalhe(a));
  }));

  agentes.get('/:id/metrics', leituraAgente, rota((req, res) => {
    const a = obterAgente(req, res);
    if (!a) return;
    const num = (v) => (v === undefined || v === '' ? NaN : Number(v));
    res.json({ id: a.id, ...servico.historico(a.id, { de: num(req.query.de), ate: num(req.query.ate), passo: num(req.query.passo) }) });
  }));

  app.use('/api/agents', agentes);

  // ---------- daqui pra baixo exige o login do painel (se configurado) ----------
  app.use((req, res, next) => {
    if (PUBLICOS.test(req.path)) return next();
    painelAuth(req, res, next);
  });

  app.use(express.static(publicDir));

  app.get('/api/pcs', (req, res) => {
    res.json({ servidor: true, telegram: telegram.ativo, agora: Date.now(), pcs: servico.listarVisoes() });
  });

  app.get('/api/incidentes', (req, res) => {
    const horas = Number(req.query.horas);
    if (Number.isFinite(horas) && horas > 0) {
      const desde = Date.now() - Math.min(horas, 720) * 3600 * 1000;
      return res.json({ agora: Date.now(), desde, incidentes: incidentes.desde(desde) });
    }
    res.json({ incidentes: incidentes.recentesTodos(100) });
  });

  app.get('/api/stream', (req, res) => {
    if (clientes.size >= MAX_SSE) return res.sendStatus(503);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 3000\nevent: snapshot\ndata: ${JSON.stringify({ telegram: telegram.ativo, agora: Date.now(), pcs: servico.listarVisoes() })}\n\n`);
    clientes.add(res);
    req.on('close', () => clientes.delete(res));
  });

  // ---------- admin (so com login do painel configurado) ----------
  const admin = express.Router();
  admin.use((req, res, next) => {
    if (!painelProtegido) return erroJson(res, 403, 'admin_desativado', 'Defina DASHBOARD_USER e DASHBOARD_PASS (ou use o CLI: node admin.js)');
    const lim = limAdmin.tentar(req.ip);
    if (!lim.ok) return res.set('Retry-After', lim.retryApos) && erroJson(res, 429, 'limite_taxa', 'Muitas requisicoes');
    if (req.method !== 'GET') {
      // Defesa contra CSRF: o navegador manda o login sozinho, entao so aceita JSON
      // (que um formulario de outro site nao consegue enviar) de mesma origem.
      const site = req.headers['sec-fetch-site'];
      if (!req.is('application/json') || (site && site !== 'same-origin' && site !== 'none')) {
        return erroJson(res, 403, 'proibido', 'Requisicao nao permitida');
      }
    }
    next();
  });
  admin.use(json);

  function baseUrl(req) {
    return (cfg.publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  }

  admin.post('/provisionamentos', rota((req, res) => {
    const b = req.body || {};
    const nome = typeof b.nome === 'string' ? b.nome.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '';
    const ttl = b.ttl_horas === undefined ? 24 : Number(b.ttl_horas);
    if (!Number.isFinite(ttl) || ttl <= 0 || ttl > 720) return erroJson(res, 400, 'payload_invalido', 'ttl_horas deve estar entre 0 e 720');
    const p = servico.provisionar({ nome, ttlHoras: ttl });
    const base = baseUrl(req);
    res.status(201).json({
      token: p.token,
      expira_em: p.expiraEm,
      linux: `curl -fsSL ${base}/agent/install.sh | sudo bash -s -- --server ${base} --token ${p.token}`,
      windows: `powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm ${base}/agent/install.ps1))) -Server ${base} -Token ${p.token}"`,
    });
  }));

  admin.get('/agentes', (req, res) => res.json({ agentes: servico.listarAdmin() }));

  admin.post('/agentes/:id/revogar', rota((req, res) => {
    servico.revogar(req.params.id);
    res.json({ ok: true });
  }));

  admin.delete('/agentes/:id', rota((req, res) => {
    servico.excluir(req.params.id);
    log.log(`Servidor excluido: ${req.params.id}`);
    res.json({ ok: true });
  }));

  admin.post('/agentes/:id/rotacionar', rota((req, res) => {
    res.json({ token: servico.rotacionarAdmin(req.params.id) });
  }));

  admin.put('/agentes/:id/limites', rota((req, res) => {
    const v = validarLimites(req.body);
    if (!v.ok) return erroJson(res, 400, 'payload_invalido', 'Payload invalido', { detalhes: v.erros });
    res.json({ limites: servico.definirLimites(req.params.id, v.valor) });
  }));

  app.use('/api/admin', admin);

  // ---------- erros ----------
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ErroApi) return erroJson(res, err.status, err.codigo, err.message, err.extra);
    if (err.type === 'entity.parse.failed') return erroJson(res, 400, 'json_invalido', 'JSON invalido');
    if (err.type === 'entity.too.large') return erroJson(res, 413, 'payload_grande', 'Payload grande demais');
    log.error('Erro interno:', err.message);
    erroJson(res, 500, 'erro_interno', 'Erro interno');
  });

  return {
    app,
    hub,
    parar() { clearInterval(keepalive); limFalha.parar(); limRegistro.parar(); limAgente.parar(); limAdmin.parar(); hub.fechar(); },
  };
}

module.exports = { criarApp };
