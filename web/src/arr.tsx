import { useState } from 'react';
import { rpc, useViews, type Me, type Project } from './api';
import { ActionDialog, Badge, Empty, Loading, can, day, type Field } from './ui';
import { t } from './i18n';
import { unitHref } from './unitBasics';

// ARR 担保：资格和每轮名额记在人上；研究单元只申请投稿，通过以后由中心负责人分配担保人（0770，见 native/outcome/ArrPane）。
// 这里是设置里的资格、轮次和名额要盯的作者，和研究单元旧页上的往轮担保。
export interface ArrCycle { name: string; opened_at: string; current: boolean; month: string | null; deadline: string | null; tz: 'AoE' | 'Asia/Shanghai' | null; closes_on: string | null; closed: boolean; form_due: string | null; before: string | null; watch: string | null; can_pool: boolean; can_outside: boolean;
  title: string; venue: string; live: boolean; over: boolean; abstract_at: string | null; ask_eligible: boolean; rules: PoolRules }
// 一个投稿池的规则（0789）：也是开池子、改池子时交上去的样子。abstract、deadline 按 tz 写
export type ReviewerMode = 'registry' | 'author' | 'none';
export interface PoolRules { venue: string; title: string; tz: 'AoE' | 'Asia/Shanghai'; abstract: string | null; deadline: string | null; closes_on: string | null; dates: { label: string; when: string }[]; tracks: string[]; links: { label: string; url: string }[]; note: string | null;
  resub: 'arr' | 'none'; reviewer: ReviewerMode; reviewer_cap: number; number: boolean; check: boolean; author_cap: number | null; first_cap: number | null; serve_from: number | null; inelig_cap: number | null; none_cap: number | null; items: PoolItem[] }
export interface PoolItem { code: string; label: string; explain: string; resub_only: boolean; source: string | null }
export interface ArrSponsor { user_id: string; user_name: string; user_active: boolean; qualified: boolean; quota: number; used: number | null; remaining: number | null; offline_used: number; note: string | null; updated_at: string; tracks: string | null }
export interface ArrClaim { id: string; cycle: string; current: boolean; project_id: string | null; reg_id: string | null; unit_code: string | null; unit_name: string; sponsor_id: string | null; sponsor_name: string;
  status: 'pending' | 'agreed' | 'declined' | 'withdrawn' | 'expired'; asked_by_name: string | null; asked_at: string; decided_at: string | null; note: string | null; can_withdraw: boolean; can_decline: boolean; title: string | null; track: string | null; form_due: string | null; number: number | null;
  submission_id: string | null; submission_title: string | null; can_link: boolean; pool_title: string; reviewer_mode: ReviewerMode }
export interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
const bjTime = (v: string) => new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export const ARR_ST: Record<ArrClaim['status'], [string, string]> = { pending: ['warn', t('待担保人答复')], agreed: ['ok', t('担保中')], declined: ['bad', t('不能担保')], withdrawn: ['', t('已撤回')], expired: ['', t('已结束')] };

// 撤回（中心负责人）、挂投稿：研究单元页（原生）和旧页共用；分配在投稿池
export function arrActs(subs: { id: string; title: string; venue: string }[]) {
  // 担保挂到具体投稿：登记 ARR 投稿时自动挂上；没认出来的由负责人在这里挂
  const linkAct = (c: ArrClaim): Act => ({ title: t('担保用于哪篇投稿：{unit_name}', { unit_name: c.unit_name }), label: t('保存'),
    hint: t('本研究单元登记 ARR 投稿时会自动挂上；没有认出来的，在这里选。挂上后告诉担保人。'),
    fields: [{ name: 'sub', label: t('投稿'), required: false, value: c.submission_id ?? '', options: [['', t('（暂不挂）')], ...subs.map((x): [string, string] => [x.id, `${x.title}（${x.venue}）`])] }],
    run: (v) => rpc('link_arr_submission', { claim: c.id, submission: v.sub || null }) });
  const withdrawAct = (c: ArrClaim): Act => ({ title: t('撤回担保：{unit_name}', { unit_name: c.unit_name }), label: t('撤回'), danger: true,
    hint: t('撤回后 {sponsor_name} 的名额退回。稿件已经投出的，担保在 ARR 那边已经用掉，不得撤回。', { sponsor_name: c.sponsor_name }), fields: [], run: () => rpc('withdraw_arr', { id: c.id }) });
  return { withdrawAct, linkAct };
}

