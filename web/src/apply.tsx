import { useEffect, useRef, useState, type ReactNode } from 'react';
import { postForm, rpc, view } from './api';
import { AldineNote, AldinePicker, PdfUpload, SharedCheck, SourceTabs, aldineErrText, aldineForm, pdfFor, needsPdf, type Authors } from './aldine';
import { act as actName, explain, word, wordLower } from './terms-ui';
import { t, tn } from './i18n';

// 提交报告申请一步办（0275）：#/iterate/apply/<研讨会>/<场次>。研讨会定了不能改；选本期阶段稿，还没交的当场提交；截止了指向下一场
// 当场提交可以从 Aldine 选项目（0294），也可以贴稿件的链接
interface Snap { id: string; kind: 'unit' | 'person'; label: string; seq: number; applied: string | null; period: string; early: boolean }
interface Info { seminar: { code: string; name: string }; session: { id: string; starts_at: string; cfp_until: string } | null; closed: string | null;
  next: { id: string; starts_at: string; cfp_until: string; url: string } | null; snapshots: Snap[];
  units: { id: string; name: string; roster: { id: string; name: string }[] | null }[]; topics: { id: string; label: string }[] }
const STATUS: Record<string, string> = { pending: t('待组织者决定'), accepted: t('已接收'), declined: t('未接收'), closed: t('已办结') };

