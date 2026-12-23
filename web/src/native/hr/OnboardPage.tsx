// 入职（12-23 重做）：一行一人，点进去是这一次入职的五步，当前这一步要办的事排在最上面。主操作是从已有档案发起入职。
// 数据、权限与函数与 pages/hr/Onboarding.tsx 相同
import { useState, type FormEvent } from 'react';
import { Check, ChevronLeft } from 'lucide-react';
import { useToolbar } from '@/app/Toolbar';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { rpc, useViews, type Me } from '../../api';
import { routeHash } from '../../bridge';
import { can } from '../../ui';
import { t } from '../../i18n';
import { PendingWork, f, time, type Row } from '../../pages/hr/shared';
import { CollectionLinkDialog } from '../../pages/hr/CollectionLinkDialog';
import { PersonalForm, hrRequest } from '../../pages/hr/PersonalForm';
import { Loading } from '../kit';
import { Group, GroupHead, GroupNone, GroupRow } from '../group';
import { ListPage, NavRow, Primary } from '../list';
import { useHrAct } from './bits';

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
    <span className="min-w-0 flex-1">{label} PDF</span>
    {filename && <button type="button" className="min-h-9 text-sub text-brand" onClick={download}>{t('下载')} {filename}</button>}
    {item.stage === 'contract' && <input aria-label={label + ' PDF'} type="file" accept=".pdf,application/pdf" disabled={busy} className="max-w-full text-sub" onChange={(e) => {
      const input = e.currentTarget, file = input.files?.[0]; if (!file) return;
      setBusy(true);
      void run(async () => { if (file.size > MAX) throw Error(t('只接受 8MB 以内的 PDF')); await hrRequest(endpoint, { id: item.id, kind, revision: item.revision, filename: file.name, base64: await base64(file) }); }).finally(() => { input.value = ''; setBusy(false); }); }} />}
  </GroupRow>;
}

