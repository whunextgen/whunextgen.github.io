// 人员 › 招聘 › 待处理的一位：/recruit/<编号>。左边简历，右边资料和来信；看完三选一：约面试、不合适、先放着，办完自动到下一位。
// 约面试先定方向（带出面试官），信给人看过再发；不面试直接送决定、本人放弃在「决定」一段。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { cn } from 'cn';
import { rpc, useViews, type Me } from '../../api';
import { can as has, day } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { openPdf, type PdfDoc } from '../../pdfview';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { CollectionLinkDialog } from '../../pages/hr/CollectionLinkDialog';
import { FieldInput, FormSheet, Loading, notify } from '../kit';
import { ActHost, NavRow, Primary, type ListAct } from '../list';
import { Group } from '../group';
import { Blank, Btn, Facts, SectionHead } from '../split';
import { INTAKE_KINDS, type Tpl, type TplDefault } from './candActs';
import { candBody, candFields, candHref, useCan, useRead, type CandCard, type CandFile, type CandList } from './data';
import { Mails, Screening, Upload } from './CandidatePage';
import type { Talent } from './RecruitPage';

type C = NonNullable<CandCard['candidate']>;
const NONAME = '未填姓名', named = (c: C) => c.name !== NONAME;
const kindOf = (c: C, k: string | null) => k ?? ({ 博士: 'phd', 直博: 'phd', 学硕: 'master', 专硕: 'master', 预推免: 'master', 研究助理: 'ra', 研究实习: 'ri' } as Record<string, string>)[c.apply_kind] ?? '';

