import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { Loading } from '../ui';
import { MyCluster } from '../token';
import { t } from '../i18n';

// 「我的 › 账号」（0620）：原个人卡片里本人的两项设置搬到这里——GPU 集群的登录用户名（全中心只登记一次），每天上午九点（北京时间）的飞书当日卡片收不收。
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
        <h3>{t('每日卡片')} <span className="h3sub">{on ? t('收') : t('不收')}</span></h3>
        <p className="hint">{t('每天上午九点（北京时间），正则在飞书上私信一张当日卡片：当日三项、今天的会、48 小时内截止的、待我办理的，以及昨天得的名义币和本回合还剩几天。')}</p>
        {err && <div className="msg bad" role="alert">{err}</div>}
        <div className="actions" style={{ justifyContent: 'flex-start' }}>
          <button className="sm ghost" disabled={busy} onClick={toggle}>{on ? t('改为不收') : t('改为收')}</button>
        </div>
      </section>
    </div>
  );
}
