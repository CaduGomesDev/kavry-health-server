// Trava de instancia unica: arquivo com pid + horario do boot. Se o dono nao
// existe mais (ou e de um boot anterior, quando o pid pode ter sido reaproveitado),
// a trava e considerada velha e substituida.
const fs = require('fs');
const os = require('os');

function inicioBoot() {
  return Math.round((Date.now() - os.uptime() * 1000) / 1000);
}

function vivo(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function adquirirLock(caminho) {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      const fd = fs.openSync(caminho, 'wx', 0o600);
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, boot: inicioBoot() }));
      fs.closeSync(fd);
      let liberado = false;
      return {
        liberar() {
          if (liberado) return;
          liberado = true;
          try { fs.unlinkSync(caminho); } catch (e) { /* ja removido */ }
        },
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let dono = null;
      try { dono = JSON.parse(fs.readFileSync(caminho, 'utf8')); } catch (e2) { /* ilegivel = velha */ }
      const mesmoBoot = dono && Math.abs(dono.boot - inicioBoot()) <= 120;
      if (dono && mesmoBoot && dono.pid !== process.pid && vivo(dono.pid)) {
        throw new Error(`outra instancia do agente ja esta em execucao (pid ${dono.pid})`);
      }
      try { fs.unlinkSync(caminho); } catch (e3) { /* corrida com outra instancia: tenta de novo */ }
    }
  }
  throw new Error('nao foi possivel adquirir a trava de instancia unica');
}

module.exports = { adquirirLock };
