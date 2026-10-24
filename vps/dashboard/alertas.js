// Decide quando avisar que um PC caiu, voltou ou passou de um limite. Roda no
// servidor, entao funciona com o painel fechado. So avisa na virada de estado
// e registra cada episodio como incidente (quando ha `incidentes`).

function formatarDuracao(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}min`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

const ROTULO = { cpu: 'CPU', ram: 'RAM', disco: 'Disco' };
const HISTERESE = 5; // pontos percentuais abaixo do limite pra considerar normalizado

// incidentes (opcional): { abrir({agenteId, tipo, inicio, detalhe}) -> id, fechar(id, fim, pico) }
function criarAlertas({ enviar, agora = Date.now, incidentes = null }) {
  // "<id>|<tipo>" -> { inicio, incidenteId, pico }  (so existe enquanto o incidente estiver aberto)
  const abertos = new Map();
  // "<id>|<tipo>" -> amostras consecutivas acima do limite, ainda sem alertar
  const acima = new Map();

  const chave = (id, tipo) => `${id}|${tipo}`;
  const avisar = (msg) => { Promise.resolve(enviar(msg)).catch(() => {}); };

  function abrir(pc, tipo, inicio, detalhe, pico) {
    const incidenteId = incidentes ? incidentes.abrir({ agenteId: pc.id, tipo, inicio, detalhe, pico }) : null;
    abertos.set(chave(pc.id, tipo), { inicio, incidenteId, pico });
  }
  function fechar(pc, tipo, fim) {
    const k = chave(pc.id, tipo);
    const a = abertos.get(k);
    abertos.delete(k);
    if (incidentes && a && a.incidenteId != null) incidentes.fechar(a.incidenteId, fim, a.pico);
    return a;
  }

  return {
    // Recarrega incidentes abertos no banco (apos reiniciar o servidor),
    // pra nao avisar de novo algo que ja foi avisado.
    restaurar(lista) {
      for (const i of lista) abertos.set(chave(i.agente_id, i.tipo), { inicio: i.inicio, incidenteId: i.id, pico: i.pico });
    },

    temAberto(id, tipo) { return abertos.has(chave(id, tipo)); },

    // Servidor revogado/removido: fecha tudo sem avisar ninguem.
    esquecer(pc) {
      for (const tipo of ['offline', 'cpu', 'ram', 'disco']) {
        if (abertos.has(chave(pc.id, tipo))) fechar(pc, tipo, agora());
        acima.delete(chave(pc.id, tipo));
      }
    },

    // Queda/volta por falta de heartbeat. pc: { id, nome, ultimoSinal }.
    avaliar(pc, online) {
      const caido = abertos.has(chave(pc.id, 'offline'));
      if (!online && !caido) {
        abrir(pc, 'offline', pc.ultimoSinal, null, null);
        avisar(`🔴 ${pc.nome} desligou (sem sinal há ${formatarDuracao(agora() - pc.ultimoSinal)})`);
      } else if (online && caido) {
        const a = fechar(pc, 'offline', agora());
        avisar(`🟢 ${pc.nome} ligou (ficou ${formatarDuracao(agora() - a.inicio)} fora do ar)`);
      }
    },

    // Limites de CPU/RAM/disco. Chamar uma vez por amostra recebida.
    // limites: { cpu, ram, disco, amostras } (null desliga aquela metrica).
    avaliarLimites(pc, limites) {
      const n = limites.amostras || 1;
      for (const tipo of ['cpu', 'ram', 'disco']) {
        const limite = limites[tipo];
        const valor = pc[tipo];
        const k = chave(pc.id, tipo);
        const aberto = abertos.get(k);

        if (limite == null || valor == null || valor < 0) {
          acima.delete(k);
          continue;
        }

        if (valor >= limite) {
          if (aberto) {
            aberto.pico = Math.max(aberto.pico || 0, valor);
            continue;
          }
          const c = (acima.get(k) || 0) + 1;
          if (c >= n) {
            acima.delete(k);
            abrir(pc, tipo, agora(), `${ROTULO[tipo]} em ${valor}% (limite ${limite}%)`, valor);
            avisar(`⚠️ ${pc.nome}: ${ROTULO[tipo]} em ${valor}% (limite ${limite}%)`);
          } else {
            acima.set(k, c);
          }
        } else {
          acima.delete(k);
          if (aberto && valor < limite - HISTERESE) {
            const a = fechar(pc, tipo, agora());
            avisar(`✅ ${pc.nome}: ${ROTULO[tipo]} normalizou (${valor}%, pico ${a.pico}%, ${formatarDuracao(agora() - a.inicio)})`);
          }
        }
      }
    },
  };
}

module.exports = { criarAlertas, formatarDuracao };
