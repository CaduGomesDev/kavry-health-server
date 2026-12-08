import { tempo } from './format.js';
import { t } from './i18n.js';

// Cada incidente vira ate 2 eventos: a abertura e, se ja fechou, a volta ao normal.
export function eventosDe(incs, desde, lang) {
  const out = [];
  for (const i of incs) {
    const nome = i.nome || i.agente_id;
    const rot = t('inc_' + i.tipo, lang);
    const off = i.tipo === 'offline';
    out.push({ k: i.id + 'a', t: i.inicio, id: i.agente_id, tipo: i.tipo, nivel: 'crit', nome, msg: off ? t('notResponding', lang) : rot });
    if (i.fim) {
      const dur = tempo((i.fim - i.inicio) / 1000);
      out.push({
        k: i.id + 'b', t: i.fim, id: i.agente_id, tipo: i.tipo, nivel: 'ok', nome,
        msg: (off ? t('backOnline', lang) : rot + ' · ' + t('normal', lang)) + ` (${i.pico != null && !off ? t('peak', lang).toLowerCase() + ' ' + Math.round(i.pico) + '%, ' : ''}${dur})`,
      });
    }
  }
  return out.filter((e) => e.t >= (desde || 0)).sort((a, b) => b.t - a.t);
}
