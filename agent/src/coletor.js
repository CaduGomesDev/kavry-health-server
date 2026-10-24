// Coleta de metricas com systeminformation. Cada coleta e isolada: se uma
// falhar ou travar (docker parado, por exemplo), as outras seguem normalmente.
const os = require('os');
const crypto = require('crypto');
const si = require('systeminformation');

const SO_PSEUDO_FS = new Set(['tmpfs', 'devtmpfs', 'squashfs', 'overlay', 'proc', 'sysfs', 'cgroup', 'cgroup2', 'efivarfs', 'ramfs', 'iso9660']);
const MONTAGEM_IGNORADA = /^\/(snap|run|sys|proc|dev|var\/lib\/docker|var\/lib\/containers)(\/|$)/;
const IFACE_VIRTUAL = /^(lo|veth|docker|br-|virbr|flannel|cni|cali|tun|tap)/i;
const INFO_ESTATICA_MS = 10 * 60 * 1000;
const DOCKER_RETRY_MS = 5 * 60 * 1000;

function comTimeout(promessa, ms) {
  let timer;
  const limite = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), ms); });
  return Promise.race([promessa, limite]).finally(() => clearTimeout(timer));
}

function pct(v) {
  return Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v * 10) / 10)) : undefined;
}

function criarColetor({ servicos = [], docker = true, log = { aviso() {} }, agora = Date.now } = {}) {
  let estatica = null;
  let estaticaEm = 0;
  let dockerIndisponivelAte = 0;
  const avisados = new Set();

  // Avisa uma unica vez por origem, pra nao lotar o log a cada 10s.
  async function seguro(nome, fn, ms = 8000) {
    try {
      const r = await comTimeout(Promise.resolve().then(fn), ms);
      avisados.delete(nome);
      return r;
    } catch (e) {
      if (!avisados.has(nome)) { avisados.add(nome); log.aviso(`coleta de ${nome} falhou: ${e.message}`); }
      return undefined;
    }
  }

  async function infoEstatica() {
    if (estatica && agora() - estaticaEm < INFO_ESTATICA_MS) return estatica;
    const [osi, cpu, mem, uuid, iface] = await Promise.all([
      seguro('osInfo', () => si.osInfo()),
      seguro('cpu', () => si.cpu()),
      seguro('mem', () => si.mem()),
      seguro('uuid', () => si.uuid()),
      seguro('iface', () => si.networkInterfaceDefault()),
    ]);
    let ip;
    if (iface) {
      const ifaces = await seguro('ifaces', () => si.networkInterfaces());
      const alvo = Array.isArray(ifaces) ? ifaces.find((i) => i.iface === iface) : null;
      ip = alvo && alvo.ip4;
    }
    estatica = {
      host: os.hostname(),
      ip,
      so: osi ? [osi.distro, osi.release].filter(Boolean).join(' ') : `${os.type()} ${os.release()}`,
      hw: {
        cpu_modelo: cpu ? [cpu.manufacturer, cpu.brand].filter(Boolean).join(' ') : undefined,
        nucleos: cpu ? cpu.cores : os.cpus().length,
        ram_total: mem ? mem.total : os.totalmem(),
      },
      machine: uuid && uuid.os ? crypto.createHash('sha256').update('health-server:' + uuid.os).digest('hex') : undefined,
    };
    estaticaEm = agora();
    return estatica;
  }

  function resumirDiscos(fs) {
    if (!Array.isArray(fs)) return {};
    const reais = fs.filter((d) => d.size > 0 && !SO_PSEUDO_FS.has(d.type) && !MONTAGEM_IGNORADA.test(d.mount || ''));
    const raiz = process.platform === 'win32'
      ? reais.find((d) => (d.mount || d.fs || '').toUpperCase().startsWith((process.env.SystemDrive || 'C:').toUpperCase()))
      : reais.find((d) => d.mount === '/');
    const discos = reais.slice(0, 16).map((d) => ({ ponto: d.mount || d.fs, usado: pct(d.use), total: d.size }));
    return { disco: raiz ? pct(raiz.use) : undefined, discos, discoTotal: raiz ? raiz.size : undefined };
  }

  function resumirRede(stats) {
    if (!Array.isArray(stats)) return undefined;
    let rx = 0; let tx = 0; let algum = false;
    for (const s of stats) {
      if (IFACE_VIRTUAL.test(s.iface || '') || /loopback/i.test(s.iface || '')) continue;
      if (Number.isFinite(s.rx_sec)) { rx += s.rx_sec; algum = true; }
      if (Number.isFinite(s.tx_sec)) { tx += s.tx_sec; algum = true; }
    }
    return algum ? { rx: Math.round(rx), tx: Math.round(tx) } : undefined; // 1a leitura nao tem taxa
  }

  async function coletarDocker() {
    if (!docker || agora() < dockerIndisponivelAte) return undefined;
    const lista = await seguro('docker', () => si.dockerContainers(true), 10_000);
    if (!Array.isArray(lista)) {
      dockerIndisponivelAte = agora() + DOCKER_RETRY_MS; // sem docker (ou sem permissao): tenta de novo em 5min
      return undefined;
    }
    return lista.slice(0, 200).map((c) => ({
      nome: String(c.name || c.id || '?').replace(/^\//, ''),
      estado: c.state || 'unknown',
      imagem: c.image,
    }));
  }

  async function coletarServicos() {
    if (!servicos.length) return undefined;
    const lista = await seguro('servicos', () => si.services(servicos.join(',')), 10_000);
    if (!Array.isArray(lista)) return undefined;
    return lista.map((s) => ({ nome: s.name, ativo: Boolean(s.running) }));
  }

  // Primeira chamada serve so pra "aquecer" CPU e rede (dependem de duas leituras).
  async function aquecer() {
    await seguro('cpu-load', () => si.currentLoad());
    await seguro('rede', () => si.networkStats('*'));
  }

  // Devolve o payload de /api/agents/metrics. Nunca lanca.
  async function coletar({ nome } = {}) {
    const [est, load, mem, fs, rede, tempo, containers, servs] = await Promise.all([
      infoEstatica(),
      seguro('cpu-load', () => si.currentLoad()),
      seguro('mem', () => si.mem()),
      seguro('disco', () => si.fsSize()),
      seguro('rede', () => si.networkStats('*')),
      seguro('uptime', () => si.time()),
      coletarDocker(),
      coletarServicos(),
    ]);
    const d = resumirDiscos(fs);
    const payload = {
      ts: agora(),
      nome,
      host: est.host,
      ip: est.ip,
      so: est.so,
      uptime: tempo && Number.isFinite(tempo.uptime) ? Math.floor(tempo.uptime) : Math.floor(os.uptime()),
      cpu: load ? pct(load.currentLoad) : undefined,
      ram: mem && mem.total ? pct(100 * (mem.total - mem.available) / mem.total) : undefined,
      disco: d.disco,
      discos: d.discos && d.discos.length ? d.discos : undefined,
      rede: resumirRede(rede),
      hw: { ...est.hw, disco_total: d.discoTotal },
      containers,
      servicos: servs,
    };
    // JSON.stringify descarta undefined; null explicito tambem seria recusado pelo servidor
    return { payload, machine: est.machine };
  }

  return { coletar, aquecer, infoEstatica };
}

module.exports = { criarColetor, comTimeout };
