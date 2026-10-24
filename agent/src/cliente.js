// Cliente HTTPS do agente + politica de retry (backoff exponencial com jitter).

// tentativa 1 -> ~base, 2 -> ~2*base ... ate max. Jitter "equal": metade fixa,
// metade aleatoria, pra os agentes nao baterem no servidor todos juntos.
function calcularEspera(tentativa, { baseMs = 2000, maxMs = 300_000, aleatorio = Math.random } = {}) {
  const teto = Math.min(maxMs, baseMs * 2 ** Math.max(0, tentativa - 1));
  return Math.round(teto / 2 + aleatorio() * (teto / 2));
}

function criarCliente({ servidor, getToken, fetchFn = fetch, timeoutMs = 15_000, versao = '' }) {
  // Devolve { status, dados } ou lanca em erro de rede/timeout.
  async function chamar(metodo, caminho, corpo) {
    const resp = await fetchFn(servidor + caminho, {
      method: metodo,
      headers: {
        Authorization: `Bearer ${getToken()}`,
        'Content-Type': 'application/json',
        'User-Agent': `health-agent/${versao}`,
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error', // nunca manda o token para outro endereco
    });
    let dados = null;
    try { dados = await resp.json(); } catch (e) { /* corpo vazio ou nao-JSON */ }
    return { status: resp.status, dados, retryApos: Number(resp.headers.get('retry-after')) || 0 };
  }
  return {
    metricas: (payload) => chamar('POST', '/api/agents/metrics', payload),
    heartbeat: (payload) => chamar('POST', '/api/agents/heartbeat', payload),
    rotacionar: () => chamar('POST', '/api/agents/rotate', {}),
  };
}

// Registro (usa o token de provisionamento, ainda sem token de agente).
async function registrar({ servidor, tokenProv, corpo, fetchFn = fetch, timeoutMs = 20_000 }) {
  const resp = await fetchFn(servidor + '/api/agents/register', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenProv}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
  });
  let dados = null;
  try { dados = await resp.json(); } catch (e) { /* ignora */ }
  if (resp.status !== 201) {
    throw new Error(`registro recusado (HTTP ${resp.status}${dados && dados.erro ? ' ' + dados.erro : ''}${dados && dados.mensagem ? ': ' + dados.mensagem : ''})`);
  }
  return dados;
}

module.exports = { criarCliente, registrar, calcularEspera };
