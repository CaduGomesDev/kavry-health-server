// Historico de incidentes (queda, CPU, RAM, disco) no banco.

function criarIncidentes(db) {
  const ins = db.prepare('INSERT INTO incidentes (agente_id, tipo, inicio, pico, detalhe) VALUES (?, ?, ?, ?, ?)');
  const fecha = db.prepare('UPDATE incidentes SET fim = ?, pico = ? WHERE id = ? AND fim IS NULL');
  const abertos = db.prepare('SELECT id, agente_id, tipo, inicio, pico FROM incidentes WHERE fim IS NULL');
  const recentes = db.prepare('SELECT id, tipo, inicio, fim, pico, detalhe FROM incidentes WHERE agente_id = ? ORDER BY inicio DESC LIMIT ?');
  const colunas = 'i.id, i.agente_id, a.nome, i.tipo, i.inicio, i.fim, i.pico, i.detalhe';
  const recentesTodos = db.prepare(`SELECT ${colunas} FROM incidentes i LEFT JOIN agentes a ON a.id = i.agente_id ORDER BY i.inicio DESC LIMIT ?`);
  // Incidentes que comecaram ou terminaram depois de `desde` (alimenta o OPERATIONS.LOG).
  const desdeTs = db.prepare(`SELECT ${colunas} FROM incidentes i LEFT JOIN agentes a ON a.id = i.agente_id WHERE i.inicio >= ? OR i.fim >= ? ORDER BY i.inicio DESC LIMIT ?`);
  const quedas = db.prepare("SELECT agente_id, inicio, fim FROM incidentes WHERE tipo = 'offline' AND (inicio > ? OR fim > ?)");
  const ultimaVolta = db.prepare("SELECT agente_id, MAX(fim) AS fim FROM incidentes WHERE tipo = 'offline' AND fim IS NOT NULL GROUP BY agente_id");
  const poda = db.prepare('DELETE FROM incidentes WHERE fim IS NOT NULL AND fim < ?');

  return {
    abrir({ agenteId, tipo, inicio, detalhe = null, pico = null }) {
      return Number(ins.run(agenteId, tipo, inicio, pico, detalhe).lastInsertRowid);
    },
    fechar(id, fim, pico = null) { fecha.run(fim, pico, id); },
    abertos: () => abertos.all(),
    recentes: (agenteId, limite = 20) => recentes.all(agenteId, limite),
    recentesTodos: (limite = 50) => recentesTodos.all(limite),
    desde: (desde, limite = 500) => desdeTs.all(desde, desde, limite),
    quedasDesde: (desde) => quedas.all(desde, desde),
    ultimaVolta: () => ultimaVolta.all(),
    podar: (antesDe) => Number(poda.run(antesDe).changes),
  };
}

module.exports = { criarIncidentes };
