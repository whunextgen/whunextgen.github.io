import{useState}from'react';import{DIRECTIONS}from'./directions';
import { cn } from '@/lib/utils';
import { t, tn } from '../../i18n';
import { Button, Card, Chip, Note, Tag } from '../../native/kit';
import { DownIcon, UpIcon } from '../../native/icons';
import { Step } from './publicPage';
export function DirectionCards({value,onChange}:{value:string;onChange:(code:string)=>void}){
 const[expanded,setExpanded]=useState('');
 return <section><Step n="01" title={t('选择你的面试方向')} note={t('先了解，再选择一个最希望参与的方向')}/>
  <div role="radiogroup" aria-label={t('选择你的面试方向')} className="grid items-start gap-4 md:grid-cols-2">{DIRECTIONS.map((d,i)=>{const on=value===d.code,open=expanded===d.code;return <Card key={d.code} className={cn('space-y-4 p-6 max-md:p-4',on&&'ring-2 ring-brand')}>
   <div className="flex items-center justify-between gap-3"><span className="text-title text-label-3 tabular-nums">0{i+1}</span>
    <Chip role="radio" aria-checked={on} on={on} aria-label={t('选择{name}方向', { name: d.name })} onClick={()=>onChange(d.code)}>{on?t('已选择'):t('选择此方向')}</Chip></div>
   <div><p className="text-small text-muted-foreground">{d.english}</p><h3 className="mt-1 text-large font-semibold">{d.name}</h3><h4 className="mt-2 text-title font-medium">{d.title}</h4></div>
   <p className="text-body leading-relaxed text-muted-foreground">{d.summary}</p>
   <div className="flex flex-wrap gap-2">{d.tags.map(tv=><Tag key={tv}>{tv}</Tag>)}</div>
   <Button aria-expanded={open} aria-controls={`direction-detail-${d.code}`} onClick={()=>setExpanded(open?'':d.code)}>{open?t('收起完整介绍'):t('阅读完整研究介绍')}{open?<UpIcon aria-hidden/>:<DownIcon aria-hidden/>}</Button>
   {open&&<div className="space-y-4 border-t border-sep pt-4" id={`direction-detail-${d.code}`}>{d.sections.map(([title,text])=><section key={title}><h5 className="text-body font-semibold">{title}</h5><p className="mt-1 text-body leading-relaxed text-muted-foreground">{text}</p></section>)}
    <Button className="h-auto min-h-8 w-full whitespace-normal max-md:min-h-11" onClick={()=>{onChange(d.code);setExpanded('');}}>{tn('选择{name}方向，继续填写', { name: d.name })}</Button></div>}
  </Card>;})}</div>
  {value&&<div role="status" className="mt-4"><Note title={tn('已选择 · {name}', { name: DIRECTIONS.find(d=>d.code===value)?.name })}>{t('面试博士由系统按方向安排，无需自行选择。')}</Note></div>}</section>;
}
