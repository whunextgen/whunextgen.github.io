import { useEffect, useState } from 'react';
import { aldineDisconnect, getResult } from './api';
import { ActionDialog, Badge, day } from './ui';
import { t } from './i18n';

// 本人的 Aldine 连接（0710）：点一次，在 Aldine 的页面上点同意；正则加密保存授权，页面只看得到状态、何时连接、到期
interface Conn { state: 'none' | 'active' | 'error'; connected_at: string | null; expires_at: string | null }

// 接口只带回代号；不认识的一律给通用提示，不把地址栏里的字显示出来
const WHY: Record<string, string> = {
  state: t('授权已过期或对不上，请重新点「连接 Aldine」。'), used: t('这次授权已经用过。没有显示已连接的，请重新点「连接 Aldine」。'),
  user: t('发起授权的不是现在登录的人，请重新点「连接 Aldine」。'), issuer: t('授权不是中心的 Aldine 发来的，没有连接。'),
  denied: t('你在 Aldine 上没有同意，没有连接。'), other_account: t('Aldine 上登录的是另一个账号，没有连接。请在 Aldine 退出，用正则登录后再连接。'),
  closed: t('Aldine 没有开放应用登记，请联系中心负责人。'), not_ready: t('正则还没有接上 Aldine，请联系中心负责人。'),
};

export function AldineConnect() {
  const [c, setC] = useState<Conn | null>(null);
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState(false);
  const [msg] = useState(() => { const m = new URLSearchParams(location.search).get('aldine'); if (m) history.replaceState(null, '', location.pathname + location.hash); return m; });
  const load = () => getResult<Conn>('/api/aldine/connection').then((x) => { setC(x); setErr(''); }, (e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const on = c?.state === 'active';
  return (
    <>
      {msg && <p className={`msg ${msg === 'ok' ? 'ok' : 'bad'}`}>{msg === 'ok' ? t('已连接 Aldine。') : Object.keys(WHY).includes(msg) ? WHY[msg] : t('没有连接成功，请稍后再试。')}</p>}
      {err && <p className="msg bad">{err}</p>}
      {c && <p className="sub2">{t('Aldine 连接：')}<Badge tone={on ? 'ok' : c.state === 'error' ? 'bad' : ''}>{on ? t('已连接') : c.state === 'error' ? t('须重新连接') : t('未连接')}</Badge>{on && <>{' '}{t('{0} 连接；{1} 前没有使用过就会到期，使用时自动续期。', { 0: day(c.connected_at), 1: day(c.expires_at) })}</>}</p>}
      {c && <div className="actions" style={{ justifyContent: 'flex-start' }}>
        <a className={`btn sm${on ? ' ghost' : ''}`} href="/auth/aldine/connect">{c.state === 'none' ? t('连接 Aldine') : t('重新连接')}</a>
        {c.state !== 'none' && <button className="sm ghost danger" onClick={() => setAsk(true)}>{t('断开')}</button>}
      </div>}
      {ask && <ActionDialog title={t('断开 Aldine')} submitLabel={t('断开')} danger fields={[]}
        hint={t('断开后正则删掉保存的授权，并到 Aldine 作废。你的智能体不能再经正则读写 Aldine 稿件，正则也不再替你建项目、写批注。需要时可以重新连接。')}
        onSubmit={() => aldineDisconnect().then(load)} onClose={() => setAsk(false)} />}
    </>
  );
}
