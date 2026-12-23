// 入职：左边是人，右边是这一次入职的五步，当前这一步要办的事排在最上面；地址 /onboard/<编号>。主操作随选中的那个人这一步变，没有要点的就是「发起入职」。
// 数据、权限与函数与 pages/hr/Onboarding.tsx 相同
import { useState, type FormEvent } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { rpc, useViews, type Me } from '../../api';
import { go } from '../../bridge';
import { can } from '../../ui';
import { t } from '../../i18n';
import { PendingWork, f, time, type Row } from '../../pages/hr/shared';
import { CollectionLinkDialog } from '../../pages/hr/CollectionLinkDialog';
import { PersonalForm, hrRequest } from '../../pages/hr/PersonalForm';
import { Loading } from '../kit';
import { Group, GroupRow } from '../group';
import { Blank, Btn, Facts, SectionHead } from '../split';
import { FinTabs, ListGroup, ListRow, ObjTitle, PrimaryBtn, Split, Timeline, useFinBar } from '../finance/kit';
import { Wide, useHrAct } from './bits';

const STAGES: [string, string][] = [['notification', t('通知录用结果')], ['accounts', t('本人飞书登录')], ['profile', t('本人完善资料')], ['contract', t('签署合同')], ['completed', t('入职完成')]];
const MAX = 8 * 1024 * 1024;
const base64 = (file: File) => new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => fail(Error(t('无法读取文件'))); r.readAsDataURL(file); });
type Run = (fn: () => Promise<unknown>) => Promise<void>;

// 协议、保密承诺：已传的可下载，合同这一步可以传
function MaterialFile({ item, kind, label, run }: { item: Row; kind: string; label: string; run: Run }) {
  const [busy, setBusy] = useState(false);
  const filename = item[kind + '_filename'], endpoint = '/api/hr/onboarding-material';
  const download = () => void run(async () => {
    const file = await hrRequest(endpoint + '?' + new URLSearchParams({ id: item.id, kind }));
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], { type: 'application/pdf' }));
    const link = document.createElement('a'); link.href = url; link.download = file.filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 30000); });
  return <GroupRow className="flex-wrap">
    <span className="min-w-0 flex-1">{label} PDF{filename && <span className="block text-small break-all text-muted-foreground">{filename}</span>}</span>
    {filename && <Btn onClick={download}>{t('下载')}</Btn>}
    {item.stage === 'contract' && <input aria-label={label + ' PDF'} type="file" accept=".pdf,application/pdf" disabled={busy} className="max-w-full text-sub" onChange={(e) => {
      const input = e.currentTarget, file = input.files?.[0]; if (!file) return;
      setBusy(true);
      void run(async () => { if (file.size > MAX) throw Error(t('只接受 8MB 以内的 PDF')); await hrRequest(endpoint, { id: item.id, kind, revision: item.revision, filename: file.name, base64: await base64(file) }); }).finally(() => { input.value = ''; setBusy(false); }); }} />}
  </GroupRow>;
}

export function NativeOnboard({ me, id }: { me: Me; id: string }) {
  return <FinTabs tabs={[['on', t('入职')]]} value="on" onChange={() => {}} label={t('入职')}><OnboardBody me={me} selected={id} /></FinTabs>;
}

