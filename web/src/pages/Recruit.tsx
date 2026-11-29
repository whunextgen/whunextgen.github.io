import { useState } from 'react';
import { rpc, useViews, type Me } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, type Field } from '../ui';

// 招聘（0188）：候选人、两轮面试、评委打分、结论。简历文件留在飞书，这里只存链接。
// 人事岗和中心负责人看全部；评委只看被指派给自己的候选人，提交自己的分之后才看到同一轮其他评委的分。
interface Cand { id: string; seq: number; name: string; email: string | null; phone: string | null; edu: string | null; grad_time: string | null; origin: string | null; direction: string | null;
  pubs: string | null; apply_kind: string; source: string | null; track: string | null; email_text: string | null; resume_link: string | null; resume_score: string | null; entered_on: string;
  status: Status; decision_note: string | null; decided_by_name: string | null; decided_at: string | null; admission_id: string | null; admission_status: string | null; legacy_note: string | null;
  legacy_from: string | null; manage: boolean; academic_avg: string | null; final_avg: string | null }
interface Iv { id: string; candidate_id: string; round: Round; scheduled: string | null; tz: string | null }
interface Score { id: string; interview_id: string; candidate_id: string; round: Round; judge_id: string | null; judge_name: string; s_background: number | null; s_research: number | null;
  s_hands: number | null; s_comm: number | null; overall: number | null; comment: string | null; submitted_at: string | null; mine: boolean }
interface U { id: string; name: string }
type Status = 'new' | 'academic' | 'final' | 'hold' | 'offer' | 'reject' | 'withdrawn';
type Round = 'academic' | 'final';
type Act = { title: string; hint?: string; fields: Field[]; submit?: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> };

