import { useEffect, useState } from 'react';
import { aldineDisconnect, getResult } from './api';
import { ActionDialog, Badge, day } from './ui';
import { t } from './i18n';

// 本人的 Aldine 连接（0710）：点一次，在 Aldine 的页面上点同意；正则加密保存授权，页面只看得到状态、何时连接、到期
interface Conn { state: 'none' | 'active' | 'error'; connected_at: string | null; expires_at: string | null }

export function AldineConnect() {
  const [c, setC] = useState<Conn | null>(null);
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState(false);
  const [msg] = useState(() => { const m = new URLSearchParams(location.search).get('aldine'); if (m) history.replaceState(null, '', location.pathname + location.hash); return m; });
  const load = () => getResult<Conn>('/api/aldine/connection').then((x) => { setC(x); setErr(''); }, (e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const on = c?.state === 'active';
  return (
    <section className="card">
      <h3>{t('Aldine 连接')} {c && <Badge tone={on ? 'ok' : c.state === 'error' ? 'bad' : undefined}>{on ? t('已连接') : c.state === 'error' ? t('须重新连接') : t('未连接')}</Badge>}</h3>
      <p className="hint">{t('连接后，你的智能体只接正则就能读写你在 Aldine 里的稿件，你负责的研究单元也由正则以你的身份建项目、写批注。点「连接 Aldine」会转到 Aldine，由你本人点同意，并可选只开放哪些项目。')}</p>
      {msg && <p className={`msg ${msg === 'ok' ? 'ok' : 'bad'}`}>{msg === 'ok' ? t('已连接 Aldine。') : msg}</p>}
      {err && <p className="msg bad">{err}</p>}
      {on && <p className="sub2">{t('{0} 连接；{1} 前没有使用过就会到期，使用时自动续期。', { 0: day(c.connected_at), 1: day(c.expires_at) })}</p>}
      {c && <div className="actions" style={{ justifyContent: 'flex-start' }}>
        <a className={`btn sm${on ? ' ghost' : ''}`} href="/auth/aldine/connect">{c.state === 'none' ? t('连接 Aldine') : t('重新连接')}</a>
        {c.state !== 'none' && <button className="sm ghost danger" onClick={() => setAsk(true)}>{t('断开')}</button>}
      </div>}
      {ask && <ActionDialog title={t('断开 Aldine')} submitLabel={t('断开')} danger fields={[]}
        hint={t('断开后正则删掉保存的授权，并到 Aldine 作废。你的智能体不能再经正则读写 Aldine 稿件，正则也不再替你建项目、写批注。需要时可以重新连接。')}
        onSubmit={() => aldineDisconnect().then(load)} onClose={() => setAsk(false)} />}
    </section>
  );
}
