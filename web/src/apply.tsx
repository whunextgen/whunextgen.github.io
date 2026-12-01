import { useEffect, useRef, useState } from 'react';
import { rpc } from './api';
import { act as actName, explain, t } from './terms';

// 提交报告申请一步办（0275）：#/iterate/apply/<研讨会>/<场次>。研讨会定了不能改；选本期阶段稿，还没交的当场提交；截止了指向下一场
interface Snap { id: string; kind: 'unit' | 'person'; label: string; seq: number; applied: string | null; period: string; early: boolean }
interface Info { seminar: { code: string; name: string }; session: { id: string; starts_at: string; cfp_until: string } | null; closed: string | null;
  next: { id: string; starts_at: string; cfp_until: string; url: string } | null; snapshots: Snap[];
  units: { id: string; name: string; roster: { id: string; name: string }[] | null }[]; topics: { id: string; label: string }[] }
const STATUS: Record<string, string> = { pending: '待组织者决定', accepted: '已接收', declined: '未接收', closed: '已办结' };

export const applyRoute = (hash: string) => { const m = hash.match(/^#\/iterate\/apply\/([a-z]+)(?:\/([0-9a-f-]{36}))?$/); return m ? { seminar: m[1], session: m[2] ?? null } : null; };

export function ApplyDialog({ seminar, session, me, onClose }: { seminar: string; session: string | null; me: string; onClose: (done: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState('');
  const [v, setV] = useState({ link: '', note: '', title: '', topic: '', shared: false, authors: [me] as string[] });
  const [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => { rpc('apply_info', { seminar, session }).then((r: Info) => {
    setInfo(r);
    const free = r.snapshots.filter((s) => !s.applied && !s.early);
    setPick(free[0]?.id ?? (r.units[0] ? `unit:${r.units[0].id}` : 'person'));
  }).catch((e) => setErr((e as Error).message)); }, [seminar, session]);
  const title = info ? `${t('pitchSubmit')}：${info.seminar.name}主题研讨会${info.session ? `（${info.session.starts_at}，${t('pitch')}截止 ${info.session.cfp_until}）` : ''}` : t('pitchSubmit');
  const unit = pick.startsWith('unit:') ? info?.units.find((u) => u.id === pick.slice(5)) : undefined;
  const inline = !!unit || pick === 'person';
  const submit = async () => {
    if (!info?.session) return;
    setBusy(true); setErr('');
    try {
      if (!inline) await rpc('apply_submit', { session: info.session.id, snapshot: pick });
      else {
        if (!v.link.trim()) throw new Error(`请填写${t('draft')}的链接`);
        if (pick === 'person' && (!v.topic || !v.title.trim())) throw new Error('请选挂在哪个课题之下，并写明是哪一项成果');
        await rpc('apply_new', { session: info.session.id, unit: unit?.id ?? null, topic: unit ? null : v.topic, title: unit ? null : v.title, link: v.link, note: v.note || null,
          authors: unit ? v.authors.filter((a) => unit.roster?.some((r) => r.id === a)) : null, shared: v.shared });
      }
      onClose(true);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const applied = info?.snapshots.filter((s) => s.applied) ?? [];
  return (
    <dialog ref={ref} onClose={() => onClose(false)}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h3>{title}</h3>
        {!info ? <div className="hint">{err || '正在读取…'}</div> : info.closed ? <>
          <div className="msg bad" role="alert">{info.closed}</div>
          {info.next ? <div className="hint">下一场：{info.next.starts_at}，{t('pitch')}截止 {info.next.cfp_until}。<a href={info.next.url}>{t('pitchSubmit')}（下一场）→</a></div>
            : <div className="hint">{info.seminar.name}主题研讨会还没有排下一场，排了会在群里征稿。</div>}
        </> : <>
          <div className="hint">{explain('pitch')}。研讨会已定为「{info.seminar.name}」；选本期的{t('snapshot')}，还没交的可以当场提交。下一期一开头的场次，可以用本期的{t('snapshot')}提前申请。</div>
          {applied.length > 0 && <div className="hint">已提交：{applied.map((s) => <span key={s.id}>{s.period}「{s.label}」第 {s.seq} 次{t('snapshot')}（{STATUS[s.applied!] ?? s.applied}）<a href={`#/snapshot/${s.id}`}>{t('view')}</a>　</span>)}</div>}
          <label className="field"><span>用哪一份{t('snapshot')}</span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} required>
              {info.snapshots.filter((s) => !s.applied && !s.early).map((s) => <option key={s.id} value={s.id}>{s.period} · {s.label} · 第 {s.seq} 次{t('snapshot')}</option>)}
              {info.units.map((u) => <option key={u.id} value={`unit:${u.id}`}>{u.name} · 本期还没交，当场{actName('submit', 'snapshot')}</option>)}
              <option value="person">本人{t('draft')} · 当场{actName('submit', 'snapshot')}</option>
            </select></label>
          {inline && <>
            {pick === 'person' && <>
              <label className="field"><span>挂在哪个课题之下</span><select value={v.topic} onChange={(e) => setV({ ...v, topic: e.target.value })} required>
                <option value="">请选择</option>{info.topics.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
              <label className="field"><span>哪一项成果（如开题稿、综述、方案报告、立场论文）</span><input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} required /></label></>}
            <label className="field"><span>{t('draft')}的链接</span><input value={v.link} onChange={(e) => setV({ ...v, link: e.target.value })} required /></label>
            <label className="field"><span>本期改了什么（选填）</span><textarea rows={3} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
            {unit && <fieldset className="multi"><legend>本期有改动的成员</legend>{(unit.roster ?? []).map((r) => <label key={r.id} className="field check">
              <input type="checkbox" checked={v.authors.includes(r.id)} onChange={(e) => setV({ ...v, authors: e.target.checked ? [...v.authors, r.id] : v.authors.filter((x) => x !== r.id) })} /><span>{r.name}</span></label>)}</fieldset>}
            <label className="field check"><input type="checkbox" checked={v.shared} onChange={(e) => setV({ ...v, shared: e.target.checked })} />
              <span>已把这份文档的分享设为「组织内获得链接的人可阅读」（否则别人打不开，没法读稿提质疑）</span></label>
          </>}
        </>}
        {err && info && <div className="msg bad" role="alert">{err}</div>}
        <div className="actions">
          <button type="button" className="ghost" onClick={() => onClose(false)}>{info?.closed ? '关闭' : '取消'}</button>
          {info && !info.closed && <button type="submit" disabled={busy}>{busy ? '处理中…' : inline ? `${actName('submit', 'snapshot')}并${t('pitchSubmit')}` : t('pitchSubmit')}</button>}
        </div>
      </form>
    </dialog>
  );
}
