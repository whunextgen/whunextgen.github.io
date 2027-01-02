// 「资源 › API」的「自动对账」一栏（0807）：连接、方式、最近一次的结果、余额，下面只列对不上的单元。
// 有「保存和更换密钥」权限的人能看，只有中心负责人能动（库里核对）。对账本身在 worker/src/api-sync.ts。
import { useEffect, useState, type ReactNode } from 'react';
import { greatrouterDisconnect, rpc, type ApiSync, type ApiSyncItem } from '../api';
import { day, num } from '../base';
import { go } from '../bridge';
import { type Act, ActHost, Acts, Button, Facts, Foot, Group, GroupRow, notify, Segmented, Status } from '../native/kit';
import { Pane } from '../native/pane';
import { t } from '../i18n';

const at = (v: string | null) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const usd = (v: number | null | undefined) => (v == null ? t('不限') : `$${num(v).toFixed(2)}`);
const MODE: Record<ApiSync['mode'], string> = { off: t('关'), shadow: t('试看'), on: t('开') };

// 回来时地址上带的代号（worker 的 GrCode）
const BACK: Record<string, string> = {
  denied: t('在 GreatRouter 上没有点同意，没有连接。'), state: t('连接已过期或不是从这里发起的，请再点一次。'), user: t('回来时登录的不是发起的人，请再点一次。'),
  used: t('这次连接已经用过，请再点一次。'), register: t('GreatRouter 没有接受正则的登记，没有连接。'), down: t('连不上 GreatRouter，稍后再试。'),
  not_ready: t('正则还没有配置加密口令，不能连接。') };

const why = (i: ApiSyncItem, acted: boolean): string => {
  const v = { limit: usd(i.limit), quota: usd(i.quota), tail: i.tail ?? t('没有记下') };
  switch (i.kind) {
    case 'unmatched': return t('平台上认不出它的 key（尾号 {tail}）', v);
    case 'higher': return t('平台上限 {limit}，高于累计额度 {quota}', v);
    case 'raise': return acted ? t('平台上限 {limit}，还没有调到 {quota}', v) : t('平台上限 {limit}，会调到 {quota}', v);
    case 'create': return t('还没有 key，会按 {quota} 新建', v);
    case 'taken': return t('平台上已有这个单元的 key（尾号 {tail}），不会再建', v);
    case 'stop': return t('会停用尾号 {tail} 的 key', v);
    case 'period': return t('平台上的上限按周期重置，不会自动改');
    case 'currency': return t('额度不是美元计价，上限要手工设');
    case 'unsaved': return t('key 已经建好，还没有存进来，下一轮接着办');
    default: return t('平台没有给出现在的上限');
  }
};

