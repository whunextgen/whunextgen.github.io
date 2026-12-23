// 招录 › 人才库、面试、面试日历：流程和办理仍是 pages/hr 里原来的组件，这里把列表画成可排序的表，一个人、一封邮件、一次面试各占一页，分段和选中的一条写在地址里。
// 地址：/hire?tab=screening|mail|templates、/hire/<人才或邮件>?tab=mail；/hire/interview?tab=route、/hire/interview/<招录>。旧链接的 ?case=<编号> 是同一页
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRoute } from '@/app/Shell';
import { Legacy } from '@/components/legacy';
import type { Me } from '../../api';
import { go } from '../../bridge';
import { t } from '../../i18n';
import { KIND, STATE, time, type Row } from '../../pages/hr/shared';
import { InterviewCalendar } from '../../pages/hr/InterviewCalendar';
import { Recruit } from '../../pages/hr/Recruit';
import { Talent, type HireNav } from '../../pages/hr/Talent';
import { Blank, Btn } from '../split';
import { StackTables } from '../stack';
import { DataTable } from '../table';
import { ObjTitle } from '../finance/kit';
import { TopActs } from '../finance/TopActs';
import { Wide } from './bits';

const CAT: Record<string, string> = { master_recommendation: t('硕士申请（含推免）'), ra: t('RA申请'), phd: t('博士 / 直博申请'), ri: t('RI实习生申请'), international: t('国际人才'), other: t('其他申请') };
const TST: Record<string, string> = { screening: t('待人事筛选'), declined: t('筛选未通过'), invitation_queued: t('邀约待发送'), awaiting_slots: t('等待候选人时间'), recruiting: t('已进入招录') };
const REC: Record<string, string> = { interview: t('建议进面'), decline: t('建议不进面'), uncertain: t('信息不足') };
const MST: Record<string, string> = { pending: t('待API抽取'), extracted: t('已生成人才资料'), ignored: t('已归类无关') };
const hireHref = (base: string, tab: string, id: string) => `#${base}${id ? `/${id}` : ''}${tab ? `?tab=${tab}` : ''}`;

