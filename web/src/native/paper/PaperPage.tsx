// 论文支持（12-23 重做）：进行中、我登记的、其他，一篇一行，点进去支持或办理；主操作登记新论文。
// 数据、权限和接口调用与原来相同（pages/PaperPost.tsx）。
// 深链：/paper-post/<号> 打开那一篇；/paper-post/<号>/support 当场记支持（飞书卡片的「我已支持」）；/paper-post/from/<成果> 带着成果打开登记表
import { useEffect, useState, type ReactNode } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { routeHash } from '../../bridge';
import { rpc, useViews, type Achievement, type Me } from '../../api';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { feishuText, num, when, type Hf, type Row, type Setting, type Support, type SupportRes } from '../../pages/PaperPost';
import { Loading, notify, type Field } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { ActHost, DetailSheet, ListPage, NavRow, Primary, type ListAct, type SheetAct } from '../list';

export function NativePaper({ me, seq }: { me: Me; seq?: string }) {
  const director = me.role === 'director', fromId = routeHash().match(/\/paper-post\/from\/([0-9a-f-]{36})/)?.[1] ?? '';
  const { data, error, reload } = useViews<{ rows: Row[]; setting: Setting[]; supports: Support[]; hf: Hf[]; achs: Achievement[] }>({
    rows: ['paper_post'], setting: ['paper_post_setting'], supports: ['paper_support'], hf: ['hf_account'], achs: ['achievement'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const [tap, setTap] = useState<number | null>(null);
  const [opened, setOpened] = useState(false);
  const target = seq && /^\d+$/.test(seq) ? Number(seq) : null, wantSupport = /\/support$/.test(routeHash());
  const cfg = data?.setting[0];

  // 点「我已支持」：一下即完成，不用写内容。作者本人、重复、已截止都由后端报错
  const support = (r: Row) => rpc('support_paper_post', { seq: r.seq }).then((res: unknown) => {
    const o = (res ?? {}) as SupportRes, n = Number(o.amount ?? 0);
    notify.ok(o.already ? t('第 {seq} 号你已支持过，不重复记币。', { seq: r.seq }) : n > 0 ? t('第 {seq} 号已记支持，记 {0} 名义币。', { seq: r.seq, 0: num(n) }) : t('第 {seq} 号已记支持，记 0 名义币（本季度名额已满或你不在册）。', { seq: r.seq }));
    reload();
  }).catch(notify.err);
  const register = (from?: Achievement): ListAct => ({ title: t('登记新论文'), submitLabel: t('登记'),
    hint: from ? t('挂在成果：{0}「{1}」。填 Hugging Face 论文页或 arXiv 链接，正则查到论文页后发「支持」卡片到中心全员群。', { 0: from.code, 1: from.title })
      : t('填 Hugging Face 论文页（huggingface.co/papers/<arXiv 编号>）或 arXiv 链接。正则查到论文页后发「支持」卡片到中心全员群；还没有论文页的会私信你。'),
    fields: [{ name: 'url', label: t('论文页或 arXiv 链接'), value: from?.link && /arxiv\.org|huggingface\.co/.test(from.link) ? from.link : '' },
      { name: 'brief', label: t('一句话摘要（可不填，不填取论文摘要第一句）'), type: 'area', required: false },
      ...(director ? [{ name: 'amount', label: t('每人支持记多少名义币（留空用默认 {0}）', { 0: num(cfg?.amount ?? 2) }), type: 'number', required: false } as Field,
        { name: 'days', label: t('期限天数（留空用默认 {0}）', { 0: cfg?.days ?? 7 }), type: 'number', required: false } as Field] : [])],
    run: (v) => rpc('register_paper_post', { url: v.url, brief: v.brief || null, amount: director && v.amount ? Number(v.amount) : null, days: director && v.days ? Number(v.days) : null, achievement: from?.id ?? null })
      .then((n: unknown) => notify.ok(t('已登记{0}，正则几分钟内去 Hugging Face 查论文页。', { 0: typeof n === 'number' ? t('（第 {n} 号）', { n }) : '' }))) });
  // 从卡片「我已支持」进来：当场记支持，并打开那一篇（里面有「去支持」）
  useEffect(() => {
    if (!data || opened) return;
    if (target != null) {
      setOpened(true);
      const r = data.rows.find((x) => x.seq === target);
      if (!r) { notify.err(new Error(t('没有第 {target} 号新论文，可能已撤回', { target }))); return; }
      setTap(r.seq);
      if (wantSupport) support(r);
    } else if (fromId) { setOpened(true); const a = data.achs.find((x) => x.id === fromId); if (a) setAct(register(a)); }
  }, [data, opened, target, wantSupport, fromId]);   // eslint-disable-line react-hooks/exhaustive-deps
  const live = (data?.rows ?? []).filter((r) => r.status === 'open').length;
  useToolbar({ status: data ? t('{0} 篇进行中', { 0: live }) : undefined, primary: data ? <Primary onClick={() => setAct(register())}>{t('登记新论文')}</Primary> : undefined }, [!!data, live, cfg?.amount, cfg?.days]);
  if (!data) return <Loading error={error} />;

  const rows = [...data.rows].sort((a, b) => b.seq - a.seq), myHf = data.hf[0]?.hf_user ?? '';
  const open = rows.filter((r) => r.status === 'open'), mine = rows.filter((r) => r.mine && r.status !== 'open'), others = rows.filter((r) => !r.mine && r.status !== 'open');
  const terms = (r: Row): ListAct => ({ title: t('第 {seq} 号的币额和期限', { seq: r.seq }), submitLabel: t('保存'),
    hint: r.status === 'open' ? t('进行中的，截止时间从发卡片时起算，群里原卡片跟着改。已支持的按当时的币额计。') : t('论文页出现、发卡片时按这里的期限算截止时间。'),
    fields: [{ name: 'amount', label: t('每人支持记多少名义币'), type: 'number', value: num(r.amount) }, { name: 'days', label: t('期限天数（1–60）'), type: 'number', value: String(r.days) }],
    run: (v) => rpc('set_paper_post_terms', { seq: r.seq, amount: v.amount ? Number(v.amount) : null, days: v.days ? Number(v.days) : null }) });
  const hf: ListAct = { title: t('我的 Hugging Face 用户名'), submitLabel: t('保存'), hint: t('选填。截止时按论文页的公开点赞名单核对一次，只提示中心负责人，不影响已记的币；正则不收集 token、不替人点赞。留空即清除。'),
    fields: [{ name: 'hf_user', label: t('Hugging Face 用户名（留空清除）'), required: false, value: myHf }], run: (v) => rpc('set_hf_account', { hf_user: v.hf_user || '' }) };
  const defaults: ListAct = { title: t('新论文的默认币额和期限'), submitLabel: t('保存'), hint: t('只影响之后登记的论文；已登记的单篇在列表里改。点「我已支持」一下即完成，每人每篇一次，作者本人不计。'),
    fields: [{ name: 'amount', label: t('每人支持记多少名义币'), type: 'number', value: num(cfg?.amount ?? 2) }, { name: 'days', label: t('期限天数（1–60）'), type: 'number', value: String(cfg?.days ?? 7) }],
    run: (v) => rpc('set_paper_post_setting', { amount: Number(v.amount), days: Number(v.days) }) };
  const title = (r: Row) => r.title ?? `arXiv ${r.hf_id}`;
  const row = (r: Row) => <NavRow key={r.seq} title={title(r)} sub={t('{0} · {1} 人支持', { 0: r.user_name, 1: r.status === 'closed' ? r.closed_count ?? r.support_count : r.support_count })} value={r.status === 'open' ? r.i_supported ? t('已支持') : t('{0} 截止', { 0: when(r.deadline).slice(0, 5) }) : r.status_label} onClick={() => setTap(r.seq)} />;

  const r = rows.find((x) => x.seq === tap), own = !!r && (r.mine || director), a = r?.achievement_id ? data.achs.find((x) => x.id === r.achievement_id) : undefined, list = r ? data.supports.filter((x) => x.paper_post_id === r.id) : [];
  const facts: [string, ReactNode][] = r ? [
    [t('状态'), r.status_label], [t('截止'), r.deadline && when(r.deadline)], [t('支持'), t('{0} 人，每人记 {1} 名义币', { 0: r.status === 'closed' ? r.closed_count ?? r.support_count : r.support_count, 1: num(r.amount) })], [t('本人'), r.i_supported && t('你已支持过这篇。')],
    [t('作者'), r.authors], [t('摘要'), r.summary ?? r.brief], [t('成果'), a && <a className="text-brand hover:underline" href={unitHref(a.project_id, 'outcome')}>{a.code} {a.title}</a>], [t('登记'), t('第 {0} 号 · {1} · {2} · 期限 {3} 天', { 0: r.seq, 1: r.user_name, 2: when(r.created_at), 3: r.days })],
    [t('下一步'), r.status === 'awaiting_page' ? t('Hugging Face 上还没有论文页，卡片先不发。请作者认领论文并提交到 Daily Papers；正则每小时复查，登记后 30 天内有效。') : r.status === 'checking' && t('正则几分钟内会去 Hugging Face 查论文页。')],
    [t('卡片'), own && feishuText(r.feishu_state, r.feishu_error)],
    [t('核对'), own && r.status === 'closed' && (r.verified_at ? t('{0} 按 Hugging Face 公开点赞名单核对，{1} 条未核对到{2}', { 0: when(r.verified_at), 1: r.closed_unmatched ?? 0, 2: r.closed_unmatched ? t('，已私信中心负责人处理（不扣币）') : '' }) : t('没读到 Hugging Face 的公开点赞名单，未核对。'))],
    [own ? t('支持记录') : t('我的支持'), list.length > 0 && list.map((x) => `${x.user_name} · ${when(x.created_at)} · ${t('记 {0} 名义币', { 0: num(x.amount) })}${x.verify_result === 'unmatched' ? ` · ${t('未核对到')}` : ''}`).join('\n')],
  ] : [];
  const ask = (label: string, fn: 'recheck_paper_post' | 'withdraw_paper_post', msg: string): SheetAct => ({ label, onClick: () => { if (fn === 'recheck_paper_post') { rpc(fn, { seq: r!.seq }).then(() => { notify.ok(msg); reload(); }).catch(notify.err); return; }
    setAct({ title: t('确定撤回第 {seq} 号登记吗？', { seq: r!.seq }), submitLabel: t('撤回'), danger: true, fields: [], run: () => rpc(fn, { seq: r!.seq }).then(() => notify.ok(msg)) }); } });
  const early = r?.status === 'checking' || r?.status === 'awaiting_page';
  const acts: SheetAct[] = r ? [
    ...(r.status === 'open' || r.status === 'closed' ? [{ label: t('去支持'), href: r.url }] : [{ label: t('打开论文页'), href: r.url }]),
    ...(r.status === 'open' && !r.mine && !r.i_supported && r.can_support ? [{ label: t('我已支持'), onClick: () => { support(r); } }] : []),
    ...(r.status === 'awaiting_page' ? [{ label: 'Daily Papers', href: 'https://huggingface.co/papers' }] : []),
    ...(own && r.status === 'awaiting_page' ? [ask(t('重新检查'), 'recheck_paper_post', t('第 {seq} 号已排队重新检查，几分钟内正则会去 Hugging Face 再查一次。', { seq: r.seq }))] : []),
    ...(r.can_edit && (early || r.status === 'open') ? [{ label: t('改币额和期限'), onClick: () => setAct(terms(r)) }] : []),
    ...(own && early ? [ask(t('撤回'), 'withdraw_paper_post', t('第 {seq} 号已撤回。', { seq: r.seq }))] : []),
  ] : [];
  const close = () => { setAct(null); if (fromId) history.replaceState(null, '', '#/paper-post'); };
  return <ListPage>
    <GroupHead right={t('支持一篇记 {0} 名义币', { 0: num(cfg?.amount ?? 2) })}>{t('进行中')}</GroupHead>
    <Group>{open.length === 0 ? <GroupNone>{t('现在没有进行中的新论文。')}</GroupNone> : open.map(row)}</Group>
    <GroupHead>{t('我登记的')}</GroupHead>
    <Group>{mine.length === 0 ? <GroupNone>{rows.some((x) => x.mine) ? t('你登记的论文都在进行中。') : t('还没有登记过论文。')}</GroupNone> : mine.map(row)}</Group>
    {others.length > 0 && <><GroupHead>{t('其他')}</GroupHead><Group>{others.map(row)}</Group></>}
    <GroupHead>{t('设置')}</GroupHead>
    <Group>
      <NavRow title={t('我的 Hugging Face 用户名')} sub={t('选填，只用于截止时核对')} value={myHf || t('未填')} onClick={() => setAct(hf)} />
      {director && <NavRow title={t('默认币额和期限')} sub={cfg?.updated_by_name ? t('{0} {1} 设定', { 0: cfg.updated_by_name, 1: when(cfg.updated_at) }) : undefined} value={t('{0} 币 · {1} 天', { 0: num(cfg?.amount), 1: cfg?.days ?? '—' })} onClick={() => setAct(defaults)} />}
      <NavRow title={t('全中心的成果')} sub={t('录用或发表的论文，可以从成果发起支持')} href="#/outcome" />
    </Group>
    {r && <DetailSheet title={title(r)} facts={facts} acts={acts} onClose={() => setTap(null)} />}
    <ActHost act={act} onClose={close} onDone={reload} />
  </ListPage>;
}
