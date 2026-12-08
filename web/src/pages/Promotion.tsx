import { useEffect, useState } from 'react';
import { rpc, useViews, view, type Me } from '../api';
import { ActionDialog, Badge, Empty, Loading } from '../ui';
import { t, tn } from '../i18n';

// 组内宣传（0268）：成员写下要宣传什么，说明有没有写好的通知——有就附原文，没有由审批人起草。
// 提交后正则私信审批人（默认曲保杰，中心负责人可改）。审批人通过时选渠道：
// 发通知（0282）：正则以卡片发到中心全员群（标题、正文、可选按钮、可选 @所有人），发出后可以在原卡片上修改；
// 审批人和中心负责人可以直接发，不用走申请。微信群和小红书没有对外接口，人工发好以后在本页登记。
// 网站（0283）：通过时填新闻标题、分类、一句话摘要，正则向网站仓库的 main 提 PR，合并后即发布；9 月 13 日以后通过的可以补提。
// 成果（0305）：从「里程碑与成果」里的成果点「组内宣传」进来（#/promotion/from/<成果id>），自动带出题目、会议/期刊、年份、
// 链接/DOI、作者、研究单元编号与名称；带出来只是默认值，申请人可以改。宣传详情里反链回成果和所属研究单元。
type Status = 'pending' | 'returned' | 'approved' | 'rejected' | 'withdrawn';
type Act = 'approve' | 'return' | 'reject' | 'draft' | 'publish' | 'edit' | 'site';
type SiteState = 'queued' | 'pr_open' | 'merged' | 'closed' | 'failed' | 'manual';
type Tab = 'outside' | 'notice';

interface Pub { at?: string; by?: string; url?: string; auto?: boolean }
// api.promotion_from：从成果发起时带出的内容（视图已按权限过滤，只给能发起的人）
interface FromAch {
  achievement_id: string; title: string; venue: string | null; year: number | null; link: string | null; doi: string | null;
  other_authors: string | null; author_names: string | null; project_id: string | null; unit_code: string | null; unit_name: string | null;
  topic_code: string | null; topic_name: string | null; status: string; can_promote: boolean;
  promotions: { id: string; seq: number; status: Status; status_label: string; created_at: string }[] | null;
}
interface Row {
  id: string; seq: number; status: Status; content: string; has_notice: boolean; notice: string | null;
  want_channels: string[]; draft: string | null; final_text: string | null; channels: string[];
  published: Record<string, Pub>; manual_todo: string[]; note: string | null;
  feishu_state: string | null; feishu_error: string | null;
  created_at: string; updated_at: string; decided_at: string | null;
  user_name: string; decided_by_name: string | null; mine: boolean; can_decide: boolean;
  notice_title: string | null; btn_text: string | null; btn_url: string | null; at_all: boolean; direct: boolean;
  can_notice: boolean; edit_state: string | null; edit_error: string | null;
  site_title: string | null; site_category: string | null; site_summary: string | null; site_cover: string | null; site_slug: string | null;
  site_text: string | null; site_title_en: string | null; site_summary_en: string | null; site_text_en: string | null;
  site_state: SiteState | null; site_pr_url: string | null; site_pr_number: number | null; site_error: string | null; site_can_queue: boolean;
  achievement_id: string | null; achievement_title: string | null; achievement_venue: string | null; achievement_year: number | null;
  project_id: string | null; unit_code: string | null; unit_name: string | null;
}
interface Setting { approver_id: string | null; approver_name: string | null; approver_active: boolean; updated_by_name: string | null; updated_at: string }

// 视图回来的数组列可能是数组，也可能是 {a,b} 这样的字符串；读入时先按 unknown 收，还原成数组以后再当 Row 用
type RawRow = Omit<Row, 'want_channels' | 'channels' | 'manual_todo' | 'published'> & {
  want_channels: unknown; channels: unknown; manual_todo: unknown; published: Record<string, Pub> | null;
};

