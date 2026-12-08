import { useState } from 'react';
import { Terminal, MonitorSmartphone } from 'lucide-react';
import { useT } from '../i18n.js';
import { usePrefs } from '../prefs.js';
import { PageHeader, Panel, CopyButton } from '../components/ui.jsx';
import { dataLonga } from '../format.js';

export default function AddSystem() {
  const t = useT();
  const { lang } = usePrefs();
  const [nome, setNome] = useState('');
  const [out, setOut] = useState(null);
  const [msg, setMsg] = useState('');
  const [carregando, setCarregando] = useState(false);
  async function gerar(e) {
    e.preventDefault(); setMsg(''); setCarregando(true);
    try {
      const r = await fetch('/api/admin/provisionamentos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: nome.trim() }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setOut(null); setMsg(d.erro === 'admin_desativado' ? t('adminOff') : d.mensagem || t('genFail')); return; }
      setOut(d);
      setMsg(`${t('tokenValid')} ${dataLonga(d.expira_em, lang)}.`);
    } catch { setMsg(t('unreachable')); } finally { setCarregando(false); }
  }
  return (
    <>
      <PageHeader title={t('addTitle')} sub={t('addHint')} />
      <Panel>
        <form className="add-form" onSubmit={gerar}>
          <input className="input" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={40} placeholder={t('serverName')} aria-label={t('serverName')} />
          <button className="btn btn-primary" disabled={carregando}>{t('generate')}</button>
        </form>
        {msg && <p className="hint">{msg}</p>}
        {out && (
          <div className="cmds">
            {[['Linux', Terminal, out.linux], ['Windows (PowerShell)', MonitorSmartphone, out.windows]].map(([l, Icon, cmd]) => (
              <div key={l} className="cmd">
                <div className="cmd-head"><Icon size={14} />{l}<CopyButton text={cmd} /></div>
                <pre className="mono">{cmd}</pre>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}
