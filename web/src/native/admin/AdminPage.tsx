// 设置 › 权限：左边是各项的名字，右边是选中那一项的清单，一行一条，点开是这一条的全部内容和能办的事（右边换成它，不弹层）；手机上先列名字，一级一页。
// 选中哪一项、哪一条写在地址里（/admin?s=users&x=<编号>，科目模板多一个 m）。每一项的新增是工具栏上的主操作。数据、权限和办事的函数与 pages/Admin.tsx 相同。
import { useState, type ReactNode } from 'react';
import { saveEdit } from '../../finedit';
import { useRoute } from '@/app/Shell';
import { useIsMobile } from '@/hooks/use-mobile';
import { Legacy } from '@/components/legacy';
import { rpc, useViews, type Card, type Emergency, type Me, type Outbox, type Perm, type Project, type RbacLog, type RoleDef, type RoleGrant, type Subject, type Template, type TemplateCap, type User, type UserAdmin } from '../../api';
import { PERSON, ROLE, ROLE_OPTIONS, can, DEVICE_OFF, day, money, num, today, type Field } from '../../ui';
import { t } from '../../i18n';
import { cardFields, saveCard } from '../../pages/Admin';
import { FeishuSettings } from '../../pages/FeishuSettings';
import { ActDialog, Loading } from '../kit';
import { Btn } from '../split';
import { Group, GroupHead, GroupNone } from '../group';
import { NavRow, type SheetAct } from '../list';
import { ListGroup, ListRow, ObjTitle, PrimaryBtn, SearchBox, Split, State, useFinBar, useFormPage, useKeep } from '../finance/kit';
import { ObjPage } from '../bits';
import { StackTables } from '../stack';

