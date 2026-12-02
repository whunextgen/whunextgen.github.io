import {useState} from 'react';
import {rpc} from '../../api';
import type {Row} from './shared';
import { t } from '../../i18n';

export function defaultInvitation(templates: Row[], defaults: Row[], kind: string) {
 const id = defaults.find(entry => entry.kind === kind)?.template_id;
 return templates.find(template => template.id === id && template.kind === kind);
}

export function invitationEntry(talent: Row, template: Row) {
 return {id: talent.id, revision: talent.revision, template_id: template.id, template_revision: template.revision};
}

export function InvitationDefaults({kinds, templates, defaults, onSaved}: {
 kinds: [string,string][];
 templates: Row[];
 defaults: Row[];
 onSaved: () => void;
}) {
 const [pending, setPending] = useState('');
 const [error, setError] = useState('');
 return <section className="card">
  <h3>{t('岗位默认邀约模板')}</h3>
  <p className="hint">{t('保存后，发送邀约时按人才档案中的申请岗位自动匹配。')}</p>
  {error&&<p role="alert">{error}</p>}
  <div className="hr-form-grid">{kinds.map(([kind,label])=><label key={kind} className="field">
   <span>{label}{pending===kind?t(' · 保存中…'):''}</span>
   <select value={defaultInvitation(templates,defaults,kind)?.id??''} disabled={!!pending} onChange={async event=>{
    const template=event.target.value;
    setPending(kind);setError('');
    try {
     await rpc('hr_set_invitation_default',{kind,template});
     onSaved();
    } catch (error) {
     setError((error as Error).message);
    } finally {
     setPending('');
    }
   }}>
    <option value="" disabled>{t('请选择默认模板')}</option>
    {templates.filter(template=>template.kind===kind).map(template=><option key={template.id} value={template.id}>{template.name}</option>)}
   </select>
  </label>)}</div>
 </section>;
}
