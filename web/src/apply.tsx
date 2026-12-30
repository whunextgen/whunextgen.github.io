import { Button, CheckLine, FormSheet, Input, Labeled, Note, SelectBox, Textarea } from './native/kit';
import { NextIcon } from './native/icons';
import { useIsMobile } from './hooks/use-mobile';
import { useEffect, useState, type ReactNode } from 'react';
import { postForm, rpc, view } from './api';
import { AldineNote, AldinePicker, PdfUpload, SharedCheck, SourceTabs, aldineErrText, aldineForm, pdfFor, needsPdf, type Authors } from './aldine';
import { act as actName, explain, word, wordLower } from './terms-ui';
import { t, tn } from './i18n';

// 提交报告申请一步办（0275）：#/iterate/apply/<研讨会>/<场次>。研讨会定了不能改；选本期阶段稿，还没交的当场提交；截止了指向下一场
// 当场提交可以从 Aldine 选项目（0294），也可以贴稿件的链接。阶段稿只由研究单元交（本人稿件已并入研究单元，0304）
// 都按这一场算（0777）：applied 这份阶段稿已申请这一场，early 另一期的阶段稿已申请这一场；others 是它申请过的别的场次，只作说明
interface Snap { id: string; kind: 'unit'; label: string; seq: number; applied: string | null; period: string; early: boolean; others?: { at: string | null; status: string }[] }
interface Info { seminar: { code: string; name: string }; session: { id: string; starts_at: string; cfp_until: string } | null; closed: string | null;
  next: { id: string; starts_at: string; cfp_until: string; url: string } | null; snapshots: Snap[];
  units: { id: string; name: string; roster: { id: string; name: string }[] | null }[] }
const STATUS: Record<string, string> = { pending: t('待组织者决定'), accepted: t('已接收'), declined: t('未接收'), closed: t('已办结') };

