import { useRef } from 'react';
import type { Row } from './shared';
import './slots.css';
import { t, LOCALE } from '../../i18n';
export type Slot={start:string;end:string};
export function gridCells(startOn:string,days=10,hours=14):Slot[][] {
 return Array.from({length:hours},(_,r)=>Array.from({length:days},(_,c)=>{const start=new Date(`${startOn}T08:00:00+08:00`);start.setTime(+start+(c*24+r)*3600000);return {start:start.toISOString(),end:new Date(+start+3600000).toISOString()};}));
}
export function contains(slots:Slot[],cell:Slot){return slots.some(s=>+new Date(s.start)<=+new Date(cell.start)&&+new Date(s.end)>=+new Date(cell.end));}
export function mergeSlots(slots:Slot[]):Slot[]{const sorted=[...slots].sort((a,b)=>a.start.localeCompare(b.start));const out:Slot[]=[];for(const s of sorted){const p=out.at(-1);if(p&&p.end===s.start)p.end=s.end;else out.push({...s});}return out;}
// days：显示几天（默认 10）；weekly：按周设定的时段（面谈可预约时段，0615），表头只写星期几，不按当前时间禁用
export function SlotGrid({startOn,value,onChange,upstream,earlier=[],readOnly=false,days=10,weekly=false}:{startOn:string;value:Slot[];onChange?:(s:Slot[])=>void;upstream?:Slot[];earlier?:Slot[];readOnly?:boolean;days?:number;weekly?:boolean}){
 const latest=useRef(value);latest.current=value;
 const cells=gridCells(startOn,days,weekly?16:14).map(row=>row.map(cell=>{if(!upstream)return cell;const hit=upstream.find(s=>+new Date(s.start)<+new Date(cell.end)&&+new Date(s.end)>+new Date(cell.start));return hit?{start:new Date(Math.max(+new Date(hit.start),+new Date(cell.start))).toISOString(),end:new Date(Math.min(+new Date(hit.end),+new Date(cell.end))).toISOString()}:cell;}));const drag=useRef<{active:boolean;select:boolean;seen:Set<string>}>({active:false,select:true,seen:new Set()});
 const apply=(cell:Slot,select:boolean)=>{const all=cells.flat().filter(c=>contains(latest.current,c));const next=all.filter(c=>c.start!==cell.start);if(select)next.push(cell);latest.current=mergeSlots(next);onChange?.(latest.current);};
 const usable=(c:Slot)=>!readOnly&&(weekly||+new Date(c.start)>Date.now())&&(!upstream||contains(upstream,c));
 const stop=()=>{drag.current.active=false;};
 return <div className="hr-slot-wrap" onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}><p className="hint">{weekly?t('北京时间 · 每格一小时，每周相同 · 点击或按住拖动选择，手机可点选；绿色 ✓ 为可预约时段。'):t('北京时间 · 每格一小时，最终面试由人事确定具体半小时 · 点击或按住拖动选择，手机可点选；灰色不可选，浅蓝为上游空闲，绿色 ✓ 为本人选择。')}</p><table className="hr-slot-grid"><thead><tr><th>{t('时段')}</th>{cells[0].map((c,i)=><th key={i}>{new Date(c.start).toLocaleDateString('zh-CN',weekly?{timeZone:'Asia/Shanghai',weekday:'short'}:{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',weekday:'short'})}</th>)}</tr></thead><tbody>{cells.map((row,r)=><tr key={r}><th>{String(8+r).padStart(2,'0')}:00–{String(9+r).padStart(2,'0')}:00</th>{row.map((c,i)=>{const selected=contains(value,c),allowed=usable(c),parent=upstream&&contains(upstream,c);return <td key={i}><button type="button" aria-label={`${new Date(c.start).toLocaleString(LOCALE,{timeZone:'Asia/Shanghai'})} ${selected?t('已选择'):t('未选择')}`} aria-pressed={selected} disabled={!allowed&&!readOnly} className={`${selected?'selected':''} ${parent?'available':''} ${contains(earlier,c)?'earlier':''}`} onPointerDown={e=>{if(!allowed)return;e.preventDefault();drag.current={active:true,select:!selected,seen:new Set([c.start])};apply(c,!selected);}} onPointerEnter={()=>{if(drag.current.active&&allowed&&!drag.current.seen.has(c.start)){drag.current.seen.add(c.start);apply(c,drag.current.select);}}} onKeyDown={e=>{if((e.key===' '||e.key==='Enter')&&allowed){e.preventDefault();apply(c,!selected);}}}>{selected?'✓':parent?'·':''}</button></td>;})}</tr>)}</tbody></table></div>;
}
export function startDate(slots:Row[],fallback?:string){return fallback|| (slots[0]?.start?new Date(slots[0].start).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'}):new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'}));}
