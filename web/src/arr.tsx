import { useState } from 'react';
import { rpc, useViews, type Me, type Project } from './api';
import { ActionDialog, Badge, Empty, Loading, can, day, type Field } from './ui';
import { t } from './i18n';
import { unitHref } from './unitBasics';

// ARR 担保名额：担保资格和每轮名额记在人上，研究单元投 ARR 时由负责人请一位有余量的担保人。
// 不另设页面：研究单元页上办申请和答复，人员档案页上登记资格、开启轮次。
export interface ArrCycle { name: string; opened_at: string; current: boolean }
export interface ArrSponsor { user_id: string; user_name: string; user_active: boolean; qualified: boolean; quota: number; used: number; remaining: number; offline_used: number; note: string | null; updated_at: string }
export interface ArrClaim { id: string; cycle: string; current: boolean; project_id: string; unit_code: string; unit_name: string; sponsor_id: string; sponsor_name: string;
  status: 'pending' | 'agreed' | 'declined' | 'withdrawn' | 'expired'; asked_by_name: string | null; asked_at: string; decided_at: string | null; note: string | null; can_answer: boolean; can_withdraw: boolean;
  submission_id: string | null; submission_title: string | null; can_link: boolean }
export interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
export const ARR_ST: Record<ArrClaim['status'], [string, string]> = { pending: ['warn', t('待担保人答复')], agreed: ['ok', t('已同意担保')], declined: ['bad', t('不同意')], withdrawn: ['', t('已撤回')], expired: ['', t('已结束')] };

// 申请、答复、撤回、挂投稿：研究单元页（原生）和旧页共用
export function arrActs(me: Me, unit: Project, cur: ArrCycle | undefined, open: ArrSponsor[], subs: { id: string; title: string; venue: string }[]) {
  // 担保挂到具体投稿：登记 ARR 投稿时自动挂上；没认出来的由负责人在这里挂
  const linkAct = (c: ArrClaim): Act => ({ title: t('担保用于哪篇投稿：{unit_name}', { unit_name: c.unit_name }), label: t('保存'),
    hint: t('本研究单元登记 ARR 投稿时会自动挂上；没有认出来的，在这里选。挂上后告诉担保人。'),
    fields: [{ name: 'sub', label: t('投稿'), required: false, value: c.submission_id ?? '', options: [['', t('（暂不挂）')], ...subs.map((x): [string, string] => [x.id, `${x.title}（${x.venue}）`])] }],
    run: (v) => rpc('link_arr_submission', { claim: c.id, submission: v.sub || null }) });
  const askAct: Act = { title: t('申请 ARR 担保：{name}', { name: unit.name }), label: t('提交申请'),
    hint: t('本轮为「{0}」。一个研究单元一轮只请一位担保人。提交申请即占用对方一个名额，对方不同意或撤回的，名额退回；开启新一轮时仍未答复的，申请结束。请本人担保的直接生效。', { 0: cur?.name ?? '' }),
    fields: [{ name: 'sponsor', label: t('担保人'), options: open.map((s) => [s.user_id, t('{user_name}{0} · 余 {remaining} 个', { user_name: s.user_name, 0: s.user_id === me.id ? t('（本人）') : '', remaining: s.remaining })]) }],
    run: (v) => rpc('ask_arr', { project: unit.id, sponsor: v.sponsor }) };
  const answerAct = (c: ArrClaim, ok: boolean): Act => ({ title: t('{0}担保：{unit_name}', { 0: ok ? t('同意') : t('不同意'), unit_name: c.unit_name }), label: ok ? t('同意') : t('不同意'), danger: !ok,
    hint: ok ? t('本申请已占用本人在「{cycle}」一轮的一个担保名额，同意后担保生效。稿件投出后不得撤回。', { cycle: c.cycle }) : t('不同意的请写明原因，名额退回本人。'),
    fields: [{ name: 'note', label: ok ? t('说明（选填）') : t('原因'), type: 'area', required: !ok }],
    run: (v) => rpc('answer_arr', { id: c.id, ok, note: v.note || null }) });
  const withdrawAct = (c: ArrClaim): Act => ({ title: t('撤回{0}：{unit_name}', { 0: c.status === 'agreed' ? t('担保') : t('担保申请'), unit_name: c.unit_name }), label: t('撤回'), danger: true,
    hint: c.status === 'agreed'
      ? t('撤回已同意的担保后，{sponsor_name} 的名额退回，研究单元负责人会收到通知。稿件已经投出的，担保在 ARR 那边已经用掉，不得撤回。', { sponsor_name: c.sponsor_name })
      : t('撤回后 {sponsor_name} 的名额退回，本研究单元可以另请他人。', { sponsor_name: c.sponsor_name }), fields: [], run: () => rpc('withdraw_arr', { id: c.id }) });
  return { askAct, answerAct, withdrawAct, linkAct };
}