export const applyRoute = (hash: string) => { const m = hash.match(/^#\/iterate\/apply\/([a-z]+)(?:\/([0-9a-f-]{36}))?$/); return m ? { seminar: m[1], session: m[2] ?? null } : null; };

type Hist = { period_start: string; seq: number; aldine_project?: string | null; aldine_commit?: string | null };
export function ApplyDialog({ seminar, session, me, period, onClose }: { seminar: string; session: string | null; me: string; period: string; onClose: (done: boolean) => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState<ReactNode>('');
  const [pick, setPick] = useState('');
  const [v, setV] = useState({ link: '', note: '', shared: false, authors: [me] as string[] });
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<'aldine' | 'link'>('aldine');
  const [ald, setAld] = useState('');
  const [hist, setHist] = useState<Hist[]>([]);
  const [fromAldine, setFromAldine] = useState<Set<string>>(new Set());
  const [pdf, setPdf] = useState<File | undefined>();   // 贴的链接不是飞书文档的，本期的 PDF（0296）
  useEffect(() => { rpc('apply_info', { seminar, session }).then((r: Info) => {
    setInfo(r);
    const free = r.snapshots.filter((s) => !s.applied && !s.early);
    setPick(free[0]?.id ?? (r.units[0] ? `unit:${r.units[0].id}` : ''));
  }).catch((e) => setErr((e as Error).message)); }, [seminar, session]);
  const mobile = useIsMobile();
  const when = info?.session ? t('（{starts_at}，{0}截止 {cfp_until}）', { starts_at: info.session.starts_at, 0: word('pitch'), cfp_until: info.session.cfp_until }) : '';
  const title = info ? t('{0}：{name}主题研讨会{1}', { 0: word('pitchSubmit'), name: info.seminar.name, 1: mobile ? '' : when }) : word('pitchSubmit');
  const unit = pick.startsWith('unit:') ? info?.units.find((u) => u.id === pick.slice(5)) : undefined;
  const inline = !!unit;
  // 研究单元以前的阶段稿：从 Aldine 交的，自上一份的版本号以来的提交才算本期的改动
  useEffect(() => { setHist([]); setFromAldine(new Set()); if (!unit) return; let off = false;
    view<Hist>('snapshot', { project_id: unit.id }).then((r) => { if (!off) setHist(r); }).catch(() => null);
    return () => { off = true; }; }, [unit?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onAuthors = (a: Authors | null) => { setFromAldine(new Set(a?.ids ?? [])); if (a && a.commits > 0) setV((x) => ({ ...x, authors: a.ids })); };
  const submit = async () => {
    if (!info?.session) return;
    setBusy(t('处理中…')); setErr('');
    try {
      if (!pick) throw new Error(t('本人还不在任何研究单元里，没有可以申请的阶段稿'));
      if (!unit) await rpc('apply_submit', { session: info.session.id, snapshot: pick });
      else {
        const authors = v.authors.filter((a) => unit.roster?.some((r) => r.id === a));
        if (mode === 'aldine') {
          if (!ald) throw new Error(t('请先选一个 Aldine 项目'));
          try {
            const fd = await aldineForm(ald, setBusy, { kind: 'unit', project: unit.id, note: v.note.trim(), authors: authors.join(','), session: info.session.id });
            await postForm('/api/snapshot-aldine', fd);
          } catch (e) { setErr(aldineErrText(e, ald)); setBusy(null); return; }
        } else {
          if (!v.link.trim()) throw new Error(t('请填写{0}的链接', { 0: word('draft') }));
          const up = await pdfFor(v.link, pdf, false, unit.id);
          await rpc('apply_new', { session: info.session.id, unit: unit.id, link: v.link, note: v.note || null, authors, shared: v.shared, pdf: up });
        }
      }
      onClose(true);
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  };
  const applied = info?.snapshots.filter((s) => s.applied) ?? [];
  const others = (info?.snapshots ?? []).filter((s) => !s.applied && !s.early).flatMap((s) => (s.others ?? []).map((o, i) => ({ s, o, key: `${s.id}:${i}` })));
  // 手机上标题栏放不下场次和这么长的按钮：场次写在标题下面，按钮放到表单末尾
  const ready = !!info && !info.closed, blocked = !pick || (inline && mode === 'aldine' && !ald);
  const doneLabel = inline ? (mode === 'aldine' ? t('编译并{0}', { 0: word('pitchSubmit') }) : t('{0}并{1}', { 0: actName('submit', 'snapshot'), 1: word('pitchSubmit') })) : word('pitchSubmit');
  return (
    <FormSheet open wide onClose={() => onClose(false)} title={title} description={mobile && when ? when : undefined} form={ready && !mobile ? 'apply-form' : undefined} busy={!!busy} doneDisabled={blocked} doneLabel={doneLabel}
      footer={!ready ? <Button onClick={() => onClose(false)}>{info?.closed ? t('关闭') : t('取消')}</Button>
        : mobile ? <><Button main type="submit" form="apply-form" disabled={!!busy || blocked}>{busy ? t('处理中…') : doneLabel}</Button><Button onClick={() => onClose(false)}>{t('取消')}</Button></> : undefined}>
      <form id="apply-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {!info ? <div className="text-sub text-muted-foreground">{err || t('正在读取…')}</div> : info.closed ? <>
          <Note tone="bad">{info.closed}</Note>
          {info.next ? <div className="text-sub text-muted-foreground">{tn('下一场：{starts_at}，{0}截止 {cfp_until}。', { starts_at: info.next.starts_at, 0: word('pitch'), cfp_until: info.next.cfp_until })}<a href={info.next.url}>{word('pitchSubmit')}{t('（下一场）')}<NextIcon aria-hidden className="inline-block size-4 align-text-bottom" /></a></div>
            : <div className="text-sub text-muted-foreground">{t('{name}主题研讨会还没有排下一场，排了会在群里征稿。', { name: info.seminar.name })}</div>}
        </> : <>
          <div className="text-sub text-muted-foreground">{explain('pitch')}{tn('。研讨会已定为「{name}」；选本期的{0}，还没交的可以当场提交。下一期一开头的场次，可以用本期的{0}提前申请。', { name: info.seminar.name, 0: word('snapshot') })}</div>
          {applied.length > 0 && <div className="text-sub text-muted-foreground">{t('这一场已提交：')}{applied.map((s) => <span key={s.id}>{s.period}{tn('「{label}」第 {seq} 次{0}（{1}）{2}', { label: s.label, seq: s.seq, 0: wordLower('snapshot'), 1: STATUS[s.applied!] ?? s.applied, 2: <a href={`#/snapshot/${s.id}`}>{word('view')}</a> })}　</span>)}</div>}
          {others.length > 0 && <div className="text-sub text-muted-foreground">{t('在别的场次申请过的，这一场可以再申请：')}{others.map(({ s, o, key }) => <span key={key}>{t('「{label}」第 {seq} 次，{at}（{status}）', { label: s.label, seq: s.seq, at: o.at ?? t('还没排出场次'), status: STATUS[o.status] ?? o.status })}　</span>)}</div>}
          <Labeled id="apl-1" label={t('用哪一份{0}', { 0: wordLower('snapshot') })}>
              <SelectBox id="apl-1" required value={pick} onChange={(x) => setPick(x)} options={[...info.snapshots.filter((s) => !s.applied && !s.early).map((s): [string, string] => [s.id, `${s.period} ${t('· {label} · 第 {seq} 次{0}', { label: s.label, seq: s.seq, 0: wordLower('snapshot') })}`]), ...info.units.map((u): [string, string] => [`unit:${u.id}`, `${u.name} ${t('· 本期还没交，当场{0}', { 0: actName('submit', 'snapshot') })}`])]} /></Labeled>
          {!pick && <div className="text-sub text-muted-foreground">{t('本人还不在任何研究单元里，没有可以申请的阶段稿。阶段稿只由研究单元交，')}<a href="#/research/apply/new">{t('申请研究单元')}</a></div>}
          {inline && <>
            <SourceTabs mode={mode} setMode={(m) => { setMode(m); setErr(''); }} />
            {mode === 'aldine' ? <AldinePicker key={pick} pick={ald} setPick={setAld} history={hist} period={period} me={me}
                roster={(unit.roster ?? []).map((r): [string, string] => [r.id, r.name])} onAuthors={onAuthors} />
              : <><Labeled id="apl-2" label={<>{word('draft')}{t('的链接')}</>}>
              <Input id="apl-2" value={v.link} onChange={(e) => setV({ ...v, link: e.target.value })} required /></Labeled>
                {needsPdf(v.link) && <PdfUpload uploaded={false} setPdf={setPdf} />}</>}
            <Labeled id="apl-3" label={t('本期改了什么（选填）')}>
              <Textarea id="apl-3" rows={3} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={500} /></Labeled>
            <fieldset><legend className="mb-1 text-sub font-medium">{t('本期有改动的成员')}</legend>{(unit.roster ?? []).map((r) => <CheckLine key={r.id} checked={v.authors.includes(r.id)} onChange={(on) => setV({ ...v, authors: on ? [...v.authors, r.id] : v.authors.filter((x) => x !== r.id) })}>
              {r.name}{mode === 'aldine' && fromAldine.has(r.id) && <span className="ml-2 text-small text-muted-foreground">{t('Aldine 上有提交')}</span>}</CheckLine>)}</fieldset>
            {mode === 'link' ? <SharedCheck shared={v.shared} setShared={(b) => setV({ ...v, shared: b })} /> : <AldineNote />}
          </>}
        </>}
        {err && info && <Note tone="bad">{err}</Note>}
        {busy && <p role="status" className="text-sub text-muted-foreground">{busy}</p>}
      </form>
    </FormSheet>
  );
}
