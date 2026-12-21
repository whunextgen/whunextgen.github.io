import { routeHash } from '../../bridge';
import {useState} from 'react';
import {rpc} from '../../api';
import {ActionDialog} from '../../ui';
import {KIND, type Row} from './shared';
import {defaultInvitation, invitationEntry} from './InvitationDefaults';
import rules from './screening-rules.json';
import { t, tn } from '../../i18n';

const lists = [
 ['passed', t('通过筛选')],
 ['failed', t('未通过筛选')],
 ['review', t('待筛查')],
] as const;
type ScreeningList = typeof lists[number][0];

function groupFor(talent: Row): ScreeningList {
 if (talent.state === 'declined') return 'failed';
 if (['invitation_queued','awaiting_slots','recruiting'].includes(talent.state)) return 'passed';
 return talent.screening_list ?? 'review';
}

export function ScreenedInvitations({talents, templates, defaults, onOpen, onUpdated, onConfigure}: {
 talents: Row[];
 templates: Row[];
 defaults: Row[];
 onConfigure: () => void;
 onOpen: (id: string) => void;
 onUpdated: () => void;
}) {
 const [testOnly, setTestOnly] = useState(new URLSearchParams(routeHash().split('?')[1]||'').get('demo')==='1');
 const [list, setList] = useState<ScreeningList>('passed');
 const [selected, setSelected] = useState<string[]>([]);
 const [dialog, setDialog] = useState<'send' | 'complete' | null>(null);
 const [reviewed, setReviewed] = useState<{talent: Row; template?: Row}[]>([]);
 const [message, setMessage] = useState('');
 const [error, setError] = useState('');
 const [generating, setGenerating] = useState(false);

 const records = testOnly ? talents.filter(talent=>talent.profile?.test_only===true) : talents;
 const group = records.filter(talent => groupFor(talent) === list);
 const open = group.filter(talent => !talent.completed_at);
 const completed = group.filter(talent => talent.completed_at);
 const chosen = open.filter(talent => selected.includes(talent.id));
 const templateFor = (talent: Row) => defaultInvitation(templates,defaults,talent.kind);
 const eligibleToSend = (talent: Row) => talent.state === 'screening' && talent.recommendation === 'interview'
  && talent.name && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(talent.email || '') && !!templateFor(talent);
 const recipients = chosen.filter(eligibleToSend);
 const statusLabels: Record<string,string> = {
  screening:t('待人事确认'),declined:t('已确认未通过'),invitation_queued:t('邀约待发送'),
  awaiting_slots:t('等待选时'),recruiting:t('已进入招录'),
 };
 const review = (type: 'send' | 'complete') => {
  setError('');
  if(!chosen.length){
   setError(t('先勾选需要处理的人才。'));
   return;
  }
  if(chosen.length>50){
   setError(t('每次最多处理 50 人，请减少勾选后重试。'));
   return;
  }
  if(type==='send'&&recipients.length!==chosen.length){
   setError(t('已选人员中有资料不完整或缺少默认模板。请补齐资料或取消对应勾选。'));
   return;
  }
  setReviewed((type==='send'?recipients:chosen).map(talent=>({talent,template:templateFor(talent)})));
  setDialog(type);
 };


 async function generate() {
  if(generating)return;
  setGenerating(true);
  setError('');
  try {
   await rpc('hr_generate_screening_lists', {});
   setSelected([]);
   setMessage(t('筛选名单已更新'));
   onUpdated();
  } catch (error) {
   setError((error as Error).message);
  } finally {
   setGenerating(false);
  }
 }

 return <section className="card screening-lists">
  <div className="top"><h3>{t('筛选名单')}</h3><button aria-busy={generating} onClick={()=>void generate()}>{generating?t('生成中…'):t('一键生成筛选名单')}</button></div>
  <p className="hint">{t('根据现有人才的筛选建议生成名单，缺少明确建议的人进入待筛查。发邀约和登记未通过均由人事确认。每次最多处理 50 人。')}</p>
  <details><summary>{t('查看筛选标准和提示词 ·')} {rules.version}</summary>
   <ul>{rules.criteria.map(rule=><li key={rule}>{rule}</li>)}</ul>
   {rules.positions.map(position=><section key={position.label}><h4>{position.label}</h4><ul>{position.criteria.map(rule=><li key={rule}>{rule}</li>)}</ul></section>)}
   <h4>{t('筛选提示词')}</h4><p>{rules.instruction}</p>
  </details>
  {talents.some(talent=>talent.profile?.test_only===true)&&<label className="field check">
   <input type="checkbox" checked={testOnly} onChange={event=>{setTestOnly(event.target.checked);setSelected([]);}}/>{t('只看测试用例')}
  </label>}
  <div className="tabs" aria-label={t('筛选名单')}>
   {lists.map(([key,label])=><button key={key} className={list===key?'on':''} aria-pressed={list===key} onClick={()=>{
    setList(key);setSelected([]);
   }}>{label} · {records.filter(talent=>groupFor(talent)===key&&!talent.completed_at).length}</button>)}
  </div>
  {message&&<p role="status">{message}</p>}
  {error&&<p role="alert">{error}</p>}
  {open.length===0?<p>{t('本名单暂无未完成人才。')}</p>:<>
   <div className="acts">
    <button className="ghost sm" onClick={()=>setSelected((list==='passed'?open.filter(talent=>eligibleToSend(talent)&&talent.kind!=='phd'):open).slice(0,50).map(talent=>talent.id))}>{list==='passed'?t('全选可发送人员（博士及直博单独勾选）'):t('全选（最多 50 人）')}</button>
    <button className="ghost sm" onClick={()=>setSelected([])}>{t('清空选择')}</button>
   </div>
   <div className="scroll"><table>
    <thead><tr><th>{t('选择')}</th><th>{t('人才')}</th><th>{t('岗位')}</th><th>{t('筛选依据')}</th><th>{t('办理状态')}</th>{list==='passed'&&<th>{t('邀约模板')}</th>}<th>{t('资料')}</th></tr></thead>
    <tbody>{open.map(talent=><tr key={talent.id}>
     <td><input type="checkbox" aria-label={t('选择 ')+(talent.name||t('待核对人才'))} checked={selected.includes(talent.id)} onChange={event=>{
      const checked=event.target.checked;
      setSelected(current=>checked?[...current,talent.id]:current.filter(id=>id!==talent.id));
     }}/></td>
     <td><b>{talent.name||t('待核对姓名')}</b><div className="hint">{talent.email||t('邮箱待补充')}</div></td>
     <td>{KIND[talent.kind]||t('待确认')}</td>
     <td>{talent.reason||t('待补充筛选依据')}{talent.model&&!talent.model.endsWith('/'+rules.rule_id)&&<div className="hint">{t('来自旧版规则')}</div>}</td>
     <td>{talent.application_closed_at?t('面试已关闭'):statusLabels[talent.state]}</td>
     {list==='passed'&&<td>{templateFor(talent)?.name||t('未配置')}</td>}
     <td><button className="ghost sm" onClick={()=>onOpen(talent.id)}>{t('查看资料')}</button></td>
    </tr>)}</tbody>
   </table></div>
   <div className="acts">
    <button onClick={()=>review(list==='passed'?'send':'complete')}>{list==='passed'?t('批量发送邀约'):t('统一处理')}{tn('（{0}）', { 0: list==='passed'?recipients.length:chosen.length })}</button>
    {list==='passed'&&<button className="ghost" onClick={()=>review('complete')}>{t('批量标记已完成')}</button>}
   </div>
   {list==='passed'&&chosen.length>recipients.length&&<p className="hint">{tn('有 {0} 人缺少姓名、邮箱或默认模板，或已进入后续流程。请取消这些行或先补齐资料。', { 0: chosen.length-recipients.length })}</p>}
   {list==='passed'&&<button className="ghost sm" onClick={onConfigure}>{t('配置岗位默认模板')}</button>}
  </>}
  <details key={list}><summary>{tn('已完成（{length}）', { length: completed.length })}</summary>
   {completed.map(talent=><p key={talent.id}><button className="ghost sm" onClick={()=>onOpen(talent.id)}>{talent.name||t('待核对姓名')} {t('· 查看资料')}</button></p>)}
  </details>
  {dialog&&<ActionDialog
   title={dialog==='send'?t('确认发送面试邀约'):list==='failed'?t('确认未通过并标记已完成'):t('确认标记已完成')}
   submitLabel={dialog==='send'?t('确认并加入发送队列'):t('确认处理')}
   hint={dialog==='send'?t('每位候选人使用下方所列的岗位模板，可取消个别收件人。'):list==='failed'?t('确认后登记未通过并归档。'):t('确认后所选记录移入已完成。')}
   fields={reviewed.map(({talent,template})=>({name:talent.id,label:(talent.name||t('待核对姓名'))+' · '+(talent.email||t('无邮箱'))+(dialog==='send'?' · '+template?.name:''),type:'check',value:'true'}))}
   onClose={()=>setDialog(null)}
   onSubmit={async values=>{
    const confirmed=reviewed.filter(({talent})=>values[talent.id]==='true');
    if(!confirmed.length)throw Error(t('请至少保留一位人才'));
    if(dialog==='send'){
     const count=await rpc('hr_send_default_invitations',{
      candidates:confirmed.map(({talent,template})=>invitationEntry(talent,template!)),
      base_url:location.origin,manual:false
     });
     setMessage(count+t(' 封邀约已加入发送队列'));
    } else {
     const count=await rpc('hr_complete_screening_list',{candidates:confirmed.map(({talent})=>({id:talent.id,revision:talent.revision})),list});
     setMessage(count+t(' 位人才已标记完成'));
    }
    setSelected([]);
    onUpdated();
   }}/>}
 </section>;
}
