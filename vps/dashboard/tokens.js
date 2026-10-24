// Tokens: "<prefixo>.<id>.<segredo>". O segredo tem 256 bits aleatorios, entao
// SHA-256 basta pra guardar (nao precisa de hash lento). So o hash vai pro banco.
const crypto = require('crypto');

const PREFIXO_AGENTE = 'hsa';
const PREFIXO_PROV = 'hsp';

function sha256(texto) {
  return crypto.createHash('sha256').update(texto).digest('hex');
}

function gerarId() {
  return crypto.randomBytes(8).toString('hex');
}

function gerarToken(prefixo, id) {
  const token = `${prefixo}.${id}.${crypto.randomBytes(32).toString('base64url')}`;
  return { token, hash: sha256(token) };
}

// Devolve { id } se o formato do token for valido pro prefixo, senao null.
function interpretar(token, prefixo) {
  if (typeof token !== 'string' || token.length > 128) return null;
  const partes = token.split('.');
  if (partes.length !== 3 || partes[0] !== prefixo) return null;
  if (!/^[0-9a-f]{16}$/.test(partes[1]) || !/^[A-Za-z0-9_-]{40,50}$/.test(partes[2])) return null;
  return { id: partes[1] };
}

function hashConfere(token, hashGuardado) {
  if (!hashGuardado) return false;
  const a = Buffer.from(sha256(token), 'hex');
  const b = Buffer.from(hashGuardado, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function extrairBearer(req) {
  const h = req.headers.authorization || '';
  const m = /^Bearer ([^\s]+)$/.exec(h);
  return m ? m[1] : null;
}

module.exports = {
  PREFIXO_AGENTE, PREFIXO_PROV,
  sha256, gerarId, gerarToken, interpretar, hashConfere, extrairBearer,
};