interface Act { label: string; title: string; hint?: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
interface Item { id: string; title: string; sub?: ReactNode; value?: ReactNode; facts?: [string, ReactNode][]; acts?: Act[]; links?: SheetAct[] }
type Opt = [string, string];
type Key = 'cards' | 'templates' | 'limits' | 'users' | 'kinds' | 'roles' | 'matrix' | 'grants' | 'rbaclog' | 'outbox' | 'feishu';
const GRANT: Record<string, string> = { active: t('生效中'), upcoming: t('未到开始日'), expired: t('已过期'), revoked: t('已收回') };
const LOG: Record<string, string> = { grant: t('授权'), revoke: t('收回'), role_new: t('新建角色'), role_edit: t('修改角色'), role_delete: t('删除角色'), base_role: t('变更基础角色'), self_approve: t('本人审批本人事项') };
const SCOPE: Record<string, string> = { global: t('全中心'), project: t('可按课题/研究单元'), card: t('可按经费卡') };
const OUT: Record<string, string> = { queued: t('排队中'), sent: t('已发送'), failed: t('发送失败'), expired: t('已过期'), held: t('等 9:00 合并'), merged: t('已并进 9:00 那一条'), log: t('没有发，只留记录') };
const stamp = (s: string) => s.slice(0, 16).replace('T', ' ');

export function NativeAdmin({ me }: { me: Me }) {
  const director = can(me, 'user.manage'), canLimit = can(me, 'limit.manage'), rbac = can(me, 'rbac.manage'), seesRbac = rbac || can(me, 'read.admin');
  const canCards = can(me, 'card.manage'), canPeople = can(me, 'people.manage');
  const mobile = useIsMobile(), q = new URLSearchParams(useRoute().split('?')[1] ?? ''), tpl = q.get('m'), one = q.get('x');   // 打开的科目模板、打开的一条
  const href = (k?: Key, x?: string, m?: string) => `#/admin${k ? `?s=${k}${m ? `&m=${m}` : ''}${x ? `&x=${encodeURIComponent(x)}` : ''}` : ''}`;
  const [act, setAct] = useState<Act | null>(null), [kw, setKw] = useKeep('admin.kw', '');
  const { data, error, reload } = useViews<{ cards: Card[]; templates: Template[]; subjects: Subject[]; caps: TemplateCap[]; users: User[];
    admin: UserAdmin[]; limits: Emergency[]; outbox: Outbox[]; perms: Perm[]; roles: RoleDef[]; grants: RoleGrant[]; rlog: RbacLog[]; projects: Project[] }>({
    cards: ['card'], templates: ['template'], subjects: ['subject'], caps: ['template_cap'], users: ['users'],
    admin: ['user_admin'], limits: ['emergency'], outbox: ['outbox'], perms: ['perm'], roles: ['role'], grants: ['role_grant'], rlog: ['rbac_log'], projects: ['project'],
  });
  const tv = data?.templates.find((x) => x.id === tpl);
  const subs = (data?.subjects ?? []).filter((s) => s.template_id === tv?.id && !s.card_id).sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code));
  const perms = [...(data?.perms ?? [])].sort((a, b) => a.sort - b.sort), groupsOf = [...new Set(perms.map((x) => x.grp))];
  const roles = [...(data?.roles ?? [])].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'zh'));
  const cards = [...(data?.cards ?? [])].sort((a, b) => a.status.localeCompare(b.status) || a.card_no.localeCompare(b.card_no));

  const templateAct = (x?: Template): Act => ({ label: x ? t('修改模板') : t('新建模板'), title: x ? t('修改模板：{name}', { name: x.name }) : t('新建科目模板'),
    fields: [{ name: 'code', label: t('模板代码'), value: x?.code }, { name: 'name', label: t('模板名称'), value: x?.name }, { name: 'locked', label: t('科目锁定（不可变更预算）'), type: 'check', value: String(x?.locked ?? false) }],
    run: (v) => x ? saveEdit('template', x.id, { code: x.code, name: x.name, locked: String(x.locked) }, v) : rpc('save_template', { id: null, code: v.code, name: v.name, locked: v.locked === 'true' }) });
  const subjectAct = (s?: Subject): Act => ({
    label: s ? t('修改') : t('新增科目'), title: s ? t('修改科目：{name}', { name: s.name }) : t('为「{name}」新增科目', { name: tv!.name }),
    hint: s ? t('科目代码确定后不可修改，人员费和历史数据按代码对应。') : t('代码仅限字母、数字和下划线；新增后该模板下所有经费卡均增加该科目，预算为零。'),
    fields: [...(s ? [] : [{ name: 'code', label: t('科目代码') } as Field]), { name: 'name', label: t('科目名称'), value: s?.name },
      { name: 'school_name', label: t('学校财务系统科目名（选填）'), required: false, value: s?.school_name ?? '' }, { name: 'sort', label: t('排序号'), type: 'number', required: false, value: s ? String(s.sort) : '' }],
    run: (v) => s ? saveEdit('subject', s.id, { name: s.name, school_name: s.school_name, sort: String(s.sort) }, { name: v.name, school_name: v.school_name, sort: v.sort ? String(Math.round(Number(v.sort))) : '' })
      : rpc('save_subject', { id: null, template_id: tv!.id, code: v.code, name: v.name, school_name: v.school_name, sort: v.sort ? Math.round(Number(v.sort)) : null }) });
  const capAct = (k?: TemplateCap): Act => ({
    label: k ? t('修改') : t('新增比例上限'), title: k ? t('修改比例上限：{name}', { name: k.name }) : t('为「{name}」新增比例上限', { name: tv!.name }),
    hint: t('所选科目的现行预算合计不得超过经费卡总预算的该比例；录入预算和办理预算变更时校验。'),
    fields: [{ name: 'name', label: t('规则名称'), value: k?.name }, { name: 'ratio', label: t('上限（%）'), type: 'number', value: k ? String(num(k.max_ratio) * 100) : '' },
      { name: 'subjects', label: t('计入科目'), type: 'multi', options: subs.map((s): Opt => [s.id, s.name]), value: (k?.subject_ids ?? []).join(',') }],
    run: (v) => k ? saveEdit('template_cap', k.id, { name: k.name, max_ratio: num(k.max_ratio), subjects: k.subject_ids }, { name: v.name, max_ratio: Number(v.ratio) / 100, subjects: v.subjects.split(',').filter(Boolean) })
      : rpc('save_cap', { id: null, template_id: tv!.id, name: v.name, max_ratio: Number(v.ratio) / 100, subject_ids: v.subjects.split(',').filter(Boolean) }) });
  const userAct = (u?: UserAdmin): Act => ({
    label: u ? t('修改') : t('新增用户'), title: u ? t('修改用户：{name}', { name: u.name }) : t('新增用户'),
    hint: u ? t('停用后不可登录，历史记录保留。') : t('按企业邮箱登记；本人首次使用飞书登录时，邮箱一致即自动关联该账号和角色。'),
    fields: [{ name: 'name', label: t('姓名'), value: u?.name }, { name: 'email', label: u ? t('企业邮箱（选填）') : t('企业邮箱'), required: !u, value: u?.email ?? '' },
      { name: 'role', label: t('基础角色'), options: ROLE_OPTIONS, value: u?.role === 'leader' ? 'member' : u?.role ?? 'member' },
      ...(u ? [{ name: 'active', label: t('在用（取消勾选即停用）'), type: 'check', value: String(u.active) } as Field] : [])],
    run: (v) => rpc('save_user', { id: u?.id ?? null, name: v.name, email: v.email, role: v.role, active: u ? v.active === 'true' : true }) });
  const mergeAct = (u: UserAdmin): Act => ({
    label: t('合并'), title: t('将「{name}」并入其他账号', { name: u.name }), danger: true,
    hint: t('用于同一人有两个账号的情形。「{name}」名下的经费卡、申请、额度和记录全部转入保留账号，随后「{name}」停用。两个账号均已绑定飞书的不可合并。合并不可撤销。', { name: u.name }),
    fields: [{ name: 'into', label: t('保留账号'), options: data!.admin.filter((x) => x.id !== u.id && x.active).map((x): Opt => [x.id, `${x.name}${x.email ? ` ${x.email}` : ''}${x.linked ? t('（已绑定飞书）') : ''}`]) }],
    run: (v) => rpc('merge_user', { from_id: u.id, into_id: v.into }) });
  const limitAct = (l?: Emergency): Act => ({
    label: l ? t('修改') : t('设置限额'), title: t('紧急通道限额'), hint: t('紧急通道支出不经事前审批直接计入承诺，事后补批。单笔和全年累计均设上限。'),
    fields: [{ name: 'year', label: t('年度'), type: 'number', value: String(l?.year ?? new Date().getFullYear()) }, { name: 'per_request', label: t('单笔上限（元）'), type: 'number', value: l ? String(num(l.per_request)) : '' },
      { name: 'per_year', label: t('全年额度（元）'), type: 'number', value: l ? String(num(l.per_year)) : '' }],
    run: (v) => { const yr = Math.round(Number(v.year)), o = data!.limits.find((x) => x.year === yr);
      return saveEdit('emergency_limit', String(yr), { per_request: o && num(o.per_request), per_year: o && num(o.per_year) }, { per_request: v.per_request, per_year: v.per_year }); } });
  const roleKind = (r: RoleDef) => r.builtin ? (r.implicit ? t('随课题/研究单元') : t('基础角色')) : r.code ? t('预置') : t('自定义');
  const roleScope = (r: RoleDef) => r.perms.length > 0 && r.perms.every((c) => perms.find((x) => x.code === c)?.scope === 'card') ? t('按经费卡')
    : r.perms.length > 0 && r.perms.every((c) => perms.find((x) => x.code === c)?.scope !== 'global') ? t('按课题/研究单元') : t('全中心');
  const roleAct = (r?: RoleDef): Act => ({
    label: r ? t('修改') : t('新建角色'), title: r ? t('修改角色：{name}', { name: r.name }) : t('新建角色'),
    hint: r ? t('修改后，当前持有该角色的 {holders} 人立即生效。批准和经办、批准和入账不得置于同一角色。', { holders: r.holders }) : t('勾选该角色的权限范围。批准和经办、批准和入账不得置于同一角色。仅含课题、研究单元类权限点的角色可按课题或研究单元授权，仅含经费卡查看的可按经费卡授权。'),
    fields: [{ name: 'name', label: t('名称'), value: r?.name }, { name: 'note', label: t('说明（选填）'), required: false, value: r?.note ?? '' },
      ...groupsOf.map((g): Field => ({ name: `g:${g}`, label: g, type: 'multi', required: false, value: perms.filter((x) => x.grp === g && r?.perms.includes(x.code)).map((x) => x.code).join(','),
        options: perms.filter((x) => x.grp === g).map((x): Opt => [x.code, x.scope === 'global' ? x.name : t('{name}（{0}）', { name: x.name, 0: SCOPE[x.scope] })]) }))],
    run: (v) => rpc('save_role', { id: r?.id ?? null, name: v.name, note: v.note || null, perms: Object.entries(v).filter(([k]) => k.startsWith('g:')).flatMap(([, x]) => x.split(',').filter(Boolean)) }) });
  const grantAct = (): Act => ({
    label: t('新增授权'), title: t('新增授权'),
    hint: t('基础角色（成员、负责人、财务岗、中心负责人）在「用户」页签修改；此处为基础角色之外另授的角色，一人可有多个。范围留空即全中心；临时代理须填写截止日，到期自动失效。不得为本人授权。'),
    fields: [{ name: 'user', label: t('被授权人'), options: data!.users.filter((u) => u.active && u.id !== me.id).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((u): Opt => [u.id, t('{name}（{0}）', { name: u.name, 0: ROLE[u.role] })]) },
      { name: 'role', label: t('角色'), options: roles.filter((r) => !r.implicit && !r.locked).map((r): Opt => [r.id, `${r.name} · ${roleScope(r)}`]) },
      { name: 'project', label: t('限定课题或研究单元（选填）'), required: false, options: data!.projects.filter((x) => x.active).map((x): Opt => [x.id, `${x.code} ${x.name}`]) },
      { name: 'card', label: t('限定经费卡（选填）'), required: false, options: cards.filter((c) => c.status === 'active').map((c): Opt => [c.card_id, `${c.card_no} ${c.name}`]) },
      { name: 'from', label: t('开始日'), type: 'date', value: today() }, { name: 'to', label: t('截止日（长期有效的留空）'), type: 'date', required: false }, { name: 'note', label: t('事由（选填）'), required: false }],
    run: (v) => rpc('grant_role', { user_id: v.user, role_id: v.role, project_id: v.project || null, card_id: v.card || null, from_date: v.from, to_date: v.to || null, note: v.note || null }) });
  const revokeAct = (g: RoleGrant): Act => ({ label: t('收回'), title: t('收回 {user_name} 的「{role_name}」', { user_name: g.user_name, role_name: g.role_name }), danger: true, hint: t('收回后立即失效，记录保留。'),
    fields: [{ name: 'note', label: t('原因（选填）'), required: false }], run: (v) => rpc('revoke_grant', { id: g.id, note: v.note || null }) });
  const kindAct = (u: User): Act => ({ label: u.kind ? t('修改') : t('登记'), title: t('登记学校身份：{name}', { name: u.name }),
    hint: t('老师、博士后、博士、硕士等。能不能领公共设备不看这里，看「人员」里填的参与方式。'),
    fields: [{ name: 'kind', label: t('学校身份（留空即清空）'), options: Object.entries(PERSON), required: false, value: u.kind ?? '' }], run: (v) => rpc('set_user_kind', { user_id: u.id, kind: v.kind || null }) });

  // 各项的名字、条数和工具栏上的新增
  const live = (data?.grants ?? []).filter((g) => g.state === 'active' || g.state === 'upcoming');
  const dir: { head: string; items: [Key, string, number | null][] }[] = !data ? [] : [
    { head: t('经费'), items: [['cards', t('经费卡'), cards.length], ['templates', t('科目模板'), data.templates.length], ['limits', t('紧急通道限额'), data.limits.length]] },
    { head: t('人员'), items: [...(director ? [['users', t('用户'), data.admin.length] as [Key, string, number]] : []), ['kinds', t('学校身份'), null]] },
    ...(seesRbac ? [{ head: t('角色'), items: [['roles', t('角色'), roles.length], ['matrix', t('权限对照表'), null], ['grants', t('授权'), live.length], ['rbaclog', t('授权记录'), null]] as [Key, string, number | null][] }] : []),
    { head: t('飞书'), items: [['outbox', t('飞书通知'), null], ...(me.role === 'director' ? [['feishu', t('飞书'), null] as [Key, string, null]] : [])] },
  ];
  const all = dir.flatMap((g) => g.items), want = q.get('s'), at: Key | null = all.find(([k]) => k === want)?.[0] ?? (mobile ? null : all[0]?.[0] ?? null);
  const name = all.find(([k]) => k === at)?.[1];
  const add: Act | null = !data ? null : at === 'templates' ? (tv ? (tv.locked ? null : subjectAct()) : templateAct()) : at === 'users' && director ? userAct() : at === 'roles' && rbac ? roleAct() : at === 'grants' && rbac ? grantAct() : at === 'limits' && canLimit ? limitAct() : null;
  const page = useFormPage(act, setAct, reload, { label: name ?? t('权限'), href: href(at ?? undefined, one ?? undefined, tpl ?? undefined) });
  useFinBar({ status: name && !mobile ? name : t('经费卡、用户、角色和授权'), primary: add && !one && !page ? <PrimaryBtn onClick={() => setAct(add)}>{add.label}</PrimaryBtn> : undefined }, [data, at, tpl, one, mobile, !!page]);
  if (!data) return <Loading error={error} />;
  if (page) return page;

  const userName = new Map(data.users.map((u) => [u.id, u.name])), subName = new Map(subs.map((s) => [s.id, s.name]));
  const scopeOf = (g: RoleGrant) => g.project_name ? t('课题/研究单元：{project_name}', { project_name: g.project_name }) : g.card_name ? t('经费卡：{card_name}', { card_name: g.card_name }) : t('全中心');
  const isLive = (g: RoleGrant) => g.state === 'active' || g.state === 'upcoming';
  const q1 = kw.trim().toLowerCase();
  let open: Item | undefined;   // 地址上点开的一条（在它所在的清单里找到）
  const list = (rows: Item[], none: string) => { open ??= one ? rows.find((x) => x.id === one) : undefined; const shown = q1 ? rows.filter((x) => `${x.title} ${typeof x.sub === 'string' ? x.sub : ''}`.toLowerCase().includes(q1)) : rows; return <Group>{shown.length === 0 ? <GroupNone>{rows.length ? t('没有符合条件的。') : none}</GroupNone> : shown.map((x) => <NavRow key={x.id} title={x.title} sub={x.sub} value={x.value} href={x.facts || x.acts?.length ? href(at!, x.id, tv?.id) : undefined} />)}</Group>; };

  const body = (): ReactNode => {
    switch (at) {
      case 'cards': return <>{list(cards.map((c) => ({ id: c.card_id, title: c.name, sub: `${c.card_no} · ${c.year} · ${userName.get(c.owner_id ?? '') ?? '—'}`, value: c.status === 'settled' ? <State tone="done">{t('已结清')}</State> : money(c.cur),
        facts: [[t('卡号'), c.card_no], [t('年度'), c.year], [t('模板'), c.template_name], [t('负责人'), userName.get(c.owner_id ?? '')], [t('下达日'), day(c.start_date)], [t('单据截止'), day(c.cutoff_date)], [t('结清日'), c.settle_date ? day(c.settle_date) : null], [t('现行预算'), money(c.cur)], [t('状态'), c.status === 'settled' ? t('已结清') : t('在用')]],
        links: [{ label: t('打开经费卡'), href: `#/card/${c.card_id}` }],
        acts: canCards && c.status === 'active' ? [{ label: t('修改'), title: t('修改经费卡：{name} {year}', { name: c.name, year: c.year }), fields: cardFields(c), run: (v) => saveCard(c, v) }] : [] })), t('暂无经费卡。'))}
        <p className="mt-3 flex items-center gap-3 px-1 text-small text-muted-foreground">{t('新开经费卡在「项目」里办')}<Btn href="#/funds">{t('去项目')}</Btn></p></>;
      case 'templates': return tv ? <>
        <GroupHead>{t('科目')}</GroupHead>
        {list(subs.map((s) => ({ id: s.id, title: s.name, sub: `${s.code}${s.school_name ? ` · ${t('学校')} ${s.school_name}` : ''}`, facts: [[t('排序'), s.sort], [t('代码'), s.code], [t('学校侧科目名'), s.school_name]],
          acts: [subjectAct(s), ...(!tv.locked ? [{ label: t('删除'), title: t('删除科目：{name}', { name: s.name }), hint: t('仅从未有过预算、支出和人员费的科目可删除。'), danger: true, fields: [], run: () => rpc('delete_subject', { id: s.id }) }] : [])] })), t('该模板暂无科目。'))}
        <GroupHead>{t('比例上限')}</GroupHead>
        {list(data.caps.filter((k) => k.template_id === tv.id).map((k) => ({ id: k.id, title: k.name, sub: k.subject_ids.map((id) => subName.get(id) ?? t('科目')).join(t('、')), value: `${(num(k.max_ratio) * 100).toFixed(0)}%`, facts: [[t('上限'), `${(num(k.max_ratio) * 100).toFixed(0)}%`], [t('计入科目'), k.subject_ids.map((id) => subName.get(id) ?? t('科目')).join(t('、'))]],
          acts: [capAct(k), { label: t('删除'), title: t('删除比例上限：{name}', { name: k.name }), danger: true, fields: [], run: () => rpc('delete_cap', { id: k.id }) }] })), t('该模板暂无比例上限。'))}
        {subs.length > 0 && <div className="mt-3"><Btn onClick={() => setAct(capAct())}>{t('新增比例上限')}</Btn></div>}
      </> : <Group>{data.templates.map((x) => <NavRow key={x.id} title={x.name} sub={`${x.code} · ${t('{0} 个科目', { 0: data.subjects.filter((s) => s.template_id === x.id && !s.card_id).length })}${x.locked ? ` · ${t('科目锁定')}` : ''}`} value={t('{0} 张卡在用', { 0: x.cards })} href={href('templates', undefined, x.id)} />)}</Group>;
      case 'limits': return list([...data.limits].sort((a, b) => b.year - a.year).map((l) => ({ id: String(l.year), title: String(l.year), sub: t('单笔 {0} · 全年 {1}', { 0: money(l.per_request), 1: money(l.per_year) }), value: t('已用 {0}', { 0: money(l.used) }), acts: canLimit ? [limitAct(l)] : [] })), t('暂无限额设置。'));
      case 'users': return list([...data.admin].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'zh')).map((u) => { const extra = live.filter((g) => g.user_id === u.id && g.state === 'active').map((g) => g.role_name).join(t('、')); return {
        id: u.id, title: u.id === me.id ? `${u.name} · ${t('本人')}` : u.name, sub: [ROLE[u.role], extra].filter(Boolean).join(' · '), value: !u.active ? <State tone="off">{t('已停用')}</State> : u.linked ? '' : <State tone="wait">{t('未登录')}</State>,
        facts: [[t('企业邮箱'), u.email], [t('基础角色'), ROLE[u.role]], [t('另授角色'), extra], [t('飞书'), `${u.linked ? t('已绑定') : t('未登录')}${u.migrated ? ` · ${t('旧系统迁入')}` : ''}`], [t('名下经费卡'), u.cards], [t('申请'), u.requests], [t('状态'), u.active ? t('在用') : t('已停用')]],
        acts: [userAct(u), ...(u.active && u.id !== me.id ? [mergeAct(u)] : [])] }; }), t('暂无用户。'));
      case 'kinds': return list(data.users.filter((u) => u.active).sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((u) => ({ id: u.id, title: u.name, sub: `${ROLE[u.role]}${u.device_state === 'ok' ? ` · ${t('可申领公共设备')}` : u.device_state ? ` · ${t('公共设备：{0}', { 0: DEVICE_OFF[u.device_state] })}` : ''}`, value: u.kind ? PERSON[u.kind] : t('未登记'), acts: canPeople ? [kindAct(u)] : [] })), t('暂无用户。'));
      case 'roles': return list(roles.map((r) => ({ id: r.id, title: r.name, sub: `${roleKind(r)} · ${r.implicit ? t('本人负责的课题和研究单元') : roleScope(r)}`, value: t('{0} 人', { 0: r.holders }),
        facts: [[t('说明'), r.note], [t('类型'), roleKind(r)], [t('授权范围'), r.implicit ? t('本人负责的课题和研究单元') : roleScope(r)], ...groupsOf.map((g): [string, ReactNode] => [g, perms.filter((x) => x.grp === g && r.perms.includes(x.code)).map((x) => x.name).join(t('、'))])],
        acts: [...(rbac && !r.locked ? [roleAct(r)] : []), ...(rbac && !r.builtin ? [{ label: t('删除'), title: t('删除角色：{name}', { name: r.name }), hint: t('仍有人持有的角色不可删除，须先收回授权。'), danger: true, fields: [], run: () => rpc('delete_role', { id: r.id }) }] : [])] })), t('暂无角色。'));
      case 'matrix': return <>{groupsOf.map((g) => <section key={g}><GroupHead>{g}</GroupHead>{list(perms.filter((x) => x.grp === g).map((x) => ({ id: x.code, title: x.name, sub: roles.filter((r) => r.perms.includes(x.code)).map((r) => r.name).join(t('、')) || t('没有角色持有'), value: x.scope !== 'global' ? SCOPE[x.scope] : '' })), '')}</section>)}</>;
      case 'grants': return list([...data.grants].sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.granted_at.localeCompare(a.granted_at)).map((g) => ({ id: g.id, title: `${g.user_name} · ${g.role_name}`, sub: `${scopeOf(g)} · ${day(g.from_date)} – ${g.to_date ? day(g.to_date) : t('长期')}`, value: <State tone={g.state === 'active' ? 'done' : g.state === 'upcoming' ? 'doing' : 'off'}>{GRANT[g.state]}</State>,
        facts: [[t('范围'), scopeOf(g)], [t('开始'), day(g.from_date)], [t('截止'), g.to_date ? day(g.to_date) : t('长期')], [t('状态'), GRANT[g.state]], [t('事由'), g.note], [t('授权人'), `${g.granted_by_name ?? '—'} ${day(g.granted_at)}`], [t('收回'), g.revoked_by_name]], acts: rbac && isLive(g) ? [revokeAct(g)] : [] })), t('暂无授权。当前每人仅有基础角色。'));
      case 'rbaclog': return list([...data.rlog].sort((a, b) => b.id - a.id).slice(0, 300).map((l) => ({ id: String(l.id), title: `${LOG[l.action] ?? l.action}${l.user_name ? ` · ${l.user_name}` : ''}`, sub: l.summary, value: <>{l.actor_name ?? t('系统')}<br />{stamp(l.at)}</> })), t('暂无记录。'));
      case 'outbox': return list([...data.outbox].sort((a, b) => b.id - a.id).slice(0, 200).map((o) => ({ id: String(o.id), title: o.user_name ?? '—', sub: <span className="line-clamp-2">{o.text}</span>, value: <State tone={o.status === 'sent' ? 'done' : o.status === 'failed' ? 'alert' : o.status === 'queued' ? 'doing' : 'off'}>{OUT[o.status] ?? o.status}</State>,
        facts: [[t('时间'), stamp(o.created_at)], [t('内容'), o.text], [t('状态'), OUT[o.status] ?? o.status], [t('原因'), o.last_error]], acts: o.can_resend ? [{ label: t('重发'), title: t('重发这条通知？'), fields: [], run: () => rpc('outbox_resend', { id: o.id }) }] : [] })), t('近 30 天暂无通知。'));
      case 'feishu': return <Legacy><StackTables><FeishuSettings /></StackTables></Legacy>;
      default: return null;
    }
  };
  const main = at ? body() : null, up = at ? { label: name!, href: href(at) } : { label: t('权限'), href: href() };
  return (
    <>
      <Split slim open={!!at && !(mobile && !want)} list={dir.map((g) => <ListGroup key={g.head} title={g.head}>{g.items.map(([k, l, n]) => <ListRow key={k} title={l} value={n ?? undefined} selected={k === at} href={href(k)} onClick={() => setKw('')} />)}</ListGroup>)}
        detail={open ? <ObjPage split title={open.title} back={tv ? { label: tv.name, href: href('templates', undefined, tv.id) } : up} facts={open.facts ?? []}
            acts={[...(mobile ? [] : [{ label: t('返回列表'), href: tv ? href('templates', undefined, tv.id) : up.href }]), ...(open.links ?? []), ...(open.acts ?? []).map((x) => ({ label: x.label, onClick: () => setAct(x) }))]} />
          : tv ? <><ObjTitle title={tv.name} sub={`${tv.code}${tv.locked ? ` · ${t('科目锁定，不可增减')}` : ''}`} back={up} actions={<>{!mobile && <Btn href={up.href}>{t('全部模板')}</Btn>}<Btn onClick={() => setAct(templateAct(tv))}>{t('修改模板')}</Btn></>} />{main}</>
          : at && <><ObjTitle title={name!} back={{ label: t('权限'), href: href() }} />{['cards', 'users', 'kinds', 'roles', 'matrix', 'grants', 'rbaclog', 'outbox'].includes(at) && <SearchBox label={t('搜索{0}', { 0: name! })} value={kw} onChange={setKw} />}{main}</>} />
      {act && <ActDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
  );
}
