import { Bell, Palette, Send, Layers } from 'lucide-react';
import { useT } from '../i18n.js';
import { usePrefs, setPrefs } from '../prefs.js';
import { useFleet, notificar, pedirPermissao, definirAmbiente } from '../store.js';
import { PageHeader, Panel, Segmented, Switch, Badge, Empty } from '../components/ui.jsx';

export default function Settings() {
  const t = useT();
  const p = usePrefs();
  const { telegram, pcs } = useFleet();
  const perm = !('Notification' in window) ? 'permNone' : Notification.permission === 'granted' ? 'permGranted' : Notification.permission === 'denied' ? 'permDenied' : 'permWaiting';
  const ambs = Object.entries(p.ambientes || {});
  return (
    <>
      <PageHeader title={t('settings')} />
      <div className="settings">
        <Panel title={<><Palette size={14} /> {t('appearance')}</>}>
          <div className="set-row"><span>{t('language')}</span>
            <Segmented size="sm" label={t('language')} value={p.lang} onChange={(v) => setPrefs({ lang: v })} options={[{ value: 'en', label: 'English' }, { value: 'pt', label: 'Português' }]} />
          </div>
          <div className="set-row"><span>{t('theme')}</span>
            <Segmented size="sm" label={t('theme')} value={p.tema} onChange={(v) => setPrefs({ tema: v })}
              options={['dark', 'light', 'auto', 'terminal'].map((v) => ({ value: v, label: t(v === 'auto' ? 'system' : v) }))} />
          </div>
        </Panel>

        <Panel title={<><Bell size={14} /> {t('notifications')}</>}>
          <p className="hint">{t('nfHint')}</p>
          <Switch label={t('nfEnable')} checked={p.nf} onChange={(v) => { setPrefs({ nf: v }); if (v) pedirPermissao(); }} />
          <div className="sub-switches">
            <Switch label={t('nfOffline')} checked={p.nfOffline} disabled={!p.nf} onChange={(v) => setPrefs({ nfOffline: v })} />
            <Switch label={t('nfOnline')} checked={p.nfOnline} disabled={!p.nf} onChange={(v) => setPrefs({ nfOnline: v })} />
            <Switch label={t('nfLimit')} checked={p.nfLimite} disabled={!p.nf} onChange={(v) => setPrefs({ nfLimite: v })} />
            <Switch label={t('nfSound')} checked={p.nfSom} disabled={!p.nf} onChange={(v) => setPrefs({ nfSom: v })} />
          </div>
          <div className="set-row"><span className="dim sm">{t(perm)}</span>
            <button type="button" className="btn btn-sm" onClick={() => notificar(t('testTitle'), t('testBody'), true)}>{t('nfTest')}</button>
          </div>
        </Panel>

        <Panel title={<><Send size={14} /> {t('telegram')}</>}>
          <div className="set-row"><span>{t('status')}</span>
            {telegram == null ? <Badge>—</Badge> : <Badge tone={telegram ? 'ok' : 'neutral'}>{t(telegram ? 'enabled' : 'disabled')}</Badge>}
          </div>
          <p className="hint">{t('tgHint')}</p>
        </Panel>

        <Panel title={<><Layers size={14} /> {t('env')}</>} pad={!ambs.length ? true : false}>
          {ambs.length ? (
            <ul className="svc-list">{ambs.map(([id, a]) => (
              <li key={id}><a href={'#/servers/' + encodeURIComponent(id)}>{pcs.get(id)?.nome || id}</a><Badge>{a}</Badge>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => definirAmbiente(id, '')}>×</button></li>
            ))}</ul>
          ) : <Empty>{t('envHint')}</Empty>}
        </Panel>
      </div>
    </>
  );
}
