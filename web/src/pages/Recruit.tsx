import { routeHash } from '../bridge';
import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { ActionDialog, Badge, can, Empty, Loading, day, type Field } from '../ui';
import { t, tn } from '../i18n';

// 招聘（0188、0189）：候选人库。登记 → 推荐加入（转「加入」申请）或不录用、放弃、待定。
// 招聘保留简历链接。人事通过关联的招录记录安排面试。
// 只有人事岗和中心负责人（recruit.manage）能看。
interface Cand { id: string; seq: number; name: string; email: string | null; phone: string | null; edu: string | null; grad_time: string | null; origin: string | null; direction: string | null;
  pubs: string | null; apply_kind: string; source: string | null; track: string | null; email_text: string | null; resume_link: string | null; resume_score: string | null; entered_on: string;
  status: Status; decision_note: string | null; decided_by_name: string | null; decided_at: string | null; admission_id: string | null; admission_status: string | null; legacy_note: string | null;
  legacy_from: string | null }
type Status = 'new' | 'hold' | 'offer' | 'reject' | 'withdrawn';
type Act = { title: string; hint?: string; fields: Field[]; submit?: string; run: (v: Record<string, string>) => Promise<unknown> };

const ST: Record<Status, [string, string]> = { new: [t('待处理'), ''], hold: [t('待定'), 'warn'], offer: [t('已推荐加入'), 'ok'], reject: [t('不录用'), 'muted'], withdrawn: [t('放弃'), 'muted'] };
const KINDS = ['博士', '直博', '学硕', '专硕', '预推免', '研究助理', '研究实习', '访问学者', '夏令营', '训练营', '其他'];
const ADM: [string, string][] = [['phd', t('博士研究生')], ['postdoc', t('博士后')], ['ra', t('研究助理')], ['master', t('硕士研究生')], ['ri', t('研究实习生')], ['visitor', t('访问学生')]];
const ADM_ST: Record<string, string> = { pending: t('待人事确认'), voting: t('联席会议表决中'), recommended: t('待中心负责人决定'), admitted: t('已建档'), declined: t('未通过'), withdrawn: t('已撤回') };
const admKind = (k: string) => (k === '博士' || k === '直博' ? 'phd' : k === '研究助理' ? 'ra' : k === '访问学者' ? 'visitor' : ['学硕', '专硕', '预推免'].includes(k) ? 'master' : 'ri');
const opt = (v: string | null | undefined) => v ?? '';