export function Review({ me, card, reload }: { me: Me; card: CandCard; reload: () => void }) {
  const c = card.candidate!, mobile = useIsMobile(), hr = has(me, 'hr.manage'), files = card.files ?? [];
  const { can, reload: again } = useCan('candidate', c.id);
  const list = useRead<CandList>('candidate_list', { filter: { status: 'new', limit: 500 } }), ex = useViews<{ tpl: { key: string; enabled: boolean }[]; talent: Talent[] }>({ tpl: ['hr_mail_tpl'], talent: ['hr_talent', { id: c.id }] });
  const [act, setAct] = useState<ListAct | null>(null), [asking, setAsking] = useState(false), [link, setLink] = useState('');
  useEffect(() => { window.scrollTo(0, 0); }, []);
  const rows = list.data?.rows ?? [], at = rows.findIndex((x) => x.id === c.id);
  // 下一位：名单里排在后面的；到底了从头再来；只剩这一位就回名单
  const following = [...rows.slice(at + 1), ...rows.slice(0, Math.max(0, at))][0];
  const next = () => go(following ? candHref(following.id) : candHref(), true);
  const edit = (hint?: string) => setAct({ title: named(c) ? t('修改{0}的资料', { 0: c.name }) : t('补上资料'), hint, submitLabel: t('保存'), fields: candFields({ ...c, name: named(c) ? c.name : '' }), run: (v) => rpc('save_candidate', candBody(c.id, v)).then(() => { reload(); again(); }) });
  const letter = ex.data?.tpl.find((x) => x.key === 'hr_mail_tpl_decline')?.enabled && c.email;
  const reject: ListAct = { title: t('{0}不合适', { 0: named(c) ? c.name : t('这位') }), submitLabel: t('不合适'), hint: letter ? t('记为不录用，并给本人发不录用的信（正文在「设置 › 招聘」）。') : t('记为不录用，不发信。'), fields: [{ name: 'note', label: t('原因'), type: 'area' }],
    run: (v) => rpc('set_candidate_status', { id: c.id, status: 'reject', note: v.note }).then(() => { notify.ok(t('已登记不录用')); next(); }) };
  const hold = () => rpc('candidate_hold', { id: c.id }).then(() => { notify.ok(t('先放着，排到最后')); next(); }).catch(notify.err);
  const invite = () => (named(c) && c.email ? setAsking(true) : edit(t('约面试前先补上姓名和邮箱。')));
  const other = card.mails.find((m) => m.dir === 'in' && m.kind === 'apply');
  // 看着不像申请的，「不是申请」放到最前面那一行
  const unsure = hr && !!other && card.letter != null;
  const notApply: ListAct = { title: t('这封信不是申请？'), submitLabel: t('不是申请'), hint: t('按这封信建的申请人一起去掉，同一组往来以后的信也不再算申请。信还在「设置 › 招聘」的邮件库里，可以改回来。'), fields: [], run: () => rpc('hr_mail_set_kind', { id: other!.id, kind: 'other' }).then(() => { notify.ok(t('已改为不是申请')); next(); }) };
  useToolbar({ title: named(c) ? c.name : t('未填姓名'), back: { label: t('招聘'), href: candHref() }, status: [t(c.apply_kind), at >= 0 && t('待处理第 {0} 位，共 {1} 位', { 0: at + 1, 1: rows.length }), card.held && t('放着的')].filter(Boolean).join(' · '),
    primary: hr ? <Primary onClick={invite}>{t('约面试')}</Primary> : undefined }, [c.revision, c.name, c.email, at, rows.length, hr, mobile]);

  const about = <>
    <div className="flex flex-wrap items-center gap-2">
      {can('不录用') && <Btn onClick={() => setAct(reject)}>{t('不合适')}</Btn>}{can('candidate_hold') && <Btn onClick={hold}>{t('先放着')}</Btn>}{unsure && <Btn onClick={() => setAct(notApply)}>{t('不是申请')}</Btn>}
      {can('save_candidate') && <span className="ml-auto"><Btn onClick={() => edit()}>{t('修改资料')}</Btn></span>}
    </div>
    <Facts className="mt-3" rows={[[t('申请岗位'), t(c.apply_kind)], [t('学校'), c.origin], [t('学历'), c.edu && t(c.edu)], [t('毕业时间'), c.grad_time], [t('研究方向'), c.direction], [t('意向方向'), c.track && t(c.track)], [t('邮箱'), c.email], [t('电话'), c.phone], [t('来源'), c.source], [t('登记日期'), day(c.entered_on)], [t('发表与经历'), c.pubs],
      [t('同名的申请人'), !!card.twins?.length && <span className="flex flex-col">{card.twins.map((x) => <a key={x.id} className="text-brand hover:underline" href={candHref(x.id)}>{[x.name, x.origin, t(x.label)].filter(Boolean).join(' · ')}</a>)}</span>]]} />
    <Screening card={card} />
  </>;
  const mails = <>
    {card.mails.length > 0 && <><SectionHead actions={hr && other && !unsure && <Btn onClick={() => setAct(notApply)}>{t('不是申请')}</Btn>}>{t('来信')}</SectionHead><Mails card={card} files={[]} setAct={setAct} first={card.mails.find((m) => m.dir === 'in')?.id} /></>}
    {!card.mails.length && c.email_text && <><SectionHead>{t('来信')}</SectionHead><Group><p className="px-3.5 py-3 text-sub leading-relaxed break-words whitespace-pre-wrap">{c.email_text}</p></Group></>}
    <div className="mt-5"><Group><NavRow title={t('决定和经过')} sub={t('不用面试的直接送决定；本人放弃')} href={candHref(c.id, 'decision')} /></Group></div>
  </>;
  const resume = <Resume files={files} link={c.resume_link ?? null} upload={hr && <Upload talent={ex.data?.talent[0]} reload={() => { reload(); ex.reload(); }} />} />;
  return <>
    {mobile ? <div className="space-y-5 pt-2 pb-6">{about}{resume}<div>{mails}</div></div>
      : <div className="mx-auto grid max-w-[1320px] grid-cols-[minmax(0,7fr)_minmax(320px,5fr)] items-start gap-6 pt-4 pb-8">
        {resume}<div className="min-w-0">{about}{mails}</div></div>}
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => {}} />
    {asking && <InviteSheet c={c} was={card.intake_kind} onClose={() => setAsking(false)} onDone={(token) => { setAsking(false); if (token) setLink(`${location.origin}/#/hr-form/${token}`); else { notify.ok(t('已排队发送')); next(); } }} />}
    {link && <Legacy><CollectionLinkDialog link={link} onClose={() => { setLink(''); next(); }} /></Legacy>}
  </>;
}

