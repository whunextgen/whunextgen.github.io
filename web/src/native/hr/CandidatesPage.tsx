// 招录 › 招聘：候选人库，可排序的表，点一行进这个人的页（/hire/candidate/<编号>）；给候选人的信是另一段。主操作是登记候选人。
// 登记 → 推荐加入（转「加入」申请）或不录用、放弃、待定。只有 recruit.manage 能看
import { useState, type ReactNode } from 'react';
import { useRoute } from '@/app/Shell';
import { rpc, useViews, type Me } from '../../api';
import { go } from '../../bridge';
import { can, day, type Field } from '../../ui';
import { t } from '../../i18n';
import { ActDialog, Loading, Segmented } from '../kit';
import type { SheetAct } from '../list';
import { Blank, Btn } from '../split';
import { DataTable } from '../table';
import { PrimaryBtn, useFinBar } from '../finance/kit';
import { ObjPage, Wide, pick } from './bits';

type Status = 'new' | 'hold' | 'offer' | 'reject' | 'withdrawn';
interface Cand { id: string; seq: number; name: string; email: string | null; phone: string | null; edu: string | null; grad_time: string | null; origin: string | null; direction: string | null;
  pubs: string | null; apply_kind: string; source: string | null; track: string | null; email_text: string | null; resume_link: string | null; resume_score: string | null; entered_on: string;
  status: Status; decision_note: string | null; decided_by_name: string | null; admission_status: string | null; legacy_note: string | null; legacy_from: string | null }
interface MailTpl { key: string; label: string; sort: number; subject: string | null; body: string; draft: string; enabled: boolean }
interface Act { title: string; hint?: string; fields: Field[]; submit?: string; run: (v: Record<string, string>) => Promise<unknown> }

const ST: Record<Status, string> = { new: t('待处理'), hold: t('待定'), offer: t('已推荐加入'), reject: t('不录用'), withdrawn: t('放弃') };
const KINDS = ['博士', '直博', '学硕', '专硕', '预推免', '研究助理', '研究实习', '访问学者', '夏令营', '训练营', '其他'];
const ADM: [string, string][] = [['phd', t('博士研究生')], ['postdoc', t('博士后')], ['ra', t('研究助理')], ['master', t('硕士研究生')], ['ri', t('研究实习生')], ['visitor', t('访问学生')]];
const ADM_ST: Record<string, string> = { pending: t('待人事确认'), voting: t('联席会议表决中'), recommended: t('待中心负责人决定'), admitted: t('已建档'), declined: t('未通过'), withdrawn: t('已撤回') };
const admKind = (k: string) => (k === '博士' || k === '直博' ? 'phd' : k === '研究助理' ? 'ra' : k === '访问学者' ? 'visitor' : ['学硕', '专硕', '预推免'].includes(k) ? 'master' : 'ri');
const opt = (v: string | null | undefined) => v ?? '';

const href = (id: string) => `#/hire/candidate/${id}`;