export const applyRoute = (hash: string) => { const m = hash.match(/^#\/iterate\/apply\/([a-z]+)(?:\/([0-9a-f-]{36}))?$/); return m ? { seminar: m[1], session: m[2] ?? null } : null; };

type Hist = { period_start: string; seq: number; aldine_project?: string | null; aldine_commit?: string | null };
export function ApplyDialog({ seminar, session, me, period, onClose }: { seminar: string; session: string | null; me: string; period: string; onClose: (done: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState<ReactNode>('');
  const [pick, setPick] = useState('');
  const [v, setV] = useState({ link: '', note: '', title: '', topic: '', shared: false, authors: [me] as string[] });
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<'aldine' | 'link'>('aldine');
  const [ald, setAld] = useState('');
  const [hist, setHist] = useState<Hist[]>([]);
  const [fromAldine, setFromAldine] = useState<Set<string>>(new Set());
  const [pdf, setPdf] = useState<File | undefined>();   // 贴的链接不是飞书文档的，本期的 PDF（0296）
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => { rpc('apply_info', { seminar, session }).then((r: Info) => {
    setInfo(r);
    const free = r.snapshots.filter((s) => !s.applied && !s.early);
    setPick(free[0]?.id ?? (r.units[0] ? `unit:${r.units[0].id}` : 'person'));
  }).catch((e) => setErr((e as Error).message)); }, [seminar, session]);
  const title = info ? t('{0}：{name}主题研讨会{1}', { 0: word('pitchSubmit'), name: info.seminar.name, 1: info.session ? t('（{starts_at}，{0}截止 {cfp_until}）', { starts_at: info.session.starts_at, 0: word('pitch'), cfp_until: info.session.cfp_until }) : '' }) : word('pitchSubmit');
  const unit = pick.startsWith('unit:') ? info?.units.find((u) => u.id === pick.slice(5)) : undefined;
  const inline = !!unit || pick === 'person';
  // 研究单元以前的阶段稿：从 Aldine 交的，自上一份的版本号以来的提交才算本期的改动
  useEffect(() => { setHist([]); setFromAldine(new Set()); if (!unit) return; let off = false;
    view<Hist>('snapshot', { project_id: unit.id }).then((r) => { if (!off) setHist(r.filter((x) => !(x as { person_id?: string | null }).person_id)); }).catch(() => null);
    return () => { off = true; }; }, [unit?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onAuthors = (a: Authors | null) => { setFromAldine(new Set(a?.ids ?? [])); if (a && a.commits > 0) setV((x) => ({ ...x, authors: a.ids })); };
  const submit = async () => {
    if (!info?.session) return;
    setBusy(t('处理中…')); setErr('');
    try {
      if (!inline) await rpc('apply_submit', { session: info.session.id, snapshot: pick });
      else {
        if (pick === 'person' && (!v.topic || !v.title.trim())) throw new Error(t('请选挂在哪个课题之下，并写明是哪一项成果'));
        const authors = unit ? v.authors.filter((a) => unit.roster?.some((r) => r.id === a)) : null;
        if (mode === 'aldine') {
          if (!ald) throw new Error(t('请先选一个 Aldine 项目'));
          try {
            const fd = await aldineForm(ald, setBusy, { kind: unit ? 'unit' : 'person', project: unit?.id ?? v.topic, title: unit ? null : v.title.trim(), note: v.note.trim(), authors: authors?.join(','), session: info.session.id });
            await postForm('/api/snapshot-aldine', fd);
          } catch (e) { setErr(aldineErrText(e, ald)); setBusy(null); return; }
        } else {
          if (!v.link.trim()) throw new Error(t('请填写{0}的链接', { 0: word('draft') }));
          const up = await pdfFor(v.link, pdf, false, unit?.id ?? v.topic, unit ? null : v.title.trim());
          await rpc('apply_new', { session: info.session.id, unit: unit?.id ?? null, topic: unit ? null : v.topic, title: unit ? null : v.title, link: v.link, note: v.note || null, authors, shared: v.shared, pdf: up });
        }
      }
      onClose(true);
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  };
  const applied = info?.snapshots.filter((s) => s.applied) ?? [];
  return (
    <dialog ref={ref} className="apply-dialog" onClose={() => onClose(false)}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h3>{title}</h3>
        {!info ? <div className="hint">{err || t('正在读取…')}</div> : info.closed ? <>
          <div className="msg bad" role="alert">{info.closed}</div>
          {info.next ? <div className="hint">{tn('下一场：{starts_at}，{0}截止 {cfp_until}。', { starts_at: info.next.starts_at, 0: word('pitch'), cfp_until: info.next.cfp_until })}<a href={info.next.url}>{word('pitchSubmit')}{t('（下一场）→')}</a></div>
            : <div className="hint">{t('{name}主题研讨会还没有排下一场，排了会在群里征稿。', { name: info.seminar.name })}</div>}
        </> : <>
          <div className="hint">{explain('pitch')}{tn('。研讨会已定为「{name}」；选本期的{0}，还没交的可以当场提交。下一期一开头的场次，可以用本期的{0}提前申请。', { name: info.seminar.name, 0: word('snapshot') })}</div>
          {applied.length > 0 && <div className="hint">{t('已提交：')}{applied.map((s) => <span key={s.id}>{s.period}{tn('「{label}」第 {seq} 次{0}（{1}）{2}', { label: s.label, seq: s.seq, 0: wordLower('snapshot'), 1: STATUS[s.applied!] ?? s.applied, 2: <a href={`#/snapshot/${s.id}`}>{word('view')}</a> })}　</span>)}</div>}
          <label className="field"><span>{t('用哪一份{0}', { 0: wordLower('snapshot') })}</span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} required>
              {info.snapshots.filter((s) => !s.applied && !s.early).map((s) => <option key={s.id} value={s.id}>{s.period} {t('· {label} · 第 {seq} 次{0}', { label: s.label, seq: s.seq, 0: wordLower('snapshot') })}</option>)}
              {info.units.map((u) => <option key={u.id} value={`unit:${u.id}`}>{u.name} {t('· 本期还没交，当场{0}', { 0: actName('submit', 'snapshot') })}</option>)}
              <option value="person">{t('本人{0} · 当场{1}', { 0: wordLower('draft'), 1: actName('submit', 'snapshot') })}</option>
            </select></label>
          {inline && <>
            {pick === 'person' && <>
              <label className="field"><span>{t('挂在哪个课题之下')}</span><select value={v.topic} onChange={(e) => setV({ ...v, topic: e.target.value })} required>
                <option value="">{t('请选择')}</option>{info.topics.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
              <label className="field"><span>{t('哪一项成果（如开题稿、综述、方案报告、立场论文）')}</span><input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} required /></label></>}
            <SourceTabs mode={mode} setMode={(m) => { setMode(m); setErr(''); }} />
            {mode === 'aldine' ? <AldinePicker key={pick} pick={ald} setPick={setAld} history={unit ? hist : []} period={period} me={me}
                roster={unit ? (unit.roster ?? []).map((r): [string, string] => [r.id, r.name]) : null} onAuthors={unit ? onAuthors : undefined} />
              : <><label className="field"><span>{word('draft')}{t('的链接')}</span><input value={v.link} onChange={(e) => setV({ ...v, link: e.target.value })} required /></label>
                {needsPdf(v.link) && <PdfUpload uploaded={false} setPdf={setPdf} />}</>}
            <label className="field"><span>{t('本期改了什么（选填）')}</span><textarea rows={3} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={500} /></label>
            {unit && <fieldset className="multi"><legend>{t('本期有改动的成员')}</legend>{(unit.roster ?? []).map((r) => <label key={r.id} className="field check">
              <input type="checkbox" checked={v.authors.includes(r.id)} onChange={(e) => setV({ ...v, authors: e.target.checked ? [...v.authors, r.id] : v.authors.filter((x) => x !== r.id) })} />
              <span>{r.name}{mode === 'aldine' && fromAldine.has(r.id) && <small className="sub2">{t('Aldine 上有提交')}</small>}</span></label>)}</fieldset>}
            {mode === 'link' ? <SharedCheck shared={v.shared} setShared={(b) => setV({ ...v, shared: b })} /> : <AldineNote />}
          </>}
        </>}
        {err && info && <div className="msg bad" role="alert">{err}</div>}
        <div className="actions">
          <button type="button" className="ghost" onClick={() => onClose(false)} disabled={!!busy}>{info?.closed ? t('关闭') : t('取消')}</button>
          {info && !info.closed && <button type="submit" disabled={!!busy || (inline && mode === 'aldine' && !ald)}>{busy ?? (inline ? (mode === 'aldine' ? t('编译并{0}', { 0: word('pitchSubmit') }) : t('{0}并{1}', { 0: actName('submit', 'snapshot'), 1: word('pitchSubmit') })) : word('pitchSubmit'))}</button>}
        </div>
      </form>
    </dialog>
  );
}
