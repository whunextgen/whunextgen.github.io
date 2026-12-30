import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { Loading } from '../ui';
import { MyCluster } from '../token';
import { t } from '../i18n';

// 「我的 › 账号」（0620）：原个人卡片里本人的两项设置搬到这里——GPU 集群的登录用户名（全中心只登记一次），每天上午九点（北京时间）的合并通知收不收。
export function AccountPage({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ dpref: { on: boolean; running: boolean }[] }>({ dpref: ['daily_card_pref'] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!data) return <Loading error={error} />;
  const on = data.dpref[0]?.on ?? true;
  const toggle = async () => {
    setBusy(true); setErr('');
    try { await rpc('set_daily_card', { on: !on }); reload(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="wb">
      <div className="top"><h2>{t('账号')}</h2></div>
      <p className="lede">{t('本人的几项设置。当日三项、本回合日历和代币在首页任务面板；各期记录在「成长主线」。')}</p>
      <section className="wb-sec card">
        <h3>{t('集群账号')} <span className="h3sub">{t('GPU 集群的登录用户名 · 全中心只登记一次')}</span></h3>
        <MyCluster me={me} />
      </section>
      <section className="wb-sec card">
        <h3>{t('每日通知')} <span className="h3sub">{on ? t('收') : t('不收')}</span></h3>
        <p className="hint">{t('知会一声的消息每天 9:00（北京时间）合成一条，没有事就不发。关掉以后，要你办的和急事照发。')}</p>
        {err && <div className="msg bad" role="alert">{err}</div>}
        <div className="actions" style={{ justifyContent: 'flex-start' }}>
          <button className="sm ghost" disabled={busy} onClick={toggle}>{on ? t('改为不收') : t('改为收')}</button>
        </div>
      </section>
    </div>
  );
}
