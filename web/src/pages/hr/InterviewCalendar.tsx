import {useState} from 'react';
import {useViews} from '../../api';
import { cn } from '@/lib/utils';
import {Button,Card,Empty,Loading,SelectBox} from '../../native/kit';
import {BackIcon,NextIcon} from '../../native/icons';
import { t, tn, LOCALE } from '../../i18n';
import { localTimes, type Place } from '../../localTime';

type Interview = {
 application_id:string; candidate_name:string; direction:string|null;
 round:'first'|'second'; starts_at:string; ends_at:string;
 interviewer:string|null; coordinator:string|null; places?:Place[]|null;
};
const dateFormat = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const timeFormat = new Intl.DateTimeFormat(LOCALE,{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const day = 86400000;
const dateKey = (value:number) => new Date(value).toISOString().slice(0,10);
const weekdays = [t('周一'),t('周二'),t('周三'),t('周四'),t('周五'),t('周六'),t('周日')];

export function InterviewCalendar(){
 const {data,error,reload}=useViews<{interviews:Interview[]}>({interviews:['hr_interview_calendar']});
 const [offset,setOffset]=useState(0);
 const [round,setRound]=useState('all');
 const today=dateFormat.format(new Date());
 const todayUtc=Date.parse(today+'T00:00:00Z');
 const monday=todayUtc-((new Date(todayUtc).getUTCDay()+6)%7)*day+offset*7*day;
 const events=(data?.interviews??[]).filter(event=>round==='all'||event.round===round)
  .sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
 const days=weekdays.map((name,index)=>{
  const date=dateKey(monday+index*day);
  const start=Date.parse(date+'T00:00:00+08:00');
  return {name,date,start,events:events.filter(event=>Date.parse(event.starts_at)<start+day&&Date.parse(event.ends_at)>start)};
 });
 return <section>
  <div className="mb-4 flex flex-wrap items-center gap-2">
   <b className="mr-auto text-body font-semibold tabular-nums max-md:w-full">{days[0].date} {tn('至 {date} · 北京时间', { date: days[6].date })}</b>
   <Button onClick={()=>setOffset(offset-1)}><BackIcon aria-hidden/>{t('上一周')}</Button>
   <Button onClick={()=>setOffset(0)}>{t('本周')}</Button>
   <Button onClick={()=>setOffset(offset+1)}>{t('下一周')}<NextIcon aria-hidden/></Button>
   <SelectBox fill className="max-md:min-w-32" label={t('面试轮次')} value={round} onChange={setRound} options={[['all',t('全部轮次')],['first',t('初面')],['second',t('二面')]]}/>
   <Button onClick={reload}>{t('刷新')}</Button>
  </div>
  {!data?<Loading error={error}/>:<div className="@container space-y-4">
   {!days.some(d=>d.events.length)&&<Empty>{t('本周没有符合条件的已排期面试。')}</Empty>}
   <div className="grid gap-2 @lg:grid-cols-2 @3xl:grid-cols-4 @5xl:grid-cols-7">
    {days.map(d=><section key={d.date} aria-label={d.date+' '+d.name}><Card className={cn('h-full space-y-2 p-3 @5xl:min-h-32',d.date===today&&'ring-2 ring-label-3')}>
     <h3 className="text-sub font-semibold">{d.name} <span className="font-normal text-muted-foreground tabular-nums">{d.date.slice(5).replace('-','/')}{d.date===today?t(' · 今天'):''}</span></h3>
     {d.events.map(event=>{
      const start=Date.parse(event.starts_at),end=Date.parse(event.ends_at);
      const overlaps=d.events.some(other=>other!==event&&Date.parse(other.starts_at)<end&&Date.parse(other.ends_at)>start);
      return <article className={cn('space-y-1 rounded-lg p-2 text-small break-words',event.round==='second'?'bg-fill-2':'bg-fill')} key={event.application_id+event.round}>
       <div className="flex flex-wrap items-center gap-x-2"><b className="font-semibold">{event.round==='first'?t('初面'):t('二面')}</b>{overlaps&&<b className="font-semibold">{t('时间重叠')}</b>}</div>
       <time className="block tabular-nums" dateTime={event.starts_at}>{start<d.start?'00:00':timeFormat.format(start)}–{end>=d.start+day?'24:00':timeFormat.format(end)}</time>
       {localTimes(event.starts_at,event.places,event.ends_at).map(x=><div key={x} className="text-muted-foreground">{x}</div>)}
       <a className="block text-sub font-medium underline-offset-4 hover:underline max-md:py-2" href={'#/recruit/'+event.application_id+'/interview'}>{event.candidate_name}</a>
       {event.direction&&<div className="text-muted-foreground">{event.direction}</div>}
       <div className="text-muted-foreground">{[event.interviewer,event.coordinator].filter(Boolean).join(t('、'))}</div>
      </article>;
     })}
    </Card></section>)}
   </div>
  </div>}
 </section>;
}
