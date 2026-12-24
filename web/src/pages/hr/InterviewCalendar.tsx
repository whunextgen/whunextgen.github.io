import {useState} from 'react';
import {useViews} from '../../api';
import {Loading} from '../../ui';
import './interview-calendar.css';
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
 return <section className="card interview-calendar">

  <div className="interview-calendar-toolbar">
   <strong>{days[0].date} {tn('至 {date} · 北京时间', { date: days[6].date })}</strong>
   <div className="acts">
    <button className="ghost sm" onClick={()=>setOffset(offset-1)}>{t('上一周')}</button>
    <button className="ghost sm" onClick={()=>setOffset(0)}>{t('本周')}</button>
    <button className="ghost sm" onClick={()=>setOffset(offset+1)}>{t('下一周')}</button>
    <select aria-label={t('面试轮次')} value={round} onChange={e=>setRound(e.target.value)}>
     <option value="all">{t('全部轮次')}</option><option value="first">{t('初面')}</option><option value="second">{t('二面')}</option>
    </select>
    <button className="ghost sm" onClick={reload}>{t('刷新')}</button>
   </div>
  </div>
  {!data?<Loading error={error}/>:<>
   {!days.some(d=>d.events.length)&&<p className="hint">{t('本周没有符合条件的已排期面试。')}</p>}
   <div className="interview-calendar-week">
    {days.map(d=><section key={d.date} aria-label={d.date+' '+d.name} className={d.date===today?'interview-calendar-day today':'interview-calendar-day'}>
     <h3>{d.name} <small>{d.date.slice(5).replace('-','/')}{d.date===today?t(' · 今天'):''}</small></h3>
     {d.events.map(event=>{
      const start=Date.parse(event.starts_at),end=Date.parse(event.ends_at);
      const overlaps=d.events.some(other=>other!==event&&Date.parse(other.starts_at)<end&&Date.parse(other.ends_at)>start);
      return <article className={'interview-calendar-event '+event.round} key={event.application_id+event.round}>
       <div><b>{event.round==='first'?t('初面'):t('二面')}</b>{overlaps&&<span className="interview-calendar-overlap">{t('时间重叠')}</span>}</div>
       <time dateTime={event.starts_at}>{start<d.start?'00:00':timeFormat.format(start)}–{end>=d.start+day?'24:00':timeFormat.format(end)}</time>
       {localTimes(event.starts_at,event.places,event.ends_at).map(x=><small key={x}>{x}</small>)}
       <a href={'#/recruit/'+event.application_id+'/interview'}>{event.candidate_name}</a>
       {event.direction&&<small>{event.direction}</small>}
       <small>{[event.interviewer,event.coordinator].filter(Boolean).join(t('、'))}</small>
      </article>;
     })}
    </section>)}
   </div>
  </>}
 </section>;
}
