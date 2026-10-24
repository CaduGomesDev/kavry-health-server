// Envio de mensagens pelo bot do Telegram. Sem dependencias: usa o fetch do Node.
// O token vai na URL, entao nunca logamos a URL nem a mensagem de erro da rede.

function criarTelegram({ token, chatId, fetchFn = fetch, esperaMs = 1000, tentativas = 3 }) {
  const ativo = Boolean(token && chatId);

  async function enviar(texto) {
    if (!ativo) return false;
    for (let i = 1; i <= tentativas; i++) {
      try {
        const resp = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: texto, disable_web_page_preview: true }),
          signal: AbortSignal.timeout(10000),
        });
        if (resp.ok) return true;
        // 4xx (exceto 429) nao melhora tentando de novo: token ou chat errado.
        if (resp.status !== 429 && resp.status < 500) {
          console.error(`Telegram recusou a mensagem (HTTP ${resp.status})`);
          return false;
        }
      } catch (e) {
        // sem e.message: pode conter a URL com o token
      }
      if (i < tentativas) await new Promise((r) => setTimeout(r, esperaMs * 2 ** (i - 1)));
    }
    console.error('Telegram: nao foi possivel enviar o alerta');
    return false;
  }

  return { ativo, enviar };
}

module.exports = { criarTelegram };
