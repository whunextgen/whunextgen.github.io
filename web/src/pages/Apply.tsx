import { useEffect, useState, type ReactNode } from 'react';
import { rpc, useViews, type BudgetCategory, type BudgetPlan, type BudgetTier, type BudgetYear, type Me, type ModuleTopic, type Project, type ProjectTag, type TierPick, type UnitApply, type User } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, money, num, pct, today, type Field } from '../ui';
import { t, tn } from '../i18n';
import { unitHref } from '../unitBasics';
import { UnitNameHint } from '../unitName';
import { UnitFilePick, UnitFiles, uploadUnitFiles } from '../unitFiles';
import { topicHref, yearHref } from '../nav';

interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown>; extra?: (v: Record<string, string>) => ReactNode }

// 「研究 › 立项」一页：新课题的立项申请（已有课题的延续申请在课题页「预算」一栏，第二轮整理第 3 步）。
// 研究单元申请（UnitApplyCard）在研究目录「研究单元申请」一栏（第二轮整理第 4 步）。
// 「总预算与档次」只办年度预算方案和评定：评定只评课题，研究单元不参加评定，全年随时可以申请。

// ---------- 立项与延续申请：每年一次，预算方案批准后开放 ----------
// summary：「财务 › 年度预算」第 02 步里的只读汇总，看指定年度各课题申了什么档、明细提交到哪一步；汇总里没有按钮
// only：课题页「预算」一栏（第二轮整理第 3 步）只出本课题这一行，申请延续、改申请、撤回在这里办，另列本年度的档次；
// 不传 summary、only 的是「研究 › 立项与延续申请」页：只办申请立项，已有课题的延续链到各自课题页的「预算」一栏
export function TopicApply({ me, onChange, summary, only }: { me: Me; onChange?: () => void; summary?: { year: number }; only?: { id: string; year: number } }) {
  const { data, error, reload } = useViews<{ years: BudgetYear[]; plans: BudgetPlan[]; tiers: BudgetTier[]; picks: TierPick[]; projects: Project[]; cats: BudgetCategory[]; mtopics: ModuleTopic[] }>({
    years: ['budget_year'], plans: ['budget_plan'], tiers: ['budget_tier'], picks: ['tier_pick'], projects: ['project'], cats: ['budget_category'], mtopics: ['module_topic'],
  });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <section className="card"><h3>{t('申请立项')}</h3><Loading error={error} /></section>;
  const finance = can(me, 'budget.setup'), staff = can(me, 'read.finance');
  const y = summary ? data.years.find((x) => x.year === summary.year) : only ? data.years.find((x) => x.year === only.year) : [...data.years].sort((a, b) => b.year - a.year).find((x) => x.stage === 'declare');
  const head = (sub: string) => <h3>{summary ? t('各课题申档') : only ? t('申请延续') : t('申请立项')} <span className="h3sub">{sub}</span></h3>;
  // 课题页：本年度已过申请阶段、本课题又没有申请的，不出这一块
  if (only && (!y || (y.stage !== 'declare' && !data.picks.some((k) => k.year === y.year && k.project_id === only.id)))) return null;
  if (!y) return <section className="card">{head(t('每年一次'))}<Empty>{t('目前没有处于申请阶段的年度。新一年度的预算方案批准后，在此申请立项或延续。')}</Empty></section>;
  const year = y.year, published = !!data.plans.find((p) => p.year === year)?.published;
  const open = y.stage === 'declare';
  if (!published) return <section className="card">{head(t('{year} 年度', { year }))}<Empty>{summary ? t('方案批准前，课题还不能申请档次。') : <>{year} {tn('年度的预算方案正在编制，批准并公布档次后，在此申请立项或延续。今日 {0}。', { 0: today() })}</>}</Empty></section>;
  const tiers = data.tiers.filter((tv) => tv.year === year).sort((a, b) => a.sort - b.sort);
  const picks = data.picks.filter((k) => k.year === year);
  const tierOf = (id: string | null) => tiers.find((tv) => tv.id === id);
  const catName = new Map(data.cats.map((c) => [c.id, c.name]));
  const limitText = (tv: BudgetTier) => [tv.labor_ratio != null && t('劳务类不超过 {0}', { 0: pct(num(tv.labor_ratio), 1) }), ...(tv.limits ?? []).map((l) => t('{0}不超过 {1}', { 0: catName.get(l.category_id) ?? t('类别'), 1: pct(num(l.ratio), 1) }))].filter(Boolean).join(t('；')) || t('无');
  // 方案直接确定金额的课题不申请档次，不列在申请里
  const moduleIds = new Set(data.mtopics.filter((m) => m.year === year).map((m) => m.project_id));
  const myTopics = only ? data.projects.filter((p) => p.id === only.id && p.layer !== 'paper' && p.kind !== 'public' && !moduleIds.has(p.id))
    : data.projects.filter((p) => p.layer !== 'paper' && p.kind !== 'public' && (p.active || (!!summary && picks.some((k) => k.project_id === p.id))) && !moduleIds.has(p.id) && (p.mine || finance));
  if (only && myTopics.length === 0) return null;
  const tierOpts = tiers.map((tv): [string, string] => [tv.id, t('{name}：每个课题 {0}，名额 {slots}，已有 {picked} 个课题申请；限制：{1}', { name: tv.name, 0: money(tv.amount), slots: tv.slots, picked: tv.picked, 1: limitText(tv) })]);
  const proposeAct = (): Act => ({
    title: t('申请立项：{year} 年度', { year }), label: t('提交申请'),
    hint: t('新课题通过立项申请成立。填写课题名称、研究内容和申请的档次。提交后课题记为待立项，随后在课题页的「预算」一栏填写明细并提交；联席会议评定通过、中心负责人确认后正式成立。评定只评课题；研究单元在课题成立后单独申请，全年随时可以提。'),
    fields: [{ name: 'name', label: t('课题名称') }, { name: 'tier', label: t('申请的档次'), options: tierOpts }, { name: 'reason', label: t('研究内容和申请理由'), type: 'area' }],
    run: (v) => rpc('propose_project', { year, name: v.name, tier: v.tier, reason: v.reason, units: null }) });
  const pickAct = (p: Project): Act => { const k = picks.find((x) => x.project_id === p.id); return {
    title: t('{0}：{name}', { 0: k?.kind === 'new' ? t('修改立项申请') : t('申请延续'), name: p.name }), label: t('保存'),
    hint: t('已有课题每年通过延续申请进入新一年度。每个课题申请一个档次。选定后在本页下方填写课题的明细并提交；明细合计不得超过该档金额，并须符合该档的限制。评定前可以改申请的档次。'),
    fields: [{ name: 'tier', label: t('档次'), value: k?.tier_id, options: tierOpts }, { name: 'reason', label: t('申请理由（上年度执行情况和本年度计划）'), type: 'area', value: k?.reason ?? '' }],
    run: (v) => rpc('pick_tier', { year, project: p.id, tier: v.tier, reason: v.reason }) }; };
  const btn = (label: string, a: Act, cls = 'sm ghost') => <button className={a.danger ? `${cls} danger` : cls} onClick={() => setAct(a)}>{label}</button>;
  return (
    <section className="card">
      {head(only ? t('{year} 年度 · 申报截止 {0}', { year, 0: day(y.due_date) }) : t('{year} 年度 · 申报截止 {0} · {1}', { year, 0: day(y.due_date), 1: finance ? t('各课题的申请') : t('本人负责的课题；任何成员都可以申请立项，通过后即为该课题的负责人') }))}
      {summary ? <p className="hint">{tn('课题负责人在各自课题页的「预算」一栏申请延续、选档次、填明细并提交；新课题在「{0}」中申请立项。这里只看各课题的情况，不办申请。', { 0: <a href="#/apply">{t('研究 › 立项')}</a> })}</p>
        : only ? <p className="hint">{t('已有课题每年申请一次延续：选一个档次，写上年度执行情况和本年度计划，再在下面填明细并提交。评定由联席会议决定，只评课题；评定前可以改申请的档次。')}</p>
        : <p className="hint">{tn('新课题在这里申请立项：填课题名称、研究内容和申请的档次，通过后申请人即为课题负责人。已有课题每年的延续申请、明细填报都在各自课题页的「预算」一栏办，点下表「到课题页办理」。各档的金额、名额和限制在课题页「预算」一栏申请时列出{0}。评定由联席会议决定，只评课题；年度预算只编在课题上，研究单元使用所挂课题的预算。', { 0: staff ? <>{t('，也可在')}<a href={yearHref(year, '01')}>{t('年度预算 › 方案')}</a>{t('中查看')}</> : '' })}</p>}
      {only && open && tiers.length > 0 && <div className="scroll"><table>
        <thead><tr><th>{t('档次')}</th><th className="r">{t('每个课题')}</th><th className="r">{t('名额')}</th><th className="r">{t('已申请')}</th><th>{t('限制')}</th></tr></thead>
        <tbody>{tiers.map((tv) => <tr key={tv.id}><td>{tv.name}</td><td className="r">{money(tv.amount)}</td><td className="r">{tv.slots}</td><td className="r">{tv.picked}</td><td className="wrap">{limitText(tv)}</td></tr>)}</tbody>
      </table></div>}
      {myTopics.length === 0 ? <Empty>{summary ? t('暂无课题。') : t('本人名下暂无课题。新课题请申请立项。')}</Empty> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('课题')}</th><th>{t('类别')}</th><th>{t('申请的档次')}</th><th className="r">{t('已提交明细合计')}</th><th>{t('情况')}</th>{!summary && <th />}</tr></thead>
          <tbody>{myTopics.map((p) => { const k = picks.find((x) => x.project_id === p.id); const tv = tierOf(k?.tier_id ?? null); const fresh = k?.kind === 'new'; return (
            <tr key={p.id}><td><a href={topicHref(p.id, 'budget', year)}>{p.name}</a></td>
              <td>{fresh ? <Badge tone="pri">{t('立项')}</Badge> : <Badge>{t('延续')}</Badge>}</td>
              <td>{tv ? t('{name}（{0}）', { name: tv.name, 0: money(tv.amount) }) : <span className="sub2">{t('尚未申请')}</span>}</td>
              <td className="r">{k ? money(k.total) : '—'}</td>
              <td className="wrap">{!k ? <span className="sub2">{t('尚未申请延续，本年度没有预算')}</span> : k.rejected ? <><Badge tone="bad">{t('不予通过')}</Badge>{k.decide_note && <div className="sub2" style={{ marginLeft: 0 }}>{k.decide_note}</div>}</>
                : k.decided_tier_id ? <Badge tone="ok">{t('已评定：')}{tierOf(k.decided_tier_id)?.name}</Badge> : k.violation ? <Badge tone="bad">{k.violation}</Badge> : num(k.total) === 0 ? <Badge tone="warn">{t('尚未提交明细')}</Badge> : k.drafts > 0 ? <Badge tone="warn">{tn('另有 {drafts} 份预算尚未提交', { drafts: k.drafts })}</Badge> : <Badge tone="pri">{t('已提交，待评定')}</Badge>}</td>
              {!summary && <td className="r"><div className="acts">{!only && !fresh ? <a className="btn sm ghost" href={topicHref(p.id, 'budget', year)}>{t('到课题页办理')}</a>
                : open && (!k || (!k.decided_tier_id && !k.rejected)) && (p.mine || finance) && btn(k ? t('改申请') : t('申请延续'), pickAct(p), k ? 'sm ghost' : 'sm')}
                {open && fresh && k && !k.decided_tier_id && !k.rejected && (p.mine || finance) && btn(t('撤回申请'), { title: t('撤回立项申请：{name}', { name: p.name }), label: t('撤回'), danger: true, fields: [], hint: t('撤回后该课题和未提交的预算一并删除。已提交的预算须先撤回。'), run: () => rpc('withdraw_proposal', { year, project: p.id }) })}</div></td>}</tr>); })}</tbody>
        </table></div>
      )}
      {!summary && !only && <div className="actions" style={{ justifyContent: 'flex-start' }}>{btn(t('申请立项'), proposeAct(), 'sm')}</div>}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={(v) => act.run(v).then(() => { reload(); onChange?.(); })} onClose={() => setAct(null)} />}
    </section>
  );
}