export function NativeCandidates({ me, id: sel }: { me: Me; id: string }) {
  const { data, error, reload } = useViews<{ cands: Cand[]; tpl: MailTpl[] }>({ cands: ['candidate'], tpl: ['hr_mail_tpl'] });
  const mail = new URLSearchParams(useRoute().split('?')[1] ?? '').get('f') === 'mail';
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const [act, setAct] = useState<Act | null>(null);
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
    run: async (v) => { const id = await rpc('save_candidate', { id: c?.id ?? null, ...v, entered_on: v.entered_on || null }); go(href(String(id))); } });
  const waiting = (data?.cands ?? []).filter((c) => c.status === 'new').length;
  useFinBar({ status: data ? t('{0} 人待处理', { 0: waiting }) : undefined, primary: data ? <PrimaryBtn onClick={() => setAct(candAct())}>{t('登记候选人')}</PrimaryBtn> : undefined }, [!!data, waiting]);
  if (!data) return <Loading error={error} />;
  const cur = data.cands.find((c) => c.id === sel);
  const rows = data.cands.filter((c) => (status === 'open' ? ['new', 'hold'].includes(c.status) : !status || c.status === status) && (!kind || c.apply_kind === kind)
    && (!text || [c.name, c.origin, c.direction, c.email].some((x) => x?.includes(text)))).sort((a, b) => b.entered_on.localeCompare(a.entered_on) || b.seq - a.seq);
  const does = (label: string, a: Act): SheetAct => ({ label, onClick: () => setAct(a) });
  const acts = (c: Cand): SheetAct[] => [...(c.resume_link ? [{ label: t('打开简历'), href: c.resume_link }] : []), ...(['offer', 'reject', 'withdrawn'].includes(c.status) ? [] : [
    does(t('推荐加入'), { title: t('推荐 {name} 加入', { name: c.name }), submit: t('提交加入申请'), hint: t('以你的名义提交「加入」申请：博士研究生、博士后、研究助理须在年度名额内，自动列入联席会议议程表决；其余由人事确认建档。加入即为 RI，以后走成长主线的考核。'),
      fields: [{ name: 'kind', label: t('加入类别'), options: ADM, value: admKind(c.apply_kind) }, { name: 'intro', label: t('推荐理由（研究兴趣、已有工作、拟参与的课题或研究单元）'), type: 'area' }], run: (v) => rpc('offer_candidate', { id: c.id, kind: v.kind, intro: v.intro }) }),
    ...(can(me, 'hr.manage') ? [does(t('进入人事招录'), { title: t('打开人事筛选与面试'), fields: [], submit: t('打开人才资料'), run: async () => { const id = await rpc('hr_open_candidate_intake', { candidate: c.id }); location.hash = '/hire?case=' + id; } })] : []),
    does(t('修改资料'), candAct(c)),
    does(t('其他结论'), { title: t('定结论：{name}', { name: c.name }), hint: t('不录用：人才库和面试流程同步关闭，经招聘邮箱给候选人发结果信。候选人放弃：同步关闭，不发信。待定：暂停发面试邀约。'),
      fields: [{ name: 'status', label: t('结论'), options: [['hold', t('待定')], ['reject', t('不录用')], ['withdrawn', t('候选人放弃')], ['new', t('改回待处理')]], value: 'hold' }, { name: 'note', label: t('原因（不录用、放弃须写）'), type: 'area', required: false }],
      run: (v) => rpc('set_candidate_status', { id: c.id, status: v.status, note: v.note || null }) })])];
  const facts = (c: Cand): [string, ReactNode][] => [[t('状态'), c.status === 'offer' && c.admission_status ? `${ST.offer} · ${ADM_ST[c.admission_status] ?? c.admission_status}` : ST[c.status]],
    [t('结论说明'), c.decision_note ? `${c.decision_note}${c.decided_by_name ? t('（{decided_by_name}）', { decided_by_name: c.decided_by_name }) : ''}` : null],
    [t('申请类别'), c.apply_kind], [t('学历'), c.edu], [t('毕业时间'), c.grad_time], [t('生源'), c.origin], [t('方向'), c.direction], [t('意向方向'), c.track], [t('来源'), c.source], [t('邮箱'), c.email], [t('电话'), c.phone],
    [t('录入日期'), day(c.entered_on)], [t('简历分'), c.resume_score], [t('简历附件'), c.legacy_from ? t('在飞书「简历管理 › {0}」', { 0: c.legacy_from }) : null], [t('发表与经历'), c.pubs], [t('邮件原文'), c.email_text], [t('飞书导入记录'), c.legacy_note]];
  const canEdit = me.role === 'director' || can(me, 'recruit.manage');
  const dialog = act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.submit} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />;
  const back = { label: t('招聘'), href: '#/hire/candidate' };
  if (cur) return <><ObjPage title={cur.name} sub={[cur.apply_kind, cur.origin].filter(Boolean).join(' · ')} facts={facts(cur)} acts={acts(cur)} back={back} />{dialog}</>;
  if (sel) return <Blank action={<Btn href="#/hire/candidate">{t('返回招聘')}</Btn>}>{t('候选人不存在或无权查看。')}</Blank>;
  const letterAct = (x: MailTpl): Act => ({ title: t('确认正文：{label}', { label: t(x.label) }), submit: t('保存'),
    hint: `${x.enabled ? t('清空正文即停发这类信。') : t('下面先填好了建议正文，改好后保存即启用。')}${t('正文里可用 {{姓名}}，时间信还可用 {{轮次}}、{{时间}}、{{会议链接}}。')}`,
    fields: [{ name: 'subject', label: t('标题'), value: x.subject ?? '' }, { name: 'body', label: t('正文'), type: 'area', required: false, value: x.body || x.draft }], run: (v) => rpc('set_hr_mail_tpl', { key: x.key, subject: v.subject, body: v.body }) });
  return (
    <Wide>
      {data.tpl.length > 0 && <Segmented value={mail ? 'mail' : 'list'} onChange={(k) => go(k === 'mail' ? '#/hire/candidate?f=mail' : '#/hire/candidate', true)} options={[['list', t('候选人')], ['mail', t('给候选人的信')]]} label={t('招聘的分段')} className="mb-3 max-md:w-full" />}
      {mail && data.tpl.length > 0 ? <>
        <DataTable label={t('给候选人的信')} rows={[...data.tpl].sort((a, b) => a.sort - b.sort)} id={(x) => x.key} cols={[
          { key: 'label', label: t('信'), main: true, cell: (x) => t(x.label), sort: (x) => x.label }, { key: 'subject', label: t('标题'), wrap: true, cell: (x) => x.subject ?? '—', sort: (x) => x.subject },
          { key: 'on', label: t('状态'), cell: (x) => (x.enabled ? t('已启用') : t('正文待确认')), sort: (x) => Number(x.enabled) }, ...(canEdit ? [{ key: 'do', label: '', right: true, cell: (x: MailTpl) => <Btn onClick={() => setAct(letterAct(x))}>{x.enabled ? t('改正文') : t('确认正文')}</Btn> }] : []),
        ]} phoneRow={(x) => <div className="flex min-h-14 items-center gap-3 px-3.5 py-2"><span className="min-w-0 flex-1"><span className="block text-body">{t(x.label)}</span><span className="block text-small text-muted-foreground">{x.enabled ? t('已启用') : t('正文待确认')}</span></span>{canEdit && <Btn onClick={() => setAct(letterAct(x))}>{x.enabled ? t('改正文') : t('确认正文')}</Btn>}</div>} />
        <p className="mt-2 px-1 text-small text-muted-foreground">{t('正文确认后才发')}</p></> : <>
        <div className="mb-3 grid grid-cols-2 gap-2 md:flex">
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('姓名、学校、方向、邮箱')} aria-label={t('搜索候选人')} className={`${pick} col-span-2 md:flex-1`} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('按状态筛选')} className={pick}><option value="open">{t('待处理与待定')}</option><option value="">{t('全部')}</option>{(Object.keys(ST) as Status[]).map((s) => <option key={s} value={s}>{ST[s]}</option>)}</select>
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('按申请类别筛选')} className={pick}><option value="">{t('全部类别')}</option>{KINDS.map((k) => <option key={k} value={k}>{t(k)}</option>)}</select>
        </div>
        {rows.length === 0 ? <Blank action={data.cands.length ? <Btn onClick={() => { setText(''); setKind(''); setStatus(''); }}>{t('看全部候选人')}</Btn> : <Btn onClick={() => setAct(candAct())}>{t('登记候选人')}</Btn>}>{data.cands.length ? t('没有符合条件的候选人。') : t('还没有候选人。')}</Blank>
          : <DataTable label={t('候选人')} rows={rows} id={(c) => c.id} href={(c) => href(c.id)} initial={['on', 'desc']} cols={[
            { key: 'name', label: t('姓名'), main: true, cell: (c) => c.name, sort: (c) => c.name }, { key: 'kind', label: t('申请类别'), cell: (c) => t(c.apply_kind), sort: (c) => c.apply_kind },
            { key: 'origin', label: t('生源'), wrap: true, cell: (c) => c.origin ?? '—', sort: (c) => c.origin }, { key: 'dir', label: t('方向'), wrap: true, wide: true, cell: (c) => c.direction ?? '—', sort: (c) => c.direction },
            { key: 'st', label: t('状态'), cell: (c) => ST[c.status], sort: (c) => Object.keys(ST).indexOf(c.status) }, { key: 'on', label: t('录入日期'), right: true, cell: (c) => day(c.entered_on), sort: (c) => c.entered_on },
          ]} phone={(c) => ({ title: c.name, sub: [c.apply_kind, c.origin, c.direction].filter(Boolean).join(' · '), value: <>{ST[c.status]}<br />{day(c.entered_on)}</> })} />}</>}
      {dialog}
    </Wide>
  );
}