const ST: Record<Status, [string, string]> = {
  pending: [t('待审批'), 'warn'], returned: [t('已退回'), 'bad'], approved: [t('已通过'), 'ok'], rejected: [t('已拒绝'), ''], withdrawn: [t('已撤回'), ''],
};
const CH: Record<string, string> = { feishu: t('发通知'), wechat: t('微信群'), xiaohongshu: t('小红书'), website: t('网站') };
const CH_OPTIONS: [string, string][] = Object.entries(CH);
// 通知是否真发出去了，看队列行的状态：queued 只是排上队，sending 是发送端已经认领（0305 加了这一档），sent 才是已经到群里
const feishuText = (state: string | null | undefined, err: string | null | undefined) =>
  state === 'sent' ? t('卡片已发到中心全员群')
  : state === 'failed' ? t('发送失败{0}', { 0: err ? t('：{err}', { err }) : '' })
  : state === 'queued' ? t('已进发送队列，等发送端发出')
  : state === 'sending' ? t('卡片正在发送，等发送端发完')
  : t('已进发送队列，发送状态未知');
const editText = (state: string | null | undefined, err: string | null | undefined) =>
  state === 'sent' ? t('卡片已修改')
  : state === 'failed' ? t('修改失败{0}', { 0: err ? t('：{err}', { err }) : '' })
  : state === 'queued' ? t('修改已排队，等发送端改卡片')
  : state === 'sending' ? t('修改正在发送，等发送端改完卡片')
  : '';
// 通知卡片的四个字段：标题、按钮文字、按钮链接、@所有人。按钮文字和链接要么都填，要么都不填
const noticeFields = (r?: Partial<Row>, withAll = true) => [
  { name: 'title', label: t('通知标题（卡片顶上，40 字以内；不填为「组内通知」）'), required: false, value: r?.notice_title ?? '' },
  { name: 'btn_text', label: t('按钮文字（可不填，12 字以内）'), required: false, value: r?.btn_text ?? '' },
  { name: 'btn_url', label: t('按钮链接（https:// 开头，或站内 #/ 路径）'), required: false, value: r?.btn_url ?? '' },
  ...(withAll ? [{ name: 'at_all', label: t('@所有人'), type: 'check' as const, value: r?.at_all ? 'true' : 'false' }] : []),
];
const btnCheck = (v: Record<string, string>) => {
  if (!!v.btn_text?.trim() !== !!v.btn_url?.trim()) return t('按钮文字和按钮链接要么都填，要么都不填');
  return '';
};
const noticeArgs = (v: Record<string, string>) => ({
  title: v.title?.trim() || null, btn_text: v.btn_text?.trim() || null, btn_url: v.btn_url?.trim() || null,
});
// 网站新闻（0283）：分类与网站 news 的 category 一致
const CATS: [string, string][] = [
  ['News', t('新闻（News）')], ['Award', t('获奖（Award）')], ['Event', t('活动（Event）')],
  ['Talk', t('报告（Talk）')], ['Paper', t('论文（Paper）')], ['Recruitment', t('招生招聘（Recruitment）')],
];
// req：单独提交网站新闻时标题、分类、摘要必填；在「通过」弹窗里只有选了网站才填
const siteFields = (r?: Partial<Row>, req = false) => {
  const p = req ? '' : t('网站：');
  return [
    { name: 'site_title', label: p + t('新闻标题（80 字以内）'), required: req, value: r?.site_title ?? '' },
    { name: 'site_category', label: p + t('新闻分类'), options: CATS, required: req, value: r?.site_category ?? '' },
    { name: 'site_summary', label: p + t('一句话摘要（300 字以内）'), required: req, value: r?.site_summary ?? '' },
    { name: 'site_cover', label: p + t('封面图（可不填；网站里 / 开头的图片路径，或 https:// 地址）'), required: false, value: r?.site_cover ?? '' },
    { name: 'site_slug', label: p + t('文件名（可不填；小写英文、数字、短横线，不填按英文标题或编号生成）'), required: false, value: r?.site_slug ?? '' },
    { name: 'site_text', label: p + t('网站正文（可不填，不填用定稿；不写手机号、邮箱）'), type: 'area' as const, required: false, value: r?.site_text ?? '' },
    { name: 'site_title_en', label: p + t('英文标题（可不填）'), required: false, value: r?.site_title_en ?? '' },
    { name: 'site_summary_en', label: p + t('英文摘要（可不填）'), required: false, value: r?.site_summary_en ?? '' },
    { name: 'site_text_en', label: p + t('英文正文（可不填；没有英文稿时英文页暂用中文）'), type: 'area' as const, required: false, value: r?.site_text_en ?? '' },
  ];
};