// 「研究 › 立项」：只办新课题立项（每年一次）。研究单元申请（随时）在研究目录「研究单元申请」一栏（#/research/apply，第二轮整理第 4 步），
// 旧的 #/apply/unit、#/apply/new、#/apply/<申请> 由 movedRoute 换过去
export function ApplyPage({ me }: { me: Me }) {
  return (
    <>
      <div className="top"><h2>{t('立项')}</h2></div>
      <p className="lede">{tn('新课题在这里申请立项，年度预算方案批准后开放，由联席会议评定档次。已有课题每年的延续申请在各自课题页的「预算」一栏办。研究单元不参加评定，挂在已立项的课题下面，全年随时可以在研究目录的「{0}」一栏申请。', { 0: <a href="#/research/apply">{t('研究单元申请')}</a> })}</p>
      <TopicApply me={me} />
    </>
  );
}

// 研究单元申请的情况：首页待办、研究目录「研究单元申请」、课题页都用这一套叫法（#136）
export function unitStage(u: UnitApply, today0 = today()): [string, 'ok' | 'bad' | 'warn' | 'pri'] {
  if (!u.proposed) return [t('已成立'), 'ok'];
  if (u.return_note) return [t('已退回'), 'bad'];
  if (!u.parent_ok_at) return [t('待课题负责人同意'), 'warn'];
  if (!u.meeting_on) return [t('联席会议在线表决中'), 'warn'];
  return !!u.veto_until && today0 > day(u.veto_until) ? [t('待核对'), 'pri'] : [t('否决期至 {0}', { 0: day(u.veto_until) }), 'warn'];
}
// ---------- 研究单元申请：随时提交，同意、退回、核对只在每期第一天（登记日）办。先经联席会议通过，再在这里申请；所挂课题的负责人同意后，助理对照纪要核对成立 ----------
export function UnitApplyCard({ me, onChange, focus }: { me: Me; onChange?: () => void; focus?: string }) {
  const { data, error, reload } = useViews<{ units: UnitApply[]; tags: ProjectTag[]; projects: Project[]; users: User[] }>({ units: ['unit_apply'], tags: ['project_tag'], projects: ['project'], users: ['users'] });
  const [act, setAct] = useState<Act | null>(null);
  const [files, setFiles] = useState<File[]>([]);   // 申请表里选的附件，提交申请以后逐个传（0679）
  const [fileMsg, setFileMsg] = useState('');
  const [fresh, setFresh] = useState(focus === 'new');   // 研究目录「申请研究单元」进来的，直接打开申请表
  // 从待办或飞书卡片点进来（#/research/apply/<申请>，旧的 #/apply/<申请>、#/projects/<申请> 也转到这里）：滚到这一行并高亮；new 滚到这一栏并打开申请表
  useEffect(() => { if (!data || !focus) return; const el = document.getElementById(focus === 'unit' || focus === 'new' ? 'unit-apply' : `unit-apply-${focus}`); if (el) el.scrollIntoView({ block: focus === 'unit' || focus === 'new' ? 'start' : 'center', behavior: 'smooth' }); }, [data, focus]);
  if (!data) return <section className="card"><h3>{t('研究单元申请')}</h3><Loading error={error} /></section>;
  const finance = can(me, 'budget.setup'), recorder = can(me, 'budget.evaluate'), director = me.role === 'director';
  const waiting = new Set(data.tags.filter((tv) => tv.proposed).map((tv) => tv.id));
  const hosts = data.projects.filter((p) => p.layer !== 'paper' && p.kind !== 'public' && p.active && !waiting.has(p.id)).sort((a, b) => a.code.localeCompare(b.code));
  const unitRows = data.units.filter((u) => u.proposed || u.mine).sort((a, b) => Number(b.proposed) - Number(a.proposed) || b.applied_at.localeCompare(a.applied_at));
  const vetoOver = (u: UnitApply) => !!u.veto_until && today() > day(u.veto_until);
  // 申请已经提交，附件没传上的不算提交失败：写明是哪几个，在下面的列表里再传
  const attach = async (id: unknown) => {
    if (!files.length) return;
    const bad = await uploadUnitFiles(String(id), files);
    setFiles([]); setFileMsg(bad.length ? t('申请已提交，这些附件没有传上，请在下面这份申请的「加附件」再传：{0}', { 0: bad.join('；') }) : '');
  };
  const unitAct = (u?: UnitApply): Act => ({
    title: u ? t('修改研究单元申请：{name}', { name: u.name }) : t('申请成立研究单元'), label: u ? t('重新提交') : t('提交申请'),
    hint: t('研究单元一律独立申请，挂在一个已立项的课题下面，中心公共开支之下不设。全年随时可以申请，不必等年度预算。提交后先由所挂课题的负责人在登记日（每期第一天）同意，本人即该课题负责人的免；同意后正则即在联席会议发起在线表决，赞成人数超过可以投票的有表决权成员一半的，研究单元即刻成立，不经否决期，申请人即为负责人；赞成已不可能过半的，即为未通过，退回申请人。已在联席会议上表决通过的，可以填写会议和纪要日期，改由助理在登记日对照纪要核对成立。研究单元不参加评定，使用所挂课题的预算，不单独编预算。{0}', { 0: !u && hosts.length === 0 ? t('目前没有可挂靠的已立项课题。') : '' }),
    fields: [...(u ? [] : [{ name: 'parent', label: t('所挂课题'), options: hosts.map((p): [string, string] => [p.id, `${p.code} ${p.name}${p.owner_name ? t('（负责人 {owner_name}）', { owner_name: p.owner_name }) : ''}`]) } as Field]),
      { name: 'name', label: t('研究单元名称（写研究的问题或贡献；不只写体裁，不写人名，不中英混写）'), value: u?.name },
      { name: 'meeting_on', label: t('联席会议通过的日期（只填在正则开过、会上已表决通过的那次会议；不填，提交后自动列入议程）'), type: 'date', required: false, value: u?.meeting_on ? day(u.meeting_on) : '' },
      { name: 'minutes_on', label: t('会议纪要发出的日期（同上）'), type: 'date', required: false, value: u?.minutes_on ? day(u.minutes_on) : '' },
      { name: 'note', label: t('说明（研究内容，拟使用的经费和资源）'), type: 'area', value: u?.apply_note ?? '' },
      { name: 'members', label: t('拟加入的成员（选填，成立后可再调整）'), type: 'multi', required: false, value: u?.member_ids ?? '',
        options: data.users.filter((x) => x.active && x.id !== me.id).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((x): [string, string] => [x.id, x.name]) },
      // 毕业论文研究单元（0614）：新申请可直接标记，每人一个；已有标记的在研究单元主页基本项里改
      ...(u ? [] : [{ name: 'thesis', label: t('作为本人的毕业论文研究单元（在读硕士、博士研究生每人一个，不受成长路径身份和两个研究单元上限的限制；硕士研究生标记的，所挂课题的负责人自动加入名单）'), type: 'check', required: false, value: 'false' } as Field])],
    run: async (v) => {
      // 毕业论文研究单元（0656）：新申请走 propose_thesis_unit，不受成长路径身份和两个研究单元上限的限制，提交后即标记
      if (!u && v.thesis === 'true') {
        await attach(await rpc('propose_thesis_unit', { parent: v.parent, name: v.name, meeting_on: v.meeting_on || null, minutes_on: v.minutes_on || null, note: v.note, members: v.members || null }));
        return;
      }
      const id = await rpc('propose_unit', { id: u?.id ?? null, parent: u?.parent_id ?? v.parent, name: v.name, meeting_on: v.meeting_on || null, minutes_on: v.minutes_on || null, note: v.note, members: v.members || null });
      if (!u) await attach(id);
    },
    extra: (v) => <><UnitNameHint name={v.name ?? ''} thesis={v.thesis === 'true'} />{!u && <UnitFilePick files={files} onChange={setFiles} />}</> });
  const renameAct = (u: UnitApply): Act => ({
    title: t('修改名称：{name}', { name: u.name }), label: t('保存'), hint: t('只改名称。已有的同意和投票不受影响，联席会议议题的标题跟着改。'),
    fields: [{ name: 'name', label: t('名称'), value: u.name }], run: (v) => rpc('rename_project', { id: u.id, name: v.name }), extra: (v) => <UnitNameHint name={v.name ?? ''} /> });
  const btn = (label: string, a: Act, cls = 'sm ghost') => <button className={a.danger ? `${cls} danger` : cls} onClick={() => setAct(a)}>{label}</button>;
  const shown = act ?? (fresh ? unitAct() : null);
  return (
    <section className="card" id="unit-apply">
      <h3>{t('研究单元申请')} <span className="h3sub">{t('随时提交，每期第一天办理 ·')} {recorder ? t('按联席会议纪要核对') : t('本人提交的申请，以及本人所负责课题之下的申请')}</span></h3>
      <p className="hint">{t('研究单元一律独立申请，挂在一个已立项的课题下面，随时可以提交，不必等年度预算；所挂课题负责人的同意、退回和助理的核对，只在每两周一期的第一天（登记日）办理，其余日子不办。课题负责人同意后，正则在联席会议发起在线表决，赞成人数超过可以投票的有表决权成员一半的即刻成立，不经否决期，成立后申请人即为负责人。已在会上表决通过、填了会议日期的，由助理对照纪要核对成立。研究单元不参加评定，使用所挂课题的预算。')}</p>
      {unitRows.length === 0 ? <Empty>{t('暂无研究单元申请。')}</Empty> : (
        <div className="scroll"><table className="unit-apply">
          <thead><tr><th>{t('研究单元')}</th><th>{t('所挂课题')}</th><th>{t('申请人')}</th><th>{t('联席会议 · 纪要')}</th><th>{t('情况与办理')}</th></tr></thead>
          <tbody>{unitRows.map((u) => (
            <tr key={u.id} id={`unit-apply-${u.id}`} className={focus === u.id ? 'hl' : undefined}><td className="wrap">{u.proposed && !u.mine ? u.name : <a href={unitHref(u.id)}>{u.name}</a>}<span className="sub2">{u.code}</span>{u.apply_note && (u.apply_note.length > 60
                  ? <details className="sub2 fold" style={{ marginLeft: 0 }}><summary>{u.apply_note.slice(0, 60)}{t('…（展开）')}</summary>{u.apply_note}</details>
                  : <div className="sub2" style={{ marginLeft: 0 }}>{u.apply_note}</div>)}
                {u.member_names && <div className="sub2" style={{ marginLeft: 0 }}>{t('成员：')}{u.member_names}</div>}
                <UnitFiles unit={u.id} canUpload={u.mine && u.proposed} /></td>
              <td><a href={topicHref(u.parent_id, 'units')}>{u.parent_name}</a></td><td>{u.owner_name ?? '—'}</td>
              <td>{u.meeting_on ? <>{day(u.meeting_on)} {t('通过')}<div className="sub2" style={{ marginLeft: 0 }}>{day(u.minutes_on)} {t('发出纪要')}</div></> : <a href="#/council">{t('在线表决')}</a>}</td>
              <td className="wrap">{!u.proposed ? <><Badge tone="ok">{t('已成立')}</Badge>{u.checked_by_name && <div className="sub2" style={{ marginLeft: 0 }}>{u.checked_by_name} {t('核对')}</div>}</>
                : u.return_note ? <><Badge tone="bad">{t('已退回')}</Badge><div className="sub2" style={{ marginLeft: 0 }}>{u.return_note}</div></>
                : !u.parent_ok_at ? <><Badge tone="warn">{unitStage(u)[0]}</Badge>{u.parent_owner_name && <div className="sub2" style={{ marginLeft: 0 }}>{u.parent_owner_name}</div>}</>
                : !u.meeting_on ? <><Badge tone="warn">{t('联席会议在线表决中')}</Badge>{u.parent_ok_by_name && <div className="sub2" style={{ marginLeft: 0 }}>{u.parent_ok_by_name} {t('已同意')}</div>}</>
                : <>{vetoOver(u) ? <Badge tone="pri">{t('待核对')}</Badge> : <Badge tone="warn">{t('否决期至')} {day(u.veto_until)}</Badge>}{u.parent_ok_by_name && <div className="sub2" style={{ marginLeft: 0 }}>{u.parent_ok_by_name} {t('已同意')}</div>}</>}
                <div className="acts unit-acts">
                {u.can_ok && u.proposed && !u.return_note && !u.parent_ok_at && btn(t('同意'), { title: t('同意成立研究单元：{name}', { name: u.name }), label: t('同意'), fields: [],
                  hint: t('{0}申请在「{parent_name}」之下成立该研究单元。成立后，研究单元名单里的人使用本课题的预算提交支出申请、申领资源。同意后正则在联席会议发起在线表决，赞成人数超过有表决权成员一半的即刻成立；已在会上表决通过的，由助理对照纪要核对成立。', { 0: u.owner_name ?? t('申请人'), parent_name: u.parent_name }), run: () => rpc('approve_unit', { unit: u.id }) }, 'sm')}
                {recorder && u.proposed && !u.return_note && <button className="sm" disabled={!u.meeting_on || !(vetoOver(u) || director) || !u.parent_ok_at} title={!u.meeting_on ? t('联席会议决议生效后方可确认成立') : !u.parent_ok_at ? t('所挂课题的负责人同意后方可确认成立') : vetoOver(u) || director ? undefined : t('否决期届满后方可确认成立')} onClick={() => setAct({ title: t('确认成立：{name}', { name: u.name }), label: t('确认成立'), fields: [],
                  hint: t('请对照联席会议纪要核对：{0} 的会议确已通过该研究单元，纪要于 {1} 发出{2}。确认后研究单元成立，挂在「{parent_name}」之下，{3}为负责人。', { 0: day(u.meeting_on), 1: day(u.minutes_on), 2: vetoOver(u) ? t('，否决期已满且中心负责人未否决') : t('。否决期至 ') + day(u.veto_until) + t(' 届满，中心负责人本人确认即表示不否决'), parent_name: u.parent_name, 3: u.owner_name ?? t('申请人') }), run: () => rpc('confirm_unit', { unit: u.id }) })}>{t('确认成立')}</button>}
                {(recorder || u.can_ok) && u.proposed && !u.return_note && btn(t('退回'), { title: t('退回申请：{name}', { name: u.name }), label: t('退回'), danger: true, hint: t('会议没有这一项、内容与纪要不符、已被中心负责人否决，或所挂课题的负责人不同意的，退回并写明原因。申请人可修改后重新提交。'), fields: [{ name: 'note', label: t('退回原因'), type: 'area' }], run: (v) => rpc('return_unit', { unit: u.id, note: v.note }) })}
                {u.mine && u.proposed && btn(t('修改名称'), renameAct(u))}
                {u.mine && u.proposed && btn(t('修改'), unitAct(u))}
                {(u.mine || finance) && u.proposed && btn(t('撤回'), { title: t('撤回申请：{name}', { name: u.name }), label: t('撤回'), danger: true, fields: [], hint: t('撤回后该申请删除。'), run: () => rpc('withdraw_unit', { unit: u.id }) })}</div></td></tr>))}</tbody>
        </table></div>
      )}
      <div className="actions" style={{ justifyContent: 'flex-start' }}>{btn(t('申请成立研究单元'), unitAct(), 'sm')}</div>
      {fileMsg && <div className="msg warn" role="status">{fileMsg}</div>}
      {shown && <ActionDialog title={shown.title} hint={shown.hint} fields={shown.fields} danger={shown.danger} submitLabel={shown.label} extra={shown.extra}
        onSubmit={(v) => shown.run(v).then(() => { reload(); onChange?.(); })} onClose={() => { setAct(null); setFresh(false); setFiles([]); }} />}
    </section>
  );
}