function OnboardBody({ me, selected }: { me: Me; selected: string }) {
  const mobile = useIsMobile();
  const { data, error, reload } = useViews<{ items: Row[]; status: Row[]; pending: Row[]; people: Row[] }>({ people: ['person'], items: ['hr_onboarding'], status: ['hr_personal_status'], pending: ['hr_pending_account'] });
  const [link, setLink] = useState(''), [sent, setSent] = useState(false), [form, setForm] = useState(false);
  const [file, setFile] = useState<File | null>(null), [start, setStart] = useState(''), [end, setEnd] = useState(''), [busy, setBusy] = useState(false);
  const a = useHrAct(reload), hr = can(me, 'hr.manage'), starter = hr && can(me, 'people.manage');
  const doing = (data?.items ?? []).filter((x) => x.stage !== 'completed').length;
  const begin = () => a.setAct({ title: t('从人员档案办理入职'), hint: t('复用已有档案，不重复建人。已存在入职事项时直接打开原事项。尚未建档的请先在人员档案登记。'),
    fields: [f('person', t('人员档案'), { options: (data?.people ?? []).filter((p) => ['active', 'offroll'].includes(p.status)).map((p): [string, string] => [p.id, p.name]) })], run: async (v) => { go('#/onboard/' + String(await rpc('hr_start_person_onboarding', { person: v.person }))); } });
  const items = data?.items ?? [], open = items.filter((x) => x.stage !== 'completed'), closed = items.filter((x) => x.stage === 'completed');
  const o = items.find((x) => x.id === selected) ?? (items.length === 1 && !hr ? items[0] : mobile ? undefined : [...open, ...closed][0]);
  const own = !!o && o.owner_id === me.id && hr, at = STAGES.findIndex(([k]) => k === o?.stage);
  const ready = !!o && o.agreement_status === 'signed' && o.confidentiality_status === 'signed' && o.personnel_confirmed;
  const action = (name: string, values: Row = {}) => rpc('hr_onboarding_action', { id: o!.id, action: name, data: values, revision: o!.revision });
  const linkAct = () => a.setAct({ title: t('关联新人已登录的账号'), hint: t('请先核对姓名和邮箱确为该新人本人。仅关联当前入职档案，不授予额外权限。'),
    fields: [f('user_id', t('待确认账号'), { options: (data?.pending ?? []).map((u): [string, string] => [u.id, `${u.name} · ${u.email || t('未提供邮箱')}`]) })], run: (v) => action('link_account', v) });
  const checkAct = () => o && a.setAct({ title: t('确认入职材料'), hint: t('请核对已签署的协议、保密承诺及现有人员档案，通过后可上传合同。'),
    fields: [f('agreement', t('协议'), { options: [['pending', t('待签署')], ['signed', t('已签署')]], value: o.agreement_status }), f('confidentiality', t('保密承诺'), { options: [['pending', t('待签署')], ['signed', t('已签署')]], value: o.confidentiality_status }),
      f('personnel', t('人员档案'), { options: [['pending', t('待核对')], ['confirmed', t('已核对确认')]], value: o.personnel_confirmed ? 'confirmed' : 'pending' })],
    run: (v) => rpc('hr_onboarding_confirm_materials', { id: o.id, agreement: v.agreement, confidentiality: v.confidentiality, personnel: v.personnel === 'confirmed', revision: o.revision }) });
  // 这一步的主操作：没有要点的（等本人办、上传合同在表单里交）就是发起入职
  const main: [string, () => void] | null = !o ? null : o.stage === 'notification' && own ? [t('已通知录用结果'), () => void a.run(() => action('notified'))]
    : o.stage === 'accounts' && own && data!.pending.length > 0 ? [t('关联账号'), linkAct] : o.stage === 'profile' && o.user_id === me.id ? [t('填写入职资料'), () => setForm(true)] : o.stage === 'contract' && own && !ready ? [t('登记核对结果'), checkAct] : null;
  useFinBar({ status: data ? t('{0} 人在办', { 0: doing }) : undefined, primary: main ? <PrimaryBtn onClick={main[1]}>{main[0]}</PrimaryBtn> : data && starter ? <PrimaryBtn onClick={begin}>{t('发起入职')}</PrimaryBtn> : undefined }, [data, starter, doing, main?.[0], o?.id]);
  if (!data) return <Loading error={error} />;
  const row = (x: Row) => <ListRow key={x.id} title={x.name} sub={t('{0} 创建', { 0: time(x.created_at) })} value={STAGES.find(([k]) => k === x.stage)?.[1]} selected={o?.id === x.id} href={'#/onboard/' + x.id} />;
  const list = <>{main && starter && <div className="mb-3 px-1"><Btn onClick={begin}>{t('发起入职')}</Btn></div>}{open.length > 0 && <ListGroup title={t('在办')}>{open.map(row)}</ListGroup>}{closed.length > 0 && <ListGroup title={t('已完成')}>{closed.map(row)}</ListGroup>}</>;
  if (items.length === 0) return <Wide>{a.error}<Blank action={starter ? <Btn onClick={begin}>{t('发起入职')}</Btn> : <Btn href="#/">{t('回首页')}</Btn>}>{t('没有在办的入职。通过二面的人在「招录 › 面试」里点「办理入职」。')}</Blank>{a.dialog}</Wide>;
  if (!o) return <>{a.error}<Split open={false} list={list} detail={null} />{a.dialog}</>;

  const upload = (e: FormEvent) => { e.preventDefault(); if (!file || busy) return; setBusy(true);
    a.run(async () => { await hrRequest('/api/hr/contract', { id: o.id, revision: o.revision, filename: file.name, base64: await base64(file), start, end }); setFile(null); }).finally(() => setBusy(false)); };
  const input = 'mt-1 block h-10 w-full rounded-lg bg-[var(--zz-fill)] px-3 text-body';
  // 当前这一步：一句话说要做什么，次要的办法是按钮，主要的一个在工具栏
  const now: [string, { label: string; onClick?: () => void; href?: string }[]] = o.stage === 'notification' ? [own ? t('请实际通知候选人录用结果，再登记完成。这里不代发邮件或飞书。') : t('等待人事通知录用结果。'), []]
    : o.stage === 'accounts' ? (own ? [`${t('先协助新人加入组织飞书，再请本人打开中台点「飞书登录」。姓名和招聘邮箱对得上的自动关联；对不上的在下面核对。')}${data.pending.length ? t('现有 {0} 个待确认的账号。', { 0: data.pending.length }) : t('暂无待确认的飞书登录账号。')}`, [{ label: t('刷新登录关联状态'), onClick: reload }]] : [t('等待本人用飞书登录。'), []])
    : o.stage === 'profile' ? [t('等待新人本人完善资料，提交后由人事核对协议、保密承诺和档案。'), own ? [{ label: t('生成备用收集链接'), onClick: () => void a.run(async () => { const b = await hrRequest('/api/hr/personal-link', { person: o.person_id }); setLink(location.origin + '/#/hr-personal/' + b.token); setSent(!!b.sent); }) }, { label: t('刷新资料提交状态'), onClick: reload }] : []]
    : o.stage === 'contract' ? [!own ? t('资料已提交。人事会联系你签署合同，上传后入职自动完成。') : ready ? t('上传已签署的合同：PDF，最多 8MB，加密保存。到期前一个月提醒。') : t('协议、保密承诺、人员档案都核对过，才能上传合同'), []]
    : [t('入职办理已完成。资料、合同已在系统留存。'), [{ label: t('打开加入与考核'), href: '#/members' }]];
  const signed = (v: string) => (v === 'signed' ? t('已签署') : t('待核对'));
  const detail = <>
    <ObjTitle title={o.name} sub={t('{0} 创建', { 0: time(o.created_at) })} back={{ label: t('入职'), href: '#/onboard' }} actions={<Btn href={'#/profile/' + o.person_id}>{t('查看信息收集')}</Btn>} />
    <div className="rounded-xl bg-card px-4 py-3.5 ring-1 ring-[var(--zz-sep)]">
      <h3 className="text-body font-semibold">{t('现在要办')}{at >= 0 && `：${STAGES[at][1]}`}</h3>
      <p className="mt-1 text-sub text-muted-foreground">{now[0]}</p>
      {o.stage === 'contract' && own && ready && <form onSubmit={upload} className="mt-3 max-w-xl space-y-3">
        <label className="block text-sub">{t('合同文件')}<input required type="file" accept=".pdf,application/pdf" className="mt-1 block max-w-full" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
        <div className="grid grid-cols-2 gap-3"><label className="text-sub">{t('合同开始日期')}<input required type="date" className={input} value={start} onChange={(e) => setStart(e.target.value)} /></label><label className="text-sub">{t('合同结束日期')}<input required type="date" className={input} value={end} onChange={(e) => setEnd(e.target.value)} /></label></div>
        <Button type="submit" disabled={busy || !file || file.size > MAX}>{busy ? t('上传中…') : t('合同已签署，上传并继续')}</Button>
      </form>}
      {now[1].length > 0 && <div className="mt-3 flex flex-wrap gap-2">{now[1].map((x) => <Btn key={x.label} href={x.href} onClick={x.onClick}>{x.label}</Btn>)}</div>}
    </div>
    {form && <div className="mt-4"><Legacy><PersonalForm key={o.id} person={o.person_id} onSaved={() => { setForm(false); reload(); }} /></Legacy></div>}
    <SectionHead>{t('进度')}</SectionHead>
    <Timeline className="px-1" items={STAGES.map(([, l], i) => ({ label: l, state: i < at || o.stage === 'completed' ? 'done' : i === at ? 'now' : 'todo' }))} />
    {(o.stage === 'contract' || (o.stage === 'completed' && ready)) && <><SectionHead>{t('入职材料')}</SectionHead>
      <Facts rows={[[t('协议'), signed(o.agreement_status)], [t('保密承诺'), signed(o.confidentiality_status)], [t('人员档案'), o.personnel_confirmed ? t('已确认') : t('待人事确认')]]} />
      {own && <Group className="mt-3"><MaterialFile key={o.id + 'a'} item={o} kind="agreement" label={t('协议')} run={a.run} /><MaterialFile key={o.id + 'c'} item={o} kind="confidentiality" label={t('保密承诺')} run={a.run} /></Group>}</>}
    <div className="mt-5"><Legacy><PendingWork key={o.id + ':' + o.revision} kind="onboarding" id={o.id} me={me} /></Legacy></div>
  </>;
  const alone = items.length === 1 && !hr;
  return <>{a.error}{alone ? <div className="mx-auto max-w-[960px] pb-8">{detail}</div> : <Split open={!!selected} list={list} detail={detail} />}
    {a.dialog}{link && <Legacy><CollectionLinkDialog link={link} sent={sent} onClose={() => setLink('')} /></Legacy>}</>;
}
