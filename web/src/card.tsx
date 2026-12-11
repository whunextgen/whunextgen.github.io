import { useState, type ReactNode } from 'react';
import { rpc, useViews, type Me, type PeoplePick, type Project, type ProjectTag } from './api';
import { ActionDialog, day, num, today, type Field } from './ui';
import type { PathPerson, PathTask } from './path';
import type { Query, Seminar } from './iterate';
import type { DailyRow, PersonAttr } from './growth';
import { hoursValid, type UnitPool, type UnitShare, centerQ } from './token';
import { SignIn } from './live';
import { GLOSSARY_LINK, act as actName, explain, word, wordLower } from './terms-ui';
import type { ApplyOpen } from './iterate';
import { t, tn, LOCALE } from './i18n';
import { SnapshotOpen } from './pdfview';
import { unitHref } from './unitBasics';
import { bjTime } from './schedule';

// 个人主页「我的待办」：按设计稿 ir-character-card。身份、本回合、当日、属性、任务列表、主线、份额、实际币、嘉许、各期记录；
// 待办、本期登记、支出申请、备用金和资源申领由首页传进来，放在同一版式里。
interface TodayMine { day: string; period_start: string; day_no: number; rev_done: boolean; rev_yesterday: number; rev_streak: number;
  pick_query: string | null; pick_query_body: string | null; pick_query_axis: string | null; pick_query_project: string | null; pick_query_project_name: string | null; push_done: boolean;
  pick_snapshot: string | null; pick_snapshot_seq: number | null; pick_snapshot_link: string | null; pick_snapshot_project_name: string | null; review_done: boolean }
