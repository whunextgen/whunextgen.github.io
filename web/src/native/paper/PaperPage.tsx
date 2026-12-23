// 论文支持（12-23 铺开）：左边是论文，右边是选中的那一篇，主操作是「我已支持」或登记新论文；个人用户名和默认币额在「设置」一项。
// 数据、权限和接口调用与原来相同（pages/PaperPost.tsx）。
// 地址：/paper-post/<号>、/paper-post/set；/paper-post/<号>/support 当场记支持（飞书卡片的「我已支持」）；/paper-post/from/<成果> 带着成果打开登记表
import { useEffect, useState } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { go } from '../../bridge';
import { rpc, useViews, type Achievement, type Me } from '../../api';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { feishuText, num, when, type Hf, type Row, type Setting, type Support, type SupportRes } from '../../pages/PaperPost';
import { Loading, notify, type Field } from '../kit';
import { Group } from '../group';
import { ActHost, type ListAct } from '../list';
import { DataTable } from '../table';
import { Blank, Btn, Facts, PaneHead, SectionHead, type Fact } from '../split';
import { ActRow, DirPage, Main, Mini, Side, type DirGroup } from '../dir';

export function NativePaper({ me, route }: { me: Me; route: string }) {
  const [, , seq = '', more = ''] = route.split('?')[0].split('/'), mobile = useIsMobile();
  const director = me.role === 'director', fromId = seq === 'from' ? more : '';
  const { data, error, reload } = useViews<{ rows: Row[]; setting: Setting[]; supports: Support[]; hf: Hf[]; achs: Achievement[] }>({
    rows: ['paper_post'], setting: ['paper_post_setting'], supports: ['paper_support'], hf: ['hf_account'], achs: ['achievement'] });
  const [act, setAct] = useState<ListAct | null>(null);
  const target = /^\d+$/.test(seq) ? Number(seq) : null, wantSupport = target != null && more === 'support';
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
  const rows = [...(data?.rows ?? [])].sort((a, b) => b.seq - a.seq);
  const open = rows.filter((r) => r.status === 'open'), mine = rows.filter((r) => r.mine && r.status !== 'open'), others = rows.filter((r) => !r.mine && r.status !== 'open');
  const first = open[0] ?? mine[0] ?? others[0];
  const r = target != null ? rows.find((x) => x.seq === target) : !seq || fromId ? (mobile ? undefined : first) : undefined;
  // 从卡片「我已支持」进来：当场记支持，停在那一篇（里面有「去支持」）；从成果进来：带着成果打开登记表
  useEffect(() => {
    if (!data) return;
    if (wantSupport) { const x = data.rows.find((k) => k.seq === target); if (x) support(x); go(`#/paper-post/${target}`, true); }
    else if (fromId) { const a = data.achs.find((x) => x.id === fromId); if (a) setAct(register(a)); go('#/paper-post', true); }
  }, [!!data, wantSupport, fromId]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} />;

  const myHf = data.hf[0]?.hf_user ?? '';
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
  const people = (x: Row) => (x.status === 'closed' ? x.closed_count ?? x.support_count : x.support_count);
  const item = (x: Row) => ({ key: String(x.seq), label: title(x), sub: [x.status === 'open' ? (x.i_supported ? t('已支持') : t('{0} 截止', { 0: when(x.deadline).slice(0, 5) })) : x.status_label, t('{0} 人支持', { 0: people(x) })].join(' · '), href: `#/paper-post/${x.seq}` });
  const groups: DirGroup[] = [{ label: t('进行中'), items: open.map(item) }, { label: t('我登记的'), items: mine.map(item) }, { label: t('其他'), items: others.map(item) },
    { label: rows.length ? t('本人') : undefined, items: [{ key: 'set', label: t('设置'), href: '#/paper-post/set' }] }];
  const can = !!r && r.status === 'open' && !r.mine && !r.i_supported && r.can_support;
  const add = () => setAct(register());

  const pane = (r: Row) => {
    const own = r.mine || director, a = r.achievement_id ? data.achs.find((x) => x.id === r.achievement_id) : undefined, list = data.supports.filter((x) => x.paper_post_id === r.id), early = r.status === 'checking' || r.status === 'awaiting_page';
    const ok = (p: Promise<unknown>, msg: string) => p.then(() => { notify.ok(msg); reload(); }).catch(notify.err);
    const facts: Fact[] = [
      [t('摘要'), r.summary ?? r.brief], [t('作者'), r.authors],
      [t('支持'), t('{0} 人，每人记 {1} 名义币', { 0: people(r), 1: num(r.amount) })], [t('截止'), r.deadline && when(r.deadline)],
      [t('下一步'), r.status === 'awaiting_page' ? t('Hugging Face 上还没有论文页，卡片先不发。请作者认领论文并提交到 Daily Papers；正则每小时复查，登记后 30 天内有效。') : r.status === 'checking' && t('正则几分钟内会去 Hugging Face 查论文页。')],
      [t('成果'), a && <a className="text-brand hover:underline" href={unitHref(a.project_id, 'outcome')}>{a.code} {a.title}</a>],
      [t('登记'), t('第 {0} 号 · {1} · {2} · 期限 {3} 天', { 0: r.seq, 1: r.user_name, 2: when(r.created_at), 3: r.days })], [t('卡片'), own && feishuText(r.feishu_state, r.feishu_error)],
      [t('核对'), own && r.status === 'closed' && (r.verified_at ? t('{0} 按 Hugging Face 公开点赞名单核对，{1} 条未核对到{2}', { 0: when(r.verified_at), 1: r.closed_unmatched ?? 0, 2: r.closed_unmatched ? t('，已私信中心负责人处理（不扣币）') : '' }) : t('没读到 Hugging Face 的公开点赞名单，未核对。'))],
    ];
    return <div key={r.seq}>
      <PaneHead title={title(r)} sub={r.i_supported ? `${r.status_label} · ${t('你已支持')}` : r.status_label} actions={<>
        <a className={buttonVariants({ variant: 'secondary' })} href={r.url} target="_blank" rel="noreferrer">{r.status === 'open' ? t('去支持') : t('论文页')}</a>
        {r.status === 'awaiting_page' && <a className={buttonVariants({ variant: 'secondary' })} href="https://huggingface.co/papers" target="_blank" rel="noreferrer">Daily Papers</a>}
        {own && r.status === 'awaiting_page' && <Btn onClick={() => ok(rpc('recheck_paper_post', { seq: r.seq }), t('第 {seq} 号已排队重新检查，几分钟内正则会去 Hugging Face 再查一次。', { seq: r.seq }))}>{t('重新检查')}</Btn>}
        {r.can_edit && (early || r.status === 'open') && <Btn onClick={() => setAct(terms(r))}>{t('改币额和期限')}</Btn>}
        {own && early && <Btn onClick={() => setAct({ title: t('确定撤回第 {seq} 号登记吗？', { seq: r.seq }), submitLabel: t('撤回'), danger: true, fields: [], run: () => rpc('withdraw_paper_post', { seq: r.seq }).then(() => notify.ok(t('第 {seq} 号已撤回。', { seq: r.seq }))) })}>{t('撤回')}</Btn>}</>} />
      <Facts rows={facts} />
      {list.length > 0 && <><SectionHead note={t('{0} 人', { 0: list.length })}>{own ? t('支持记录') : t('我的支持')}</SectionHead>
        <DataTable label={t('支持记录')} rows={list} id={(x) => x.id} initial={['at', 'desc']} cols={[
          { key: 'who', label: t('成员'), main: true, cell: (x) => x.user_name, sort: (x) => x.user_name }, { key: 'n', label: t('名义币'), right: true, cell: (x) => num(x.amount), sort: (x) => Number(x.amount) },
          { key: 'v', label: t('核对'), cell: (x) => (x.verify_result === 'unmatched' ? t('未核对到') : '—'), sort: (x) => x.verify_result }, { key: 'at', label: t('时间'), right: true, cell: (x) => when(x.created_at), sort: (x) => x.created_at },
        ]} phone={(x) => ({ title: x.user_name, sub: [when(x.created_at), x.verify_result === 'unmatched' && t('未核对到')].filter(Boolean).join(' · '), value: t('{0} 名义币', { 0: num(x.amount) }) })} /></>}
    </div>;
  };
  const settings = <div><PaneHead title={t('设置')} /><Group>
    <ActRow title={t('我的 Hugging Face 用户名')} sub={t('选填，只用于截止时核对')} value={myHf || t('未填')}><Mini onClick={() => setAct(hf)}>{myHf ? t('修改') : t('填写')}</Mini></ActRow>
    <ActRow title={t('默认币额和期限')} sub={cfg?.updated_by_name ? t('{0} {1} 设定', { 0: cfg.updated_by_name, 1: when(cfg.updated_at) }) : undefined} value={t('{0} 币 · {1} 天', { 0: num(cfg?.amount ?? 2), 1: cfg?.days ?? 7 })}>{director && <Mini onClick={() => setAct(defaults)}>{t('修改')}</Mini>}</ActRow>
  </Group></div>;
  return <>
    <DirPage title={t('论文支持')} home="#/paper-post" groups={groups} value={fromId || !seq ? null : seq} first={first ? String(first.seq) : 'none'} status={t('{0} 篇进行中', { 0: open.length })} deps={[data, can, r?.seq]}
      group={can && !mobile ? <Side onClick={add}>{t('登记')}</Side> : undefined} primary={can ? <Main onClick={() => { support(r!); }}>{t('我已支持')}</Main> : mobile && r ? undefined : <Main onClick={add}>{t('登记新论文')}</Main>}>
      {(k) => (k === 'set' ? settings : k === 'none' ? <Blank action={<div className="flex flex-wrap gap-2"><Btn onClick={add}>{t('登记新论文')}</Btn><Btn href="#/outcome">{t('从成果发起')}</Btn></div>}>{t('现在没有新论文。支持一篇记 {0} 名义币。', { 0: num(cfg?.amount ?? 2) })}</Blank>
        : r ? pane(r) : <Blank action={<Btn href="#/paper-post">{t('看进行中的')}</Btn>}>{t('没有这篇新论文，可能已撤回。')}</Blank>)}
    </DirPage>
    <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
  </>;
}
