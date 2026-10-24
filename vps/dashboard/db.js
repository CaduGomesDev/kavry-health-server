// Banco SQLite (node:sqlite, embutido no Node: sem modulo nativo pra compilar).
// As migracoes so criam coisas novas; nunca apagam tabelas nem dados.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const MIGRACOES = [
  // v1
  `
  CREATE TABLE agentes (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    machine_hash TEXT,
    host TEXT, ip TEXT, so TEXT, versao TEXT,
    token_hash TEXT NOT NULL,
    token_ant_hash TEXT,
    token_ant_expira INTEGER,
    criado_em INTEGER NOT NULL,
    revogado_em INTEGER,
    ultimo_sinal INTEGER,
    ultimo_ts INTEGER,
    limites TEXT,
    estado TEXT
  );
  CREATE UNIQUE INDEX agentes_machine ON agentes(machine_hash)
    WHERE revogado_em IS NULL AND machine_hash IS NOT NULL;

  CREATE TABLE provisionamentos (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    nome TEXT,
    criado_em INTEGER NOT NULL,
    expira_em INTEGER NOT NULL,
    usado_em INTEGER,
    agente_id TEXT
  );

  CREATE TABLE metricas (
    agente_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    cpu REAL, ram REAL, disco REAL,
    rx REAL, tx REAL,
    uptime INTEGER
  );
  CREATE UNIQUE INDEX metricas_agente_ts ON metricas(agente_id, ts);
  CREATE INDEX metricas_ts ON metricas(ts);

  CREATE TABLE incidentes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agente_id TEXT NOT NULL,
    tipo TEXT NOT NULL,
    inicio INTEGER NOT NULL,
    fim INTEGER,
    pico REAL,
    detalhe TEXT
  );
  CREATE INDEX incidentes_agente ON incidentes(agente_id, inicio);
  CREATE INDEX incidentes_abertos ON incidentes(fim) WHERE fim IS NULL;
  `,
];

function abrirBanco(caminho) {
  if (caminho !== ':memory:') fs.mkdirSync(path.dirname(caminho), { recursive: true });
  const db = new DatabaseSync(caminho);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

  const versao = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = versao; v < MIGRACOES.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRACOES[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}

function transacao(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { abrirBanco, transacao };