const ST: Record<Status, [string, string]> = { new: ['待筛选', ''], academic: ['学术面试', 'pri'], final: ['最终面试', 'pri'], hold: ['待定', 'warn'], offer: ['录用', 'ok'], reject: ['不录用', 'muted'], withdrawn: ['放弃', 'muted'] };
const ROUND: Record<Round, string> = { academic: '学术面试', final: '最终面试' };
const KINDS = ['博士', '直博', '学硕', '专硕', '预推免', '研究助理', '研究实习', '访问学者', '夏令营', '训练营', '其他'];
const ADM: [string, string][] = [['phd', '博士研究生'], ['postdoc', '博士后'], ['ra', '研究助理'], ['master', '硕士研究生'], ['ri', '研究实习生'], ['visitor', '访问学生']];
const admKind = (k: string) => (k === '博士' || k === '直博' ? 'phd' : k === '研究助理' ? 'ra' : k === '访问学者' ? 'visitor' : ['学硕', '专硕', '预推免'].includes(k) ? 'master' : 'ri');
const DIMS: [keyof Score, string][] = [['s_background', '背景匹配与技术基础'], ['s_research', '科研能力与科研品味'], ['s_hands', '动手能力与任务完成度'], ['s_comm', '表达交流与个人特质']];
const PTS: [string, string][] = [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']];
const opt = (v: string | null | undefined) => (v ? v : '');

export function RecruitPage({ me }: { me: Me }) {
  const manage = can(me, 'recruit.manage');
  const { data, error, reload } = useViews<{ cands: Cand[]; ivs: Iv[]; scores: Score[]; people: U[] }>(
    { cands: ['candidate'], ivs: ['interview'], scores: ['interview_score'], people: manage ? ['people_pick'] : ['interview'] });
  const [sel, setSel] = useState<string | null>(null);
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const cur = data.cands.find((c) => c.id === sel);
  const open = (s: Status) => !['offer', 'reject', 'withdrawn'].includes(s);
  const rows = data.cands.filter((c) => (status === 'open' ? open(c.status) : !status || c.status === status) && (!kind || c.apply_kind === kind)
    && (!text || [c.name, c.origin, c.direction, c.email].some((x) => x?.includes(text)))).sort((a, b) => b.entered_on.localeCompare(a.entered_on) || b.seq - a.seq);
  const candAct = (c?: Cand): Act => ({
    title: c ? `修改候选人 ${c.name}` : '登记候选人', hint: '简历文件留在飞书或其他云文档，这里填链接。',
    fields: [{ name: 'name', label: '姓名', value: opt(c?.name) }, { name: 'apply_kind', label: '申请类别', options: KINDS.map((k) => [k, k]), value: c?.apply_kind ?? '学硕' },
      { name: 'email', label: '邮箱', value: opt(c?.email), required: false }, { name: 'phone', label: '电话', value: opt(c?.phone), required: false },
      { name: 'edu', label: '学历', options: [['本科', '本科'], ['硕士', '硕士'], ['博士', '博士'], ['其他', '其他']], value: opt(c?.edu), required: false },
      { name: 'grad_time', label: '毕业时间', value: opt(c?.grad_time), required: false }, { name: 'origin', label: '生源（学校、专业）', value: opt(c?.origin), required: false },
      { name: 'direction', label: '方向', value: opt(c?.direction), required: false }, { name: 'pubs', label: '发表与经历', type: 'area', value: opt(c?.pubs), required: false },
      { name: 'source', label: '来源（本人投递、老师推荐……）', value: opt(c?.source), required: false },
      { name: 'track', label: '面试方向', options: [['人文', '人文'], ['金融', '金融'], ['医疗', '医疗'], ['认知', '认知']], value: opt(c?.track), required: false },
      { name: 'resume_link', label: '简历链接', value: opt(c?.resume_link), required: false }, { name: 'email_text', label: '邮件原文', type: 'area', value: opt(c?.email_text), required: false },
      { name: 'entered_on', label: '录入日期', type: 'date', value: c ? day(c.entered_on) : '', required: false }],
    run: async (v) => { const id = await rpc('save_candidate', { id: c?.id ?? null, ...v, entered_on: v.entered_on || null }); setSel(String(id)); },
  });
  return (
    <div className="wb">
      <div className="top"><h2>{manage ? '招聘' : '面试打分'}</h2>{manage && <button onClick={() => setAct(candAct())}>登记候选人</button>}</div>
      <p className="hint">{manage
        ? '候选人从录入到结论都在这里办：安排学术面试和最终面试、指派评委；评委各自打分（1–5 分），提交前看不到别人的分。录用的转成「加入」申请，博士、博士后、研究助理按名额走联席会议表决，其余由人事确认建档。简历文件留在飞书，这里只存链接。只有人事岗和中心负责人能看全部候选人。'
        : '人事岗指派你为下列候选人的面试评委。打完分点「提交」，提交后可以看到同一轮其他评委的分；候选人有结论之前可以修改。'}</p>
      {manage && <div className="acts" style={{ marginBottom: 12 }}>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="按状态筛选"><option value="open">在办</option><option value="">全部</option>
          {(Object.keys(ST) as Status[]).map((s) => <option key={s} value={s}>{ST[s][0]}</option>)}</select>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="按申请类别筛选"><option value="">全部类别</option>{KINDS.map((k) => <option key={k}>{k}</option>)}</select>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="姓名、学校、方向、邮箱" aria-label="搜索候选人" />
        <span className="sub2">{rows.length} 人</span></div>}
      {rows.length === 0 ? <Empty>{manage ? '没有符合条件的候选人。' : '目前没有指派给你的面试。'}</Empty> : <div className="scroll"><table>
        <thead><tr><th>姓名</th><th>类别</th><th>生源</th><th>方向</th><th>录入</th><th>状态</th>{manage && <th className="num">学术</th>}{manage && <th className="num">最终</th>}</tr></thead>
        <tbody>{rows.map((c) => <tr key={c.id} onClick={() => setSel(c.id)} style={{ cursor: 'pointer', background: c.id === sel ? 'var(--brand-soft, #fbefeb)' : undefined }}>
          <td><a href="#/recruit" onClick={(e) => { e.preventDefault(); setSel(c.id); }}>{c.name}</a></td><td>{c.apply_kind}</td><td className="sub2">{c.origin ?? '—'}</td>
          <td className="sub2">{c.direction ? (c.direction.length > 24 ? c.direction.slice(0, 24) + '…' : c.direction) : '—'}</td><td className="sub2">{day(c.entered_on)}</td>
          <td><Badge tone={ST[c.status][1]}>{ST[c.status][0]}</Badge></td>{manage && <td className="num">{c.academic_avg ?? '—'}</td>}{manage && <td className="num">{c.final_avg ?? '—'}</td>}</tr>)}</tbody>
      </table></div>}
      {cur && <Detail c={cur} ivs={data.ivs.filter((i) => i.candidate_id === cur.id)} scores={data.scores.filter((s) => s.candidate_id === cur.id)} people={manage ? data.people : []}
        manage={manage} setAct={setAct} edit={() => setAct(candAct(cur))} reload={reload} />}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submit} danger={act.danger}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </div>
  );
}

