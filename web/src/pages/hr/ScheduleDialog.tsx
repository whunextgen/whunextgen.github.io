import{DIRECTIONS}from'./directions';
import {useState} from 'react';
import {SlotGrid,startDate,type Slot} from './SlotGrid';
import {type Row,call} from './shared';
import { t, tn } from '../../i18n';
import { bothTimes, type Place } from '../../localTime';
import { Button, FormSheet, Labeled, Note, SelectBox, Textarea } from '../../native/kit';
export function ScheduleDialog({app,stage,trial,onClose,onSaved}:{app:Row;trial?:boolean;stage:'first_slots'|'second_slots'|'collect';onClose:()=>void;onSaved:()=>void}){
 const [slots,setSlots]=useState<Slot[]>([]),[note,setNote]=useState(''),[direction,setDirection]=useState(app.direction_code||''),[intent,setIntent]=useState(app.interview_intent||''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const collect=stage==='collect';
 const upstream=stage==='first_slots'?app.slots:stage==='second_slots'?app.first_slots:undefined;
 const far=(app.places?.first??[]) as Place[],picked=far.length?slots.map(s=>bothTimes(s.start,far,undefined,s.end)).filter(x=>x.includes(' · ')):[];
 const send=async(action:string,values:Row)=>{setBusy(true);try{await call('application',app.id,action,values,app.revision);onSaved();onClose();}catch(e){setError((e as Error).message);setBusy(false);}};
 return <FormSheet open wide="grid" detent="full" onClose={onClose} title={collect?t('人工补录候选时段'):t('选择本人可以的面试时段')} busy={busy}
  doneLabel={stage==='first_slots'?t('提交并传递给下一位面试官'):stage==='second_slots'?t('提交并传递给人事'):t('提交候选时段')}
  doneDisabled={!slots.length||(collect&&(!direction||trial&&!intent))} onDone={()=>void send(stage,{slots,note,...(collect?{direction,intent}:{})})}
  footer={!collect&&<Button disabled={busy} onClick={()=>void send('request_replacement',{note})}>{t('均无可用时间，申请换面试官')}</Button>}>
  <div className="space-y-4">
   {stage==='first_slots'&&<Note>{tn('请尽可能多选本人可以参加的时段，为第二位面试官保留更多可选时间。人事将从共同空闲中确认最终 {duration} 分钟。', { duration: app.duration })}</Note>}
   {collect&&<div className="grid gap-4 md:grid-cols-2">
    <Labeled id="hr-direction" label={t('候选人选择的方向')}><SelectBox id="hr-direction" label={t('补录候选人方向')} value={direction} onChange={setDirection} blank={t('请选择')} options={DIRECTIONS.map((d):[string,string]=>[d.code,d.name])}/></Labeled>
    {trial&&<Labeled id="hr-intent" label={t('候选人的进组目标')}><SelectBox id="hr-intent" value={intent} onChange={setIntent} blank={t('请选择')} options={[['lead',t('独立牵头项目')],['learn',t('先跟随项目学习')]]}/></Labeled>}</div>}
   <SlotGrid startOn={startDate(app.slots,app.collection_on?.slice(0,10))} value={slots} onChange={setSlots} upstream={upstream} earlier={stage==='second_slots'?app.slots:[]}/>
   {picked.length>0&&<div role="status"><Note title={t('已选时段的两边当地时间')}>{picked.map(x=><div key={x}>{x}</div>)}</Note></div>}
   <Labeled id="hr-slot-note" label={t('备注')}><Textarea id="hr-slot-note" maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></Labeled>
   {error&&<Note tone="bad">{error}</Note>}
  </div></FormSheet>;
}