// ---------- 简历：PDF 和图片在页内看，其他格式给下载 ----------
interface Blob64 { filename: string; mime: string; base64: string }
const inline = (f: CandFile) => /^(application\/pdf|image\/)/.test(f.mime);
function Resume({ files, link, upload }: { files: CandFile[]; link: string | null; upload: ReactNode }) {
  const [id, setId] = useState(files[0]?.id ?? ''), f = files.find((x) => x.id === id) ?? files[0];
  const [url, setUrl] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    if (!f) return;
    let off = false, made = '';
    setUrl(''); setError('');
    rpc('hr_read_attachment', { id: f.id }).then((a: Blob64 | null) => {
      if (off) return;
      if (!a) { setError(t('附件不存在')); return; }
      made = URL.createObjectURL(new Blob([Uint8Array.from(atob(a.base64), (x) => x.charCodeAt(0))], { type: a.mime })); setUrl(made);
    }).catch((e: Error) => { if (!off) setError(e.message); });
    return () => { off = true; if (made) URL.revokeObjectURL(made); };
  }, [f?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const out = link && <a className="inline-flex items-center gap-1 text-sub text-brand hover:underline" href={link} target="_blank" rel="noreferrer">{t('打开简历链接')}<ExternalLink aria-hidden className="size-3.5" /></a>;
  if (!f) return <Blank action={upload}>{out || t('没有附件。')}</Blank>;
  return <section aria-label={t('简历')} className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      {files.length > 1 ? files.map((x) => <button key={x.id} type="button" aria-pressed={x.id === f.id} onClick={() => setId(x.id)} className={cn('min-h-8 max-w-full rounded-lg px-3 py-1 text-left text-sub break-all', x.id === f.id ? 'bg-[var(--zz-fill-2)] font-medium' : 'hover:bg-[var(--zz-fill)]')}>{x.filename}</button>)
        : <span className="min-w-0 px-1 text-sub break-all text-muted-foreground">{f.filename}</span>}
      <span className="ml-auto flex items-center gap-3">{upload}{out}{url && <a className="text-sub text-brand hover:underline" href={url} download={f.filename}>{t('下载')}</a>}</span>
    </div>
    {error ? <Blank>{error}</Blank> : !inline(f) ? <Blank>{t('这种格式不能在页内看，请下载。')}</Blank> : !url ? <Loading error={null} />
      : f.mime === 'application/pdf' ? <Pages url={url} /> : <img src={url} alt={f.filename} className="w-full rounded-xl ring-1 ring-[var(--zz-sep)]" />}
  </section>;
}
// 一页接一页，按这一栏的宽度画
function Pages({ url }: { url: string }) {
  const [doc, setDoc] = useState<PdfDoc | null>(null), [bad, setBad] = useState(false);
  useEffect(() => { let off = false; openPdf(url).then((d) => !off && setDoc(d), () => !off && setBad(true)); return () => { off = true; }; }, [url]);
  if (bad) return <Blank>{t('这份 PDF 打不开，请下载后看。')}</Blank>;
  if (!doc) return <Loading error={null} />;
  return <div className="space-y-3">{Array.from({ length: Math.min(doc.numPages, 30) }, (_, i) => <Page key={i} doc={doc} n={i + 1} />)}</div>;
}
function Page({ doc, n }: { doc: PdfDoc; n: number }) {
  const cv = useRef<HTMLCanvasElement>(null), [bad, setBad] = useState(false);
  useEffect(() => {
    let off = false, task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    void (async () => {
      const pg = await doc.getPage(n), el = cv.current; if (off || !el) return;
      const one = pg.getViewport({ scale: 1 }), w = Math.min(2400, el.clientWidth * Math.max(2, window.devicePixelRatio || 1)), vp = pg.getViewport({ scale: w / one.width });
      el.width = Math.floor(vp.width); el.height = Math.floor(vp.height);
      task = pg.render({ canvasContext: el.getContext('2d')!, viewport: vp }); await task!.promise;
    })().catch(() => { if (!off) setBad(true); });
    return () => { off = true; task?.cancel(); };
  }, [doc, n]);
  return bad ? <Blank>{t('第 {0} 页没有画出来，请下载后看。', { 0: n })}</Blank> : <canvas ref={cv} role="img" aria-label={t('简历第 {0} 页', { 0: n })} className="block h-auto w-full rounded-xl bg-white ring-1 ring-[var(--zz-sep)]" />;
}