function Detail({ c, ivs, scores, people, manage, setAct, edit, reload }: { c: Cand; ivs: Iv[]; scores: Score[]; people: U[]; manage: boolean; setAct: (a: Act) => void; edit: () => void; reload: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const done = ['offer', 'reject', 'withdrawn'].includes(c.status);
  const go = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); reload(); } catch (e) { setErr((e as Error).message); } };
  const scoreAct = (iid: string, r: Round, s: Score): Act => ({ title: `为 ${c.name} 的${ROUND[r]}打分`, hint: '1 分最低，5 分最高。四项可以不填，综合评价必填。', fields: [
    ...DIMS.map(([k, l]): Field => ({ name: k, label: l, options: PTS, value: s[k] != null ? String(s[k]) : '', required: false })),
    { name: 'overall', label: '综合评价', options: PTS, value: s.overall != null ? String(s.overall) : '' }, { name: 'comment', label: '评语', type: 'area', value: opt(s.comment), required: false }],
    submit: '提交', run: (v) => rpc('submit_score', { interview: iid, background: v.s_background ? Number(v.s_background) : null, research: v.s_research ? Number(v.s_research) : null,
      hands: v.s_hands ? Number(v.s_hands) : null, comm: v.s_comm ? Number(v.s_comm) : null, overall: Number(v.overall), comment: v.comment || null }) });
  const info: [string, string | null][] = [['申请类别', c.apply_kind], ['学历', c.edu], ['毕业时间', c.grad_time], ['生源', c.origin], ['方向', c.direction], ['面试方向', c.track],
    ['来源', c.source], ['邮箱', c.email], ['电话', c.phone], ['录入日期', day(c.entered_on)], ['简历分', c.resume_score]];
  return (
    <section className="card" style={{ marginTop: 18 }}>
      <div className="top"><h2>{c.name} <Badge tone={ST[c.status][1]}>{ST[c.status][0]}</Badge></h2>
        {manage && !done && <div className="acts">
          <button className="sm ghost" onClick={edit}>修改资料</button>
          {(['academic', 'final'] as Round[]).map((r) => <button key={r} className="sm ghost" onClick={() => { const i = ivs.find((x) => x.round === r); setAct({
            title: `${i ? '修改' : '安排'}${ROUND[r]}`, fields: [{ name: 'scheduled', label: '面试时间（如「12-01 20:00」）', value: opt(i?.scheduled), required: false },
              { name: 'tz', label: '时区', value: i?.tz ?? '北京时间', required: false }], run: (v) => rpc('schedule_interview', { candidate: c.id, round: r, scheduled: v.scheduled, tz: v.tz }) }); }}>
            {ivs.some((x) => x.round === r) ? `改${ROUND[r]}时间` : `安排${ROUND[r]}`}</button>)}
          <button className="sm" onClick={() => setAct({ title: `录用 ${c.name}`, hint: '以你的名义提交「加入」申请：博士研究生、博士后、研究助理须在年度名额内，自动列入联席会议议程表决；其余由人事确认建档。', fields: [
            { name: 'kind', label: '加入类别', options: ADM, value: admKind(c.apply_kind) }, { name: 'intro', label: '推荐理由（研究兴趣、已有工作、拟参与的课题或研究单元）', type: 'area' }],
            submit: '录用并提交加入申请', run: (v) => rpc('offer_candidate', { id: c.id, kind: v.kind, intro: v.intro }) })}>录用</button>
          <button className="sm ghost" onClick={() => setAct({ title: `定结论：${c.name}`, fields: [
            { name: 'status', label: '结论', options: [['hold', '待定'], ['reject', '不录用'], ['withdrawn', '候选人放弃'], ['new', '改回待筛选']], value: 'hold' },
            { name: 'note', label: '原因（不录用、放弃须写）', type: 'area', required: false }], run: (v) => rpc('set_candidate_status', { id: c.id, status: v.status, note: v.note || null }) })}>其他结论</button>
        </div>}</div>
      {err && <div className="msg bad" role="alert">{err}</div>}
      {c.decision_note && <p className="hint">结论说明：{c.decision_note}{c.decided_by_name ? `（${c.decided_by_name}）` : ''}</p>}
      {c.status === 'offer' && <p className="hint">已转为加入申请{c.admission_status ? `，当前状态：${{ pending: '待人事确认', voting: '联席会议表决中', recommended: '待中心负责人决定', admitted: '已建档', declined: '未通过', withdrawn: '已撤回' }[c.admission_status] ?? c.admission_status}` : ''}，到「加入与考核」查看。</p>}
      <dl className="kv">{info.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {c.resume_link && <p><a href={c.resume_link} target="_blank" rel="noreferrer">打开简历</a>{c.legacy_from && <span className="sub2">（简历附件在飞书「简历管理 › {c.legacy_from}」）</span>}</p>}
      {c.pubs && <><h3>发表与经历</h3><p style={{ whiteSpace: 'pre-wrap' }}>{c.pubs}</p></>}
      {c.email_text && <details><summary>邮件原文</summary><p style={{ whiteSpace: 'pre-wrap' }}>{c.email_text}</p></details>}
      {c.legacy_note && <><h3>面试评价（飞书导入）</h3><p style={{ whiteSpace: 'pre-wrap' }}>{c.legacy_note}</p></>}
      {(['academic', 'final'] as Round[]).map((r) => { const i = ivs.find((x) => x.round === r); if (!i) return null; const ss = scores.filter((s) => s.interview_id === i.id);
        const mine = ss.find((s) => s.mine);
        return <div key={r}>
          <h3>{ROUND[r]}{i.scheduled ? `　${i.scheduled}${i.tz ? ' ' + i.tz : ''}` : ''}</h3>
          {manage && !done && <div className="acts" style={{ marginBottom: 8 }}>
            <button className="sm ghost" onClick={() => setAct({ title: `为${ROUND[r]}指派评委`, hint: '评委会收到正则私信，在「面试打分」页打分。', fields: [
              { name: 'judge', label: '评委', options: people.filter((u) => !ss.some((s) => s.judge_id === u.id)).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((u) => [u.id, u.name]) }],
              run: (v) => rpc('assign_judge', { interview: i.id, judge: v.judge }) })}>指派评委</button></div>}
          {ss.length === 0 ? <Empty>还没有评委。</Empty> : <div className="scroll"><table>
            <thead><tr><th>评委</th>{DIMS.map(([, l]) => <th key={l} className="num">{l}</th>)}<th className="num">综合</th><th>评语</th>{(manage || mine) && !done && <th></th>}</tr></thead>
            <tbody>{ss.map((s) => <tr key={s.id}><td>{s.judge_name}{s.mine ? '（我）' : ''}</td>{DIMS.map(([k]) => <td key={k} className="num">{(s[k] as number | null) ?? '—'}</td>)}
              <td className="num"><b>{s.overall ?? (s.submitted_at ? '—' : '未打分')}</b></td><td className="sub2" style={{ whiteSpace: 'pre-wrap' }}>{s.comment ?? ''}</td>
              {(manage || mine) && !done && <td><div className="acts">
                {s.mine && <button className="sm" onClick={() => setAct(scoreAct(i.id, r, s))}>{s.submitted_at ? '改分' : '打分'}</button>}
                {manage && s.judge_id && !s.submitted_at && <button className="sm ghost danger" onClick={() => go(() => rpc('remove_judge', { interview: i.id, judge: s.judge_id }))}>移除</button>}
              </div></td>}</tr>)}</tbody>
          </table></div>}
          {mine && !done && <p><button onClick={() => setAct(scoreAct(i.id, r, mine))}>{mine.submitted_at ? `修改我对${ROUND[r]}的打分` : `为${ROUND[r]}打分`}</button>
            {!manage && !mine.submitted_at && <span className="sub2">　提交自己的分之后，才能看到同一轮其他评委的分。</span>}</p>}
        </div>; })}
    </section>
  );
}