interface Challenge { code: string; seq: number; title: string; detail: string | null; need: number; reward: string; progress: number; semester: string }
interface TitleMine { code: string; seq: number; name: string; rule: string; earned: boolean }
interface PraiseRow { id: string; from_user: string; from_name: string; to_user: string; to_name: string; virtue: 'yuan' | 'heng' | 'li' | 'zhen'; period_start: string; note: string | null; created_at: string }
interface CoinMine { balance: string; expiring: string; next_expiry: string | null; price: string | null; rate: string | null; salary: string | null; nominal?: string; real?: string; real_frozen?: string }
interface TaskRule { code: string; label: string; amount: string; quarter_cap: number | null; streak: Record<string, number> | null; unit: string | null; sort: number; quarter_total_cap: string }
interface TaskAward { id: string; user_id: string; code: string; label: string; amount: string; q_start: string; note: string | null; created_at: string; capped?: string | null }
interface CoinRow { id: string; kind: 'salary' | 'mint' | 'invest' | 'expire' | 'adjust' | 'task'; amount: string; expires_on: string | null; project_name: string | null; note: string | null; created_at: string }
interface PeriodRec { period_start: string; lecture: number | null; seminar: number | null; biweekly: number | null; snapshot: number }
interface Act { title: string; hint?: ReactNode; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

const RANKS: [string, string][] = [['intern', 'Intern'], ['assistant', 'Assistant'], ['researcher', 'Researcher'], ['rising_star', 'Rising Star'], ['pi', 'PI'], ['director', 'Director']];
const WEEK = [t('周日'), t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六')];
const AX: Record<string, string> = { li: t('理'), ju: t('据'), ti: t('体'), yong: t('用') };
const VIRTUE: [PraiseRow['virtue'], string, string][] = [['yuan', t('元'), t('指导')], ['heng', t('亨'), t('展示')], ['li', t('利'), t('协助')], ['zhen', t('贞'), t('守时')]];
const KIND: Record<CoinRow['kind'], string> = { salary: t('按期发放'), mint: t('成果铸造（实际币）'), invest: t('投给研究单元'), expire: t('到期作废'), adjust: t('调整'), task: t('做任务') };
const n1 = (v: string | number | null | undefined) => num(v).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const addDays = (d: string, k: number) => new Date(Date.parse(`${day(d)}T00:00:00Z`) + k * 864e5).toISOString().slice(0, 10);
const md = (d: string) => day(d).slice(5);

// 个人卡片要的视图；首页一开始取数时据此预取，合进同一批请求（见 Home）
const v = (n: string, f?: Record<string, string>): [string, Record<string, string>?] => (f ? [n, f] : [n]);
export const cardViews = (uid: string) => ({
  people: v('path_person', { mine: 'true' }), tasks: v('path_tracker', { mine: 'true' }), attrs: v('person_attr', { user_id: uid }), td: v('today_mine'), daily: v('daily_mine'), rec: v('period_record'), queries: v('query'),
  ch: v('challenge_mine'), titles: v('title_mine'), praise: v('praise_mine'), coin: v('coin_mine'), ledger: v('coin_ledger'), shares: v('unit_share'), pools: v('unit_pool'),
  projects: v('project'), tags: v('project_tag'), pick: v('people_pick'), seminars: v('seminar'), tp: v('token_param'),
  trules: v('coin_task_rule'), tawards: v('coin_task_award'), marks: v('calendar_mark'), dpref: v('daily_card_pref'), applyOpen: v('apply_open'),
});

export function MyCard({ me, todoCount, todo, register, requests, petty, cluster, initiated }: {
  me: Me; todoCount: number; todo: ReactNode; register: ReactNode; requests: ReactNode; petty: ReactNode; cluster: ReactNode; initiated: number }) {
  const { data, error, reload } = useViews<{ people: PathPerson[]; tasks: PathTask[]; attrs: PersonAttr[]; td: TodayMine[]; daily: DailyRow[]; rec: PeriodRec[]; queries: Query[];
    ch: Challenge[]; titles: TitleMine[]; praise: PraiseRow[]; coin: CoinMine[]; ledger: CoinRow[]; shares: UnitShare[]; pools: UnitPool[]; projects: Project[]; tags: ProjectTag[]; pick: PeoplePick[]; seminars: Seminar[]; tp: { key: string; value: unknown }[]; trules: TaskRule[]; tawards: TaskAward[]; marks: { held_on: string; kind: string; label: string; starts_at: string | null }[]; dpref: { on: boolean; running: boolean }[]; applyOpen: ApplyOpen[] }>({
    ...cardViews(me.id) });
  const [act, setAct] = useState<Act | null>(null);
  const [tab, setTab] = useState('all');
  if (!data) return error ? <div className="msg bad" role="alert">{error.message}</div> : <p className="empty">{t('加载中…')}</p>;

  const p = data.people.find((x) => x.mine);
  const attr = data.attrs.find((a) => a.user_id === me.id);
  const td = data.td[0];
  const per = day(td?.period_start ?? today());
  const left = Math.max(0, Date.parse(`${addDays(per, 13)}T00:00:00Z`) / 864e5 - Date.parse(`${today()}T00:00:00Z`) / 864e5 + 1);
  const tasks = data.tasks.filter((tv) => tv.mine).sort((a, b) => a.seq - b.seq);
  const doneN = tasks.filter((tv) => tv.status === 'done').length;
  const cur = tasks.find((tv) => tv.status !== 'done');
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const myUnits = data.projects.filter((u) => u.layer === 'paper' && u.active && !waiting.has(u.id) && (u.owner_id === me.id || u.member));
  const topics = [...new Set(myUnits.map((u) => u.parent_name).filter(Boolean))];
  const myQ = data.queries.filter((q) => q.status === 'open' && q.in_team);
  const dm = data.daily.find((d) => d.current);
  const streak = attr?.streak ?? 0;
  const coin = data.coin[0];
  const shares = data.shares.filter((s) => s.user_id === me.id);
  const inPool = shares.reduce((x, s) => x + num(s.coins), 0);
  const rate = coin?.rate != null ? num(coin.rate) : null, price = coin?.price != null ? num(coin.price) : null;
  const gotPraise = (v: string) => data.praise.filter((x) => x.to_user === me.id && x.virtue === v).length;
  const gaveNow = data.praise.filter((x) => x.from_user === me.id && x.period_start === per).length;
  const people = data.pick.filter((x) => x.id !== me.id).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name]);
  const rankAt = RANKS.findIndex(([k]) => k === p?.rank);

