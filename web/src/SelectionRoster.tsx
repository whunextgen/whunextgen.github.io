import { useState } from 'react';
import { rpc, useViews, type Me } from './api';
import { ActionDialog, Badge, Empty, Loading, can, day } from './ui';
import { t, tn } from './i18n';

export type Status = 'joined' | 'interested' | 'unselected' | 'unlinked' | 'inactive';
export interface Project { id: string; code: string; name: string; layer: string; parent_name: string | null; owner_name: string | null; joined_on?: string }
export interface Row { id: string; user_id: string | null; name: string; kind: string; rank: string; rank_label: string; selection_status: Status; projects: Project[]; interests: Project[] }
export interface Recipient { user_id: string | null; name: string; audience: 'apply' | 'contact' | 'owner'; message: string; blocked: string | null }
export const AUDIENCE = { apply: t('未申请的 Intern'), contact: t('已表达意向的 Intern'), owner: t('待联系的负责人') };
export const LABEL: Record<Status, string> = { joined: t('已加入'), interested: t('仅表达意向'), unselected: t('尚未加入'), unlinked: t('未登录'), inactive: t('账号已停用') };

export function SelectionRoster({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ roster: Row[] }>({ roster: ['selection_roster'] });
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [preview, setPreview] = useState<Recipient[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeError, setNoticeError] = useState('');
  const previewReminders = async () => {
    setBusy(true); setNoticeError(''); setNotice('');
    try { const result = await rpc('preview_selection_reminders', {}) as { recipients: Recipient[] }; setPreview(result.recipients); }
    catch (e) { setNoticeError(e instanceof Error ? e.message : t('预览失败，请重试')); }
    finally { setBusy(false); }
  };
  const all = can(me, 'read.people', 'people.manage');
  const rows = data?.roster ?? [];
  const shown = rows.filter((r) => (!status || (status === 'not_joined' ? r.selection_status !== 'joined' : r.selection_status === status))
    && (!kind || (kind === 'master' ? r.kind === 'master' : r.rank === kind)) && [r.name, ...r.projects.flatMap((p) => [p.code, p.name, p.parent_name ?? '', p.owner_name ?? '']), ...r.interests.map((p) => p.name)]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  return <details className="wb-sec selection-roster" aria-labelledby="selection-roster-title">
    <summary><h3 id="selection-roster-title">{all ? t('人员双选情况') : t('我的双选情况')}</h3><span className="selection-expand">{t('展开查看')}</span><span className="selection-collapse">{t('收起')}</span></summary>
    <div className="ir-acts"><button className="sm ghost" onClick={reload}>{t('刷新双选情况')}</button>{can(me, 'selection.remind') && <button className="sm" disabled={busy} onClick={previewReminders}>{busy ? t('正在核对收件人…') : t('一键提醒双选')}</button>}</div>
    {notice && <p role="status" className="msg">{notice}</p>}{noticeError && <p role="alert" className="msg bad">{noticeError}</p>}
    <p className="hint">{t('范围：在岗及非编的 Intern、Assistant 或硕士研究生（身份以人员档案为准）。以当前有效课题或研究单元成员名单为准；意向不算已加入，历史退出、已停用及待立项课题不计入。这里展示当前归属，不代表本轮新增。')}</p>
    {!data ? <Loading error={error} /> : <>
      <div className="selection-counts" aria-label={t('双选统计')}>
        <span>{t('名单人数')} <b>{rows.length}</b></span><span>{t('已加入')} <b>{rows.filter((r) => r.selection_status === 'joined').length}</b></span>
        <span>{t('尚未加入（含待核对）')} <b>{rows.filter((r) => r.selection_status !== 'joined').length}</b></span>
        <span>{t('其中仅表达意向')} <b>{rows.filter((r) => r.selection_status === 'interested').length}</b></span>
        <span>{t('未登录 / 停用账号')} <b>{rows.filter((r) => ['unlinked', 'inactive'].includes(r.selection_status)).length}</b></span>
      </div>
      <div className="selection-filters">
        <label>{t('搜索人员或课题')}<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('姓名、课题、负责人')} /></label>
        <label>{t('双选状态')}<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t('全部状态')}</option><option value="not_joined">{t('全部尚未加入（含待核对）')}</option>{Object.entries(LABEL).map(([v, tv]) => <option key={v} value={v}>{tv}</option>)}</select></label>
        <label>{t('身份 / 硕士')}<select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">{t('全部身份 / 硕士')}</option><option value="intern">Intern</option><option value="assistant">Assistant</option><option value="master">{t('硕士研究生（不限身份）')}</option></select></label>
      </div>
      <p role="status">{tn('显示 {length} / {0} 人', { length: shown.length, 0: rows.length })}</p>
      {shown.length === 0 ? <Empty>{rows.length ? t('没有符合筛选条件的人员。') : all ? t('当前名单中没有需要双选的在岗 Intern、Assistant 或硕士研究生。') : t('本人不在当前双选统计范围内。')}</Empty> :
        <ul className="selection-people">{shown.map((r) => <li key={r.id}>
          <div className="selection-person-title"><strong>{r.name}</strong><span>{r.rank_label}{r.kind === 'master' && t(' · 硕士研究生')}</span><Badge tone={r.selection_status === 'joined' ? 'ok' : 'warn'}>{LABEL[r.selection_status]}</Badge></div>
          {r.projects.length > 0 && <ul>{r.projects.map((p) => <li key={p.id}><b>{p.code} · {p.name}</b> · {p.layer === 'paper' ? t('研究单元') : t('课题')}{p.parent_name && t('（所属课题：{parent_name}）', { parent_name: p.parent_name })}<div className="hint">{tn('负责人：{0} · 加入日期：', { 0: p.owner_name ?? t('待明确') })}{day(p.joined_on ?? '')}</div></li>)}</ul>}
          {r.selection_status === 'interested' && <p>{tn('已表达意向：{0}。待双方谈妥后由负责人加入名单。', { 0: r.interests.map((p) => `${p.code} · ${p.name}`).join(t('；')) })}</p>}
          {r.selection_status === 'unselected' && <p className="hint">{t('暂无有效成员关系或系统意向；线下已谈妥的，请负责人在研究单元主页「名单与招募」中添加成员。')}</p>}
          {r.selection_status === 'unlinked' && <p className="hint">{t('还没登录过正则，也还没进任何名单；负责人可以直接从人员档案把他加进名单，本人登录后自动对上。')}</p>}
          {r.selection_status === 'inactive' && <p className="hint">{t('关联账号已停用，请有权限的经办核对人员状态；已有归属仅供核对，不计为完成。')}</p>}
        </li>)}</ul>}
    </>}
    {preview && <ActionDialog title={t('双选私信提醒预览')} submitLabel={t('确认加入私信队列')} fields={[]} hint={<>
      <p>{t('按全员当前状态核对，不受页面筛选影响。仅提醒尚未加入的 Intern 及有其未处理意向的负责人；同人同类每天最多一次。未关联账号不会按姓名猜测收件人。')}</p>
      <p>{tn('可入队 {length} 条，需核对或已提醒 {0} 条。', { length: preview.filter((r) => !r.blocked).length, 0: preview.filter((r) => r.blocked).length })}</p>
      {preview.length === 0 ? <p>{t('当前没有符合条件的提醒对象。')}</p> : <ul className="selection-reminder-preview">{preview.map((r, i) => <li key={`${r.user_id}-${r.audience}-${i}`}><b>{r.name} · {AUDIENCE[r.audience]}</b>{r.blocked ? <p>{t('不发送：')}{r.blocked}</p> : <p>{r.message}</p>}</li>)}</ul>}
      <p>{t('发送时重新核对状态，实际条数可能变化。入队不等于送达，实际飞书私信由系统现有通知服务发送。')}</p>
    </>} onClose={() => setPreview(null)} onSubmit={async () => {
      const r = await rpc('send_selection_reminders', {}) as { queued: number; skipped: number };
      setNotice(t('已加入正则私信队列 {queued} 条，跳过 {skipped} 条。实际送达以通知队列为准。', { queued: r.queued, skipped: r.skipped })); reload();
    }} />}
  </details>;
}
