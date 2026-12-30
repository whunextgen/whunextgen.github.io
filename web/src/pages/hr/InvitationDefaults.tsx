import {useState} from 'react';
import {rpc} from '../../api';
import type {Row} from './shared';
import { t } from '../../i18n';
import { Card, Foot, Labeled, Note, SectionHead, SelectBox } from '../../native/kit';

export function defaultInvitation(templates: Row[], defaults: Row[], kind: string) {
 const id = defaults.find(entry => entry.kind === kind)?.template_id;
 return templates.find(template => template.id === id && template.kind === kind);
}

export function InvitationDefaults({kinds, templates, defaults, onSaved}: {
 kinds: [string,string][];
 templates: Row[];
 defaults: Row[];
 onSaved: () => void;
}) {
 const [pending, setPending] = useState('');
 const [error, setError] = useState('');
 const save = async (kind: string, template: string) => {
  setPending(kind);setError('');
  try {
   await rpc('hr_set_invitation_default',{kind,template});
   onSaved();
  } catch (error) {
   setError((error as Error).message);
  } finally {
   setPending('');
  }
 };
 return <section>
  <SectionHead>{t('岗位默认邀约模板')}</SectionHead>
  {error&&<Note tone="bad" className="mb-3">{error}</Note>}
  <Card className="grid gap-4 md:grid-cols-2">{kinds.map(([kind,label])=><Labeled key={kind} id={'hr-default-'+kind} label={<>{label}{pending===kind?t(' · 保存中…'):''}</>}>
   <SelectBox id={'hr-default-'+kind} value={defaultInvitation(templates,defaults,kind)?.id??''} disabled={!!pending} onChange={x=>void save(kind,x)} placeholder={t('请选择默认模板')}
    options={templates.filter(template=>template.kind===kind).map((template):[string,string]=>[template.id,template.name])}/></Labeled>)}</Card>
  <Foot>{t('保存后，发送邀约时按人才档案中的申请岗位自动匹配。')}</Foot>
 </section>;
}