// 从成果带出的宣传内容（0305）：题目、会议/期刊、年份、链接/DOI、作者、研究单元都摆进去，申请人可以改
export function fromAchievementText(a: FromAch): string {
  const who = [a.author_names, a.other_authors].filter(Boolean).join(t('、'));
  const unit = a.unit_code ? t('{code} {name}', { code: a.unit_code, name: a.unit_name ?? '' }).trim() : '';
  return [
    t('题目：{0}', { 0: a.title }),
    a.venue || a.year ? t('{venue} {year}', { venue: a.venue ?? '', year: a.year ?? '' }).trim() : '',
    who ? t('作者：{0}', { 0: who }) : '',
    unit ? t('研究单元：{0}', { 0: unit }) : '',
    a.doi ? t('DOI {0}', { 0: a.doi }) : a.link ? t('链接：{0}', { 0: a.link }) : '',
    t('请补上要宣传的角度：讲什么、面向谁、希望达到什么效果。'),
  ].filter(Boolean).join('\n');
}
const siteArgs = (v: Record<string, string>) => ({
  title: v.site_title?.trim() || null, category: v.site_category || null, summary: v.site_summary?.trim() || null,
  cover: v.site_cover?.trim() || null, slug: v.site_slug?.trim() || null, text: v.site_text?.trim() || null,
  title_en: v.site_title_en?.trim() || null, summary_en: v.site_summary_en?.trim() || null, text_en: v.site_text_en?.trim() || null,
});
const SITE: Record<SiteState, string> = {
  queued: t('排队等正则向网站提交 PR'), pr_open: t('已向网站提交 PR，等审核合并'), merged: t('已合并到网站'),
  closed: t('网站 PR 没有合并就关闭了'), failed: t('提交网站 PR 失败'), manual: t('转为人工发布'),
};

// 数组列万一回来是 {a,b} 这样的字符串，也还原成数组
const arr = (v: unknown): string[] => Array.isArray(v) ? (v as string[])
  : typeof v === 'string' && v.length > 2 && v.startsWith('{') ? v.slice(1, -1).split(',').filter(Boolean) : [];
