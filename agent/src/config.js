// Leitura e gravacao do config.json do agente (guarda o token: permissao restrita).
const fs = require('fs');
const os = require('os');
const path = require('path');

function caminhoPadrao() {
  if (process.env.HEALTH_AGENT_CONFIG) return process.env.HEALTH_AGENT_CONFIG;
  if (process.platform === 'win32') return path.join(process.env.ProgramData || 'C:\\ProgramData', 'HealthAgent', 'config.json');
  return '/etc/health-agent/config.json';
}

const PADROES = {
  interval_sec: 10,
  services: [],
  docker: true,
  allow_insecure: false,
};

function lerConfig(caminho) {
  const bruto = JSON.parse(fs.readFileSync(caminho, 'utf8'));
  return { ...PADROES, ...bruto, caminho };
}

// Grava de forma atomica (arquivo temporario + rename), sempre 0600.
function gravarConfig(caminho, dados) {
  const { caminho: _ignorar, ...limpo } = dados;
  fs.mkdirSync(path.dirname(caminho), { recursive: true });
  const tmp = `${caminho}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(limpo, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, caminho);
}

// HTTPS e obrigatorio, salvo localhost ou allow_insecure (so pra testes).
function validarUrlServidor(url, { allowInsecure = false } = {}) {
  let u;
  try { u = new URL(url); } catch (e) { throw new Error('URL do servidor invalida'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (local || allowInsecure))) {
    throw new Error('O servidor deve usar https:// (http so e aceito para localhost ou com allow_insecure)');
  }
  return u.origin;
}

function validarConfig(cfg) {
  if (!cfg.server || !cfg.token || !cfg.agent_id) throw new Error('config incompleto (server, agent_id e token sao obrigatorios): execute o registro');
  cfg.server = validarUrlServidor(cfg.server, { allowInsecure: cfg.allow_insecure });
  const i = Number(cfg.interval_sec);
  cfg.interval_sec = Number.isFinite(i) ? Math.min(300, Math.max(5, i)) : 10;
  if (!Array.isArray(cfg.services)) cfg.services = [];
  cfg.services = cfg.services.filter((s) => typeof s === 'string' && /^[\w.@:-]{1,64}$/.test(s)).slice(0, 50);
  if (!cfg.name) cfg.name = os.hostname();
  return cfg;
}

module.exports = { caminhoPadrao, lerConfig, gravarConfig, validarConfig, validarUrlServidor };
