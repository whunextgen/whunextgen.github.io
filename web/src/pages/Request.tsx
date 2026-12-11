import { useViews, type CardPick, type LinePick, type Me, type Project, type ProjectTag, type Req, type ReqEvent, type Subject, type User } from '../api';
import { Badge, Empty, Loading, can, day, money, num, reqBadge } from '../ui';
import { ObjHead, Stages, Track, type Seg } from '../tree';
import { RequestTable } from './Requests';
import { t, tn } from '../i18n';
import { topicHref } from '../nav';
import { ObjectEvents } from '../objectEvents';

// 办理记录里各类动作的叫法
const EVENT: Record<string, string> = {
  submit: t('提交申请'), backfill: t('补登在途支出'), confirm: t('研究单元负责人确认'), check: t('财务岗核对'), approve: t('批准'), to_school: t('提交学校'), post: t('学校入账'),
  return: t('学校退回'), release: t('释放'), reject: t('驳回'), move: t('变更经费卡'), advance: t('采购进入下一阶段'),
};

// 支出申请页：一笔支出从申请到入账的全过程。采购是其中一个环节，办理的入口也在这一页
export function RequestPage({ me, id }: { me: Me; id: string }) {
  const f = { id };
  const { data, error, reload } = useViews<{ req: Req[]; events: ReqEvent[]; buys: ReqEvent[]; cards: CardPick[]; subjects: Subject[]; users: User[]; picks: LinePick[]; projects: Project[]; tags: ProjectTag[] }>({
    req: ['request', f], events: ['request_event', { request_id: id }], buys: ['procurement_event', { request_id: id }],
    cards: ['card_pick'], subjects: ['subject'], users: ['users'], picks: ['line_pick'], projects: ['project'], tags: ['project_tag'],
  }, id);
  if (!data) return <Loading error={error} />;
  const r = data.req[0];
  if (!r) return <><div className="top"><h2>{t('支出申请')}</h2></div><Empty>{t('该支出申请不存在或无权查看。')}<a href="#/requests">{t('返回支出申请')}</a></Empty></>;
  const staff = can(me, 'read.finance');
  const card = data.cards.find((c) => c.id === r.card_id);
  const subject = data.subjects.find((s) => s.id === r.subject_id);
  const userName = new Map(data.users.map((u) => [u.id, u.name]));
  const tagged = new Set(data.tags.filter((tv) => tv.morningstar).map((tv) => tv.id));
  const lines = data.picks.map((l): [string, string] => [l.id, `${l.project_name} · ${l.category_name} · ${l.purpose}`]);
  const buying = !!r.path && r.stage != null && r.stages != null;
  const bought = buying && r.stage! >= r.stages!;
  const dead = r.status === 'released' || r.status === 'rejected';
  const amount = num(r.status === 'posted' ? r.posted_amount ?? r.amount : r.amount);
  const [badge, tone] = reqBadge(r);
  // 走到哪一环：申请、确认与核对、采购、提交学校、入账
  const at = dead ? 0 : r.status === 'posted' ? 6 : r.status === 'at_school' || r.status === 'returned' ? 4 : r.status === 'committed' ? (buying && !bought ? 3 : 4) : r.step ? 2 : 2;
  const seg = (on: boolean, done: boolean, text: string): Seg => ({ cls: `${done ? 'sa' : on ? 'sc' : 'sr'} big`, value: 1, text, tip: t('{text}：{0}', { text, 0: done ? t('已完成') : on ? t('当前环节') : t('尚未到') }) });
  const names = [t('申请'), t('确认与核对'), buying ? t('采购') : t('无须采购'), t('提交学校'), t('入账')];
  const evs = [...data.events].sort((a, b) => a.at.localeCompare(b.at));
  const last = (k: string) => [...evs].reverse().find((e) => e.kind === k);
  const when = (k: string) => { const e = last(k); return e ? day(e.at) : ''; };
  return (
    <div className="wb obj">
      <ObjHead crumb={<><a href="#/s-finance">{t('财务')}</a> › <a href={`#/requests/${r.status}`}>{t('支出申请')}</a> › {r.code ?? r.title}</>}
        eyebrow={[t('支出申请'), r.code, r.requester_name ?? userName.get(r.requested_by ?? ''), r.split_group && t('分摊'), r.project_id && tagged.has(r.project_id) && t('晨星'), r.emergency && t('紧急通道')].filter(Boolean).join(' · ')}
        title={r.title} badge={<Badge tone={tone}>{badge}</Badge>}
        label={r.status === 'posted' ? t('已入账金额') : t('申请金额')} value={amount}
        chart={dead ? <Empty>{tn('该申请已{0}，不再占用预算和经费卡。', { 0: r.status === 'released' ? t('释放') : t('驳回') })}</Empty>
          : <Track cap={t('所在环节')} segs={names.map((n, i) => seg(i + 1 === at, i + 1 < at, n))} />}
        facts={[[t('研究单元 · 预算行'), r.project_id ? <a href={topicHref(r.project_id, 'budget')}>{r.project_name}{r.line_purpose ? ` · ${r.line_purpose}` : ''}</a> : '—'],
          [t('经费卡'), r.card_id && staff ? <a href={`#/card/${r.card_id}`}>{card?.name ?? t('经费卡')}</a> : card?.name ?? (!r.card_id && r.fund_project_name ? t('还没有经费卡（{0}）', { 0: r.fund_project_name }) : '—')],
          [t('科目'), subject?.name ?? '—'], [t('预计入账'), day(r.eta_date)], ...(r.voucher_no ? [[t('凭证号'), r.voucher_no] as [string, string]] : [])]} />
      {!dead && <Stages path={t('申请 › 确认与核对 › {0} › 提交学校 › 入账', { 0: buying ? t('采购') : t('无须采购') })} at={at} items={[
        { nm: t('申请'), ds: t('先申请、后支出'), v: day(r.created_at), f: t('{0} 提交', { 0: r.requester_name ?? userName.get(r.requested_by ?? '') ?? t('申请人') }) },
        { nm: t('确认与核对'), ds: t('负责人确认，财务岗核对'), v: r.status === 'pending' ? badge : t('已通过'), f: [r.confirmed_by_name && t('{confirmed_by_name} 确认', { confirmed_by_name: r.confirmed_by_name }), r.checked_by_name && t('{checked_by_name} 核对', { checked_by_name: r.checked_by_name }), r.self_confirmed && t('负责人本人提交')].filter(Boolean).join(t('，')) || (num(r.over_amount ?? 0) > 0 ? t('超出预算行 {0}', { 0: money(r.over_amount) }) : '') },
        { nm: buying ? t('采购') : t('无须采购'), ds: buying ? t('{path}，至验收贴码', { path: r.path }) : t('不涉及采购'), v: buying ? t('{stage} / {stages} 阶段', { stage: r.stage, stages: r.stages }) : '—', f: buying ? (bought ? t('已验收贴码') : t('采购中')) : '' },
        { nm: t('提交学校'), ds: t('报销材料交学校审核'), v: r.status === 'at_school' ? t('学校审核中') : r.status === 'returned' ? t('已退回') : r.status === 'posted' ? t('已通过') : t('未提交'), f: r.status === 'returned' ? r.return_note ?? '' : when('to_school') ? t('{0} 提交', { 0: when('to_school') }) : '' },
        { nm: t('入账'), ds: t('以学校正式入账为准'), v: r.status === 'posted' ? money(amount) : t('未入账'), f: r.posted_on ? t('{0} 入账', { 0: day(r.posted_on) }) : '' },
      ]} />}

      <section className="card">
        <h3>{t('办理')} <span className="h3sub">{t('当前可办理的操作列在右侧')}</span></h3>
        <RequestTable me={me} rows={[r]} tagged={tagged} cards={data.cards} subjects={data.subjects} cardName={staff ? new Map(data.cards.map((c) => [c.id, c.name])) : undefined}
          subjectName={new Map(data.subjects.map((s) => [s.id, s.name]))} userName={userName} projectName={new Map(data.projects.map((p) => [p.id, p.name]))} lines={lines} onChange={reload} />
        {r.status === 'rejected' && r.return_note && <p className="hint">{t('驳回原因：')}{r.return_note}</p>}
      </section>

      {buying && (
        <section className="card">
          <h3>{t('采购')} <span className="h3sub">{r.path} {tn('· 第 {stage} / {stages} 阶段', { stage: r.stage, stages: r.stages })}</span></h3>
          {data.buys.length === 0 ? <Empty>{t('暂无采购记录。')}</Empty> : (
            <table><thead><tr><th>{t('日期')}</th><th>{t('事项')}</th><th>{t('说明')}</th></tr></thead>
              <tbody>{[...data.buys].sort((a, b) => a.at.localeCompare(b.at)).map((e) => <tr key={e.id}><td>{day(e.at)}</td><td>{EVENT[e.kind] ?? e.kind}</td><td className="wrap">{e.note ?? '—'}</td></tr>)}</tbody></table>
          )}
          {staff && <p className="hint">{tn('采购各阶段在「{0}」中推进；最后一个阶段为验收贴码，完成后方可提交学校。', { 0: <a href="#/school/procure">{t('采购')}</a> })}</p>}
        </section>
      )}

      <section className="card">
        <h3>{t('办理记录')} <span className="h3sub">{evs.length} {t('条')}</span></h3>
        {evs.length === 0 ? <Empty>{t('暂无办理记录。')}</Empty> : (
          <table><thead><tr><th>{t('时间')}</th><th>{t('动作')}</th><th>{t('说明')}</th></tr></thead>
            <tbody>{evs.map((e) => <tr key={e.id}><td>{day(e.at)}</td><td>{EVENT[e.kind] ?? e.kind}</td><td className="wrap">{e.note ?? '—'}</td></tr>)}</tbody></table>
        )}
      </section>
      <ObjectEvents kind="expense" id={id} />
    </div>
  );
}