// ---------- 研究单元页：本轮的担保 ----------
export function UnitArr({ unit }: { unit: Project }) {
  const { data, error, reload } = useViews<{ cycles: ArrCycle[]; claims: ArrClaim[]; subs: { id: string; title: string; venue: string; relation: string }[] }>({
    cycles: ['arr_cycle'], claims: ['arr_claim'], subs: ['submission', { project_id: unit.id }],
  }, unit.id);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const subs = data.subs.filter((x) => x.relation === 'self');
  const cur = data.cycles.find((c) => c.current);
  const mine = data.claims.filter((c) => c.project_id === unit.id).sort((a, b) => b.asked_at.localeCompare(a.asked_at));
  if (!cur && mine.length === 0) return null;
  const { withdrawAct, linkAct } = arrActs(subs);
  return (
    <section className="card" id="sec-arr">
      <h3>{t('ARR 担保')} <span className="h3sub">{cur ? t('本轮：{name}', { name: cur.title }) : t('尚未开启轮次')}</span></h3>
      <p className="hint">{t('投 ARR 先申请，由中心决定投不投；通过后中心分配担保人。')}</p>
      {mine.length === 0 ? <Empty>{t('没有以前各轮的担保。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('轮次')}</th><th>{t('担保人')}</th><th>{t('状态')}</th><th>{t('申请')}</th><th>{t('答复')}</th><th /></tr></thead>
          <tbody>{mine.map((c) => (
            <tr key={c.id}><td>{c.pool_title}{!c.current && <span className="sub2">{t('往轮')}</span>}</td><td>{c.sponsor_name}</td>
              <td><Badge tone={ARR_ST[c.status][0]}>{ARR_ST[c.status][1]}</Badge>{c.note && <span className="sub2">{c.note}</span>}{c.submission_title && <span className="sub2">{t('投稿：{title}', { title: c.submission_title })}</span>}</td>
              <td>{c.asked_by_name ?? '—'}<span className="sub2">{day(c.asked_at)}</span></td><td>{c.decided_at ? day(c.decided_at) : '—'}</td>
              <td className="r"><div className="acts">
                {c.can_link && subs.length > 0 && <button className="ghost sm" onClick={() => setAct(linkAct(c))}>{c.submission_id ? t('改挂投稿') : t('挂投稿')}</button>}
                {c.can_withdraw && <button className="ghost sm danger" onClick={() => setAct(withdrawAct(c))}>{t('撤回')}</button>}
              </div></td></tr>
          ))}</tbody>
        </table></div>
      )}
      <div className="actions" style={{ justifyContent: 'flex-start' }}><a className="btn ghost sm" href="#/outcome/arr">{t('投稿申请')}</a></div>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}

// ---------- 人员档案页：担保资格、每轮名额、轮次 ----------
export function ArrAdmin({ me, users }: { me: Me; users: { id: string; name: string; active: boolean }[] }) {
  const { data, error, reload } = useViews<{ cycles: ArrCycle[]; sponsors: ArrSponsor[]; claims: ArrClaim[]; caps: { id: string; person_id: string | null; name: string; cap: number; approved: number; pending: number; aliases: string[] | null; active: boolean }[]; people: { id: string; name: string }[] }>({
    cycles: ['arr_cycle'], sponsors: ['arr_sponsor'], claims: ['arr_claim'], caps: ['arr_cap'], people: ['person_pick'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const edit = can(me, 'people.manage'), director = me.role === 'director';
  if (!data) return <Loading error={error} />;
  if (!edit && data.sponsors.length === 0) return null;
  const cur = data.cycles.find((c) => c.current);
  const rows = [...data.sponsors].sort((a, b) => Number(b.qualified) - Number(a.qualified) || a.user_name.localeCompare(b.user_name, 'zh'));
  const has = new Set(rows.map((s) => s.user_id));
  const saveAct = (s?: ArrSponsor): Act => ({ title: s ? t('修改担保资格：{user_name}', { user_name: s.user_name }) : t('登记担保人'), label: t('保存'),
    hint: t('ARR 规定一人一轮最多担保 2 篇。2027 年 1 月起，靠主要 NLP 会议以外的论文取得资格的，只能担保对应方向的投稿，请写明方向。') + t('每轮名额是此人一轮最多担保的篇数。本轮线下已占是本轮已经用掉、但稿件不在中台的名额，计入已占，开启新一轮后不再计入。修改名额不影响已分配的担保；取消资格后不能再分配，已分配的担保仍然有效。'),
    fields: [...(s ? [] : [{ name: 'user', label: t('人员'), options: users.filter((u) => u.active && !has.has(u.id)).map((u) => [u.id, u.name] as [string, string]) } as Field]),
      { name: 'qualified', label: t('担保资格'), options: [['true', t('合格')], ['false', t('不合格')]], value: s ? String(s.qualified) : 'true' },
      { name: 'quota', label: t('每轮名额'), type: 'number', value: s ? String(s.quota) : '1' },
      ...(cur ? [{ name: 'offline', label: t('本轮线下已占（{name}）', { name: cur.title }), type: 'number', value: s ? String(s.offline_used) : '0' } as Field] : []),
      { name: 'tracks', label: t('只能担保的方向（选填，没有限定的空着）'), required: false, value: s?.tracks ?? '' },
      { name: 'note', label: t('备注（选填，仅人事岗可见）'), required: false, value: s?.note ?? '' }],
    run: (v) => rpc('save_arr_sponsor', { user: s?.user_id ?? v.user, qualified: v.qualified === 'true', quota: v.quota, note: v.note || null, offline: v.offline || 0, tracks: v.tracks || null }) });
  // 截稿时间照 ARR 网页上的填，时区是 AoE；申请截止日要留出决定和分配担保人的时间
  const bj = cur?.deadline ? new Date(new Date(cur.deadline).getTime() + (cur.tz === 'AoE' ? -12 : 8) * 3600e3).toISOString() : '';
  const when = (c?: ArrCycle): Field[] => [{ name: 'on', label: t('截稿日'), type: 'date', value: c ? bj.slice(0, 10) : '' }, { name: 'time', label: t('截稿时刻'), type: 'time', value: c && bj ? bj.slice(11, 16) : '23:59' },
    { name: 'tz', label: t('按哪个时区'), options: [['AoE', t('AoE（ARR 网页上写的）')], ['Asia/Shanghai', t('北京时间')]], value: c?.tz ?? 'AoE' }, { name: 'closes', label: t('申请截止日（北京时间，含当天）'), type: 'date', value: c?.closes_on?.slice(0, 10) ?? '' }];
  const cycleAct: Act = { title: t('开启新一轮'), label: t('开启'),
    hint: t('{0}开启后各人的余量重新起算，往轮的申请和担保记录保留；上一轮还没决定的申请随之结束。', { 0: cur ? t('当前为「{name}」。', { name: cur.title }) : '' }),
    fields: [{ name: 'name', label: t('轮次名称，如 2027 年 1 月'), value: '' }, ...when()], run: (v) => rpc('open_arr_cycle', { name: v.name, deadline_on: v.on, closes_on: v.closes, deadline_time: v.time, tz: v.tz }) };
  const whenAct: Act = { title: t('修改本轮时间：{name}', { name: cur?.title ?? '' }), label: t('保存'), fields: when(cur), run: (v) => rpc('set_arr_cycle', { deadline_on: v.on, closes_on: v.closes, deadline_time: v.time, tz: v.tz }) };
  const trackAct = (c?: (typeof data.caps)[number]): Act => ({ title: c ? t('修改：{name}', { name: c.name }) : t('加一位要盯名额的作者'), label: t('保存'),
    hint: t('ARR 规定一个人一轮最多署名 20 篇，也可以定得更低。通过的篇数到上限后不能再通过，中心以外的投稿也算在内。从人员里选的，本人看得到全部申请。'),
    fields: [...(c ? [] : [{ name: 'person', label: t('人员'), options: data.people.map((x): [string, string] => [x.id, x.name]), required: false } as Field, { name: 'name', label: t('或者写系统外的老师'), required: false } as Field]), { name: 'cap', label: t('一轮最多几篇'), type: 'number', value: String(c?.cap ?? 20) },
      { name: 'aliases', label: t('英文名等别的写法，用分号隔开（手填了也算这位作者）'), required: false, value: (c?.aliases ?? []).join('；') }, ...(c ? [{ name: 'active', label: t('是否在用'), options: [['true', t('在用')], ['false', t('停用')]], value: String(c.active) } as Field] : [])],
    run: (v) => rpc('save_arr_tracked', { person: c ? null : v.person || null, cap: v.cap, aliases: v.aliases || null, active: v.active !== 'false', name: c || v.person ? null : v.name || null, id: c?.id ?? null }) });
  const pool = !!cur?.can_pool || director, live = data.claims.filter((c) => c.current && (c.status === 'pending' || c.status === 'agreed'));
  return (
    <section className="card" id="sec-arr">
      <h3>{t('ARR 担保名额')} <span className="h3sub">{cur ? pool ? t('本轮：{name} · 已占用 {length} 个', { name: cur.title, length: live.length }) : t('本轮：{name}', { name: cur.title }) : t('尚未开启轮次')}</span></h3>
      <p className="hint">{t('具备 ARR 审稿资格的人可以为投稿担保，每人每轮名额有限。此处登记资格、每轮名额和本轮线下已占，开启轮次；投稿申请通过以后，由中心负责人分配担保人，分配即占用名额。分配给了谁、还余几个，仅中心负责人、名额要盯的作者和担保人本人可见；备注仅人事岗可见。')}</p>
      {cur && <p>{cur.deadline ? t('截稿：北京时间 {0}，申请到 {1} 为止。', { 0: bjTime(cur.deadline), 1: day(cur.closes_on) }) : t('本轮还没有填截稿时间，填好以后才能申请。')} {pool && <a href="#/outcome/arr">{t('看投稿池')}</a>}</p>}
      {director && <><h4>{t('要盯名额的作者')}</h4>
        {data.caps.length === 0 ? <Empty>{t('还没有设置。设置以后，这位作者一轮的篇数按上限控制。')}</Empty> : <div className="scroll"><table>
          <thead><tr><th>{t('作者')}</th><th className="r">{t('一轮上限')}</th><th className="r">{t('本轮已通过')}</th><th className="r">{t('待决定')}</th><th /></tr></thead>
          <tbody>{data.caps.map((c) => <tr key={c.id}><td>{c.name}{!c.active && <span className="sub2">{t('停用')}</span>}{!!c.aliases?.length && <span className="sub2">{c.aliases.join('；')}</span>}</td><td className="r">{c.cap}</td><td className="r">{c.approved}</td><td className="r">{c.pending}</td><td className="r"><button className="ghost sm" onClick={() => setAct(trackAct(c))}>{t('修改')}</button></td></tr>)}</tbody></table></div>}
        <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="ghost sm" onClick={() => setAct(trackAct())}>{t('加一位作者')}</button></div></>}
      <h4>{t('担保人')}</h4>
      {rows.length === 0 ? <Empty>{t('尚未登记担保人。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('担保人')}</th><th>{t('资格')}</th><th className="r">{t('每轮名额')}</th>{pool ? <><th className="r">{t('本轮已占')}</th><th className="r">{t('本轮余量')}</th><th>{t('本轮担保的投稿')}</th></> : <th className="r">{t('线下已占')}</th>}<th /></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.user_id}><td>{s.user_name}{!s.user_active && <span className="sub2">{t('账号已停用')}</span>}{s.tracks && <span className="sub2">{t('限 {0}', { 0: s.tracks })}</span>}{s.note && <span className="sub2">{s.note}</span>}</td>
              <td>{s.qualified ? <Badge tone="ok">{t('合格')}</Badge> : <Badge>{t('不合格')}</Badge>}</td>
              <td className="r">{s.quota}</td>{pool ? <><td className="r">{s.used}{s.offline_used > 0 && <span className="sub2">{t('含线下')} {s.offline_used}</span>}</td><td className="r">{s.remaining}</td>
              <td>{live.filter((c) => c.sponsor_id === s.user_id).map((c) => <span key={c.id}><a href={c.reg_id ? `#/outcome/arr/${c.reg_id}` : unitHref(c.project_id!)}>{c.title ?? c.unit_name}</a> </span>)}</td></> : <td className="r">{s.offline_used}</td>}
              <td className="r">{edit && <button className="ghost sm" onClick={() => setAct(saveAct(s))}>{t('修改')}</button>}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(saveAct())}>{t('登记担保人')}</button><button className="ghost sm" onClick={() => setAct(cycleAct)}>{t('开启新一轮')}</button>{cur && <button className="ghost sm" onClick={() => setAct(whenAct)}>{cur.deadline ? t('修改本轮时间') : t('填本轮时间')}</button>}</div>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}