  // 当日的三项
  const revAct = (): Act => ({ title: t('登记当日修订'), label: t('登记'), hint: t('当日第一次修订稿件后登记，记入贞。修订的是哪个研究单元的稿子；推进了队里的某条质疑的，一并选上。'),
    fields: [{ name: 'project', label: t('研究单元'), options: [...myUnits.map((u): [string, string] => [u.id, u.name]), ...myQ.filter((q) => !myUnits.some((u) => u.id === q.project_id)).map((q): [string, string] => [q.project_id, q.project_name])].filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i), value: td?.pick_query_project ?? myUnits[0]?.id ?? '' },
      { name: 'query', label: t('推进的质疑（选填）'), options: myQ.map((q): [string, string] => [q.id, t('{project_name} · {axis_label}：{0}', { project_name: q.project_name, axis_label: q.axis_label, 0: q.body.slice(0, 30) })]), required: false, value: td?.pick_query ?? '' },
      { name: 'note', label: t('改了什么（选填）'), required: false }],
    run: (v) => rpc('log_revision', { project: v.project, query: v.query || null, note: v.note || null }) });
  const reviewAct = (): Act => ({ title: t('审阅：{pick_snapshot_project_name} 第 {pick_snapshot_seq} 次阶段稿', { pick_snapshot_project_name: td?.pick_snapshot_project_name, pick_snapshot_seq: td?.pick_snapshot_seq }), label: t('提交意见'),
    hint: <>{tn('打开 {0}，读其中一节并提交意见。负责人采纳的意见记入「利」，可在下一次研讨会上作为质疑提出。', { 0: td?.pick_snapshot ? <SnapshotOpen key="s" snap={{ id: td.pick_snapshot, link: td.pick_snapshot_link ?? '#', title: td.pick_snapshot_project_name, seq: td.pick_snapshot_seq ?? undefined }} label={t('阶段稿')} /> : t('阶段稿') })}</>,
    fields: [{ name: 'body', label: t('意见'), type: 'area' }], run: (v) => rpc('submit_review', { snapshot: td?.pick_snapshot, body: v.body }) });
  const praiseAct = (): Act => ({ title: t('嘉许'), label: t('嘉许'), hint: t('每期至多给出两次，本期尚可给出 {0} 次。记入对方的元、亨、利、贞中的一项。', { 0: 2 - gaveNow }),
    fields: [{ name: 'to', label: t('嘉许谁'), options: people }, { name: 'virtue', label: t('记入'), options: VIRTUE.map(([k, g, w]): [string, string] => [k, `${g} · ${w}`]) }, { name: 'note', label: t('为什么（选填）'), required: false }],
    run: (v) => rpc('give_praise', { to: v.to, virtue: v.virtue, note: v.note || null }) });
  const investAct = (): Act => ({ title: t('投给研究单元'), label: t('投入'), hint: t('名义币和实际币都只能投给研究单元换资源，投入后都成为研究单元的名义币，当季作废，由负责人换 GPU 卡时或 API 额度。先扣快过期的名义币，再扣实际币。投给哪个研究单元不限。'),
    fields: [{ name: 'project', label: t('研究单元'), options: data.projects.filter((x) => x.layer === 'paper' && x.active && !waiting.has(x.id)).sort((a, b) => Number(b.member || b.owner_id === me.id) - Number(a.member || a.owner_id === me.id) || a.code.localeCompare(b.code)).map((x): [string, string] => [x.id, `${x.code} ${x.name}${x.member || x.owner_id === me.id ? t('（本人所在）') : ''}`]) },
      { name: 'amount', label: t('投入数'), type: 'number' }, { name: 'note', label: t('说明（选填）'), required: false }],
    run: (v) => rpc('invest_coins', { project: v.project, amount: v.amount, note: v.note || null }) });

  // 日历：本回合十四天（时刻按北京时间）。回合的开始、半程、阶段稿，加上这一天排了的会（讲座、各研讨会、联席会议，来自排期），一天可以有几项
  const cal = Array.from({ length: 14 }, (_, i) => { const d = addDays(per, i); const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    const own = i === 0 ? t('开始') : i === 7 ? t('半程') : i === 13 ? t('阶段稿') : '';
    const meets = [...new Set((data.marks ?? []).filter((x) => day(x.held_on) === d).sort((a, b) => (a.starts_at ?? '').localeCompare(b.starts_at ?? '')).map((x) => x.starts_at ? `${x.label} ${bjTime(x.starts_at)}` : x.label))];
    const mark = [own, ...meets].filter(Boolean).join(' · ');
    return { d, w, mark, past: d < today(), me: d === today() }; });

  // 任务列表
  type Item = { k: 'main' | 'side' | 'turn' | 'term'; kd: string; title: string; sub: string; right: string; trk?: boolean; done?: boolean; href?: string };
  const items: Item[] = [
    ...(cur ? [{ k: 'main' as const, kd: t('主线'), title: t('{0} · 第 {seq} 步：{title}', { 0: p?.rank_label ?? '', seq: cur.seq, title: cur.title }), sub: cur.detail ?? t('认定：{verify_label}', { verify_label: cur.verify_label }), right: cur.progress ?? t('当前步骤'), trk: true, href: '#/path' }] : []),
    ...myQ.map((q) => { const team = q.team.map((m) => m.name).join(t('、')); const mine = q.team.find((m) => m.name === me.name);
      return { k: 'side' as const, kd: t('副本 · {0}', { 0: AX[q.axis] }), title: q.body, sub: t('{project_name} · {0}队伍 {length} 人：{team}', { project_name: q.project_name, 0: q.raised_by_name ? t('提出人 {raised_by_name} · ', { raised_by_name: q.raised_by_name }) : '', length: q.team.length, team }),
        right: mine && mine.from > per ? t('本期不分配') : t('名义币 16，队伍平分'), href: '#/iterate' }; }),
    ...(dm ? [
      { k: 'turn' as const, kd: t('本期'), title: t('主题研讨会'), sub: dm.seminar_ok ? t('本期已签到') : t('本期还没有签到'), right: dm.seminar_ok ? t('已完成') : t('贞'), done: !!dm.seminar_ok, href: '#/iterate' },
      { k: 'turn' as const, kd: t('本期'), title: t('周日讲座'), sub: dm.lecture_ok ? t('本期已签到') : t('本期还没有签到'), right: dm.lecture_ok ? t('已完成') : t('贞'), done: !!dm.lecture_ok, href: '#/iterate' },
      { k: 'turn' as const, kd: t('本期'), title: t('阶段稿里有本人的改动'), sub: t('所在研究单元本期阶段稿勾选了本人'), right: dm.change_ok ? t('已完成') : t('贞'), done: dm.change_ok, href: '#/iterate' },
      ...(dm.biweekly_ok != null ? [{ k: 'turn' as const, kd: t('本期'), title: t('负责的研究单元登记双周表并展示阶段稿'), sub: t('每个负责的研究单元都要'), right: dm.biweekly_ok ? t('已完成') : t('贞'), done: dm.biweekly_ok, href: '#/unit/mine/biweekly' }] : []),
    ] : []),
    ...data.ch.sort((a, b) => a.seq - b.seq).map((c) => ({ k: 'term' as const, kd: t('学期'), title: c.title, sub: t('已完成 {progress} / {need}{0}', { progress: c.progress, need: c.need, 0: c.detail ? ` · ${c.detail}` : '' }), right: c.reward, done: c.progress >= c.need, href: '#/path' })),
  ];
  const shown = items.filter((x) => tab === 'all' || x.k === tab);
  const count = (k: string) => items.filter((x) => x.k === k).length;

  return (
    <div className="ir">
      <div className="ir-tick" aria-hidden><div>{Array.from({ length: 4 }, () => t('本回合 {0} — {1}　·　还剩 {left} 天　·　待办 {todoCount} 项　·　未回应的队伍质疑 {length} 条　·　一切为写作服务　·　', { 0: md(per), 1: md(addDays(per, 13)), left, todoCount, length: myQ.length })).join('')}</div></div>
      <div className="ir-bento">
        <section className="ir-t ir-hero">
          <div>
            <div className="ir-eyebrow">{t('我的待办 ·')} {me.name}{p ? ` · ${p.rank_label}` : ''}</div>
            <h1>{me.avatar_url && <img className="ir-avatar" src={me.avatar_url} alt="" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}{me.name}</h1>
            {attr?.title && <span className="ir-title">{t('称号')}　{attr.title}</span>}
            <div className="ir-facts">
              <div><span>{t('本人发起、进行中')}</span><b>{initiated} {t('项')}</b></div>
              <div><span>{t('所在研究单元')}</span><b>{myUnits.length} {t('个')}</b></div>
              <div><span>{t('所属课题')}</span><b>{topics.join(t('、')) || '—'}</b></div>
            </div>
          </div>
          <div className="ir-lvl" style={{ ['--lvl-n' as string]: RANKS.filter((_, i) => Math.abs(i - rankAt) <= 1).length }}>{RANKS.map(([k, n], i) => <span key={k} className={[i === rankAt ? 'me' : i < rankAt ? 'past' : '', Math.abs(i - rankAt) > 1 ? 'far' : ''].filter(Boolean).join(' ') || undefined}>{n}</span>)}</div>
        </section>
        <section className="ir-t ir-turn">
          <div className="ir-mono"><span>{t('本回合')}</span><span>{md(per)} — {md(addDays(per, 13))}</span></div>
          <div className="ir-big">{left}<small>{t('天')}</small></div>
          <dl><div><dt>{t('待办')}</dt><dd>{todoCount} {t('项')}</dd></div><div><dt>{t('主线')}</dt><dd>{p?.rank === 'director' ? '—' : `${doneN} / ${tasks.length}`}</dd></div></dl>
        </section>
        <section className="ir-t ir-full" style={{ paddingTop: 14, paddingBottom: 14 }}><div className="ir-mono" style={{ margin: 0 }}><span>{t('签到、自建会议 · 周日讲座、主题研讨会、联席会议、训练课程都在这里')}</span></div><SignIn onDone={reload} /></section>
        {/* 提交阶段稿：不必先找「阶段稿与质疑」页（#204） */}
        <section className="ir-t ir-full" style={{ paddingTop: 14, paddingBottom: 14 }}><div className="ir-mono" style={{ margin: 0 }}><span>{explain('snapshot')}</span><a href={GLOSSARY_LINK}>{t('术语表')}</a></div>
          <div className="ir-acts" style={{ alignItems: 'center' }}><a className="btn sm" href="#/iterate/submit">{actName('submit', 'snapshot')}</a><a className="btn sm ghost" href="#/iterate">{t('{0}与{1} →', { 0: word('snapshot'), 1: wordLower('query') })}</a></div>
          {/* 开着征稿、本人还没提交报告申请的场次（0275）：一步直达 */}
          {data.applyOpen.filter((x) => x.eligible && !x.applied).map((x) => <div key={x.session_id} className="ir-acts" style={{ alignItems: 'center' }}>
            <a className="btn sm" href={x.url}>{word('pitchSubmit')}</a><span>{t('{seminar_name}主题研讨会 · {starts_at} 开会 · {0}截止', { seminar_name: x.seminar_name, starts_at: x.starts_at, 0: word('pitch') })} {x.cfp_until}{t('（北京时间）')}</span></div>)}</section>
        <nav className="ir-nav">{[['ir-today', t('当日')], ['ir-attr', t('属性')], ['ir-todo', t('待办')], ['ir-reg', t('本期登记')], ['ir-tasks', t('任务列表')], ['ir-req', t('本人的支出申请')], ['ir-petty', t('本人的备用金和资源申领')], ['ir-cluster', t('集群账号')], ['ir-share', t('份额')]]
          .map(([id, n]) => <a key={id} href={`#/`} onClick={(e) => { e.preventDefault(); const el = document.getElementById(id); if (!el) return; el.scrollIntoView({ behavior: 'smooth' }); if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); }}>{n}</a>)}</nav>

        <section className="ir-t ir-full" id="ir-today">
          <div className="ir-mono"><span>{tn('当日 · {0} {1} · 本回合第 {2} 日', { 0: md(today()), 1: WEEK[new Date(`${today()}T00:00:00Z`).getUTCDay()], 2: td?.day_no ?? '—' })}</span><span>{t('每日 0 时更新 ·')} <button className="ghost sm" title={t('每天上午九点，正则在飞书上私信一张当日卡片：当日三项、今天的会、48 小时内截止的、待我办理')} onClick={() => rpc('set_daily_card', { on: !(data.dpref?.[0]?.on ?? true) }).then(reload)}>{(data.dpref?.[0]?.on ?? true) ? t('每日卡片：收（点此不收）') : t('每日卡片：不收（点此收）')}</button></span></div>
          <div className="ir-cal">{cal.map((c) => <div key={c.d} className={c.me ? 'me' : c.past ? 'd' : ''}><small>{WEEK[c.w]}</small><b>{c.d.slice(8)}</b>{c.mark && <em>{c.mark}</em>}</div>)}</div>
          <div className="ir-td3">
            <div className={td?.rev_done ? '' : 'now'}><span className="ir-mono">{t('日常 01 · 修订 · 每日固定')}</span><h4>{t('当日首次修订稿件')}</h4>
              <p>{t('当日首次修订记入「贞」。')}{td && td.rev_yesterday > 0 ? t('昨日已修订。') : t('昨日没有修订。')}</p>
              {td?.rev_done ? <b>{t('已完成')}{td.rev_streak > 0 ? t(' · 连续修订 {0} 日', { 0: td.rev_streak + 1 }) : ''}</b> : <button className="sm" onClick={() => setAct(revAct())}>{t('登记修订')}</button>}</div>
            <div className={td?.pick_query && !td.push_done ? 'now' : ''}><span className="ir-mono">{t('日常 02 · 推进 · 当日抽取')}</span>
              <h4>{td?.pick_query_body ?? t('队里没有未回应的质疑')}</h4>
              <p>{td?.pick_query ? t('自本人所在队伍的质疑中抽取：{pick_query_project_name} · {0}。当日有所推进并修订稿件。', { pick_query_project_name: td.pick_query_project_name, 0: AX[td.pick_query_axis ?? ''] ?? '' }) : <>{tn('到「{0}」申请入队。', { 0: <a href="#/iterate">{t('迭代')}</a> })}</>}</p>
              <b>{td?.push_done ? t('已完成') : t('次日更换')}</b></div>
            <div className={td?.pick_snapshot && !td.review_done ? 'now' : ''}><span className="ir-mono">{t('日常 03 · 审阅 · 当日抽取')}</span>
              <h4>{td?.pick_snapshot ? t('审阅「{pick_snapshot_project_name}」第 {pick_snapshot_seq} 次阶段稿并提交意见', { pick_snapshot_project_name: td.pick_snapshot_project_name, pick_snapshot_seq: td.pick_snapshot_seq }) : t('近两期没有其他研究单元的阶段稿')}</h4>
              <p>{t('自其他研究单元最近的阶段稿中抽取。意见被负责人采纳的，记入「利」。')}</p>
              {td?.review_done ? <b>{t('已完成')}</b> : td?.pick_snapshot ? <button className="sm ghost" onClick={() => setAct(reviewAct())}>{t('提交意见')}</button> : <b>{t('次日更换')}</b>}</div>
          </div>
        </section>

        <section className="ir-glyphs" id="ir-attr" aria-label={t('属性')}>{attr && ([
          [t('01 / 文章'), t('理'), attr.a_li, t('选题意义')], [t('02 / 文章'), t('据'), attr.a_ju, t('前人工作与不足')], [t('03 / 文章'), t('体'), attr.a_ti, t('方法')], [t('04 / 文章'), t('用'), attr.a_yong, t('发现')],
          [t('05 / 德行'), t('元'), attr.d_yuan, t('指导他人')], [t('06 / 德行'), t('亨'), attr.d_heng, t('展示与组织')], [t('07 / 德行'), t('利'), attr.d_li, t('质疑与协助')], [t('08 / 德行'), t('贞'), attr.d_zhen, streak > 0 ? t('连续完成 {streak} 期', { streak }) : t('各期任务完成情况')],
        ] as [string, string, string | number, string][]).map(([no, g, v, cap]) => { const max = Math.max(1, ...[attr.a_li, attr.a_ju, attr.a_ti, attr.a_yong, attr.d_yuan, attr.d_heng, attr.d_li, attr.d_zhen].map(num));
          return <div key={g} className={`ir-g${num(v) === 0 ? ' zero' : ''}`}><i className="fill" style={{ height: `${Math.round((num(v) / max) * 100)}%` }} /><span className="no">{no}</span><span className="val">{n1(v)}</span><b>{g}</b><span className="cap">{cap}</span></div>; })}</section>

        <section className="ir-t ir-half" id="ir-todo"><div className="ir-mono"><span>{t('待办 · 只列与本人有关的事项')}</span><span>{t('时间均为北京时间')} · {todoCount} {t('项')}</span></div>{todo}</section>
        <section className="ir-t ir-half" id="ir-reg"><div className="ir-mono"><span>{t('本期登记 · 双周表每两周登记一次')}</span><a href="#/unit/mine/biweekly">{t('双周表 →')}</a></div>{register}</section>

        <section className="ir-t ir-tlist" id="ir-tasks">
          <div className="ir-mono"><span>{t('任务列表')}</span><span>{tn('共 {length} 项', { length: items.length })}</span></div>
          <div className="ir-tabs" role="tablist">{[['all', t('全部'), items.length], ['main', t('主线'), count('main')], ['side', t('副本'), count('side')], ['turn', t('本期'), count('turn')], ['term', t('学期'), count('term')]].map(([k, n, c]) =>
            <button key={k as string} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k as string)}>{n} {c}</button>)}</div>
          {shown.length === 0 ? <p className="ir-hint">{t('没有这一类任务。')}</p> : <ol>{shown.map((x, i) => (
            <li key={i} className={`${x.trk ? 'trk' : ''}${x.done ? ' done' : ''}`}>
              <span className={`ir-kd${x.k === 'side' ? ' q' : ''}`}>{x.kd}</span>
              <div><h4>{x.href ? <a href={x.href}>{x.title}</a> : x.title}</h4><p>{x.sub}</p></div>
              <em>{x.right}</em>
            </li>))}</ol>}
          <p className="ir-hint">{t('副本就是本人所在队伍里还没有回应的质疑：下一期无人再提即为已回应，发 16 名义币，队伍平分。')}</p>
        </section>
        <section className="ir-t ir-chainv">
          <div className="ir-mono"><span>{t('主线 ·')} {p?.rank_label ?? '—'}</span><span>{p?.rank === 'director' ? '' : (cur ? t('第 {seq} 步 / 共 {length} 步', { seq: cur.seq, length: tasks.length }) : t('已完成 {length} 步', { length: tasks.length }))}</span></div>
          {p?.rank === 'director' ? <p className="ir-hint">{t('Director 是这条路的终点。')}</p> : <ol>
            {tasks.map((tv) => <li key={tv.code} className={tv.status === 'done' ? 'd' : tv === cur ? 'c' : ''}><b>{String(tv.seq).padStart(2, '0')}</b><div>{tv.title}<small>{tv.status === 'waiting' ? t('待中台开通') : tv.progress ?? tv.verify_label}</small></div></li>)}
            <li className={cur ? '' : 'c'}><b>{t('考核')}</b><div>{p ? ({ intern: t('RA 考核：小任务'), assistant: t('Researcher 考核：课题提案'), researcher: t('Rising Star 考核'), rising_star: t('PI 认定'), pi: t('Director 认定') } as Record<string, string>)[p.rank] ?? '' : ''}<small>{tn('全部完成后在「{0}」申请', { 0: <a href="#/path">{t('成长主线')}</a> })}</small></div></li>
          </ol>}
          <div className="ir-streak"><div><span className="ir-mono">{t('连续全勤')}</span><b>{streak} {t('期')}</b></div>
            <div className="pips">{Array.from({ length: 6 }, (_, i) => <i key={i} className={i < Math.min(streak, 6) ? 'on' : i === Math.min(streak, 6) ? 'cur' : ''} />)}</div>
            <div><span className="ir-mono">{t('当前加计')}</span><b>{tn('贞 +{0}%', { 0: streak * 10 })}</b></div></div>
          <p className="ir-hint">{t('中断即清零，已有的属性不受影响。')}</p>
        </section>

        <section className="ir-t ir-half" id="ir-req"><div className="ir-mono"><span>{t('本人的支出申请')}</span><a href="#/requests">{t('全部申请 →')}</a></div>{requests}</section>
        <section className="ir-t ir-half" id="ir-petty"><div className="ir-mono"><span>{t('本人的备用金和资源申领')}</span><a href="#/resource">{t('资源申领 →')}</a></div>{petty}</section>
        <section className="ir-t ir-full" id="ir-cluster"><div className="ir-mono"><span>{t('集群账号 · GPU 集群的登录用户名')}</span><span>{t('全中心只登记一次')}</span></div>{cluster}</section>

        <section className="ir-t ir-third" id="ir-share">
          <div className="ir-mono"><span>{t('我在各研究单元的份额')}</span><span>{rate != null ? t('铸造率 {rate}', { rate }) : t('铸造率未挂牌')}</span></div>
          {shares.length === 0 ? <p className="ir-hint">{t('尚未在任何研究单元的池子里有份额。把币投给研究单元后按投入数计入。')}</p> : <table className="ir-share"><tbody>
            {shares.map((s) => { const pool = data.pools.find((x) => x.project_id === s.project_id); const u = data.projects.find((x) => x.id === s.project_id);
              return <tr key={s.project_id}><td><a href={unitHref(s.project_id)}>{u?.name ?? t('研究单元')}</a><small><span className={`ir-lock${(pool?.level ?? 0) >= 1 ? ' ok' : ''}`}>{(pool?.level ?? 0) >= 1 ? t('已解锁') : t('锁定中')}</span></small></td>
                <td>{n1(s.coins)}</td><td>{Math.round(num(s.share) * 100)}%</td></tr>; })}</tbody></table>}
          <div className="ir-conv"><div><small>{t('累计投入')}</small><b>{n1(inPool)}</b><em>{t('份额')}</em></div><i>→</i>
            <div><small>{t('解锁后期望铸造')}</small><b>{rate != null ? n1(inPool * rate) : '—'}</b><em>{t('实际币')}</em></div><i>→</i>
            <div><small>{t('投入研究单元可换')}</small><b>{rate != null && price ? n1(inPool * rate / price) : '—'}</b><em>{t('卡时')}</em></div></div>
          <p className="ir-hint">{t('池子份额按投给研究单元的币记，花掉不减。研究单元取得第一个外部成果时池子解锁，按挂牌铸造率铸造实际币到个人，实际币不过期，以后可开放兑换绩效；二、三、四级成果按系数追加。')}</p>
        </section>
        <section className="ir-t ir-third">
          <div className="ir-mono"><span>{t('名义币 · 实际币')}</span><span>{coin?.salary != null ? t('每期发放 {0} 名义币', { 0: n1(coin.salary) }) : t('本身份的发放额度未定')}</span></div>
          <div className="ir-num">{n1(coin?.nominal)}<i> {t('名义币')}</i></div>
          <div className="ir-num" style={{ fontSize: 30, marginTop: 2 }}>{n1(coin?.real)}<i> {t('实际币（不过期）')}</i></div>
          {num(coin?.real_frozen) > 0 && <p className="ir-hint">{t('另有 {0} 实际币已冻结：离开中心期间不能投入或兑换，重新在岗后恢复。', { 0: n1(coin?.real_frozen) })}</p>}
          <div className="ir-kv"><span>{t('季末作废')}<b>{n1(coin?.nominal)}</b></span><span>{t('最近到期日')}<b>{coin?.next_expiry ? day(coin.next_expiry) : '—'}</b></span><span>{t('卡时标价')}<b>{price ? t('{0} / 卡时', { 0: n1(price) }) : t('未定')}</b></span></div>
          {num(coin?.balance) > 0 ? <div className="ir-acts"><button className="sm" onClick={() => setAct(investAct())}>{t('投给研究单元')}</button></div> : null}
          {data.ledger.length > 0 && <ul className="ir-sc">{[...data.ledger].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5).map((l) =>
            <li key={l.id}><span>{KIND[l.kind]}{l.kind === 'task' && l.note ? ` · ${l.note}` : l.project_name ? ` · ${l.project_name}` : ''}</span><em>{num(l.amount) > 0 ? '+' : ''}{n1(l.amount)}</em></li>)}</ul>}
          {/* 做任务换币（0176）：本季度已得和上限，展开看每类行为发多少 */}
          {(() => { const q = centerQ();
            const mine = (data.tawards ?? []).filter((a) => a.user_id === me.id && a.q_start.slice(0, 10) === q);
            const got = mine.reduce((tv, a) => tv + num(a.amount), 0), cap = num(data.trules?.[0]?.quarter_total_cap ?? 3000);
            const rules = [...(data.trules ?? [])].sort((a, b) => a.sort - b.sort);
            return rules.length > 0 && <details className="ir-hint" style={{ marginTop: 8 }}><summary>{tn('做任务换币：本季度已得 {0} / 上限', { 0: <b>{n1(got)}</b> })} {n1(cap)}</summary>
              <ul className="ir-sc">{rules.filter((r) => !r.streak).map((r) => <li key={r.code}><span>{r.label}{r.quarter_cap ? t('（每季度最多 {quarter_cap} 次）', { quarter_cap: r.quarter_cap }) : ''}</span><em>+{n1(r.amount)}</em></li>)}
                {rules.filter((r) => r.streak).map((r) => <li key={r.code}><span>{r.label}{t('：')}{Object.entries(r.streak ?? {}).map(([k, v]) => `${k}${r.unit === 'workday' ? t(' 天') : t(' 期')} +${v}`).join(t('，'))}</span><em /></li>)}</ul>
              {mine.filter((a) => a.capped).slice(-3).map((a) => <p key={a.id} className="ir-hint">{a.capped}</p>)}</details>; })()}
          <p className="ir-hint">{tn('代币不是经费。在正则上做事（组织研讨会、提质疑、签到、写点评、登记双周表和日常、回应质疑等）就发名义币，连续做还有奖励；名义币当季有效，季末（1、4、7、10 月最后一天）作废。实际币由研究单元的成果按池子份额铸造，不过期，以后可开放兑换绩效。换资源要投给研究单元，投入后都成为研究单元的名义币，由负责人换 GPU 卡时（买后 {0}内有效）或 API 额度；投出时先扣快过期的名义币。', { 0: hoursValid(data.tp) })}</p>
        </section>
        <section className="ir-t ir-third">
          <div className="ir-mono"><span>{t('嘉许 · 每期限两次')}</span><span>{tn('本期尚可给出 {0} 次', { 0: Math.max(0, 2 - gaveNow) })}</span></div>
          <div className="ir-pz">{VIRTUE.map(([k, g, w]) => <div key={k}><b>{g}</b><span>{gotPraise(k)}</span><small>{w}</small></div>)}</div>
          {gaveNow < 2 && <div className="ir-acts"><button className="sm ghost" onClick={() => setAct(praiseAct())}>{t('嘉许一位同伴')}</button></div>}
          {gaveNow > 0 && <ul className="ir-sc">{data.praise.filter((x) => x.from_user === me.id && x.period_start === per).map((x) =>
            <li key={x.id}><span>{t('本期给 {to_name}', { to_name: x.to_name })}</span>
              <em><button className="sm ghost" onClick={() => setAct({ title: t('撤回嘉许'), label: t('撤回'), fields: [],
                hint: t('撤回本期给 {to_name} 的这次嘉许（{0}），对方的这一项随之减去，本期可以再给一次。', { to_name: x.to_name, 0: VIRTUE.find(([k]) => k === x.virtue)?.[1] ?? '' }),
                run: () => rpc('withdraw_praise', { id: x.id }) })}>{t('撤回')}</button></em></li>)}</ul>}
          {data.praise.filter((x) => x.to_user === me.id).length > 0 && <ul className="ir-sc">{data.praise.filter((x) => x.to_user === me.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4).map((x) =>
            <li key={x.id}><span>{x.from_name}{x.note ? t('：{note}', { note: x.note }) : ''}</span><em>{VIRTUE.find(([k]) => k === x.virtue)?.[1]}</em></li>)}</ul>}
        </section>

        <section className="ir-t ir-past">
          <div className="ir-mono"><span>{t('各期记录')}</span><span>{t('实心为已签到或已完成')}</span></div>
          <div className="ir-scroll"><table className="ir-rec"><thead><tr><th />{[...data.rec].sort((a, b) => a.period_start.localeCompare(b.period_start)).map((r) => <th key={r.period_start}>{md(r.period_start)}</th>)}</tr></thead>
            <tbody>{([[t('周日讲座'), 'lecture'], [t('主题研讨会'), 'seminar'], [t('双周表已登记'), 'biweekly'], [t('阶段稿收录'), 'snapshot']] as [string, keyof PeriodRec][]).map(([n, k]) => (
              <tr key={k}><td>{n}</td>{[...data.rec].sort((a, b) => a.period_start.localeCompare(b.period_start)).map((r) => { const v = r[k] as number | null; return <td key={r.period_start}><i className={v === 2 ? 'c2' : v === 1 ? 'c1' : v == null ? 'na' : ''} title={v == null ? t('不适用或未登记') : v === 2 ? t('完成') : v === 1 ? t('以前的记录') : t('未完成')} /></td>; })}</tr>))}</tbody></table></div>
        </section>
        <section className="ir-t ir-third">
          <div className="ir-mono"><span>{t('称号')}</span><span>{t('按记录取得，不收回')}</span></div>
          <ul className="ir-ch">{[...data.titles].sort((a, b) => a.seq - b.seq).map((tv) => <li key={tv.code} className={tv.earned ? 'd' : ''}><i /><div>{tv.name}<small>{tv.rule}</small></div></li>)}</ul>
        </section>
      </div>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </div>
  );
}
