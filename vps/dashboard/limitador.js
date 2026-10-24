// Rate limit simples em memoria (janela fixa por chave). Suficiente pra uma
// instancia so; sem dependencia extra.

function criarLimitador({ max, janelaMs, agora = Date.now }) {
  const contagem = new Map(); // chave -> { n, fim }

  function limpar() {
    const t = agora();
    for (const [k, v] of contagem) if (v.fim <= t) contagem.delete(k);
  }
  const faxina = setInterval(limpar, Math.max(janelaMs, 10_000));
  faxina.unref();

  function entrada(chave) {
    const t = agora();
    let e = contagem.get(chave);
    if (!e || e.fim <= t) {
      e = { n: 0, fim: t + janelaMs };
      contagem.set(chave, e);
    }
    return e;
  }

  return {
    // Conta uma tentativa. Devolve { ok, retryApos } (segundos).
    tentar(chave) {
      const e = entrada(chave);
      e.n++;
      return { ok: e.n <= max, retryApos: Math.max(1, Math.ceil((e.fim - agora()) / 1000)) };
    },
    // Pra limitar falhas (login/token errado): bloqueado() so consulta e
    // falha() conta uma falha.
    bloqueado(chave) {
      const e = contagem.get(chave);
      if (!e || e.fim <= agora() || e.n < max) return { bloqueado: false, retryApos: 0 };
      return { bloqueado: true, retryApos: Math.max(1, Math.ceil((e.fim - agora()) / 1000)) };
    },
    falha(chave) { entrada(chave).n++; },
    parar() { clearInterval(faxina); },
  };
}

module.exports = { criarLimitador };
