#!/usr/bin/env node
// CLI de administracao. Fala com o servidor em execucao (mesma API do painel)
// usando DASHBOARD_USER/DASHBOARD_PASS do ambiente do container:
//   docker compose exec dashboard node admin.js provisionar --nome "Servidor 1"
const base = (process.env.ADMIN_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/$/, '');
const user = process.env.DASHBOARD_USER || '';
const pass = process.env.DASHBOARD_PASS || '';

const AJUDA = `Uso: node admin.js <comando> [opcoes]

  provisionar [--nome "Nome"] [--horas 24]   gera token de instalacao (uso unico) e os comandos prontos
  listar                                     lista servidores cadastrados
  revogar <id>                               revoga o servidor (o token para de funcionar)
  excluir <id>                               apaga o servidor e todo o historico dele (sem volta)
  rotacionar <id>                            gera novo token (o antigo para na hora); atualize o agente
  limites <id> [cpu=90] [ram=90] [disco=90] [amostras=3] [offline_seg=40]
                                             ajusta limites do servidor (cpu=off desliga o alerta)
  incidentes                                 ultimos incidentes`;

function opcao(args, nome) {
  const i = args.indexOf(`--${nome}`);
  return i >= 0 ? args[i + 1] : undefined;
}

async function chamar(metodo, caminho, corpo) {
  if (!user || !pass) throw new Error('Defina DASHBOARD_USER e DASHBOARD_PASS no ambiente.');
  const resp = await fetch(base + caminho, {
    method: metodo,
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64'),
      'Content-Type': 'application/json',
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(10000),
  });
  const dados = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`${resp.status} ${dados.erro || ''} ${dados.mensagem || ''}`.trim());
  return dados;
}

const data = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) : '-');

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case 'provisionar': {
      const horas = opcao(args, 'horas');
      const r = await chamar('POST', '/api/admin/provisionamentos', { nome: opcao(args, 'nome'), ttl_horas: horas ? Number(horas) : undefined });
      console.log(`Token de provisionamento (uso unico, expira em ${data(r.expira_em)} UTC):\n${r.token}\n`);
      console.log(`Linux:\n${r.linux}\n\nWindows (PowerShell como administrador):\n${r.windows}`);
      break;
    }
    case 'listar': {
      const r = await chamar('GET', '/api/admin/agentes');
      for (const a of r.agentes) {
        const estado = a.revogadoEm ? 'REVOGADO' : a.online ? 'online' : 'offline';
        console.log(`${a.id}  ${estado.padEnd(8)}  ${a.nome}  [${a.host || '-'}]  ultimo sinal ${data(a.ultimoSinal)}`);
      }
      if (!r.agentes.length) console.log('Nenhum servidor cadastrado.');
      break;
    }
    case 'revogar':
      if (!args[0]) throw new Error('Informe o id.');
      await chamar('POST', `/api/admin/agentes/${args[0]}/revogar`, {});
      console.log('Servidor revogado.');
      break;
    case 'excluir':
      if (!args[0]) throw new Error('Informe o id.');
      await chamar('DELETE', `/api/admin/agentes/${args[0]}`, {});
      console.log('Servidor excluido.');
      break;
    case 'rotacionar': {
      if (!args[0]) throw new Error('Informe o id.');
      const r = await chamar('POST', `/api/admin/agentes/${args[0]}/rotacionar`, {});
      console.log(`Novo token (aparece so agora):\n${r.token}\n\nNo servidor monitorado, grave-o em "token" no config.json do agente e reinicie o servico.`);
      break;
    }
    case 'limites': {
      const [id, ...pares] = args;
      if (!id) throw new Error('Informe o id.');
      const corpo = {};
      for (const p of pares) {
        const [k, v] = p.split('=');
        corpo[k] = /^off$/i.test(v) ? null : Number(v);
      }
      const r = await chamar('PUT', `/api/admin/agentes/${id}/limites`, corpo);
      console.log(r.limites);
      break;
    }
    case 'incidentes': {
      const r = await chamar('GET', '/api/incidentes');
      for (const i of r.incidentes) console.log(`${data(i.inicio)}  ${i.fim ? data(i.fim) : 'em aberto'.padEnd(19)}  ${i.agente_id}  ${i.tipo}${i.detalhe ? '  ' + i.detalhe : ''}`);
      break;
    }
    default:
      console.log(AJUDA);
      process.exitCode = cmd ? 1 : 0;
  }
}

main().catch((e) => { console.error('Erro:', e.message); process.exit(1); });