export function HireTab({ me, tab, id }: { me: Me; tab: '' | 'interview' | 'calendar'; id: string }) {
  const seg = new URLSearchParams(useRoute().split('?')[1] ?? '').get('tab') ?? '', base = tab ? `/hire/${tab}` : '/hire';
  const [top, setTop] = useState<HTMLElement | null>(null), [low, setLow] = useState<HTMLElement | null>(null);   // 标题和列表画在旧组件的上面和下面，不套旧样式
  if (tab === 'calendar') return <Wide><Legacy className="in-tab hire-tab hire-cal"><InterviewCalendar /></Legacy></Wide>;
  const nav: HireNav = { tab: tab ? seg : seg || 'talent', id, go: (k, x) => go(hireHref(base, k === 'talent' ? '' : k, x)), list: (rows, kind) => low && createPortal(<List rows={rows} kind={kind} base={base} />, low),
    head: (title: string, sub: string): ReactNode => top && createPortal(<ObjTitle desk title={title} sub={sub} back={{ label: tab ? t('面试') : seg === 'mail' ? t('来源邮件') : seg === 'screening' ? t('筛选名单') : t('人才库'), href: hireHref(base, seg, '') }} />, top) };
  return <Wide><div ref={setTop} /><TopActs quiet={!!id || !!seg}><Legacy className="in-tab hire-tab"><StackTables>{tab ? <Recruit me={me} nav={nav} /> : <Talent me={me} nav={nav} />}</StackTables></Legacy></TopActs><div ref={setLow} /></Wide>;
}
function List({ rows, kind, base }: { rows: Row[]; kind: string; base: string }) {
  if (kind === 'application') return <>{rows.length === 0 ? <Blank action={<Btn href="#/hire">{t('去人才库')}</Btn>}>{t('没有你可以查看的招录事项。')}</Blank> : <DataTable label={t('面试')} rows={rows} id={(x) => x.id} href={(x) => hireHref(base, '', x.id)} cols={[
    { key: 'name', label: t('候选人'), main: true, cell: (x) => x.candidate_name, sort: (x) => x.candidate_name }, { key: 'kind', label: t('类型'), cell: (x) => KIND[x.kind] ?? x.kind, sort: (x) => x.kind },
    { key: 'dir', label: t('方向'), wrap: true, wide: true, cell: (x) => x.direction || '—', sort: (x) => x.direction }, { key: 'st', label: t('当前阶段'), cell: stage, sort: stage },
    { key: 'at', label: t('面试时间'), cell: (x) => (x.second_start || x.confirmed_start ? time(x.second_start ?? x.confirmed_start) : '—'), sort: (x) => x.second_start ?? x.confirmed_start }, { key: 'who', label: t('经办'), wide: true, cell: (x) => x.owner_name, sort: (x) => x.owner_name },
  ]} phone={(x) => ({ title: x.candidate_name, sub: [KIND[x.kind], x.direction].filter(Boolean).join(' · '), value: stage(x) })} />}</>;
  if (kind === 'mail') return <><DataTable label={t('来源邮件')} rows={rows} id={(x) => x.id} href={(x) => hireHref(base, 'mail', x.id)} initial={['at', 'desc']} cols={[
    { key: 'sub', label: t('主题'), main: true, cell: (x) => <>{x.subject || t('无主题')}{x.conversation?.length > 1 && <span className="block text-small text-muted-foreground">{x.conversation.length} {t('封往来邮件')}</span>}</>, sort: (x) => x.subject },
    { key: 'from', label: t('发件人'), wrap: true, cell: (x) => x.sender, sort: (x) => x.sender }, { key: 'st', label: t('状态'), cell: (x) => MST[x.analysis_state], sort: (x) => x.analysis_state }, { key: 'at', label: t('收到'), right: true, cell: (x) => time(x.received_at), sort: (x) => x.received_at },
  ]} phone={(x) => ({ title: x.subject || t('无主题'), sub: `${x.sender} · ${time(x.received_at)}`, value: MST[x.analysis_state] })} /></>;
  return <><DataTable label={t('人才资料')} rows={rows} id={(x) => x.id} href={(x) => hireHref(base, '', x.id)} cols={[
    { key: 'name', label: t('姓名'), main: true, cell: (x) => <>{x.name || t('姓名待核对')}{x.completed_at && ` ${t('· 已完成')}`}<span className="block text-small text-muted-foreground">{x.email || t('邮箱待核对')}</span></>, sort: (x) => x.name },
    { key: 'cat', label: t('申请分类'), cell: (x) => CAT[x.category] ?? t('其他申请'), sort: (x) => x.category }, { key: 'kind', label: t('岗位'), cell: (x) => KIND[x.kind] ?? t('岗位待补充'), sort: (x) => x.kind },
    { key: 'school', label: t('院校 / 专业'), wrap: true, wide: true, cell: (x) => x.profile.school || t('院校待补充'), sort: (x) => x.profile.school }, { key: 'rec', label: t('抽取建议'), wide: true, cell: (x) => REC[x.recommendation] ?? '—', sort: (x) => x.recommendation },
    { key: 'src', label: t('来源'), wide: true, cell: (x) => (['agent', 'api'].includes(x.source) ? t('API抽取') : t('人工创建')), sort: (x) => x.source }, { key: 'st', label: t('状态'), cell: (x) => TST[x.state], sort: (x) => Object.keys(TST).indexOf(x.state) },
  ]} phone={(x) => ({ title: x.name || t('姓名待核对'), sub: [KIND[x.kind], x.profile.school].filter(Boolean).join(' · '), value: TST[x.state] })} /></>;
}
const stage = (x: Row) => `${x.closed_at ? t('已关闭') : STATE[x.state]}${x.pause_invite ? t(' · 暂停邀约') : ''}`;