// ---------- 约面试 ----------
interface Dir { code: string; name: string; judges: string[] }
const BODY = '{{姓名}}同学，你好！\n看过你的申请，想约你做一次线上面试。请点下面的链接，选未来十天里方便的时间（北京时间）：\n{{时间收集链接}}\n选好后我们会再发信确认时间和会议链接。';
function InviteSheet({ c, was, onClose, onDone }: { c: C; was: string | null; onClose: () => void; onDone: (token?: string) => void }) {
  const dirs = useRead<Dir[]>('interview_directions', {}), data = useViews<{ tpl: Tpl[]; def: TplDefault[] }>({ tpl: ['hr_template'], def: ['hr_invitation_default'] });
  const [v, setV] = useState({ kind: kindOf(c, was), direction: '', send: 'mail', subject: '', body: '' }), [typed, setTyped] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const set = (k: keyof typeof v) => (x: string) => { setV((o) => ({ ...o, [k]: x })); if (k === 'body') setTyped(true); };
  const list = dirs.data ?? [], picked = list.find((d) => d.code === v.direction), short = !!picked && picked.judges.length < 2;
  // 意向方向对得上的先选好
  useEffect(() => { const d = list.find((x) => x.name === c.track); if (d) setV((o) => ({ ...o, direction: o.direction || d.code })); }, [dirs.data]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 正文按岗位的默认模板带出，没配的用通用的；自己改过的不再换
  const preset = data.data?.tpl.find((m) => m.id === data.data!.def.find((d) => d.kind === v.kind)?.template_id)?.body ?? BODY;
  useEffect(() => { if (!typed) setV((o) => ({ ...o, subject: o.subject || '科研面试邀约', body: preset.split('{{姓名}}').join(c.name) })); }, [preset, typed]);   // eslint-disable-line react-hooks/exhaustive-deps
  const mail = v.send === 'mail';
  const run = async () => {
    if (!v.kind) return setError(t('请选择申请岗位'));
    if (!picked) return setError(t('请选择面试方向'));
    if (short) return setError(t('{0}方向凑不齐两位面试官，先去「设置 › 招聘」加上。', { 0: picked.name }));
    setBusy(true); setError('');
    try { const r = await rpc('candidate_invite', { id: c.id, revision: c.revision, direction: v.direction, kind: v.kind, subject: v.subject, body: v.body, base_url: location.origin, send: mail }) as { token?: string }; onDone(mail ? undefined : r.token); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return <FormSheet open onClose={() => { if (!busy) onClose(); }} title={t('约{0}面试', { 0: c.name })} detent="full" wide onDone={run} doneLabel={mail ? t('发信约面试') : t('生成链接')} busy={busy} doneDisabled={!data.data || !dirs.data}>
    <div className="space-y-4 pt-1">
      <FieldInput f={{ name: 'kind', label: t('申请岗位'), options: INTAKE_KINDS }} value={v.kind} set={set('kind')} />
      <div><FieldInput f={{ name: 'direction', label: t('面试方向'), options: list.map((d) => [d.code, d.name]) }} value={v.direction} set={set('direction')} />
        {picked && <p className="mt-1.5 px-1 text-small text-muted-foreground">{picked.judges.length > 0 && t('面试官：{0}。', { 0: picked.judges.join(t('、')) })}{short && <>{t('一面要两位，还差 {n} 位。', { n: 2 - picked.judges.length })}<a className="text-brand hover:underline" href="#/admin/recruit">{t('去「设置 › 招聘」加面试官')}</a></>}</p>}</div>
      <FieldInput f={{ name: 'send', label: t('怎么给本人'), type: 'radio', options: [['mail', t('由招聘邮箱发到 {0}', { 0: c.email ?? '' })], ['link', t('只要链接，自己转给本人')]] }} value={v.send} set={set('send')} />
      {mail && <><FieldInput f={{ name: 'subject', label: t('标题') }} value={v.subject} set={set('subject')} />
        <div><FieldInput f={{ name: 'body', label: t('正文'), type: 'area' }} value={v.body} set={set('body')} /><p className="mt-1.5 px-1 text-small text-muted-foreground">{t('{{时间收集链接}} 发出时换成他本人的链接。')}</p></div></>}
      {error && <p role="alert" className="px-1 text-sub text-destructive">{error}</p>}
    </div>
  </FormSheet>;
}
