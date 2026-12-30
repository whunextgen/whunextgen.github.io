import { useState } from 'react';
import { saveEdit, saveForm } from '../finedit';
import { rpc, useViews, type Card, type Emergency, type Me, type Outbox, type Perm, type Project, type RbacLog, type RoleDef, type RoleGrant, type Subject, type Template, type TemplateCap, type User, type UserAdmin } from '../api';
import { ActionDialog, Badge, Empty, END_RULE, END_RULE_CHOICES, FUND_KIND, Loading, can, DEVICE_OFF, PERSON, ROLE, ROLE_OPTIONS, day, money, num, today, type Field } from '../ui';
import { t, tn } from '../i18n';
import { FeishuSettings } from './FeishuSettings';

interface Act { label: string; title: string; hint?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
type Opt = [string, string];

// 经费卡的输入项。负责人、经费性质、科目模板以所属项目为准，不在卡上改；新开的卡在「项目管理」里开
export function cardFields(c: Card): Field[] {
  return [
    { name: 'card_no', label: t('经费卡号'), value: c.card_no },
    { name: 'name', label: t('经费卡名称（同一项目同年度有多张时用于区分，如直接费、间接费）'), value: c.name },
    { name: 'applied', label: t('申请数（元，选填）'), type: 'number', required: false, value: c.applied != null ? String(num(c.applied)) : '' },
    { name: 'granted', label: t('下达数（元，按下达通知填写；留空则按各科目明细合计）'), type: 'number', required: false, value: c.granted != null ? String(num(c.granted)) : '' },
    { name: 'start_date', label: t('下达日'), type: 'date', value: day(c.start_date) },
    { name: 'cutoff_date', label: t('单据截止日'), type: 'date', value: day(c.cutoff_date) },
    { name: 'settle_date', label: t('结清日（选填，到期自动提交结清）'), type: 'date', required: false, value: c.settle_date ? day(c.settle_date) : '' },
    { name: 'end_rule', label: t('到期处理'), options: END_RULE_CHOICES, value: c.end_rule },
    { name: 'rule_note', label: t('备注（选填）'), required: false, value: c.rule_note ?? '' },
    { name: 'received', label: t('已到账金额（元；横向经费的支出不得超过已到账，其他性质仅作记录）'), type: 'number', required: false, value: c.received != null ? String(num(c.received)) : '' },
    { name: 'priority', label: t('下达优先级（1–99，数值小者优先；留空按到期规则排序）'), type: 'number', required: false, value: c.priority != null ? String(c.priority) : '' },
  ];
}
// 基本信息、到账和优先级、申请数、下达数一次存完
export const saveCard = (c: Card, v: Record<string, string>) => saveForm('card', c.card_id, cardFields(c), v);

const GRANT: Record<string, [string, string]> = { active: [t('生效中'), 'ok'], upcoming: [t('未到开始日'), 'warn'], expired: [t('已过期'), ''], revoked: [t('已收回'), ''] };
const LOG: Record<string, string> = { grant: t('授权'), revoke: t('收回'), role_new: t('新建角色'), role_edit: t('修改角色'), role_delete: t('删除角色'), base_role: t('变更基础角色'), self_approve: t('本人审批本人事项') };
const SCOPE: Record<string, string> = { global: t('全中心'), project: t('可按课题/研究单元'), card: t('可按经费卡') };
const OUT: Record<string, [string, string]> = { queued: [t('排队中'), 'warn'], sent: [t('已发送'), 'ok'], failed: [t('发送失败'), 'bad'], expired: [t('已过期'), ''], held: [t('等 9:00 合并'), 'warn'], merged: [t('已并进 9:00 那一条'), 'ok'], log: [t('没有发，只留记录'), ''] };

export function Admin({ me }: { me: Me }) {
  const director = can(me, 'user.manage'), canLimit = can(me, 'limit.manage'), rbac = can(me, 'rbac.manage'), seesRbac = rbac || can(me, 'read.admin');
  const canCards = can(me, 'card.manage'), canRules = can(me, 'rule.manage'), canPeople = can(me, 'people.manage');
  const [tab, setTab] = useState<'cards' | 'templates' | 'users' | 'roles' | 'grants' | 'rbaclog' | 'kinds' | 'limits' | 'outbox' | 'feishu'>(can(me, 'card.manage', 'read.finance') ? 'cards' : 'roles');
  const [matrix, setMatrix] = useState(false);
  const [tpl, setTpl] = useState('');
  const [act, setAct] = useState<Act | null>(null);
  const { data, error, reload } = useViews<{ cards: Card[]; templates: Template[]; subjects: Subject[]; caps: TemplateCap[]; users: User[];
    admin: UserAdmin[]; limits: Emergency[]; outbox: Outbox[]; perms: Perm[]; roles: RoleDef[]; grants: RoleGrant[]; rlog: RbacLog[]; projects: Project[] }>({
    cards: ['card'], templates: ['template'], subjects: ['subject'], caps: ['template_cap'], users: ['users'],
    admin: ['user_admin'], limits: ['emergency'], outbox: ['outbox'],
    perms: ['perm'], roles: ['role'], grants: ['role_grant'], rlog: ['rbac_log'], projects: ['project'],
  });
  if (!data) return <Loading error={error} />;

  const tplOpts = data.templates.map((tv): Opt => [tv.id, tv.name]);
  const owners = data.users.filter((u) => u.active).map((u): Opt => [u.id, t('{name}（{0}）', { name: u.name, 0: ROLE[u.role] })]);
  const userName = new Map(data.users.map((u) => [u.id, u.name]));
  const cards = [...data.cards].sort((a, b) => a.status.localeCompare(b.status) || a.card_no.localeCompare(b.card_no));
  const tv = data.templates.find((x) => x.id === tpl) ?? data.templates[0];
  const subs = data.subjects.filter((s) => s.template_id === tv?.id && !s.card_id).sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code));
  const subName = new Map(subs.map((s) => [s.id, s.name]));
  const caps = data.caps.filter((k) => k.template_id === tv?.id);
  const year = new Date().getFullYear();
  const btn = (a: Act) => <button key={a.label} className={`sm ghost ${a.danger ? 'danger' : ''}`} onClick={() => setAct(a)}>{a.label}</button>;

  const subjectAct = (s?: Subject): Act => ({
    label: s ? t('修改') : t('新增科目'), title: s ? t('修改科目：{name}', { name: s.name }) : t('为「{name}」新增科目', { name: tv!.name }),
    hint: s ? t('科目代码确定后不可修改，人员费和历史数据按代码对应。') : t('代码仅限字母、数字和下划线；新增后该模板下所有经费卡均增加该科目，预算为零。'),
    fields: [...(s ? [] : [{ name: 'code', label: t('科目代码') } as Field]), { name: 'name', label: t('科目名称'), value: s?.name },
      { name: 'school_name', label: t('学校财务系统科目名（选填）'), required: false, value: s?.school_name ?? '' },
      { name: 'sort', label: t('排序号'), type: 'number', required: false, value: s ? String(s.sort) : '' }],
    run: (v) => s ? saveEdit('subject', s.id, { name: s.name, school_name: s.school_name, sort: String(s.sort) }, { name: v.name, school_name: v.school_name, sort: v.sort ? String(Math.round(Number(v.sort))) : '' })
      : rpc('save_subject', { id: null, template_id: tv!.id, code: v.code, name: v.name, school_name: v.school_name, sort: v.sort ? Math.round(Number(v.sort)) : null }),
  });
  const capAct = (k?: TemplateCap): Act => ({
    label: k ? t('修改') : t('新增比例上限'), title: k ? t('修改比例上限：{name}', { name: k.name }) : t('为「{name}」新增比例上限', { name: tv!.name }),
    hint: t('所选科目的现行预算合计不得超过经费卡总预算的该比例；录入预算和办理预算变更时校验。'),
    fields: [{ name: 'name', label: t('规则名称'), value: k?.name }, { name: 'ratio', label: t('上限（%）'), type: 'number', value: k ? String(num(k.max_ratio) * 100) : '' },
      { name: 'subjects', label: t('计入科目'), type: 'multi', options: subs.map((s): Opt => [s.id, s.name]), value: (k?.subject_ids ?? []).join(',') }],
    run: (v) => k ? saveEdit('template_cap', k.id, { name: k.name, max_ratio: num(k.max_ratio), subjects: k.subject_ids }, { name: v.name, max_ratio: Number(v.ratio) / 100, subjects: v.subjects.split(',').filter(Boolean) })
      : rpc('save_cap', { id: null, template_id: tv!.id, name: v.name, max_ratio: Number(v.ratio) / 100, subject_ids: v.subjects.split(',').filter(Boolean) }),
  });
  const userAct = (u?: UserAdmin): Act => ({
    label: u ? t('修改') : t('新增用户'), title: u ? t('修改用户：{name}', { name: u.name }) : t('新增用户'),
    hint: u ? t('停用后不可登录，历史记录保留。') : t('按企业邮箱登记；本人首次使用飞书登录时，邮箱一致即自动关联该账号和角色。'),
    fields: [{ name: 'name', label: t('姓名'), value: u?.name }, { name: 'email', label: u ? t('企业邮箱（选填）') : t('企业邮箱'), required: !u, value: u?.email ?? '' },
      { name: 'role', label: t('基础角色'), options: ROLE_OPTIONS, value: u?.role === 'leader' ? 'member' : u?.role ?? 'member' },
      ...(u ? [{ name: 'active', label: t('在用（取消勾选即停用）'), type: 'check', value: String(u.active) } as Field] : [])],
    run: (v) => rpc('save_user', { id: u?.id ?? null, name: v.name, email: v.email, role: v.role, active: u ? v.active === 'true' : true }),
  });
  const mergeAct = (u: UserAdmin): Act => ({
    label: t('合并'), title: t('将「{name}」并入其他账号', { name: u.name }), danger: true,
    hint: t('用于同一人有两个账号的情形。「{name}」名下的经费卡、申请、额度和记录全部转入保留账号，随后「{name}」停用。两个账号均已绑定飞书的不可合并。合并不可撤销。', { name: u.name }),
    fields: [{ name: 'into', label: t('保留账号'), options: data.admin.filter((x) => x.id !== u.id && x.active).map((x): Opt => [x.id, `${x.name}${x.email ? ` ${x.email}` : ''}${x.linked ? t('（已绑定飞书）') : ''}`]) }],
    run: (v) => rpc('merge_user', { from_id: u.id, into_id: v.into }),
  });
  const limitAct = (l?: Emergency): Act => ({
    label: l ? t('修改') : t('设置限额'), title: t('紧急通道限额'), hint: t('紧急通道支出不经事前审批直接计入承诺，事后补批。单笔和全年累计均设上限。'),
    fields: [{ name: 'year', label: t('年度'), type: 'number', value: String(l?.year ?? year) }, { name: 'per_request', label: t('单笔上限（元）'), type: 'number', value: l ? String(num(l.per_request)) : '' },
      { name: 'per_year', label: t('全年额度（元）'), type: 'number', value: l ? String(num(l.per_year)) : '' }],
    run: (v) => { const yr = Math.round(Number(v.year)), o = data.limits.find((x) => x.year === yr);
      return saveEdit('emergency_limit', String(yr), { per_request: o && num(o.per_request), per_year: o && num(o.per_year) }, { per_request: v.per_request, per_year: v.per_year }); },
  });

  // ---- 角色与授权 ----
  const perms = [...data.perms].sort((a, b) => a.sort - b.sort);
  const permName = new Map(perms.map((x) => [x.code, x.name]));
  const groupsOf = [...new Set(perms.map((x) => x.grp))];
  const roles = [...data.roles].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'zh'));
  const now = today();
  const live = data.grants.filter((g) => g.state === 'active' || g.state === 'upcoming');
  const roleKind = (r: RoleDef) => r.builtin ? (r.implicit ? t('随课题/研究单元') : t('基础角色')) : r.code ? t('预置') : t('自定义');
  const roleScope = (r: RoleDef) => r.perms.length > 0 && r.perms.every((c) => perms.find((x) => x.code === c)?.scope === 'card') ? t('按经费卡')
    : r.perms.length > 0 && r.perms.every((c) => perms.find((x) => x.code === c)?.scope !== 'global') ? t('按课题/研究单元') : t('全中心');
  const roleAct = (r?: RoleDef): Act => ({
    label: r ? t('修改') : t('新建角色'), title: r ? t('修改角色：{name}', { name: r.name }) : t('新建角色'),
    hint: r ? t('修改后，当前持有该角色的 {holders} 人立即生效。批准和经办、批准和入账不得置于同一角色。', { holders: r.holders }) : t('勾选该角色的权限范围。批准和经办、批准和入账不得置于同一角色。仅含课题、研究单元类权限点的角色可按课题或研究单元授权，仅含经费卡查看的可按经费卡授权。'),
    fields: [{ name: 'name', label: t('名称'), value: r?.name }, { name: 'note', label: t('说明（选填）'), required: false, value: r?.note ?? '' },
      ...groupsOf.map((g): Field => ({ name: `g:${g}`, label: g, type: 'multi', required: false, value: perms.filter((x) => x.grp === g && r?.perms.includes(x.code)).map((x) => x.code).join(','),
        options: perms.filter((x) => x.grp === g).map((x): Opt => [x.code, x.scope === 'global' ? x.name : t('{name}（{0}）', { name: x.name, 0: SCOPE[x.scope] })]) }))],
    run: (v) => rpc('save_role', { id: r?.id ?? null, name: v.name, note: v.note || null,
      perms: Object.entries(v).filter(([k]) => k.startsWith('g:')).flatMap(([, x]) => x.split(',').filter(Boolean)) }),
  });
  const grantAct = (): Act => ({
    label: t('授权'), title: t('新增授权'),
    hint: t('基础角色（成员、负责人、财务岗、中心负责人）在「用户」页签修改；此处为基础角色之外另授的角色，一人可有多个。范围留空即全中心；临时代理须填写截止日，到期自动失效。不得为本人授权。'),
    fields: [{ name: 'user', label: t('被授权人'), options: data.users.filter((u) => u.active && u.id !== me.id).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((u): Opt => [u.id, t('{name}（{0}）', { name: u.name, 0: ROLE[u.role] })]) },
      { name: 'role', label: t('角色'), options: roles.filter((r) => !r.implicit && !r.locked).map((r): Opt => [r.id, `${r.name} · ${roleScope(r)}`]) },
      { name: 'project', label: t('限定课题或研究单元（选填）'), required: false, options: data.projects.filter((x) => x.active).map((x): Opt => [x.id, `${x.code} ${x.name}`]) },
      { name: 'card', label: t('限定经费卡（选填）'), required: false, options: cards.filter((c) => c.status === 'active').map((c): Opt => [c.card_id, `${c.card_no} ${c.name}`]) },
      { name: 'from', label: t('开始日'), type: 'date', value: now }, { name: 'to', label: t('截止日（长期有效的留空）'), type: 'date', required: false },
      { name: 'note', label: t('事由（选填）'), required: false }],
    run: (v) => rpc('grant_role', { user_id: v.user, role_id: v.role, project_id: v.project || null, card_id: v.card || null, from_date: v.from, to_date: v.to || null, note: v.note || null }),
  });
  const revokeAct = (g: RoleGrant): Act => ({
    label: t('收回'), title: t('收回 {user_name} 的「{role_name}」', { user_name: g.user_name, role_name: g.role_name }), danger: true, hint: t('收回后立即失效，记录保留。'),
    fields: [{ name: 'note', label: t('原因（选填）'), required: false }], run: (v) => rpc('revoke_grant', { id: g.id, note: v.note || null }),
  });
  const scopeOf = (g: RoleGrant) => g.project_name ? t('课题/研究单元：{project_name}', { project_name: g.project_name }) : g.card_name ? t('经费卡：{card_name}', { card_name: g.card_name }) : t('全中心');

  const tabs: [typeof tab, string][] = [['cards', t('经费卡 {length}', { length: cards.length })], ['templates', t('科目模板 {length}', { length: data.templates.length })],
    ...(director ? [['users', t('用户 {length}', { length: data.admin.length })] as [typeof tab, string]] : []),
    ...(seesRbac ? [['roles', t('角色 {length}', { length: roles.length })], ['grants', t('授权 {length}', { length: live.length })], ['rbaclog', t('授权记录')]] as [typeof tab, string][] : []),
    ['kinds', t('学校身份')], ['limits', t('紧急通道限额')], ['outbox', t('飞书通知')], ...(me.role === 'director' ? [['feishu', t('飞书')] as [typeof tab, string]] : [])];
  const kindAct = (u: User): Act => ({
    label: u.kind ? t('修改') : t('登记'), title: t('登记学校身份：{name}', { name: u.name }),
    hint: t('老师、博士后、博士、硕士等。能不能领公共设备不看这里，看「人员」里填的参与方式。'),
    fields: [{ name: 'kind', label: t('学校身份（留空即清空）'), options: Object.entries(PERSON), required: false, value: u.kind ?? '' }],
    run: (v) => rpc('set_user_kind', { user_id: u.id, kind: v.kind || null }),
  });

  return (
    <>
      <div className="top"><h2>{t('权限管理')}</h2></div>
      <div className="tabs" style={{ marginBottom: 18 }}>
        {tabs.map(([k, label]) => <button key={k} className="sm" aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>)}
      </div>

      {tab === 'cards' && (
        <section className="card">
          <h3>{t('经费卡')}</h3>
          <p className="hint">{tn('每张经费卡是一个项目某次下达的经费，可以跨年度使用。新开经费卡请到{0}，同一项目同一年度可有多张；开卡后在经费卡页面录入下达数和考核节点，负责人和科目模板以项目为准。', { 0: <a href="#/funds">{t('项目管理')}</a> })}</p>
          {cards.length === 0 ? <Empty>{t('暂无经费卡。')}</Empty> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('卡号')}</th><th>{t('年度')}</th><th>{t('名称')}</th><th>{t('模板')}</th><th>{t('负责人')}</th><th>{t('下达日')}</th><th>{t('单据截止')}</th><th>{t('结清日')}</th><th className="r">{t('现行预算')}</th><th>{t('状态')}</th><th /></tr></thead>
              <tbody>{cards.map((c) => (
                <tr key={c.card_id}><td className="code">{c.card_no}</td><td>{c.year}</td><td><a href={`#/card/${c.card_id}`}>{c.name}</a></td><td>{c.template_name}</td>
                  <td>{userName.get(c.owner_id ?? '') ?? '—'}</td><td>{day(c.start_date)}</td><td>{day(c.cutoff_date)}</td><td>{day(c.settle_date)}</td>
                  <td className="r">{money(c.cur)}</td><td>{c.status === 'settled' ? <Badge>{t('已结清')}</Badge> : <Badge tone="ok">{t('在用')}</Badge>}</td>
                  <td><div className="acts">{canCards && c.status === 'active' && btn({ label: t('修改'), title: t('修改经费卡：{name} {year}', { name: c.name, year: c.year }), fields: cardFields(c), run: (v) => saveCard(c, v) })}</div></td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}

      {tab === 'templates' && (
        <>
          <section className="card">
            <h3>{t('科目模板')}</h3>
            <p className="hint">{t('每张经费卡的科目由模板确定。科目锁定的模板（如人才经费）不可增减科目，其经费卡不可办理预算变更。')}</p>
            <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}>
              <button className="sm" onClick={() => setAct({ label: t('新建'), title: t('新建科目模板'), fields: [{ name: 'code', label: t('模板代码') }, { name: 'name', label: t('模板名称') },
                { name: 'locked', label: t('科目锁定（不可变更预算）'), type: 'check', value: 'false' }],
                run: (v) => rpc('save_template', { id: null, code: v.code, name: v.name, locked: v.locked === 'true' }) })}>{t('新建模板')}</button></div>
            <div className="scroll"><table>
              <thead><tr><th>{t('代码')}</th><th>{t('名称')}</th><th>{t('科目锁定')}</th><th className="r">{t('科目数')}</th><th className="r">{t('在用经费卡')}</th><th /></tr></thead>
              <tbody>{data.templates.map((x) => (
                <tr key={x.id}><td className="code">{x.code}</td><td>{x.name}</td><td>{x.locked ? <Badge tone="warn">{t('锁定')}</Badge> : '—'}</td>
                  <td className="r">{data.subjects.filter((s) => s.template_id === x.id && !s.card_id).length}</td><td className="r">{x.cards}</td>
                  <td><div className="acts"><button className="sm ghost" aria-pressed={tv?.id === x.id} onClick={() => setTpl(x.id)}>{t('查看科目')}</button>
                    {btn({ label: t('修改'), title: t('修改模板：{name}', { name: x.name }), fields: [{ name: 'code', label: t('模板代码'), value: x.code }, { name: 'name', label: t('模板名称'), value: x.name },
                      { name: 'locked', label: t('科目锁定（不可变更预算）'), type: 'check', value: String(x.locked) }],
                      run: (v) => saveEdit('template', x.id, { code: x.code, name: x.name, locked: String(x.locked) }, v) })}</div></td></tr>
              ))}</tbody>
            </table></div>
          </section>
          {tv && (
            <>
              <section className="card">
                <h3>{tv.name} {t('的科目')}</h3>
                {!tv.locked && <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(subjectAct())}>{t('新增科目')}</button></div>}
                {subs.length === 0 ? <Empty>{t('该模板暂无科目。')}</Empty> : (
                  <div className="scroll"><table>
                    <thead><tr><th className="r">{t('排序')}</th><th>{t('代码')}</th><th>{t('名称')}</th><th>{t('学校侧科目名')}</th><th /></tr></thead>
                    <tbody>{subs.map((s) => (
                      <tr key={s.id}><td className="r">{s.sort}</td><td className="code">{s.code}</td><td>{s.name}</td><td>{s.school_name ?? '—'}</td>
                        <td><div className="acts">{btn(subjectAct(s))}
                          {!tv.locked && btn({ label: t('删除'), title: t('删除科目：{name}', { name: s.name }), hint: t('仅从未有过预算、支出和人员费的科目可删除。'), danger: true, fields: [], run: () => rpc('delete_subject', { id: s.id }) })}</div></td></tr>
                    ))}</tbody>
                  </table></div>
                )}
              </section>
              <section className="card">
                <h3>{tv.name} {t('的比例上限')}</h3>
                <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}><button className="sm" disabled={subs.length === 0} onClick={() => setAct(capAct())}>{t('新增比例上限')}</button></div>
                {caps.length === 0 ? <Empty>{t('该模板暂无比例上限。')}</Empty> : (
                  <table>
                    <thead><tr><th>{t('规则')}</th><th className="r">{t('上限')}</th><th>{t('计入科目')}</th><th /></tr></thead>
                    <tbody>{caps.map((k) => (
                      <tr key={k.id}><td>{k.name}</td><td className="r">{(num(k.max_ratio) * 100).toFixed(0)}%</td>
                        <td className="wrap">{k.subject_ids.map((id) => subName.get(id) ?? t('科目')).join(t('、'))}</td>
                        <td><div className="acts">{btn(capAct(k))}{btn({ label: t('删除'), title: t('删除比例上限：{name}', { name: k.name }), danger: true, fields: [], run: () => rpc('delete_cap', { id: k.id }) })}</div></td></tr>
                    ))}</tbody>
                  </table>
                )}
              </section>
            </>
          )}
        </>
      )}

      {tab === 'users' && director && (
        <section className="card">
          <h3>{t('用户')}</h3>
          <p className="hint">{t('仅支持飞书登录。未登记人员首次登录自动成为成员；基础角色只有成员、财务岗、中心负责人三种；课题和研究单元的负责人不是基础角色，通过立项的成员即为其课题的负责人。需授予财务岗或中心负责人的，先在此按企业邮箱登记，或在其登录后在此修改。基础角色之外的角色在「授权」页签授予。')}</p>
          <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(userAct())}>{t('新增用户')}</button></div>
          <div className="scroll"><table>
            <thead><tr><th>{t('姓名')}</th><th>{t('企业邮箱')}</th><th>{t('基础角色')}</th><th>{t('另授角色')}</th><th>{t('飞书')}</th><th className="r">{t('名下经费卡')}</th><th className="r">{t('申请')}</th><th>{t('状态')}</th><th /></tr></thead>
            <tbody>{[...data.admin].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'zh')).map((u) => (
              <tr key={u.id}><td>{u.name}{u.id === me.id && <span className="sub2"> {t('本人')}</span>}</td><td className="code">{u.email ?? '—'}</td><td>{ROLE[u.role]}</td>
                <td className="wrap">{live.filter((g) => g.user_id === u.id && g.state === 'active').map((g) => g.role_name).join(t('、')) || '—'}</td>
                <td>{u.linked ? <Badge tone="ok">{t('已绑定')}</Badge> : <Badge tone="warn">{t('未登录')}</Badge>}{u.migrated && <span className="sub2"> {t('旧系统迁入')}</span>}</td>
                <td className="r">{u.cards}</td><td className="r">{u.requests}</td><td>{u.active ? t('在用') : <Badge>{t('已停用')}</Badge>}</td>
                <td><div className="acts">{btn(userAct(u))}{u.active && u.id !== me.id && btn(mergeAct(u))}</div></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {tab === 'roles' && seesRbac && (
        <>
          <section className="card wide">
            <h3>{t('角色')} <span className="h3sub">{t('角色为一组权限点；一人可有多个角色')}</span></h3>
            <p className="hint">{t('每人有一个基础角色，在「用户」页签设定；其余角色在「授权」页签按需授予，可限定到某个课题、研究单元或某张经费卡，也可设截止日。课题和研究单元负责人的权限随其负责的课题或研究单元确定，无需授权。 批准和经办、批准和入账、确认变更和备案不得由同一人承担，授权和修改角色时系统自动校验。')}</p>
            {rbac && <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(roleAct())}>{t('新建角色')}</button>
              <button className="sm ghost" aria-pressed={matrix} onClick={() => setMatrix(!matrix)}>{matrix ? t('收起对照表') : t('权限对照表')}</button></div>}
            <div className="scroll"><table>
              <thead><tr><th>{t('角色')}</th><th>{t('类型')}</th><th>{t('授权范围')}</th><th>{t('权限范围')}</th><th className="r">{t('现有人数')}</th><th /></tr></thead>
              <tbody>{roles.map((r) => (
                <tr key={r.id}><td>{r.name}{r.note && <div className="sub2">{r.note}</div>}</td>
                  <td>{r.builtin ? <Badge tone="pri">{roleKind(r)}</Badge> : <Badge>{roleKind(r)}</Badge>}</td><td>{r.implicit ? t('本人负责的课题和研究单元') : roleScope(r)}</td>
                  <td className="wrap">{groupsOf.map((g) => { const on = perms.filter((x) => x.grp === g && r.perms.includes(x.code)); return on.length === 0 ? null : (
                    <div key={g}><span className="sub2">{g}　</span>{on.map((x) => x.name).join(t('、'))}</div>); })}</td>
                  <td className="r">{r.holders}</td>
                  <td><div className="acts">{rbac && !r.locked && btn(roleAct(r))}
                    {rbac && !r.builtin && btn({ label: t('删除'), title: t('删除角色：{name}', { name: r.name }), hint: t('仍有人持有的角色不可删除，须先收回授权。'), danger: true, fields: [], run: () => rpc('delete_role', { id: r.id }) })}</div></td></tr>
              ))}</tbody>
            </table></div>
          </section>
          {matrix && (
            <section className="card wide">
              <h3>{t('权限对照表')} <span className="h3sub">{perms.length} {tn('个权限点 × {length} 个角色', { length: roles.length })}</span></h3>
              <div className="scroll"><table className="matrix">
                <thead><tr><th>{t('权限点')}</th>{roles.map((r) => <th key={r.id} className="c">{r.name}</th>)}</tr></thead>
                <tbody>{groupsOf.flatMap((g) => [
                  <tr key={g}><td colSpan={roles.length + 1}><b>{g}</b></td></tr>,
                  ...perms.filter((x) => x.grp === g).map((x) => (
                    <tr key={x.code}><td>{x.name}{x.scope !== 'global' && <span className="sub2"> {SCOPE[x.scope]}</span>}</td>
                      {roles.map((r) => <td key={r.id} className="c">{r.perms.includes(x.code) ? '●' : ''}</td>)}</tr>))])}</tbody>
              </table></div>
            </section>
          )}
        </>
      )}

      {tab === 'grants' && seesRbac && (
        <section className="card wide">
          <h3>{t('授权')} <span className="h3sub">{t('基础角色之外另授的角色')}</span></h3>
          <p className="hint">{t('范围留空即全中心；选定课题、研究单元或经费卡的，权限仅在其上生效。设有截止日的到期自动失效，无需手动收回。每次授权和收回均通知本人，并记入「授权记录」。')}</p>
          {rbac && <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(grantAct())}>{t('新增授权')}</button></div>}
          {data.grants.length === 0 ? <Empty>{t('暂无授权。当前每人仅有基础角色。')}</Empty> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('被授权人')}</th><th>{t('角色')}</th><th>{t('范围')}</th><th>{t('开始')}</th><th>{t('截止')}</th><th>{t('状态')}</th><th>{t('事由')}</th><th>{t('授权人')}</th><th /></tr></thead>
              <tbody>{[...data.grants].sort((a, b) => Number(b.state === 'active' || b.state === 'upcoming') - Number(a.state === 'active' || a.state === 'upcoming') || b.granted_at.localeCompare(a.granted_at)).map((g) => (
                <tr key={g.id} style={g.state === 'active' || g.state === 'upcoming' ? undefined : { opacity: .55 }}><td>{g.user_name}</td><td>{g.role_name}</td><td>{scopeOf(g)}</td>
                  <td>{day(g.from_date)}</td><td>{g.to_date ? day(g.to_date) : t('长期')}</td><td><Badge tone={GRANT[g.state][1]}>{GRANT[g.state][0]}</Badge>{g.revoked_by_name && <div className="sub2">{g.revoked_by_name} {t('收回')}</div>}</td>
                  <td className="wrap">{g.note ?? '—'}</td><td>{g.granted_by_name ?? '—'}<div className="sub2">{day(g.granted_at)}</div></td>
                  <td><div className="acts">{rbac && (g.state === 'active' || g.state === 'upcoming') && btn(revokeAct(g))}</div></td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}

      {tab === 'rbaclog' && seesRbac && (
        <section className="card wide">
          <h3>{t('授权记录')} <span className="h3sub">{t('操作人、时间、对象和内容')}</span></h3>
          <p className="hint">{t('授权、收回、修改角色权限点、变更基础角色均记录于此，不可修改或删除。仅有一位审批人时本人审批本人提交的事项，也予记录。')}</p>
          {data.rlog.length === 0 ? <Empty>{t('暂无记录。')}</Empty> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('时间')}</th><th>{t('操作人')}</th><th>{t('动作')}</th><th>{t('对象')}</th><th>{t('内容')}</th></tr></thead>
              <tbody>{[...data.rlog].sort((a, b) => b.id - a.id).slice(0, 300).map((l) => (
                <tr key={l.id}><td>{l.at.slice(0, 16).replace('T', ' ')}</td><td>{l.actor_name ?? t('系统')}</td><td>{LOG[l.action] ?? l.action}</td><td>{l.user_name ?? '—'}</td><td className="wrap">{l.summary}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}

      {tab === 'kinds' && (
        <section className="card">
          <h3>{t('学校身份')}</h3>
          <p className="hint">{t('老师、博士后、博士、硕士等。能不能领公共设备不看这里，看「人员」里填的参与方式。')}</p>
          <div className="scroll"><table>
            <thead><tr><th>{t('姓名')}</th><th>{t('角色')}</th><th>{t('学校身份')}</th><th>{t('公共设备')}</th><th /></tr></thead>
            <tbody>{data.users.filter((u) => u.active).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((u) => (
              <tr key={u.id}><td>{u.name}</td><td>{ROLE[u.role]}</td><td>{u.kind ? PERSON[u.kind] : <Badge tone="warn">{t('未登记')}</Badge>}</td>
                <td>{u.device_state === 'ok' ? <Badge tone="ok">{t('可申领')}</Badge> : u.device_state ? DEVICE_OFF[u.device_state] : '—'}</td><td><div className="acts">{canPeople && btn(kindAct(u))}</div></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {tab === 'limits' && (
        <section className="card">
          <h3>{t('紧急通道限额')}</h3>
          <p className="hint">{t('紧急通道支出不经事前审批直接计入承诺，事后补批。限额由中心负责人按年度设置；当年未设置时紧急通道不可用。')}</p>
          {canLimit && <div className="actions" style={{ marginTop: 0, justifyContent: 'flex-start' }}><button className="sm" onClick={() => setAct(limitAct())}>{t('设置限额')}</button></div>}
          {data.limits.length === 0 ? <Empty>{t('暂无限额设置。')}</Empty> : (
            <table>
              <thead><tr><th>{t('年度')}</th><th className="r">{t('单笔上限')}</th><th className="r">{t('全年额度')}</th><th className="r">{t('已用')}</th><th /></tr></thead>
              <tbody>{[...data.limits].sort((a, b) => b.year - a.year).map((l) => (
                <tr key={l.year}><td>{l.year}</td><td className="r">{money(l.per_request)}</td><td className="r">{money(l.per_year)}</td>
                  <td className={`r ${num(l.used) > num(l.per_year) ? 'neg' : ''}`}>{money(l.used)}</td><td><div className="acts">{canLimit && btn(limitAct(l))}</div></td></tr>
              ))}</tbody>
            </table>
          )}
        </section>
      )}

      {tab === 'feishu' && me.role === 'director' && <FeishuSettings />}

      {tab === 'outbox' && (
        <section className="card">
          <h3>{t('飞书通知')}</h3>
          <p className="hint">{t('申请提交、批准、驳回、学校退回、入账和预算变更的每个环节，均向相关人员生成一条飞书消息。此处为近 30 天的队列。 发送开关设在接口层，默认关闭；关闭期间消息仅排队，超过 24 小时作废，开启后不补发。')}</p>
          {data.outbox.length === 0 ? <Empty>{t('近 30 天暂无通知。')}</Empty> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('时间')}</th><th>{t('接收人')}</th><th>{t('内容')}</th><th>{t('状态')}</th></tr></thead>
              <tbody>{[...data.outbox].sort((a, b) => b.id - a.id).slice(0, 200).map((o) => (
                <tr key={o.id}><td>{o.created_at.slice(0, 16).replace('T', ' ')}</td><td>{o.user_name ?? '—'}</td><td className="wrap">{o.text}</td>
                  <td><Badge tone={OUT[o.status]?.[1]}>{OUT[o.status]?.[0] ?? o.status}</Badge>{o.last_error && <div className="sub2">{o.last_error}</div>}
                    {o.can_resend && <button className="ghost sm" onClick={async () => { await rpc('outbox_resend', { id: o.id }); reload(); }}>{t('重发')}</button>}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}


      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
  );
}