// ---------- 研究单元页：本轮的担保 ----------
export function UnitArr({ me, unit }: { me: Me; unit: Project }) {
  const { data, error, reload } = useViews<{ cycles: ArrCycle[]; sponsors: ArrSponsor[]; claims: ArrClaim[]; subs: { id: string; title: string; venue: string; relation: string }[] }>({
    cycles: ['arr_cycle'], sponsors: ['arr_sponsor'], claims: ['arr_claim'], subs: ['submission', { project_id: unit.id }],
  }, unit.id);
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const subs = data.subs.filter((x) => x.relation === 'self');
  const cur = data.cycles.find((c) => c.current);
  const mine = data.claims.filter((c) => c.project_id === unit.id).sort((a, b) => b.asked_at.localeCompare(a.asked_at));
  const live = mine.find((c) => c.current && (c.status === 'pending' || c.status === 'agreed'));
  if (!cur && mine.length === 0) return null;
  const open = data.sponsors.filter((s) => s.qualified && s.user_active && s.remaining > 0);
  const { askAct, answerAct, withdrawAct, linkAct } = arrActs(me, unit, cur, open, subs);
  return (
    <section className="card" id="sec-arr">
      <h3>{t('ARR 担保')} <span className="h3sub">{cur ? t('本轮：{name}', { name: cur.name }) : t('尚未开启轮次')}</span></h3>
      <p className="hint">{t('投 ARR 的稿件须由具备审稿资格的人担保，每人每轮能担保的篇数有限。研究单元准备投 ARR 时，由负责人在此请一位有余量的担保人：提交申请即占用对方一个名额，对方同意后担保生效。已同意的担保只能由担保人本人或人事岗撤回。不投 ARR 的研究单元不必办理。')}</p>
      {mine.length === 0 ? <Empty>{t('本研究单元尚未申请担保。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('轮次')}</th><th>{t('担保人')}</th><th>{t('状态')}</th><th>{t('申请')}</th><th>{t('答复')}</th><th /></tr></thead>
          <tbody>{mine.map((c) => (
            <tr key={c.id}><td>{c.cycle}{!c.current && <span className="sub2">{t('往轮')}</span>}</td><td>{c.sponsor_name}</td>
              <td><Badge tone={ARR_ST[c.status][0]}>{ARR_ST[c.status][1]}</Badge>{c.note && <span className="sub2">{c.note}</span>}{c.submission_title && <span className="sub2">{t('投稿：{title}', { title: c.submission_title })}</span>}</td>
              <td>{c.asked_by_name ?? '—'}<span className="sub2">{day(c.asked_at)}</span></td><td>{c.decided_at ? day(c.decided_at) : '—'}</td>
              <td className="r"><div className="acts">
                {c.can_answer && <><button className="sm" onClick={() => setAct(answerAct(c, true))}>{t('同意')}</button><button className="ghost sm danger" onClick={() => setAct(answerAct(c, false))}>{t('不同意')}</button></>}
                {c.can_link && subs.length > 0 && <button className="ghost sm" onClick={() => setAct(linkAct(c))}>{c.submission_id ? t('改挂投稿') : t('挂投稿')}</button>}
                {c.can_withdraw && <button className="ghost sm danger" onClick={() => setAct(withdrawAct(c))}>{t('撤回')}</button>}
              </div></td></tr>
          ))}</tbody>
        </table></div>
      )}
      {unit.mine && cur && !live && (
        <div className="actions" style={{ justifyContent: 'flex-start' }}>
          {open.length > 0 ? <button className="sm" onClick={() => setAct(askAct)}>{t('申请担保')}</button> : <span className="sub2">{t('本轮暂无有余量的担保人，请联系人事岗。')}</span>}
        </div>
      )}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}

// ---------- 人员档案页：担保资格、每轮名额、轮次 ----------
export function ArrAdmin({ me, users }: { me: Me; users: { id: string; name: string; active: boolean }[] }) {
  const { data, error, reload } = useViews<{ cycles: ArrCycle[]; sponsors: ArrSponsor[]; claims: ArrClaim[] }>({
    cycles: ['arr_cycle'], sponsors: ['arr_sponsor'], claims: ['arr_claim'],
  });
  const [act, setAct] = useState<Act | null>(null);
  const edit = can(me, 'people.manage');
  if (!data) return <Loading error={error} />;
  if (!edit && data.sponsors.length === 0) return null;
  const cur = data.cycles.find((c) => c.current);
  const rows = [...data.sponsors].sort((a, b) => Number(b.qualified) - Number(a.qualified) || a.user_name.localeCompare(b.user_name, 'zh'));
  const has = new Set(rows.map((s) => s.user_id));
  const saveAct = (s?: ArrSponsor): Act => ({ title: s ? t('修改担保资格：{user_name}', { user_name: s.user_name }) : t('登记担保人'), label: t('保存'),
    hint: t('每轮名额是此人一轮最多担保的篇数。本轮线下已占是本轮已经用掉、但稿件不在中台的名额，计入已占，开启新一轮后不再计入。修改名额不影响已同意的担保；取消资格后不能再被请，也不能再同意待答复的申请，已同意的担保仍然有效。'),
    fields: [...(s ? [] : [{ name: 'user', label: t('人员'), options: users.filter((u) => u.active && !has.has(u.id)).map((u) => [u.id, u.name] as [string, string]) } as Field]),
      { name: 'qualified', label: t('担保资格'), options: [['true', t('合格')], ['false', t('不合格')]], value: s ? String(s.qualified) : 'true' },
      { name: 'quota', label: t('每轮名额'), type: 'number', value: s ? String(s.quota) : '1' },
      ...(cur ? [{ name: 'offline', label: t('本轮线下已占（{name}）', { name: cur.name }), type: 'number', value: s ? String(s.offline_used) : '0' } as Field] : []),
      { name: 'note', label: t('备注（选填，仅人事岗可见）'), required: false, value: s?.note ?? '' }],
    run: (v) => rpc('save_arr_sponsor', { user: s?.user_id ?? v.user, qualified: v.qualified === 'true', quota: v.quota, note: v.note || null, offline: v.offline || 0 }) });
  const cycleAct: Act = { title: t('开启新一轮'), label: t('开启'),
    hint: t('{0}开启后各人的余量按每轮名额重新起算，往轮的担保记录保留；上一轮仍未答复的申请随之结束，并通知申请人和担保人。轮次名称按 ARR 的截稿月份填写。', { 0: cur ? t('当前为「{name}」。', { name: cur.name }) : '' }),
    fields: [{ name: 'name', label: t('轮次名称'), value: '' }], run: (v) => rpc('open_arr_cycle', { name: v.name }) };
  const live = data.claims.filter((c) => c.current && (c.status === 'pending' || c.status === 'agreed'));
  return (
    <section className="card" id="sec-arr">
      <h3>{t('ARR 担保名额')} <span className="h3sub">{cur ? t('本轮：{name} · 已占用 {length} 个', { name: cur.name, length: live.length }) : t('尚未开启轮次')}</span></h3>
      <p className="hint">{t('具备 ARR 审稿资格的人可以为投稿担保，每人每轮名额有限。此处登记资格、每轮名额和本轮线下已占，开启轮次；研究单元负责人在研究单元页上请担保人，提交申请即占用名额。余量仅研究单元负责人、担保人本人和人事岗可见，备注和不合格人员仅人事岗可见。')}</p>
      {rows.length === 0 ? <Empty>{t('尚未登记担保人。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('担保人')}</th><th>{t('资格')}</th><th className="r">{t('每轮名额')}</th><th className="r">{t('本轮已占')}</th><th className="r">{t('本轮余量')}</th><th>{t('本轮担保的研究单元')}</th><th /></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.user_id}><td>{s.user_name}{!s.user_active && <span className="sub2">{t('账号已停用')}</span>}{s.note && <span className="sub2">{s.note}</span>}</td>
              <td>{s.qualified ? <Badge tone="ok">{t('合格')}</Badge> : <Badge>{t('不合格')}</Badge>}</td>
              <td className="r">{s.quota}</td><td className="r">{s.used}{s.offline_used > 0 && <span className="sub2">{t('含线下')} {s.offline_used}</span>}</td><td className="r">{s.remaining}</td>
              <td>{live.filter((c) => c.sponsor_id === s.user_id).map((c) => <span key={c.id}><a href={unitHref(c.project_id)}>{c.unit_code} {c.unit_name}</a>{c.status === 'pending' && <span className="sub2">{t('待答复')}</span>} </span>)}</td>
              <td className="r">{edit && <button className="ghost sm" onClick={() => setAct(saveAct(s))}>{t('修改')}</button>}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(saveAct())}>{t('登记担保人')}</button><button className="ghost sm" onClick={() => setAct(cycleAct)}>{t('开启新一轮')}</button></div>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </section>
  );
}
