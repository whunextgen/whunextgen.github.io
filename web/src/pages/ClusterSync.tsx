// 「资源 › 集群」的「自动同步」一栏（0809）：方式、同步令牌、最近一次的结果，下面列对不上的、准备做或已做的、等人同意开通的。
// 资源岗和集群岗能看，换方式和建令牌只有中心负责人能办（库里核对）。程序在集群上跑，代码在 deploy/cluster/。
import { useState, type ReactNode } from 'react';
import { createToken, rpc, type ClusterSync, type ClusterSyncRow } from '../api';
import { day, num } from '../base';
import { type Act, ActHost, Button, Facts, Fold, Foot, FormSheet, Group, GroupRow, notify, SectionHead, Segmented, Status } from '../native/kit';
import { Pane } from '../native/pane';
import { LOCALE, t } from '../i18n';

const at = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 16) : '—');
const n = (v: number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
const MODE: Record<ClusterSync['mode'], string> = { off: t('关'), shadow: t('试看'), on: t('开') };

// 准备做的和已做的同一套说法
const what = (r: ClusterSyncRow): string => {
  const v = { a: r.a == null ? t('没有设') : n(r.a), b: n(r.b), user: r.user ?? '' };
  switch (r.kind) {
    case 'quota': return t('总额度 {a} → {b} 卡时', v);
    case 'new': return t('新建额度，{b} 卡时', v);
    case 'cap': return t('同时占用上限 {a} → {b} 张卡', v);
    case 'join': return t('{user} 加入名单', v);
    case 'leave': return t('{user} 撤出名单', v);
    case 'default': return r.code ? t('{user} 的作业默认记在这个单元', v) : t('{user} 的默认单元清空，提交时要写明', v);
    case 'open': return t('开通账号 {user}', v);
    case 'add': return t('{user} 加进集群账户', v);
    case 'remove': return t('{user} 移出集群账户，账号和数据保留', v);
    case 'usage': return t('本期用量 {a} → {b} 卡时', v);
    default: return [r.kind, r.user].filter(Boolean).join(' ');
  }
};
const why = (r: ClusterSyncRow): string => {
  const v = { a: n(r.a), b: n(r.b), user: r.user ?? '', note: r.note ?? '' };
  switch (r.kind) {
    case 'count': return t('集群计数 {a} 卡时，正则已用 {b}，差得太多，已停手', v);
    case 'rebuilt': return t('集群计数是 0，正则已用 {b}，像是重建或清过计数，已停手', v);
    case 'missing': return t('集群上没有它的额度，正则已用 {b}，像是被删掉了，已停手', v);
    case 'decay': return t('集群上的计数会随时间衰减（没有设 NoDecay），已停手');
    case 'unread': return t('读不到集群上的计数，已停手');
    case 'target': return t('总额度 {a} 低于已用 {b}，没有照办', v);
    case 'name': return t('集群上用的名字不合规矩或重复，已停手');
    case 'usage_drop': return t('集群这次算出 {a}，少于已报回的 {b}，没有覆盖', v);
    case 'busy': return t('{user} 不在名单里，但还有作业，等作业结束再移出', v);
    case 'default_other': return t('{user} 的默认是 {note}，由别的程序设的，没有改', v);
    case 'no_login': return t('{user} 已核对，但集群上没有这个登录账号', v);
    case 'reserved': return t('申请的用户名是系统保留的，或公钥格式不对，不会开通 {user}', v);
    default: return [r.kind, r.user, r.note].filter(Boolean).join(' ');
  }
};

const Rows = ({ rows, text, time }: { rows: ClusterSyncRow[]; text: (r: ClusterSyncRow) => string; time?: boolean }) => (
  <Group>{rows.map((r, i) => <GroupRow key={i}><span className="min-w-0 flex-1 text-body break-words">{text(r)}
    {(r.name || time) && <span className="mt-1 block text-small text-muted-foreground">{[r.name, r.code, time && at(r.at)].filter(Boolean).join(' · ')}</span>}</span></GroupRow>)}</Group>);

export function ClusterSyncPane({ s, onDone }: { s: ClusterSync; onDone: () => void }) {
  const [act, setAct] = useState<Act | null>(null), [busy, setBusy] = useState(false), [fresh, setFresh] = useState<string | null>(null), [past, setPast] = useState(false), [more, setMore] = useState(false);
  const on = s.mode === 'on', acted = s.last_mode === 'on';
  const tried = !!s.shadow_at && Date.now() - new Date(s.shadow_at).getTime() < 24 * 3600_000, ready = tried && !s.shadow_open;
  const silent = s.mode !== 'off' && !!s.seen_at && Date.now() - new Date(s.seen_at).getTime() > 15 * 60_000;
  const call = (p: Promise<unknown>) => { setBusy(true); p.then(onDone, (e) => notify.err(e)).finally(() => setBusy(false)); };

  const change = (mode: ClusterSync['mode']) => {
    if (mode === s.mode || busy) return;
    if (mode === 'on') {
      setAct({ label: ready ? t('打开') : t('仍然打开'), title: t('打开自动同步'), fields: [], run: () => rpc('set_cluster_sync_mode', { mode, confirm: !ready }),
        hint: <>{!ready && <span className="mb-2 block text-foreground">{!tried ? t('最近 24 小时没有试看过。') : t('试看里还有 {0} 处对不上。', { 0: s.shadow_open ?? 0 })}</span>}
          {t('打开后由正则的同步程序开账号、调额度和名单，不再收原来那个程序的回写。打开前先停掉它；集群上的本机开关也要打开才会动手。')}</> });
      return;
    }
    call(rpc('set_cluster_sync_mode', { mode, confirm: false }));
  };
  const make: Act = { label: t('生成'), title: t('新建同步令牌'), hint: t('只给集群上的同步程序用，只能取单和报回，看不到别的数据。只显示一次，直接粘到集群上，不要经聊天转发。'),
    fields: [{ name: 'days', label: t('有效期'), options: [['90', t('90 天')], ['180', t('180 天')], ['365', t('一年')]], value: '365' }],
    run: async (v) => { setFresh(await createToken(t('GPU 集群同步'), true, Number(v.days), 'cluster')); } };
  const stop = (k: ClusterSync['tokens'][number]): Act => ({ label: t('停用'), danger: true, title: t('停用同步令牌：尾号 {0}', { 0: k.tail }), hint: t('停用后用它的同步程序立刻取不到单，不可恢复。'), fields: [], run: () => rpc('revoke_api_token', { id: k.id }) });

  const items = s.mode === 'off' ? [] : s.items, plan = s.mode === 'off' || acted ? [] : s.plan, errors = s.mode === 'off' ? [] : s.errors;   // 关着时，上次留下的不算数
  const open = items.filter((r) => r.kind !== 'busy' && r.kind !== 'default_other').length;   // 这两种只是告知，不用处理，和库里 shadow_open 的算法一致
  const c = s.counts, rows: [string, ReactNode][] = [
    [t('方式'), s.can_act ? <Segmented<ClusterSync['mode']> label={t('方式')} value={s.mode} onChange={change} options={[['off', MODE.off], ['shadow', MODE.shadow], ['on', MODE.on]]} className="md:min-w-56" /> : MODE[s.mode]],
    [t('集群开关'), s.seen_at ? (s.local_write ? <Status tone="done">{t('允许改动')}</Status> : <Status tone="off">{t('只读')}</Status>) : null],
    [t('开通账号'), s.can_act ? <Segmented<'ask' | 'auto'> label={t('开通账号')} value={s.auto_open ? 'auto' : 'ask'} onChange={(v) => { if ((v === 'auto') !== s.auto_open && !busy) call(rpc('set_cluster_auto_open', { on: v === 'auto' })); }}
      options={[['ask', t('要人同意')], ['auto', t('自动')]]} className="md:min-w-56" /> : s.auto_open ? t('自动') : t('要人同意')],
    [t('最近一次'), s.last_at ? <>{at(s.last_at)}{s.last_mode === 'shadow' && ` · ${t('试看')}`}
      <span className="mt-1 block text-small text-muted-foreground">{t('{nodes} 个节点 · {units} 个研究单元 · {users} 个账号', { nodes: c.nodes ?? 0, units: c.units ?? 0, users: c.users ?? 0 })}</span>
      {silent && <span className="mt-1 block text-small text-destructive">{t('程序最近一次来取单是 {0}，已经停了', { 0: at(s.seen_at) })}</span>}</> : t('还没有跑过')]];

  return (
    <Pane title={t('自动同步')} note={open > 0 ? t('{0} 处对不上', { 0: open }) : undefined}>
      <Facts rows={rows} />
      {s.can_act && <Group className="mt-4">
        {s.tokens.map((k) => <GroupRow key={k.id} className="flex-wrap gap-3"><span className="min-w-0 flex-1 basis-48 text-body">{t('同步令牌 · 尾号 {0}', { 0: k.tail })}
          <span className="mt-1 block text-small text-muted-foreground">{t('{0} 到期', { 0: day(k.expires_at) })} · {k.last_used_at ? t('最近使用 {0}', { 0: at(k.last_used_at) }) : t('还没有用过')}</span></span>
          <Button size="sm" kind="danger" onClick={() => setAct(stop(k))}>{t('停用')}</Button></GroupRow>)}
        <GroupRow className="flex-wrap gap-3"><span className="min-w-0 flex-1 basis-48 text-body">{s.tokens.length ? t('换一把令牌') : t('还没有同步令牌')}</span>
          <Button size="sm" kind={s.tokens.length ? 'normal' : 'primary'} onClick={() => setAct(make)}>{t('新建令牌')}</Button></GroupRow>
      </Group>}

      {on && s.requests.length > 0 && <><SectionHead>{t('申请开通的账号')}</SectionHead><Group>{s.requests.map((r) => <GroupRow key={r.id} className="flex-wrap gap-3">
        <span className="min-w-0 flex-1 basis-48 text-body break-words">{r.user_name}<span className="mt-1 block text-small text-muted-foreground"><code>{r.username}</code> · {at(r.created_at)}</span></span>
        {r.approved_at ? <span className="text-small text-muted-foreground">{t('{0} 已同意，等集群开通', { 0: r.approved_by_name ?? '' })}</span> : s.auto_open ? <span className="text-small text-muted-foreground">{t('等集群开通')}</span>
          : s.can_open && <Button size="sm" kind="primary" disabled={busy} onClick={() => call(rpc('approve_cluster_request', { id: r.id }))}>{t('同意开通')}</Button>}</GroupRow>)}</Group></>}
      {errors.length > 0 && <><SectionHead>{t('没办成的')}</SectionHead><Group>{errors.map((e, i) => <GroupRow key={i}><span className="min-w-0 flex-1 text-body break-words text-destructive">{e}</span></GroupRow>)}</Group></>}
      {items.length > 0 && <><SectionHead>{t('对不上的')}</SectionHead><Rows rows={items} text={why} /></>}
      {plan.length > 0 && <><SectionHead>{t('准备做的 · {0} 项', { 0: plan.length })}</SectionHead><Rows rows={more ? plan : plan.slice(0, 20)} text={what} />
        {plan.length > 20 && <Group className="mt-2"><Fold title={more ? t('只看前 20 项') : t('全部列出')} value={plan.length} open={more} onToggle={() => setMore(!more)} /></Group>}</>}
      {s.done.length > 0 && <><Group className="mt-4"><Fold title={t('最近做过的改动')} value={s.done.length} open={past} onToggle={() => setPast(!past)} /></Group>{past && <div className="mt-2"><Rows rows={s.done} text={what} time /></div>}</>}
      <Foot>{t('同步程序在集群上跑，每分钟来取一次单，正则不连集群。「试看」只读集群，列出会怎么办；「开」才动集群。对不上的单元停手，别的照常。程序不取消作业，也不删账号和数据。')}</Foot>

      {fresh && <FormSheet open onClose={() => setFresh(null)} title={t('新令牌')} description={t('只显示这一次。按安装说明粘到集群上。')} doneLabel={t('复制')}
        onDone={() => { navigator.clipboard?.writeText(fresh).then(() => notify.ok(t('已复制')), () => notify.err(new Error(t('没有复制成功，请手动选中复制。')))); }}>
        <Group className="mt-1"><GroupRow><code className="text-small break-all select-all">{fresh}</code></GroupRow></Group></FormSheet>}
      <ActHost act={act} onClose={() => setAct(null)} onDone={onDone} />
    </Pane>
  );
}