export function ApiSyncPane({ s, onDone }: { s: ApiSync; onDone: () => void }) {
  const [act, setAct] = useState<Act | null>(null), [busy, setBusy] = useState(false);
  // 从 GreatRouter 回来：没连上的说明原因，并停在这一栏
  useEffect(() => {
    const back = new URLSearchParams(location.search).get('gr');
    if (!back) return;
    history.replaceState(history.state, '', location.pathname);   // 先去掉，免得重挂时再说一遍
    if (back !== 'ok') notify.err(BACK[back] ?? t('没有连接成功，请再试一次。'));
    go(`/resource/api?s=${encodeURIComponent(t('自动对账'))}`, true);
  }, []);
  const linked = s.state === 'active', on = s.mode === 'on';
  const set = (mode: ApiSync['mode'], confirm = false) => rpc('set_api_sync_mode', { mode, confirm });
  const tried = !!s.shadow_at && Date.now() - new Date(s.shadow_at).getTime() < 24 * 3600_000, ready = tried && !s.shadow_open;
  const open = s.items.filter((i) => !i.auto).length;

  const change = (mode: ApiSync['mode']) => {
    if (mode === s.mode || busy) return;
    if (mode === 'on') {
      setAct({ label: ready ? t('打开') : t('仍然打开'), title: t('打开自动对账'), fields: [], run: () => set('on', !ready),
        hint: <>{!ready && <span className="mb-2 block text-foreground">{!tried ? t('最近 24 小时没有试看过。') : t('试看里还有 {0} 个研究单元对不上。', { 0: s.shadow_open ?? 0 })}</span>}
          {t('打开后由正则新建、停用 key 和调高上限，不再收外部程序的回写。打开前先停掉外部程序的 API 对账。')}</> });
      return;
    }
    setBusy(true);
    set(mode).then(onDone, (e) => notify.err(e)).finally(() => setBusy(false));
  };
  // 只是叫醒后台，一分钟内办；办完结果写在「最近一次」
  const check = () => { setBusy(true); rpc('check_api_sync', {}).then(() => { notify.ok(t('已开始核对，约一分钟后刷新看结果。')); onDone(); }, (e) => notify.err(e)).finally(() => setBusy(false)); };
  const drop: Act = { label: t('断开'), danger: true, title: t('断开 GreatRouter'), hint: t('断开后自动对账随之关掉，已发的 key 照常能用。'), fields: [],
    run: async () => { const r = await greatrouterDisconnect(); if (!r.revoked) notify.err(t('已断开，但 GreatRouter 没有确认作废，请到它的网站上撤销授权。')); } };
  const keyName = (k: ApiSync['keys'][number]) => [k.name || k.id, k.tail && t('尾号 {0}', { 0: k.tail }), t('上限 {0}', { 0: usd(k.limit) }), k.used != null && t('已用 {0}', { 0: usd(k.used) })].filter(Boolean).join(' · ');
  const bind = (i: ApiSyncItem): Act => ({ label: t('保存'), title: t('指定 key：{0}', { 0: i.name }), hint: t('选它在 GreatRouter 上的那一把。这里只列还没有对应研究单元的 key。'),
    fields: [{ name: 'key', label: t('平台上的 key'), required: true, options: s.keys.map((k): [string, string] => [k.id, keyName(k)]) }],
    run: (v) => rpc('bind_unit_key', { project: i.project_id, key_id: v.key }) });
  const lower = (i: ApiSyncItem): Act => ({ label: t('调低'), danger: true, title: t('调低上限：{0}', { 0: i.name }), fields: [],
    hint: t('把平台上的上限从 {limit} 调到累计额度 {quota}。已经用过这个数的，key 随即不能再用。', { limit: usd(i.limit), quota: usd(i.quota) }),
    run: () => rpc('request_unit_key_op', { project: i.project_id, op: 'quota', note: null }) });

  const rows: [string, ReactNode][] = [
    [t('平台连接'), <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {linked ? <Status tone="done">{t('已连接')}</Status> : s.state === 'error' ? <Status tone="alert">{t('授权已失效')}</Status> : <Status tone="off">{t('未连接')}</Status>}
      <span className="text-small text-muted-foreground">{linked ? `${s.connected_by_name ?? ''} · ${at(s.connected_at)}` : s.conn_error}</span></span>],
    [t('方式'), s.can_act ? <Segmented<ApiSync['mode']> label={t('方式')} value={s.mode} onChange={change} options={[['off', MODE.off], ['shadow', MODE.shadow], ['on', MODE.on]]} className="md:min-w-56" /> : MODE[s.mode]],
    [t('最近一次'), s.last_at ? <>{at(s.last_at)}{s.last_mode === 'shadow' && ` · ${t('试看')}`}<span className={`mt-1 block text-small ${s.last_ok ? 'text-muted-foreground' : 'text-destructive'}`}>{s.last_result}</span></> : t('还没有跑过')],
    [t('平台余额'), s.balance != null ? `${num(s.balance).toFixed(2)} ${s.balance_unit ?? ''}${s.balance_on ? ` · ${day(s.balance_on)}` : ''}` : null]];

  return (
    <Pane title={t('自动对账')} note={open > 0 ? t('{0} 个单元对不上', { 0: open }) : undefined}>
      <Facts rows={rows} />
      {s.can_act && <div className="mt-3 flex flex-wrap gap-2">
        <Button kind={linked ? 'normal' : 'primary'} href="/auth/greatrouter/connect">{s.state === 'none' ? t('连接 GreatRouter') : t('重新连接')}</Button>
        {linked && s.mode !== 'off' && <Button onClick={check} disabled={busy}>{t('核对一次')}</Button>}
        {s.state !== 'none' && <Button kind="danger" onClick={() => setAct(drop)}>{t('断开')}</Button>}</div>}
      {s.items.length > 0 && <Group className="mt-4">{s.items.map((i) => <GroupRow key={`${i.project_id}${i.kind}`} className="flex-wrap gap-3">
        <span className="min-w-0 flex-1 basis-60 text-body break-words">{i.name}<span className="mt-1 block text-small text-muted-foreground">{i.code} · {why(i, s.last_mode === 'on')}</span></span>
        {s.can_act && <Acts items={[i.kind === 'unmatched' && s.keys.length > 0 && { label: t('指定 key'), onClick: () => setAct(bind(i)) },
          on && i.kind === 'higher' && { label: t('调低'), onClick: () => setAct(lower(i)) }]} />}
      </GroupRow>)}</Group>}
      <Foot>{t('「试看」只读平台，列出会怎么办；「开」才动平台。有新单子随即办理，平时不连平台。上限只自动调高，不自动调低。')}</Foot>
      <ActHost act={act} onClose={() => setAct(null)} onDone={onDone} />
    </Pane>
  );
}