export function RecruitPage({me}: { me: Me }) {
  const { data, error, reload } = useViews<{ cands: Cand[] }>({ cands: ['candidate'] });
  const [sel, setSel] = useState<string | null>(new URLSearchParams(routeHash().split('?')[1]).get('case'));
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const cur = data.cands.find((c) => c.id === sel);
  const rows = data.cands.filter((c) => (status === 'open' ? ['new', 'hold'].includes(c.status) : !status || c.status === status) && (!kind || c.apply_kind === kind)
    && (!text || [c.name, c.origin, c.direction, c.email].some((x) => x?.includes(text)))).sort((a, b) => b.entered_on.localeCompare(a.entered_on) || b.seq - a.seq);
  const candAct = (c?: Cand): Act => ({
    title: c ? t('修改候选人 {name}', { name: c.name }) : t('登记候选人'), hint: t('简历文件留在飞书或其他云文档，这里填链接。'),
    fields: [{ name: 'name', label: t('姓名'), value: opt(c?.name) }, { name: 'apply_kind', label: t('申请类别'), options: KINDS.map((k) => [k, t(k)]), value: c?.apply_kind ?? '学硕' },
      { name: 'email', label: t('邮箱'), value: opt(c?.email), required: false }, { name: 'phone', label: t('电话'), value: opt(c?.phone), required: false },
      { name: 'edu', label: t('学历'), options: [['本科', t('本科')], ['硕士', t('硕士')], ['博士', t('博士')], ['其他', t('其他')]], value: opt(c?.edu), required: false },
      { name: 'grad_time', label: t('毕业时间'), value: opt(c?.grad_time), required: false }, { name: 'origin', label: t('生源（学校、专业）'), value: opt(c?.origin), required: false },
      { name: 'direction', label: t('方向'), value: opt(c?.direction), required: false }, { name: 'pubs', label: t('发表与经历'), type: 'area', value: opt(c?.pubs), required: false },
      { name: 'source', label: t('来源（本人投递、老师推荐……）'), value: opt(c?.source), required: false },
      { name: 'track', label: t('意向方向'), options: [['人文', t('人文')], ['金融', t('金融')], ['医疗', t('医疗')], ['认知', t('认知')]], value: opt(c?.track), required: false },
      { name: 'resume_link', label: t('简历链接'), value: opt(c?.resume_link), required: false }, { name: 'email_text', label: t('邮件原文'), type: 'area', value: opt(c?.email_text), required: false },
      { name: 'entered_on', label: t('录入日期'), type: 'date', value: c ? day(c.entered_on) : '', required: false }],
    run: async (v) => { const id = await rpc('save_candidate', { id: c?.id ?? null, ...v, entered_on: v.entered_on || null }); setSel(String(id)); },
  });
  return (
    <div className="wb">
      <div className="top"><h2>{t('招聘')}</h2><button onClick={() => setAct(candAct())}>{t('登记候选人')}</button></div>
      <p className="hint">{t('候选人库：投递和推荐来的人在这里登记，看过材料后推荐加入，或定待定、不录用、放弃。候选人如需面试，可进入人事招录办理。加入后的能力考察走「成长主线」。推荐加入即提交「加入」申请，博士研究生、博士后、研究助理按年度名额走联席会议表决，其余由人事确认建档。简历文件留在飞书，这里只存链接。只有人事岗和中心负责人能看本页。')}</p>
      <div className="acts" style={{ marginBottom: 12 }}>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('按状态筛选')}><option value="open">{t('待处理与待定')}</option><option value="">{t('全部')}</option>
          {(Object.keys(ST) as Status[]).map((s) => <option key={s} value={s}>{ST[s][0]}</option>)}</select>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('按申请类别筛选')}><option value="">{t('全部类别')}</option>{KINDS.map((k) => <option key={k} value={k}>{t(k)}</option>)}</select>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('姓名、学校、方向、邮箱')} aria-label={t('搜索候选人')} />
        <span className="sub2">{rows.length} {t('人')}</span></div>
      {rows.length === 0 ? <Empty>{t('没有符合条件的候选人。')}</Empty> : <div className="scroll"><table>
        <thead><tr><th>{t('姓名')}</th><th>{t('类别')}</th><th>{t('生源')}</th><th>{t('方向')}</th><th>{t('录入')}</th><th>{t('状态')}</th></tr></thead>
        <tbody>{rows.map((c) => <tr key={c.id} onClick={() => setSel(c.id)} style={{ cursor: 'pointer', background: c.id === sel ? 'var(--brand-soft, #fbefeb)' : undefined }}>
          <td><a href="#/hire/candidate" onClick={(e) => { e.preventDefault(); setSel(c.id); }}>{c.name}</a></td><td>{c.apply_kind}</td><td className="sub2">{c.origin ?? '—'}</td>
          <td className="sub2">{c.direction ? (c.direction.length > 24 ? c.direction.slice(0, 24) + '…' : c.direction) : '—'}</td><td className="sub2">{day(c.entered_on)}</td>
          <td><Badge tone={ST[c.status][1]}>{ST[c.status][0]}</Badge></td></tr>)}</tbody>
      </table></div>}
      {cur && <Detail canIntake={can(me,'hr.manage')} c={cur} setAct={setAct} edit={() => setAct(candAct(cur))} />}
      <MailTemplates canEdit={me.role === 'director' || can(me, 'recruit.manage')} setAct={setAct} />
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submit}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </div>
  );
}

