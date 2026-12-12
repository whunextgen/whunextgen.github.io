import { useState } from 'react';
import { rpc, useViews } from '../../api';
import { ActionDialog, Badge } from '../../ui';
import { t } from '../../i18n';
import { date } from './shared';

// 中心网站与飞书通讯录（0410、0413）：人事岗在这里补英文名、对应网站人员条目，处理通讯录里的离职和改名。
// 网站改动由正则提 PR 到网站仓库；等英文名或条目对应的在这里补上后自动排队。
type Change = { id: string; seq: number; kind: string; obj_id: string; state: string; note: string | null; pr_url: string | null; error: string | null; subject: string | null; created_at: string };
type Person = { person_id: string; name: string; name_en: string | null; site_person_slug: string | null };
type Contact = { id: number; at: string; kind: string; user_name: string; old_name: string | null; new_name: string | null; done_at: string | null; person_id: string | null };
const KIND: Record<string, string> = { person_join: t('加入'), person_rank: t('身份变更'), person_leave: t('离开'), paper_add: t('录用论文') };
const STATE: Record<string, string> = { waiting: t('等补信息'), queued: t('排队'), pr_open: t('PR 待合并'), merged: t('已合并'), closed: t('PR 已关闭'), failed: t('提交失败'), skipped: t('不用改') };

export function SiteContact() {
  const { data, reload } = useViews<{ changes: Change[]; people: Person[]; contacts: Contact[] }>({ changes: ['site_change'], people: ['person_site'], contacts: ['contact_change'] });
  const [edit, setEdit] = useState<Person | null>(null);
  if (!data) return null;
  const open = data.changes.filter((c) => ['waiting', 'queued', 'pr_open', 'failed'].includes(c.state) && c.kind !== 'paper_add');
  const todoContacts = data.contacts.filter((c) => !c.done_at);
  if (!open.length && !todoContacts.length) return null;
  const person = (id: string) => data.people.find((p) => p.person_id === id);
  return (
    <section className="card">
      <h3>{t('中心网站与飞书通讯录')} <span className="h3sub">{t('网站人员条目由正则提 PR；通讯录变化只提示，不自动停用账号')}</span></h3>
      {open.length > 0 && <div className="scroll"><table>
        <thead><tr><th>{t('人员')}</th><th>{t('改动')}</th><th>{t('状态')}</th><th>{t('网站条目')}</th><th /></tr></thead>
        <tbody>{open.map((c) => { const p = person(c.obj_id); return (
          <tr key={c.id}><td>{c.subject}</td><td>{KIND[c.kind] ?? c.kind}</td>
            <td className="wrap"><Badge tone={c.state === 'failed' || c.state === 'waiting' ? 'warn' : ''}>{STATE[c.state] ?? c.state}</Badge>{(c.note || c.error) && <div className="sub2" style={{ marginLeft: 0 }}>{c.state === 'failed' ? c.error : c.note}</div>}
              {c.pr_url && <a href={c.pr_url} target="_blank" rel="noreferrer">PR</a>}</td>
            <td>{p?.site_person_slug ? <code>{p.site_person_slug}</code> : '—'}{p?.name_en && <div className="sub2" style={{ marginLeft: 0 }}>{p.name_en}</div>}</td>
            <td className="r">{p && <button className="sm ghost" onClick={() => setEdit(p)}>{t('补英文名或条目')}</button>}</td></tr>); })}</tbody>
      </table></div>}
      {todoContacts.length > 0 && <div className="scroll"><table>
        <thead><tr><th>{t('日期')}</th><th>{t('账号')}</th><th>{t('通讯录变化')}</th><th /></tr></thead>
        <tbody>{todoContacts.map((c) => (
          <tr key={c.id}><td>{date(c.at)}</td><td>{c.person_id ? <a href={'#/profile/' + c.person_id}>{c.user_name}</a> : c.user_name}</td>
            <td>{c.kind === 'left' ? t('已从飞书组织离职或移除') : t('飞书里改名为 {0}', { 0: c.new_name ?? '' })}</td>
            <td className="r"><button className="sm ghost" onClick={() => rpc('contact_change_done', { id: c.id }).then(reload)}>{t('已处理')}</button></td></tr>))}</tbody>
      </table></div>}
      {edit && <ActionDialog title={t('网站人员条目：{name}', { name: edit.name })} submitLabel={t('保存')}
        hint={t('英文名用于新建网站人员条目；网站上已有此人的，填 content/people/ 下的文件名（不带 .yml）。填好后等着的网站改动自动提 PR。')}
        fields={[{ name: 'name_en', label: t('英文名'), required: false, value: edit.name_en ?? '' }, { name: 'slug', label: t('网站人员条目（文件名）'), required: false, value: edit.site_person_slug ?? '' }]}
        onSubmit={(v) => rpc('set_person_site', { person: edit.person_id, slug: v.slug?.trim() || null, name_en: v.name_en?.trim() || null }).then(reload)} onClose={() => setEdit(null)} />}
    </section>
  );
}
