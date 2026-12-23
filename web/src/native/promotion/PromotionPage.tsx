// 组内宣传（12-23 重做）：对外宣传、发通知两段，一份一行，点进去看稿子再办；主操作随分段是「申请组内宣传」或「直接发通知」。
// 数据、权限、表单字段和接口调用与原来相同（字段、文字取自 pages/Promotion.tsx）。深链 /promotion/from/<成果> 带着成果打开申请表
import { useEffect, useState, type ReactNode } from 'react';
import { useToolbar } from '@/app/Toolbar';
import { routeHash } from '../../bridge';
import { rpc, useViews, view, type Achievement, type Me } from '../../api';
import { t } from '../../i18n';
import { unitHref } from '../../unitBasics';
import { CH, CH_OPTIONS, SITE, ST, arr, btnCheck, editText, feishuText, labels, noticeArgs, noticeFields, siteArgs, siteFields, when, type PromoOfAch, type RawRow, type Row, type Setting } from '../../pages/Promotion';
import { Loading } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { ActHost, DetailSheet, ListPage, NavRow, PageSegs, Primary, type ListAct, type SheetAct } from '../list';

type Seg = 'outside' | 'notice';
const fail = (m: string) => Promise.reject(new Error(m));

export function NativePromotion({ me }: { me: Me }) {
  const director = me.role === 'director', fromId = routeHash().match(/\/promotion\/from\/([0-9a-f-]{36})/)?.[1] ?? '';
  const { data, error, reload } = useViews<{ rows: RawRow[]; setting: Setting[]; achs: Achievement[]; promo: PromoOfAch[] }>({ rows: ['promotion'], setting: ['promotion_setting'], achs: ['achievement'], promo: ['promotion_of_achievement'] });
  const [people, setPeople] = useState<[string, string][]>([]);
  const [act, setAct] = useState<ListAct | null>(null);
  const [tap, setTap] = useState<number | null>(null);
  const [seg, setSeg] = useState<Seg>('outside');
  const [opened, setOpened] = useState(false);
  // 人员名单只有中心负责人会用到；别的角色请求会因权限不足失败，不放进同一批
  useEffect(() => { if (director) view<{ id: string; name: string; active: boolean }>('users').then((u) => setPeople(u.filter((x) => x.active).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x) => [x.id, x.name]))).catch(() => setPeople([])); }, [director]);

  // 申请、修改后重新提交
  const apply = (r?: Row, from?: Achievement): ListAct => ({ title: r ? t('修改后重新提交（第 {form} 号）', { form: r.seq }) : t('申请组内宣传'), submitLabel: t('提交'),
    hint: r?.note ? t('上次退回的意见：{note}', { note: r.note }) : from ? t('挂在成果：{0}「{1}」。内容连同通知原文一起送给审批人；没有现成通知的，审批人起草后给你看。', { 0: from.code, 1: from.title }) : t('内容连同通知原文一起送给审批人；没有现成通知的，审批人起草后给你看。'),
    fields: [{ name: 'content', label: t('要宣传的内容（做什么、面向谁、希望达到什么效果）'), type: 'area', value: r?.content ?? (from ? t('{0}（{1}）的成果宣传', { 0: from.title, 1: from.venue ?? from.year ?? from.code }) : '') },
      { name: 'has_notice', label: t('通知已经写好了'), type: 'check', value: r?.has_notice ? 'true' : 'false' }, { name: 'notice', label: t('通知原文（写好了才填）'), type: 'area', required: false, value: r?.notice ?? '' },
      { name: 'channels', label: t('期望的发布渠道（可不选，由审批人定）'), type: 'multi', options: CH_OPTIONS, required: false, value: arr(r?.want_channels).join(',') }],
    run: (v) => { const has = v.has_notice === 'true';
      if (has && !v.notice.trim()) return fail(t('勾了「通知已经写好了」，请附上通知原文'));
      const args = { content: v.content, has_notice: has, notice: has ? v.notice : null, channels: v.channels || null, achievement: from?.id ?? null };
      return r ? rpc('resubmit_promotion', { seq: r.seq, ...args }) : rpc('submit_promotion', args); } });
  const direct: ListAct = { title: t('直接发通知'), submitLabel: t('发到中心全员群'), hint: t('审批人和中心负责人可以直接发，不用走申请。正则以卡片发到中心全员群，发出后可以在「发通知」里修改。'),
    fields: [...noticeFields(undefined, false), { name: 'text', label: t('正文'), type: 'area' }, { name: 'at_all', label: t('@所有人'), type: 'check', value: 'false' }],
    run: (v) => { const bad = btnCheck(v); return bad ? fail(bad) : rpc('post_promotion_notice', { text: v.text, ...noticeArgs(v), at_all: v.at_all === 'true' }).then(() => setSeg('notice')); } };
  // 从成果进来：找到那项成果就带进申请表
  useEffect(() => { const a = fromId && !opened ? data?.achs.find((x) => x.id === fromId) : undefined; if (a) { setOpened(true); setAct(apply(undefined, a)); } }, [data, fromId]);   // eslint-disable-line react-hooks/exhaustive-deps

  const setting = data?.setting[0];
  // 审批人和中心负责人可以直接发通知；真正的检查在数据库里（promotion_can_notice）
  const canNotice = director || (!!setting && setting.approver_active && setting.approver_id === me.id);
  const rows = (data?.rows ?? []).map((r): Row => ({ ...r, want_channels: arr(r.want_channels), channels: arr(r.channels), manual_todo: arr(r.manual_todo), published: r.published ?? {} })).sort((a, b) => b.seq - a.seq);
  const apps = rows.filter((r) => !r.direct), notices = rows.filter((r) => r.direct || (r.status === 'approved' && r.channels.includes('feishu')));
  const todo = apps.filter((r) => r.can_decide && (r.status === 'pending' || (r.status === 'approved' && r.manual_todo.length > 0)));
  useToolbar({ status: !data ? undefined : todo.length > 0 ? t('{0} 份等我处理', { 0: todo.length }) : setting?.approver_active ? t('审批人 {0}', { 0: setting.approver_name ?? '' }) : t('由中心负责人审批'),
    primary: !data ? undefined : seg === 'notice' ? <Primary onClick={() => setAct(direct)}>{t('直接发通知')}</Primary> : <Primary onClick={() => setAct(apply())}>{t('申请组内宣传')}</Primary> }, [!!data, seg, todo.length, setting?.approver_name, setting?.approver_active]);
  if (!data) return <Loading error={error} />;
  const mine = apps.filter((r) => r.mine && !todo.includes(r)), others = apps.filter((r) => !r.mine && !todo.includes(r));

  // ---------- 一份能办的事 ----------
  const actsOf = (r: Row): SheetAct[] => {
    const go = (label: string, a: ListAct): SheetAct => ({ label, onClick: () => setAct(a) }), seq = r.seq, web = r.channels.includes('website');
    const sent = !!r.published.feishu && (r.feishu_state === 'sent' || r.feishu_state === 'queued'), pending = r.can_decide && r.status === 'pending';
    return [
      ...(pending && !r.has_notice ? [go(r.draft ? t('改稿') : t('写稿'), { title: t('给第 {seq} 号写稿', { seq }), submitLabel: t('保存稿子'), hint: t('申请人在自己的申请里看得到这份稿子。通过时也可以直接改定稿。'),
        fields: [{ name: 'draft', label: t('通知稿'), type: 'area', value: r.draft ?? '' }], run: (v) => rpc('save_promotion_draft', { seq, draft: v.draft }) })] : []),
      ...(pending ? [
        go(t('通过'), { title: t('通过第 {seq} 号', { seq }), submitLabel: t('通过并发布'), hint: `${t('选发布渠道，可多选。发通知由正则以卡片发到中心全员群；微信群和小红书人工发布后回本页登记。通知标题、按钮和 @所有人只在选了「发通知」时用到。')}${t('选了「网站」的，要填「网站：」开头的新闻标题、分类和一句话摘要，正则向网站提交 PR，合并后发布；网站新闻里不写手机号、邮箱。')}`,
          fields: [{ name: 'channels', label: t('发布渠道'), type: 'multi', options: CH_OPTIONS, value: (r.want_channels.length ? r.want_channels : ['feishu']).join(',') },
            { name: 'text', label: t('定稿（可改；留空就用现有通知或草稿）'), type: 'area', required: false, value: r.final_text ?? (r.has_notice ? r.notice ?? '' : r.draft ?? '') }, ...noticeFields(r), ...siteFields(r), { name: 'note', label: t('给申请人的备注（可不填）'), type: 'area', required: false }],
          run: (v) => { const bad = btnCheck(v), site = v.channels.split(',').includes('website');
            if (bad) return fail(bad);
            if (site && !(v.site_title?.trim() && v.site_category && v.site_summary?.trim())) return fail(t('选了网站，请填新闻标题、分类和一句话摘要'));
            return rpc('decide_promotion', { seq, decision: 'approve', channels: v.channels, text: v.text, note: v.note || null, ...noticeArgs(v), at_all: v.at_all === 'true', site: site ? siteArgs(v) : null }); } }),
        go(t('退回修改'), { title: t('退回第 {seq} 号', { seq }), submitLabel: t('退回修改'), danger: true, hint: t('申请人看得到这段话，改好可以重新提交。'), fields: [{ name: 'note', label: t('要修改的地方'), type: 'area' }], run: (v) => rpc('decide_promotion', { seq, decision: 'return', note: v.note }) }),
        go(t('拒绝'), { title: t('拒绝第 {seq} 号', { seq }), submitLabel: t('拒绝'), danger: true, fields: [{ name: 'note', label: t('原因（可不填）'), type: 'area', required: false }], run: (v) => rpc('decide_promotion', { seq, decision: 'reject', note: v.note || null }) })] : []),
      ...(r.can_decide && r.status === 'approved' && r.manual_todo.length > 0 ? [go(t('登记发布'), { title: t('登记第 {seq} 号的发布', { seq }), submitLabel: t('登记已发布'),
        hint: t('微信群、小红书没有对外接口，先在对应平台发好，再回来登记；网站转了人工、提交失败或 PR 被关的，人工发到网站后也在这里登记。可以附上链接。'),
        fields: [{ name: 'channel', label: t('渠道'), options: r.manual_todo.filter((c) => c !== 'feishu').map((c): [string, string] => [c, CH[c] ?? c]) }, { name: 'url', label: t('链接（可不填）'), required: false }], run: (v) => rpc('mark_promotion_published', { seq, channel: v.channel, url: v.url || null }) })] : []),
      ...(r.site_can_queue ? [go(web ? t('重新提交网站新闻') : t('补提网站新闻'), { title: web ? t('重新提交第 {seq} 号的网站新闻', { seq }) : t('补提第 {seq} 号的网站新闻', { seq }), submitLabel: t('提交到网站'),
        hint: t('正则在网站仓库新增中英文两个新闻文件，向 main 提 PR，合并后即发布；没有英文稿时英文页暂用中文。网站新闻里不写手机号、邮箱。'), fields: siteFields(r, true), run: (v) => rpc('queue_promotion_website', { seq, site: siteArgs(v) }) })] : []),
      ...(r.can_notice && r.status === 'approved' && sent ? [go(t('修改已发卡片'), { title: t('修改第 {seq} 号的通知卡片', { seq }), submitLabel: t('修改卡片'), hint: t('改的是群里原来那张卡片，不另发新的一条；@所有人不会再提醒一次。'),
        fields: [...noticeFields(r, false), { name: 'text', label: t('正文'), type: 'area', value: r.final_text ?? '' }], run: (v) => { const bad = btnCheck(v); return bad ? fail(bad) : rpc('edit_promotion_notice', { seq, text: v.text, ...noticeArgs(v) }); } })] : []),
      ...(r.mine && r.status === 'returned' ? [go(t('修改后重新提交'), apply(r))] : []),
      ...(r.mine && (r.status === 'pending' || r.status === 'returned') ? [go(t('撤回'), { title: t('确定撤回第 {seq} 号宣传申请吗？撤回后审批人那边就不用处理了。', { seq }), submitLabel: t('撤回'), danger: true, fields: [], run: () => rpc('withdraw_promotion', { seq }) })] : []),
    ];
  };
  const factsOf = (r: Row): [string, ReactNode][] => {
    const text = r.final_text ?? r.draft ?? (r.has_notice ? r.notice : null), sib = r.achievement_id ? data.promo.filter((x) => x.achievement_id === r.achievement_id && x.id !== r.id) : [];
    const link = r.achievement_link ?? (r.achievement_doi ? `https://doi.org/${r.achievement_doi}` : null), a = 'text-brand hover:underline';
    return [
      [t('状态'), ST[r.status][0]], [r.status === 'returned' ? t('退回意见') : r.status === 'rejected' ? t('原因') : t('备注'), r.note], [t('提交'), `${r.direct ? t('直接发') : t('第 {seq} 号', { seq: r.seq })} · ${r.user_name} · ${when(r.created_at)}`], [t('通知标题'), r.notice_title && `${r.notice_title}${r.at_all ? ` · ${t('@所有人')}` : ''}`],
      [t('内容'), !r.direct && r.content], [r.direct ? t('正文') : r.final_text ? t('定稿') : r.draft ? t('草稿') : t('附的通知'), text ?? (!r.direct && t('没有写好的通知'))], [t('按钮'), r.btn_text && r.btn_url && `${r.btn_text} → ${r.btn_url}`],
      [t('渠道'), r.status === 'approved' ? labels(r.channels) || t('未指定') : !r.direct && t('期望 {0}', { 0: labels(r.want_channels) || t('未指定') })],
      [t('发布'), Object.keys(r.published).length > 0 && Object.entries(r.published).map(([c, p]) => <span key={c} className="mb-1 block">{CH[c] ?? c}：{!p.auto ? t('已人工发布') : c === 'website' ? t('已合并到网站') : feishuText(r.feishu_state, r.feishu_error)} · {when(p.at)}{p.url && <> · <a className={a} href={p.url} target="_blank" rel="noreferrer">{t('链接')}</a></>}{c === 'feishu' && r.edit_state && ` · ${editText(r.edit_state, r.edit_error)}`}</span>)],
      [t('网站'), r.status === 'approved' && r.channels.includes('website') && !r.published.website && r.site_state && <>{SITE[r.site_state] ?? r.site_state}{r.site_error && r.site_state !== 'pr_open' && t('（{err}）', { err: r.site_error })}{r.site_pr_url && <> · <a className={a} href={r.site_pr_url} target="_blank" rel="noreferrer">{t('PR #{n}', { n: r.site_pr_number ?? '' })}</a></>}</>],
      [t('待人工发布'), labels(r.manual_todo)],
      [t('成果'), r.achievement_id && <>{r.achievement_project_id ? <a className={a} href={unitHref(r.achievement_project_id, 'outcome')}>{r.achievement_code ?? r.achievement_unit} {r.achievement_title}</a> : r.achievement_title}<span className="block text-small text-muted-foreground">{[r.achievement_venue, r.achievement_year, r.achievement_authors].filter(Boolean).join(' · ')}</span>{link && <a className={a} href={link} target="_blank" rel="noreferrer">{r.achievement_doi ? `DOI ${r.achievement_doi}` : t('论文链接')}</a>}</>],
      [t('同一成果'), sib.map((x) => `${t('第 {seq} 号', { seq: x.seq })} ${x.status_label}${x.channels_label ? t('（{0}）', { 0: x.channels_label }) : ''}`).join('\n')], [t('处理'), r.decided_at && `${r.decided_by_name ?? '—'} · ${when(r.decided_at)}`],
    ];
  };
  const row = (r: Row) => <NavRow key={r.seq} title={r.notice_title ?? r.achievement_title ?? (r.content || r.final_text || '').split('\n')[0].slice(0, 60)} sub={`${r.user_name} · ${when(r.created_at)}`} value={r.manual_todo.length > 0 ? t('待人工发布') : ST[r.status][0]} onClick={() => setTap(r.seq)} />;
  const r = rows.find((x) => x.seq === tap);
  const approver: ListAct = { title: t('组内宣传的审批人'), submitLabel: t('保存'), hint: t('申请人提交后，正则私信这位审批人。不设或审批人已停用时，由中心负责人审批。改成自己就是本人审批。'),
    fields: [{ name: 'user', label: t('审批人'), options: people, value: setting?.approver_id ?? '', required: false }], run: (v) => rpc('set_promotion_approver', { user: v.user || null }) };
  return <ListPage>
    {/* 发通知一段只有管群通知的（审批人、中心负责人）才有，与导航的群通知记录同一口径（#225-3） */}
    {canNotice && <PageSegs value={seg} onChange={setSeg} options={[['outside', t('对外宣传')], ['notice', t('发通知')]]} label={t('组内宣传的分段')} />}
    {seg === 'outside' ? <>
      {todo.length > 0 && <><GroupHead>{t('待我处理')}</GroupHead><Group>{todo.map(row)}</Group></>}
      <GroupHead>{t('我的申请')}</GroupHead>
      <Group>{mine.length === 0 ? <GroupNone>{apps.some((x) => x.mine) ? t('你的申请都在上面待处理。') : t('还没有提交过宣传申请。')}</GroupNone> : mine.map(row)}</Group>
      {others.length > 0 && <><GroupHead>{t('其他人提交的')}</GroupHead><Group>{others.map(row)}</Group></>}
      {director && <><GroupHead>{t('设置')}</GroupHead><Group><NavRow title={t('审批人')} sub={setting?.updated_by_name ? t('{0} {1} 设定', { 0: setting.updated_by_name, 1: when(setting.updated_at) }) : undefined}
        value={setting?.approver_name ? `${setting.approver_name}${setting.approver_active ? '' : t('（账号已停用，改由中心负责人审批）')}` : t('未设置')} onClick={() => setAct(approver)} /></Group></>}
    </> : <>
      <GroupHead right={t('发出后可以改原来那张卡片')}>{t('通知')}</GroupHead>
      <Group>{notices.length === 0 && <GroupNone>{t('还没有发过通知。')}</GroupNone>}{notices.map(row)}</Group>
      <Group className="mt-3"><NavRow title={t('群通知记录')} href="#/tasks/notice" /></Group>
    </>}
    {r && <DetailSheet title={r.notice_title ?? r.achievement_title ?? t('第 {seq} 号', { seq: r.seq })} facts={factsOf(r)} acts={actsOf(r)} onClose={() => setTap(null)} />}
    <ActHost act={act} onClose={() => { setAct(null); if (fromId) history.replaceState(null, '', '#/promotion'); }} onDone={reload} />
  </ListPage>;
}