const labels = (v: unknown) => arr(v).map((c) => CH[c] ?? c).join(t('、'));
// 库里是 UTC，按北京时间显示
const when = (v: string | null | undefined) => {
  const tv = v ? Date.parse(v) : NaN;
  return Number.isNaN(tv) ? '—' : new Date(tv + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');
};

export function PromotionPage({ me }: { me: Me }) {
  const director = me.role === 'director';
  // 从成果发起：地址带 #/promotion/from/<成果id>，照 #/paper-post/from/<成果id> 的写法。
  // 成果和主视图放在同一次 useViews 里取，不另发请求；没有 fromId 时不放到 spec 里
  const fromId = window.location.hash.match(/\/promotion\/from\/([0-9a-f-]{36})/)?.[1] ?? '';
  const { data, error, reload } = useViews<{ rows: RawRow[]; setting: Setting[]; achs?: FromAch[] }>(
    fromId ? { rows: ['promotion'], setting: ['promotion_setting'], achs: ['promotion_from'] } : { rows: ['promotion'], setting: ['promotion_setting'] },
    fromId,
  );
  const [fromA, setFromA] = useState<FromAch | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [err, setErr] = useState('');
  const [form, setForm] = useState<'' | 'new' | number>('');
  const [act, setAct] = useState<{ kind: Act; row: Row } | null>(null);
  const [approver, setApprover] = useState(false);
  const [tab, setTab] = useState<Tab>('outside');
  const [direct, setDirect] = useState(false);
  // 人员名单只有中心负责人会用到；别的角色请求会因权限不足失败，不放进同一批，免得整页报错
  useEffect(() => {
    if (!director) return;
    view<{ id: string; name: string; active: boolean }>('users')
      .then((u) => setPeople(u.filter((x) => x.active).sort((a, b) => a.name.localeCompare(b.name, 'zh'))))
      .catch(() => setPeople([]));
  }, [director]);
  // 从成果进来：取到成果就开新申请的表单，内容带出来（只带一次，用户改了不再覆盖；没权限或成果不在了就不带）
  const picked = fromId ? data?.achs?.find((x) => x.achievement_id === fromId) : undefined;
  useEffect(() => {
    if (!picked || fromA) return;
    setFromA(picked);
    setForm((f) => (f === '' ? 'new' : f));
  }, [picked, fromA]);
  if (!data) return <Loading error={error} />;
  // 申请里挂的成果：优先看视图带出的列，本页刚提交还没刷新时用从成果进来的那条
  const achOf = (r: Row) => (r.achievement_id
    ? { title: r.achievement_title, venue: r.achievement_venue, year: r.achievement_year, project_id: r.project_id, unit_code: r.unit_code, unit_name: r.unit_name }
    : fromA && fromId && picked ? { title: picked.title, venue: picked.venue, year: picked.year, project_id: picked.project_id, unit_code: picked.unit_code, unit_name: picked.unit_name } : null);
  const rows = data.rows.map((r): Row => ({
    ...r, want_channels: arr(r.want_channels), channels: arr(r.channels), manual_todo: arr(r.manual_todo), published: r.published ?? {},
  })).sort((a, b) => b.seq - a.seq);
  const setting = data.setting[0];
  // 审批人和中心负责人可以直接发通知；真正的检查在数据库里（promotion_can_notice）
  const canNotice = director || (!!setting && setting.approver_active && setting.approver_id === me.id);
  const apps = rows.filter((r) => !r.direct);
  const notices = rows.filter((r) => r.direct || (r.status === 'approved' && r.channels.includes('feishu')));
  const todo = apps.filter((r) => r.can_decide && (r.status === 'pending' || (r.status === 'approved' && r.manual_todo.length > 0)));
  const mine = apps.filter((r) => r.mine && !todo.includes(r));
  const others = apps.filter((r) => !r.mine && !todo.includes(r));
  const editing = typeof form === 'number' ? rows.find((r) => r.seq === form) : undefined;
  // 写操作成功后重新取数；出错交给弹窗显示，不关窗
  const ok = (p: Promise<unknown>) => p.then(() => { setErr(''); reload(); });
  const withdraw = (r: Row) => {
    if (!window.confirm(t('确定撤回第 {seq} 号宣传申请吗？撤回后审批人那边就不用处理了。', { seq: r.seq }))) return;
    setErr('');
    rpc('withdraw_promotion', { seq: r.seq }).then(reload).catch((e: Error) => setErr(e.message));
  };

  const item = (r: Row) => {
    const text = r.final_text ?? r.draft ?? (r.has_notice ? r.notice : null);
    const textLabel = r.final_text ? t('定稿') : r.draft ? t('草稿') : t('申请人附的通知');
    const sentOrQueued = r.published.feishu && (r.feishu_state === 'sent' || r.feishu_state === 'queued' || r.feishu_state === 'sending');
    return (
      <section className="card" key={r.seq} style={{ marginBottom: 12 }}>
        <div className="actions" style={{ marginBottom: 6, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          <b>{tn('第 {seq} 号', { seq: r.seq })}</b>
          <Badge tone={ST[r.status][1]}>{ST[r.status][0]}</Badge>
          {r.direct && <Badge tone="pri">{t('直接发')}</Badge>}
          <span className="sub2">{r.user_name} · {when(r.created_at)}</span>
          {!r.direct && <span className="sub2">{r.has_notice ? t('已有写好的通知') : t('没有写好的通知')}</span>}
          {!r.direct && <span className="sub2">{t('期望渠道：')}{labels(r.want_channels) || t('未指定')}</span>}
          {r.status === 'approved' && <span className="sub2">{t('发布渠道：')}{labels(r.channels) || t('未指定')}</span>}
        </div>
        {/* 关联的成果（0305）：点了链回里程碑与成果里那一条，研究单元链回它的页 */}
        {(() => { const a = achOf(r); return a && (
          <p className="sub2" style={{ margin: '0 0 6px' }}>
            {t('成果：')}<a href={`#/milestones#sec-ach-${r.achievement_id ?? fromId}`}>{a.title}</a>
            {[a.venue, a.year].filter(Boolean).length > 0 && ` · ${[a.venue, a.year].filter(Boolean).join(' ')}`}
            {a.project_id && <> · <a href={`#/research/${a.project_id}`}>{[a.unit_code, a.unit_name].filter(Boolean).join(' ')}</a></>}
          </p>); })()}
        {r.notice_title && <p style={{ margin: '0 0 4px' }}><b>{r.notice_title}</b>{r.at_all && <span className="sub2"> · {t('@所有人')}</span>}</p>}
        {!r.direct && <p style={{ whiteSpace: 'pre-wrap', margin: '0 0 8px' }}>{r.content}</p>}
        {r.btn_text && r.btn_url && <p className="sub2" style={{ margin: '0 0 8px' }}>{t('按钮：')}{r.btn_text} → {r.btn_url}</p>}
        {text && r.direct && <p style={{ whiteSpace: 'pre-wrap', margin: '0 0 8px' }}>{text}</p>}
        {text && !r.direct && (
          <details>
            <summary className="sub2">{textLabel}</summary>
            <p style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{text}</p>
          </details>
        )}
        {Object.entries(r.published).map(([c, p]) => (
          <p key={c} className="sub2" style={{ margin: '6px 0 0' }}>
            {CH[c] ?? c}{tn('：{0} ·', { 0: !p.auto ? t('已人工发布') : c === 'website' ? t('已合并到网站') : feishuText(r.feishu_state, r.feishu_error) })} {when(p.at)}
            {p.url && <> · <a href={p.url} target="_blank" rel="noreferrer">{t('链接')}</a></>}
            {c === 'feishu' && r.edit_state && <> · {editText(r.edit_state, r.edit_error)}</>}
          </p>
        ))}
        {r.status === 'approved' && r.channels.includes('website') && !r.published.website && r.site_state && (
          <p className={r.site_state === 'failed' || r.site_state === 'closed' ? 'msg bad' : 'sub2'} style={{ margin: '6px 0 0' }}>
            {t('网站：')}{SITE[r.site_state] ?? r.site_state}
            {r.site_error && r.site_state !== 'pr_open' && t('（{err}）', { err: r.site_error })}
            {r.site_pr_url && <> · <a href={r.site_pr_url} target="_blank" rel="noreferrer">{t('PR #{n}', { n: r.site_pr_number ?? '' })}</a></>}
          </p>
        )}
        {r.manual_todo.length > 0 && <p className="hint" style={{ margin: '6px 0 0' }}>{t('待人工发布：')}{labels(r.manual_todo)}</p>}
        {r.note && (
          <p className={r.status === 'returned' || r.status === 'rejected' ? 'msg bad' : 'sub2'} style={{ margin: '6px 0 0' }}>
            {r.status === 'returned' ? t('退回意见：') : r.status === 'rejected' ? t('原因：') : t('备注：')}{r.note}
          </p>
        )}
        {r.decided_at && <p className="sub2" style={{ margin: '6px 0 0' }}>{r.decided_by_name ?? '—'} {tn('于 {0} 处理', { 0: when(r.decided_at) })}</p>}
        <div className="actions" style={{ marginTop: 10, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          {r.can_decide && r.status === 'pending' && <>
            {!r.has_notice && <button className="ghost sm" onClick={() => setAct({ kind: 'draft', row: r })}>{r.draft ? t('改稿') : t('写稿')}</button>}
            <button className="sm" onClick={() => setAct({ kind: 'approve', row: r })}>{t('通过')}</button>
            <button className="ghost sm" onClick={() => setAct({ kind: 'return', row: r })}>{t('退回修改')}</button>
            <button className="ghost sm" onClick={() => setAct({ kind: 'reject', row: r })}>{t('拒绝')}</button>
          </>}
          {r.can_decide && r.status === 'approved' && r.manual_todo.length > 0 &&
            <button className="sm" onClick={() => setAct({ kind: 'publish', row: r })}>{t('登记发布')}</button>}
          {r.site_can_queue &&
            <button className="ghost sm" onClick={() => setAct({ kind: 'site', row: r })}>{r.channels.includes('website') ? t('重新提交网站新闻') : t('补提网站新闻')}</button>}
          {r.can_notice && r.status === 'approved' && sentOrQueued &&
            <button className="ghost sm" onClick={() => setAct({ kind: 'edit', row: r })}>{t('修改已发卡片')}</button>}
          {r.mine && r.status === 'returned' && <button className="sm" onClick={() => setForm(r.seq)}>{t('修改后重新提交')}</button>}
          {r.mine && (r.status === 'pending' || r.status === 'returned') &&
            <button className="ghost sm" onClick={() => withdraw(r)}>{t('撤回')}</button>}
        </div>
      </section>
    );
  };

  return (
    <div className="wb">
      <h2>{t('组内宣传')}</h2>
      <p className="hint">
        {tn('写下要宣传的内容，说明通知是不是已经写好了：写好了附上原文，没写由审批人起草。提交后正则私信审批人{0}。 通过时要选渠道：{1}；选「网站」的由正则向网站提交新闻 PR，合并后发布；微信群和小红书没有对外接口，审批人人工发布后在本页登记。', { 0: setting?.approver_active ? t('（{approver_name}）', { approver_name: setting.approver_name }) : t('（现在没有在用的审批人，由中心负责人处理）'), 1: <b>{t('发通知：正则以卡片发到中心全员群')}</b> })}
      </p>
      <div className="actions" role="tablist" style={{ margin: '0 0 12px', justifyContent: 'flex-start' }}>
        <button role="tab" aria-selected={tab === 'outside'} className={tab === 'outside' ? 'sm' : 'ghost sm'} onClick={() => setTab('outside')}>{t('对外宣传')}</button>
        <button role="tab" aria-selected={tab === 'notice'} className={tab === 'notice' ? 'sm' : 'ghost sm'} onClick={() => setTab('notice')}>{tn('发通知（{n}）', { n: notices.length })}</button>
      </div>
      {err && <p className="err">{err}</p>}
      {director && (
        <p className="hint">
          {t('审批人：')}{setting?.approver_name
            ? `${setting.approver_name}${setting.approver_active ? '' : t('（账号已停用，改由中心负责人审批）')}`
            : t('未设置，由中心负责人审批')}
          {setting?.updated_by_name && t(' · {updated_by_name} {0} 设定', { updated_by_name: setting.updated_by_name, 0: when(setting.updated_at) })}
          {' '}<button className="ghost sm" onClick={() => setApprover(true)}>{t('更改')}</button>
        </p>
      )}
      {tab === 'outside' && <>
        <div className="actions" style={{ margin: '0 0 16px', justifyContent: 'flex-start' }}>
          <button onClick={() => setForm('new')}>{t('申请组内宣传')}</button>
        </div>

        {todo.length > 0 && <>
          <h3>{tn('待我处理（{length}）', { length: todo.length })}</h3>
          {todo.map(item)}
        </>}

        <h3>{t('我的申请')}</h3>
        {!apps.some((r) => r.mine) ? <Empty>{t('还没有提交过宣传申请。')}</Empty> : mine.map(item)}

        {others.length > 0 && <>
          <h3>{tn('其他人提交的（{length}）', { length: others.length })}</h3>
          {others.map(item)}
        </>}
      </>}

      {tab === 'notice' && <>
        <p className="hint">
          {t('审批通过时选了「发通知」的，以及审批人、中心负责人直接发的，都在这里。卡片发出后可以修改，改的是群里原来那张卡片，不另发新的。')}
          {' '}<a href="#/group-notice">{t('群通知记录')}</a>
        </p>
        {canNotice && (
          <div className="actions" style={{ margin: '0 0 16px', justifyContent: 'flex-start' }}>
            <button onClick={() => setDirect(true)}>{t('直接发通知')}</button>
          </div>
        )}
        {notices.length === 0 ? <Empty>{t('还没有发过通知。')}</Empty> : notices.map(item)}
      </>}

      {form !== '' && <ActionDialog
        title={form === 'new' ? t('申请组内宣传') : t('修改后重新提交（第 {form} 号）', { form })}
        submitLabel={t('提交')}
        hint={editing?.note
          ? t('上次退回的意见：{note}', { note: editing.note })
          : fromA ? t('内容按成果「{0}」带出，可以改；改完连同通知原文一起送给审批人。', { 0: fromA.title })
          : t('内容连同通知原文一起送给审批人；没有现成通知的，审批人起草后给你看。')}
        fields={[
          { name: 'content', label: t('要宣传的内容（做什么、面向谁、希望达到什么效果）'), type: 'area', value: editing?.content ?? (fromA ? fromAchievementText(fromA) : '') },
          { name: 'has_notice', label: t('通知已经写好了'), type: 'check', value: editing?.has_notice ? 'true' : 'false' },
          { name: 'notice', label: t('通知原文（写好了才填）'), type: 'area', required: false, value: editing?.notice ?? '' },
          { name: 'channels', label: t('期望的发布渠道（可不选，由审批人定）'), type: 'multi', options: CH_OPTIONS, required: false, value: arr(editing?.want_channels).join(',') },
        ]}
        onSubmit={(v) => {
          const has = v.has_notice === 'true';
          if (has && !v.notice.trim()) return Promise.reject(new Error(t('勾了「通知已经写好了」，请附上通知原文')));
          // 关联的成果：改后重提时沿用这条申请原有的成果；新申请用带进来的那条
          const achievement = editing?.achievement_id ?? (fromA ? fromA.achievement_id : null);
          const args = { content: v.content, has_notice: has, notice: has ? v.notice : null, channels: v.channels || null };
          return form === 'new'
            ? ok(rpc('submit_promotion', { ...args, achievement }))
            : ok(rpc('resubmit_promotion', { seq: form, ...args, achievement }));
        }}
        onClose={() => setForm('')} />}

      {act?.kind === 'draft' && <ActionDialog
        title={t('给第 {seq} 号写稿', { seq: act.row.seq })}
        submitLabel={t('保存稿子')}
        hint={t('申请人在自己的申请里看得到这份稿子。通过时也可以直接改定稿。')}
        fields={[{ name: 'draft', label: t('通知稿'), type: 'area', value: act.row.draft ?? (act.row.has_notice ? act.row.notice ?? '' : '') }]}
        onSubmit={(v) => ok(rpc('save_promotion_draft', { seq: act.row.seq, draft: v.draft }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'approve' && <ActionDialog
        title={t('通过第 {seq} 号', { seq: act.row.seq })}
        submitLabel={t('通过并发布')}
        hint={<>{tn('选发布渠道，可多选。{0}；微信群和小红书人工发布后回本页登记。通知标题、按钮和 @所有人只在选了「发通知」时用到。', { 0: <b>{t('发通知：正则以卡片发到中心全员群')}</b> })}
          {t('选了「网站」的，要填「网站：」开头的新闻标题、分类和一句话摘要，正则向网站提交 PR，合并后发布；网站新闻里不写手机号、邮箱。')}</>}
        fields={[
          { name: 'channels', label: t('发布渠道'), type: 'multi', options: CH_OPTIONS, value: (act.row.want_channels.length ? act.row.want_channels : ['feishu']).join(',') },
          { name: 'text', label: t('定稿（可改；留空就用现有通知或草稿）'), type: 'area', required: false, value: act.row.final_text ?? (act.row.has_notice ? act.row.notice ?? '' : act.row.draft ?? '') },
          ...noticeFields(act.row),
          ...siteFields(act.row),
          { name: 'note', label: t('给申请人的备注（可不填）'), type: 'area', required: false },
        ]}
        onSubmit={(v) => {
          const bad = btnCheck(v);
          if (bad) return Promise.reject(new Error(bad));
          const web = v.channels.split(',').includes('website');
          if (web && !(v.site_title?.trim() && v.site_category && v.site_summary?.trim())) {
            return Promise.reject(new Error(t('选了网站，请填新闻标题、分类和一句话摘要')));
          }
          return ok(rpc('decide_promotion', {
            seq: act.row.seq, decision: 'approve', channels: v.channels, text: v.text, note: v.note || null,
            ...noticeArgs(v), at_all: v.at_all === 'true', site: web ? siteArgs(v) : null,
          }));
        }}
        onClose={() => setAct(null)} />}

      {act?.kind === 'return' && <ActionDialog
        title={t('退回第 {seq} 号', { seq: act.row.seq })}
        submitLabel={t('退回修改')}
        danger
        hint={t('申请人看得到这段话，改好可以重新提交。')}
        fields={[{ name: 'note', label: t('要修改的地方'), type: 'area' }]}
        onSubmit={(v) => ok(rpc('decide_promotion', { seq: act.row.seq, decision: 'return', note: v.note }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'reject' && <ActionDialog
        title={t('拒绝第 {seq} 号', { seq: act.row.seq })}
        submitLabel={t('拒绝')}
        danger
        fields={[{ name: 'note', label: t('原因（可不填）'), type: 'area', required: false }]}
        onSubmit={(v) => ok(rpc('decide_promotion', { seq: act.row.seq, decision: 'reject', note: v.note || null }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'publish' && <ActionDialog
        title={t('登记第 {seq} 号的发布', { seq: act.row.seq })}
        submitLabel={t('登记已发布')}
        hint={t('微信群、小红书没有对外接口，先在对应平台发好，再回来登记；网站转了人工、提交失败或 PR 被关的，人工发到网站后也在这里登记。可以附上链接。')}
        fields={[
          { name: 'channel', label: t('渠道'), options: act.row.manual_todo.filter((c) => c !== 'feishu').map((c): [string, string] => [c, CH[c] ?? c]) },
          { name: 'url', label: t('链接（可不填）'), required: false },
        ]}
        onSubmit={(v) => ok(rpc('mark_promotion_published', { seq: act.row.seq, channel: v.channel, url: v.url || null }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'site' && <ActionDialog
        title={act.row.channels.includes('website') ? t('重新提交第 {seq} 号的网站新闻', { seq: act.row.seq }) : t('补提第 {seq} 号的网站新闻', { seq: act.row.seq })}
        submitLabel={t('提交到网站')}
        hint={t('正则在网站仓库新增中英文两个新闻文件，向 main 提 PR，合并后即发布；没有英文稿时英文页暂用中文。网站新闻里不写手机号、邮箱。')}
        fields={siteFields(act.row, true)}
        onSubmit={(v) => ok(rpc('queue_promotion_website', { seq: act.row.seq, site: siteArgs(v) }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'edit' && <ActionDialog
        title={t('修改第 {seq} 号的通知卡片', { seq: act.row.seq })}
        submitLabel={t('修改卡片')}
        hint={t('改的是群里原来那张卡片，不另发新的一条；@所有人不会再提醒一次。')}
        fields={[
          ...noticeFields(act.row, false),
          { name: 'text', label: t('正文'), type: 'area', value: act.row.final_text ?? '' },
        ]}
        onSubmit={(v) => {
          const bad = btnCheck(v);
          if (bad) return Promise.reject(new Error(bad));
          return ok(rpc('edit_promotion_notice', { seq: act.row.seq, text: v.text, ...noticeArgs(v) }));
        }}
        onClose={() => setAct(null)} />}

      {direct && <ActionDialog
        title={t('直接发通知')}
        submitLabel={t('发到中心全员群')}
        hint={t('审批人和中心负责人可以直接发，不用走申请。正则以卡片发到中心全员群，发出后可以在「发通知」里修改。')}
        fields={[
          ...noticeFields(undefined, false),
          { name: 'text', label: t('正文'), type: 'area' },
          { name: 'at_all', label: t('@所有人'), type: 'check', value: 'false' },
        ]}
        onSubmit={(v) => {
          const bad = btnCheck(v);
          if (bad) return Promise.reject(new Error(bad));
          return ok(rpc('post_promotion_notice', { text: v.text, ...noticeArgs(v), at_all: v.at_all === 'true' }).then(() => setTab('notice')));
        }}
        onClose={() => setDirect(false)} />}

      {approver && <ActionDialog
        title={t('组内宣传的审批人')}
        submitLabel={t('保存')}
        hint={t('申请人提交后，正则私信这位审批人。不设或审批人已停用时，由中心负责人审批。改成自己就是本人审批。')}
        fields={[{ name: 'user', label: t('审批人'), options: people.map((u): [string, string] => [u.id, u.name]), value: setting?.approver_id ?? '', required: false }]}
        onSubmit={(v) => ok(rpc('set_promotion_approver', { user: v.user || null }))}
        onClose={() => setApprover(false)} />}
    </div>
  );
}