export function NativeOnboard({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ items: Row[]; status: Row[]; pending: Row[]; people: Row[] }>({ people: ['person'], items: ['hr_onboarding'], status: ['hr_personal_status'], pending: ['hr_pending_account'] });
  const [selected, setSelected] = useState(new URLSearchParams(routeHash().split('?')[1] || '').get('case') || ''), [link, setLink] = useState(''), [sent, setSent] = useState(false), [form, setForm] = useState(false);
  const [file, setFile] = useState<File | null>(null), [start, setStart] = useState(''), [end, setEnd] = useState(''), [busy, setBusy] = useState(false);
  const a = useHrAct(reload), hr = can(me, 'hr.manage'), starter = hr && can(me, 'people.manage');
  const doing = (data?.items ?? []).filter((x) => x.stage !== 'completed').length;
  const begin = () => a.setAct({ title: t('从人员档案办理入职'), hint: t('复用已有档案，不重复建人。已存在入职事项时直接打开原事项。尚未建档的请先在人员档案登记。'),
    fields: [f('person', t('人员档案'), { options: (data?.people ?? []).filter((p) => ['active', 'offroll'].includes(p.status)).map((p): [string, string] => [p.id, p.name]) })], run: async (v) => { setSelected(String(await rpc('hr_start_person_onboarding', { person: v.person }))); } });
  useToolbar({ status: data ? t('{0} 人在办', { 0: doing }) : undefined, primary: data && starter ? <Primary onClick={begin}>{t('发起入职')}</Primary> : undefined }, [data, starter, doing]);
  if (!data) return <Loading error={error} />;
  const o = data.items.find((x) => x.id === selected) ?? (data.items.length === 1 && !hr ? data.items[0] : undefined);
  if (!o) return <ListPage>{a.error}
    <Group className="mt-3">{data.items.length === 0 ? <GroupNone>{t('没有在办的入职。通过二面的人在「招录 › 面试」里点「办理入职」。')}</GroupNone> : data.items.map((x) => <NavRow key={x.id} title={x.name} sub={t('{0} 创建', { 0: time(x.created_at) })} value={STAGES.find(([k]) => k === x.stage)?.[1]} onClick={() => { setSelected(x.id); setForm(false); }} />)}</Group>
    {hr && <Group className="mt-4"><NavRow title={t('人员档案')} href="#/people" /><NavRow title={t('面试')} href="#/hire/interview" /></Group>}
    {a.dialog}</ListPage>;

  const own = o.owner_id === me.id && hr, at = STAGES.findIndex(([k]) => k === o.stage);
  const ready = o.agreement_status === 'signed' && o.confidentiality_status === 'signed' && o.personnel_confirmed;
  const action = (name: string, values: Row = {}) => rpc('hr_onboarding_action', { id: o.id, action: name, data: values, revision: o.revision });
  const upload = (e: FormEvent) => { e.preventDefault(); if (!file || busy) return; setBusy(true);
    a.run(async () => { await hrRequest('/api/hr/contract', { id: o.id, revision: o.revision, filename: file.name, base64: await base64(file), start, end }); setFile(null); }).finally(() => setBusy(false)); };
  const say = (s: string) => <GroupNone className="text-foreground">{s}</GroupNone>;
  const input = 'mt-1 block h-10 w-full rounded-lg bg-[var(--zz-fill)] px-3 text-body';
  return (
    <ListPage>
      {data.items.length > 1 || hr ? <button type="button" onClick={() => { setSelected(''); setForm(false); }} className="mb-2 inline-flex min-h-11 items-center gap-0.5 text-body text-brand"><ChevronLeft className="size-4" />{t('入职')}</button> : null}
      <h2 className="px-1 text-title font-semibold">{o.name}</h2>
      {a.error}
      <GroupHead>{t('现在要办')}</GroupHead>
      <Group>
        {o.stage === 'notification' && (own ? <>{say(t('请实际通知候选人录用结果，再登记完成。这里不代发邮件或飞书。'))}<NavRow title={<span className="text-brand">{t('已通知录用结果，继续账号办理')}</span>} onClick={() => void a.run(() => action('notified'))} /></> : say(t('等待人事通知录用结果。')))}
        {o.stage === 'accounts' && (own ? <>{say(t('先协助新人加入组织飞书，再请本人打开中台点「飞书登录」。姓名和招聘邮箱对得上的自动关联；对不上的在下面核对。'))}
          {data.pending.length > 0 ? <NavRow title={<span className="text-brand">{t('核对并关联账号')}</span>} value={t('{0} 个待确认', { 0: data.pending.length })} onClick={() => a.setAct({ title: t('关联新人已登录的账号'), hint: t('请先核对姓名和邮箱确为该新人本人。仅关联当前入职档案，不授予额外权限。'),
            fields: [f('user_id', t('待确认账号'), { options: data.pending.map((u): [string, string] => [u.id, `${u.name} · ${u.email || t('未提供邮箱')}`]) })], run: (v) => action('link_account', v) })} /> : <GroupNone>{t('暂无待确认的飞书登录账号。')}</GroupNone>}
          <NavRow title={t('刷新登录关联状态')} onClick={reload} /></> : say(t('等待本人用飞书登录。')))}
        {o.stage === 'profile' && <>{say(t('等待新人本人完善资料，提交后由人事核对协议、保密承诺和档案。'))}
          {o.user_id === me.id && <NavRow title={<span className="text-brand">{t('填写入职资料')}</span>} onClick={() => setForm(!form)} />}
          {own && <><NavRow title={t('生成备用收集链接')} sub={t('七天内有效，用一次即失效；生成后由正则私信发给本人')} onClick={() => void a.run(async () => { const b = await hrRequest('/api/hr/personal-link', { person: o.person_id }); setLink(location.origin + '/#/hr-personal/' + b.token); setSent(!!b.sent); })} />
            <NavRow title={t('刷新资料提交状态')} onClick={reload} /></>}</>}
        {o.stage === 'contract' && (!own ? say(t('资料已提交。人事会联系你签署合同，上传后入职自动完成。')) : !ready ? <NavRow title={<span className="text-brand">{t('登记核对结果')}</span>} sub={t('协议、保密承诺、人员档案都核对过，才能上传合同')} onClick={() => a.setAct({
          title: t('确认入职材料'), hint: t('请核对已签署的协议、保密承诺及现有人员档案，通过后可上传合同。'),
          fields: [f('agreement', t('协议'), { options: [['pending', t('待签署')], ['signed', t('已签署')]], value: o.agreement_status }), f('confidentiality', t('保密承诺'), { options: [['pending', t('待签署')], ['signed', t('已签署')]], value: o.confidentiality_status }),
            f('personnel', t('人员档案'), { options: [['pending', t('待核对')], ['confirmed', t('已核对确认')]], value: o.personnel_confirmed ? 'confirmed' : 'pending' })],
          run: (v) => rpc('hr_onboarding_confirm_materials', { id: o.id, agreement: v.agreement, confidentiality: v.confidentiality, personnel: v.personnel === 'confirmed', revision: o.revision }) })} />
          : <form onSubmit={upload} className="space-y-3 px-3.5 py-3">
            <p className="text-sub text-muted-foreground">{t('上传已签署的合同：PDF，最多 8MB，加密保存。到期前一个月提醒。')}</p>
            <label className="block text-sub">{t('合同文件')}<input required type="file" accept=".pdf,application/pdf" className="mt-1 block max-w-full" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
            <div className="grid grid-cols-2 gap-3"><label className="text-sub">{t('合同开始日期')}<input required type="date" className={input} value={start} onChange={(e) => setStart(e.target.value)} /></label><label className="text-sub">{t('合同结束日期')}<input required type="date" className={input} value={end} onChange={(e) => setEnd(e.target.value)} /></label></div>
            <Button type="submit" disabled={busy || !file || file.size > MAX}>{busy ? t('上传中…') : t('合同已签署，上传并继续')}</Button>
          </form>)}
        {o.stage === 'completed' && <>{say(t('入职办理已完成。资料、合同已在系统留存。'))}<NavRow title={t('打开加入与考核')} href="#/members" /></>}
      </Group>
      {form && <div className="mt-3"><Legacy><PersonalForm key={o.id} person={o.person_id} onSaved={() => { setForm(false); reload(); }} /></Legacy></div>}

      <GroupHead right={t('{0} 创建', { 0: time(o.created_at) })}>{t('进度')}</GroupHead>
      <Group>{STAGES.map(([k, l], i) => { const done = i < at || o.stage === 'completed'; return <GroupRow key={k} aria-current={i === at ? 'step' : undefined}>
        <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full text-small ${done ? 'bg-brand text-white' : i === at ? 'ring-2 ring-brand' : 'ring-1 ring-[var(--zz-sep-2)] text-muted-foreground'}`}>{done ? <Check className="size-3" /> : i + 1}</span>
        <span className={i === at ? 'font-medium' : done ? '' : 'text-muted-foreground'}>{l}</span></GroupRow>; })}</Group>

      {(o.stage === 'contract' || (o.stage === 'completed' && ready)) && <><GroupHead>{t('入职材料')}</GroupHead><Group>
        <GroupRow><span className="flex-1">{t('协议')}</span><span className="text-muted-foreground">{o.agreement_status === 'signed' ? t('已签署') : t('待核对')}</span></GroupRow>
        <GroupRow><span className="flex-1">{t('保密承诺')}</span><span className="text-muted-foreground">{o.confidentiality_status === 'signed' ? t('已签署') : t('待核对')}</span></GroupRow>
        <GroupRow><span className="flex-1">{t('人员档案')}</span><span className="text-muted-foreground">{o.personnel_confirmed ? t('已确认') : t('待人事确认')}</span></GroupRow>
        {own && <><MaterialFile key={o.id + 'a'} item={o} kind="agreement" label={t('协议')} run={a.run} /><MaterialFile key={o.id + 'c'} item={o} kind="confidentiality" label={t('保密承诺')} run={a.run} /></>}
      </Group></>}
      <Group className="mt-4"><NavRow title={t('查看信息收集')} href={'#/profile/' + o.person_id} /></Group>
      <div className="mt-4"><Legacy><PendingWork key={o.id + ':' + o.revision} kind="onboarding" id={o.id} me={me} /></Legacy></div>
      {a.dialog}{link && <Legacy><CollectionLinkDialog link={link} sent={sent} onClose={() => setLink('')} /></Legacy>}
    </ListPage>
  );
}
