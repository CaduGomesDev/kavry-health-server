// Log em stdout (journald no Linux) e, opcionalmente, em arquivo com rotacao
// simples. Qualquer token que apareca no texto e mascarado.
const fs = require('fs');
const path = require('path');

const PADRAO_TOKEN = /hs[ap]\.[0-9a-f]{16}\.[A-Za-z0-9_-]{20,}/g;

function criarLog({ arquivo = '', maxBytes = 1024 * 1024, segredos = () => [], saida = console } = {}) {
  function mascarar(texto) {
    let t = String(texto).replace(PADRAO_TOKEN, 'hs*.***');
    for (const s of segredos()) if (s && s.length >= 8) t = t.split(s).join('***');
    return t;
  }

  function gravar(nivel, partes) {
    const msg = mascarar(partes.map((p) => (p instanceof Error ? p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' '));
    const linha = `${new Date().toISOString()} ${nivel} ${msg}`;
    (nivel === 'ERRO' ? saida.error : saida.log)(linha);
    if (!arquivo) return;
    try {
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      try {
        if (fs.statSync(arquivo).size > maxBytes) fs.renameSync(arquivo, arquivo + '.1');
      } catch (e) { /* arquivo ainda nao existe */ }
      fs.appendFileSync(arquivo, linha + '\n', { mode: 0o600 });
    } catch (e) { /* log nunca derruba o agente */ }
  }

  return {
    info: (...p) => gravar('INFO', p),
    aviso: (...p) => gravar('AVISO', p),
    erro: (...p) => gravar('ERRO', p),
    mascarar,
  };
}

module.exports = { criarLog };