function Detail({ c, setAct, edit, canIntake }: { canIntake: boolean; c: Cand; setAct: (a: Act) => void; edit: () => void }) {
  const done = ['offer', 'reject', 'withdrawn'].includes(c.status);
  const info: [string, string | null][] = [[t('申请类别'), c.apply_kind], [t('学历'), c.edu], [t('毕业时间'), c.grad_time], [t('生源'), c.origin], [t('方向'), c.direction], [t('意向方向'), c.track],
    [t('来源'), c.source], [t('邮箱'), c.email], [t('电话'), c.phone], [t('录入日期'), day(c.entered_on)], [t('简历分'), c.resume_score]];
  return (
    <section className="card" style={{ marginTop: 18 }}>
      <div className="top"><h2>{c.name} <Badge tone={ST[c.status][1]}>{ST[c.status][0]}</Badge></h2>
        {!done && <div className="acts">
          <button className="sm ghost" onClick={edit}>{t('修改资料')}</button>
          <button className="sm" onClick={() => setAct({ title: t('推荐 {name} 加入', { name: c.name }), hint: t('以你的名义提交「加入」申请：博士研究生、博士后、研究助理须在年度名额内，自动列入联席会议议程表决；其余由人事确认建档。加入即为 RI，以后走成长主线的考核。'), fields: [
            { name: 'kind', label: t('加入类别'), options: ADM, value: admKind(c.apply_kind) }, { name: 'intro', label: t('推荐理由（研究兴趣、已有工作、拟参与的课题或研究单元）'), type: 'area' }],
            submit: t('提交加入申请'), run: (v) => rpc('offer_candidate', { id: c.id, kind: v.kind, intro: v.intro }) })}>{t('推荐加入')}</button>
          <button className="sm ghost" onClick={() => setAct({ title: t('定结论：{name}', { name: c.name }), hint: t('不录用：人才库和面试流程同步关闭，经招聘邮箱给候选人发结果信。候选人放弃：同步关闭，不发信。待定：暂停发面试邀约。'), fields: [
            { name: 'status', label: t('结论'), options: [['hold', t('待定')], ['reject', t('不录用')], ['withdrawn', t('候选人放弃')], ['new', t('改回待处理')]], value: 'hold' },
            { name: 'note', label: t('原因（不录用、放弃须写）'), type: 'area', required: false }], run: (v) => rpc('set_candidate_status', { id: c.id, status: v.status, note: v.note || null }) })}>{t('其他结论')}</button>
        </div>}</div>
      {c.decision_note && <p className="hint">{t('结论说明：')}{c.decision_note}{c.decided_by_name ? t('（{decided_by_name}）', { decided_by_name: c.decided_by_name }) : ''}</p>}
      {canIntake&&!done&&<button className="ghost" onClick={()=>setAct({
        title:t('打开人事筛选与面试'),fields:[],submit:t('打开人才资料'),
        run:async()=>{const id=await rpc('hr_open_candidate_intake',{candidate:c.id});location.hash='/hire?case='+id;}
      })}>{t('进入人事招录')}</button>}
      {c.status === 'offer' && <p className="hint">{tn('已转为加入申请{0}，到「考核」查看。', { 0: c.admission_status ? t('，当前状态：{0}', { 0: ADM_ST[c.admission_status] ?? c.admission_status }) : '' })}</p>}
      <dl className="kv">{info.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {c.resume_link && <p><a href={c.resume_link} target="_blank" rel="noreferrer">{t('打开简历')}</a>{c.legacy_from && <span className="sub2">{tn('（简历附件在飞书「简历管理 › {legacy_from}」）', { legacy_from: c.legacy_from })}</span>}</p>}
      {c.pubs && <><h3>{t('发表与经历')}</h3><p style={{ whiteSpace: 'pre-wrap' }}>{c.pubs}</p></>}
      {c.email_text && <details><summary>{t('邮件原文')}</summary><p style={{ whiteSpace: 'pre-wrap' }}>{c.email_text}</p></details>}
      {c.legacy_note && <><h3>{t('飞书导入记录')}</h3><p style={{ whiteSpace: 'pre-wrap' }}>{c.legacy_note}</p></>}
    </section>
  );
}

// 结果信与时间信（0560）：正文由人事岗（招聘）或中心负责人确认，确认前不发
interface MailTpl { key: string; label: string; sort: number; subject: string | null; body: string; draft: string; enabled: boolean }
function MailTemplates({ canEdit, setAct }: { canEdit: boolean; setAct: (a: Act) => void }) {
  const { data, reload } = useViews<{ tpl: MailTpl[] }>({ tpl: ['hr_mail_tpl'] });
  if (!data || data.tpl.length === 0) return null;
  return (
    <section className="card" style={{ marginTop: 18 }}>
      <h3>{t('给候选人的信')}</h3>
      <p className="hint">{t('婉拒、面试未通过、面试时间确定后，正则经招聘邮箱给候选人发信。正文由人事岗或中心负责人确认后才发；没有确认的，这类信暂不发出。正文里可用 {{姓名}}，时间信还可用 {{轮次}}、{{时间}}、{{会议链接}}。')}</p>
      <table><tbody>{[...data.tpl].sort((a, b) => a.sort - b.sort).map((x) => <tr key={x.key}>
        <td>{t(x.label)}</td><td><Badge tone={x.enabled ? 'ok' : 'warn'}>{x.enabled ? t('已启用') : t('正文待确认')}</Badge></td>
        <td>{canEdit && <button className="sm ghost" onClick={() => setAct({ title: t('确认正文：{label}', { label: t(x.label) }), submit: t('保存'),
          hint: x.enabled ? t('清空正文即停发这类信。') : t('下面先填好了建议正文，改好后保存即启用。'),
          fields: [{ name: 'subject', label: t('标题'), value: x.subject ?? '' }, { name: 'body', label: t('正文'), type: 'area', required: false, value: x.body || x.draft }],
          run: (v) => rpc('set_hr_mail_tpl', { key: x.key, subject: v.subject, body: v.body }).then(reload) })}>{x.enabled ? t('修改正文') : t('确认正文')}</button>}</td></tr>)}</tbody></table>
    </section>
  );
}
