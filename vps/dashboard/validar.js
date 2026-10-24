// Validacao dos payloads dos agentes. Nada que chega do agente e confiavel:
// campos desconhecidos sao descartados, tipos e tamanhos sao conferidos.

const CTRL = /[\u0000-\u001f\u007f]/g;

function limpar(v, max) {
  return String(v).replace(CTRL, '').trim().slice(0, max);
}

// Cada validador devolve o valor limpo ou lanca Error com a mensagem do campo.
function campoTexto(obj, nome, max, erros, { obrigatorio = false } = {}) {
  const v = obj[nome];
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) erros.push(`${nome}: obrigatorio`);
    return undefined;
  }
  if (typeof v !== 'string' && typeof v !== 'number') { erros.push(`${nome}: deve ser texto`); return undefined; }
  const t = limpar(v, max);
  return t || undefined;
}

function campoNumero(obj, nome, min, max, erros, { inteiro = false } = {}) {
  const v = obj[nome];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    erros.push(`${nome}: numero entre ${min} e ${max}`);
    return undefined;
  }
  return inteiro ? Math.floor(v) : Math.round(v * 100) / 100;
}

function lista(obj, nome, maxItens, erros) {
  const v = obj[nome];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > maxItens) {
    erros.push(`${nome}: lista com no maximo ${maxItens} itens`);
    return undefined;
  }
  return v;
}

function ehObjeto(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const PCT = [0, 100];
const BYTES = [0, 1e15];

function validarInfo(body, erros) {
  return {
    nome: campoTexto(body, 'nome', 40, erros),
    host: campoTexto(body, 'host', 60, erros),
    ip: campoTexto(body, 'ip', 45, erros),
    so: campoTexto(body, 'so', 80, erros),
    versao: campoTexto(body, 'versao', 20, erros),
  };
}

function validarRegistro(body) {
  const erros = [];
  if (!ehObjeto(body)) return { ok: false, erros: ['corpo deve ser um objeto JSON'] };
  const valor = validarInfo(body, erros);
  const machine = campoTexto(body, 'machine_id', 64, erros);
  if (machine !== undefined && !/^[0-9a-f]{64}$/.test(machine)) erros.push('machine_id: sha-256 em hexadecimal');
  valor.machine_id = machine;
  return erros.length ? { ok: false, erros } : { ok: true, valor };
}

function validarMetricas(body) {
  const erros = [];
  if (!ehObjeto(body)) return { ok: false, erros: ['corpo deve ser um objeto JSON'] };

  const v = validarInfo(body, erros);
  v.ts = campoNumero(body, 'ts', 0, 8.64e15, erros, { inteiro: true });
  v.uptime = campoNumero(body, 'uptime', 0, 1e10, erros, { inteiro: true });
  v.cpu = campoNumero(body, 'cpu', ...PCT, erros);
  v.ram = campoNumero(body, 'ram', ...PCT, erros);
  v.disco = campoNumero(body, 'disco', ...PCT, erros);

  if (body.rede !== undefined && body.rede !== null) {
    if (!ehObjeto(body.rede)) erros.push('rede: objeto { rx, tx } em bytes/s');
    else {
      v.rede = {
        rx: campoNumero(body.rede, 'rx', ...BYTES, erros),
        tx: campoNumero(body.rede, 'tx', ...BYTES, erros),
      };
    }
  }

  if (body.hw !== undefined && body.hw !== null) {
    if (!ehObjeto(body.hw)) erros.push('hw: objeto');
    else {
      v.hw = {
        cpu_modelo: campoTexto(body.hw, 'cpu_modelo', 80, erros),
        nucleos: campoNumero(body.hw, 'nucleos', 1, 4096, erros, { inteiro: true }),
        ram_total: campoNumero(body.hw, 'ram_total', ...BYTES, erros),
        disco_total: campoNumero(body.hw, 'disco_total', ...BYTES, erros),
      };
    }
  }

  const discos = lista(body, 'discos', 16, erros);
  if (discos) {
    v.discos = [];
    for (const d of discos) {
      if (!ehObjeto(d)) { erros.push('discos: itens devem ser objetos'); break; }
      const e = [];
      const item = {
        ponto: campoTexto(d, 'ponto', 60, e, { obrigatorio: true }),
        usado: campoNumero(d, 'usado', ...PCT, e),
        total: campoNumero(d, 'total', ...BYTES, e),
      };
      if (e.length) { erros.push(...e.map((m) => `discos[].${m}`)); break; }
      v.discos.push(item);
    }
  }

  // containers: null/ausente = docker indisponivel no host; [] = docker sem containers.
  const containers = lista(body, 'containers', 200, erros);
  if (containers) {
    v.containers = [];
    for (const c of containers) {
      if (!ehObjeto(c)) { erros.push('containers: itens devem ser objetos'); break; }
      const e = [];
      const item = {
        nome: campoTexto(c, 'nome', 64, e, { obrigatorio: true }),
        estado: campoTexto(c, 'estado', 20, e, { obrigatorio: true }),
        status: campoTexto(c, 'status', 80, e),
        imagem: campoTexto(c, 'imagem', 100, e),
      };
      if (e.length) { erros.push(...e.map((m) => `containers[].${m}`)); break; }
      v.containers.push(item);
    }
  }
  v.docker = body.docker === true || Array.isArray(body.containers);

  const servicos = lista(body, 'servicos', 50, erros);
  if (servicos) {
    v.servicos = [];
    for (const s of servicos) {
      if (!ehObjeto(s)) { erros.push('servicos: itens devem ser objetos'); break; }
      const e = [];
      const item = {
        nome: campoTexto(s, 'nome', 64, e, { obrigatorio: true }),
        ativo: s.ativo === true,
      };
      if (e.length) { erros.push(...e.map((m) => `servicos[].${m}`)); break; }
      v.servicos.push(item);
    }
  }

  return erros.length ? { ok: false, erros } : { ok: true, valor: v };
}

// Limites por servidor. null desliga o alerta daquela metrica.
function validarLimites(body) {
  const erros = [];
  if (!ehObjeto(body)) return { ok: false, erros: ['corpo deve ser um objeto JSON'] };
  const v = {};
  for (const k of ['cpu', 'ram', 'disco']) {
    if (body[k] === undefined) continue;
    v[k] = body[k] === null ? null : campoNumero(body, k, 1, 100, erros);
  }
  if (body.amostras !== undefined) v.amostras = campoNumero(body, 'amostras', 1, 60, erros, { inteiro: true });
  if (body.offline_seg !== undefined) v.offline_seg = campoNumero(body, 'offline_seg', 15, 86400, erros, { inteiro: true });
  return erros.length ? { ok: false, erros } : { ok: true, valor: v };
}

module.exports = { validarRegistro, validarMetricas, validarLimites, limpar };
