import { routeHash } from '../../bridge';
import { useEffect,useState } from 'react';
import { SlotGrid,type Slot } from './SlotGrid';
import {DirectionCards} from './DirectionCards';
import{DIRECTIONS}from'./directions';
import { Hero, PublicPage, Step } from './publicPage';
import { t, tn } from '../../i18n';
import { Button, Card, Labeled, Note, SelectBox, Textarea } from '../../native/kit';
import { DoneIcon } from '../../native/icons';
export function Collection(){
 const token=routeHash().split('/')[2]??'';
 const [form,setForm]=useState<{start_on:string;duration:number;intent_required?:boolean;direction?:{code:string;name:string}|null}|null>(null),[slots,setSlots]=useState<Slot[]>([]),[direction,setDirection]=useState(''),[intent,setIntent]=useState(''),[note,setNote]=useState(''),[error,setError]=useState(''),[done,setDone]=useState(false),[busy,setBusy]=useState(false);
 useEffect(()=>{fetch(`/public/hr/collection?token=${encodeURIComponent(token)}`,{credentials:'omit',referrerPolicy:'no-referrer'}).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error);setForm(b);if(b.direction)setDirection(b.direction.code);}).catch(e=>setError(e.message));},[token]);
 const submit=async()=>{setBusy(true);setError('');try{const r=await fetch('/public/hr/collection',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',headers:{'content-type':'application/json'},body:JSON.stringify({token,slots,note,direction,intent})});const b=await r.json();if(!r.ok)throw Error(b.error);setDone(true);}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const fixed=form?.direction,name=fixed?.name??DIRECTIONS.find(d=>d.code===direction)?.name;
 return <PublicPage brand={<>CLAIN {t('研究招募')}</>} note={t('专属面试表单')} footer={<><b className="font-semibold">CLAIN</b><span>{t('以研究兴趣相遇，在协作中探索。')}</span></>}><main>
  {done?<Card className="mx-auto mt-12 max-w-[640px] space-y-3 p-8 text-center max-md:mt-8 max-md:p-6">
   <span aria-hidden className="mx-auto grid size-12 place-items-center rounded-full bg-brand/10 text-brand"><DoneIcon className="size-6"/></span>
   <p className="text-small text-muted-foreground">THANK YOU FOR YOUR INTEREST</p>
   <h1 className="text-large font-bold">{fixed?t('已收到你的时间'):t('已收到你的方向与时间')}</h1>
   <p className="text-body leading-relaxed text-muted-foreground">{fixed?t('面试方向是{0}。我们按双方的时间安排。',{0:fixed.name}):tn('你选择了{name}方向。我们将根据研究方向与双方时间安排面试。', { name })}</p>
   <p className="text-body leading-relaxed text-muted-foreground">{t('请等待人事发送正式面试通知。如需修改，请联系人事重新发送收集链接。')}</p></Card>
  :<><Hero eyebrow="RESEARCH · REASONING · COLLABORATION" title={<>{t('科研面试邀请')}<br/><span className="text-brand">{fixed?t('登记可用时间'):t('登记方向与可用时间')}</span></>}>
    <p>{fixed?t('面试方向是{0}。请告诉我们未来十天适合面试的时间。',{0:fixed.name}):tn('了解我们的四个研究方向，选择你希望参与的方向，{0}再告诉我们未来十天适合面试的时间。', { 0: <br className="max-md:hidden"/> })}</p>
    <ul className="flex flex-wrap gap-x-6 gap-y-2 text-small">{[t('无需注册或登录'),t('预计填写 3–5 分钟'),t('时间均为北京时间')].map(x=><li key={x} className="flex items-center gap-2"><DoneIcon aria-hidden className="size-4 text-brand"/>{x}</li>)}</ul></Hero>
   {error&&<Note tone="bad" className="mb-6">{error}</Note>}
   {!form&&!error&&<p role="status" className="text-body text-muted-foreground">{t('正在加载你的专属表单…')}</p>}
   {form&&<div className="space-y-12 max-md:space-y-8">
    {!fixed&&<DirectionCards value={direction} onChange={setDirection}/>}
    {form.intent_required&&<Labeled id="hr-form-intent" label={t('进组后的目标')} className="max-w-md"><SelectBox id="hr-form-intent" className="bg-card" value={intent} onChange={setIntent} blank={t('请选择')} options={[['lead',t('独立牵头项目')],['learn',t('先跟随项目学习')]]}/></Labeled>}
    <section><Step n={fixed?'01':'02'} title={t('告诉我们方便的时间')} note={tn('单次面试约 {duration} 分钟，请选择足够长的连续时段', { duration: form.duration })}/>
     <p className="mb-4 max-w-[760px] text-sub leading-relaxed text-muted-foreground">{t('可以选择多个时段。点击方格选择，按住拖动可连续选择；手机可横向滑动查看日期，再逐格点选。填写空闲时间不代表已确认面试日程。')}</p>
     <SlotGrid startOn={form.start_on} value={slots} onChange={setSlots}/></section>
    <section><Step n={fixed?'02':'03'} title={t('还有什么想告诉我们？')} note={t('选填 · 可说明线上会议连接、设备或其他时间限制')}/>
     <Textarea aria-label={t('备注')} className="min-h-32 bg-card" placeholder={t('例如：工作日18:00后更方便；线上会议需要提前测试设备……')} maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/>
     <p className="mt-1 text-right text-small text-muted-foreground tabular-nums">{note.length} / 1000</p></section>
    <section className="border-t border-sep pt-6"><div className="flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0"><b className="text-body font-semibold">{fixed?t('{0}方向的面试',{0:fixed.name}):direction?t('已选{name}方向', { name }):t('请先选择一个研究方向')}</b><p className="mt-1 text-sub text-muted-foreground">{slots.length?t('已选择 {length} 段空闲时间', { length: slots.length }):t('请至少选择一段足够长的面试时间')}</p></div>
      <Button kind="primary" className="max-md:w-full" disabled={busy||!slots.length||!direction||(form.intent_required&&!intent)} onClick={submit}>{busy?t('正在提交…'):fixed?t('提交可用时间'):t('提交方向与可用时间')}</Button></div>
     <p className="mt-4 text-small text-muted-foreground">{t('提交后由系统按方向安排面试官，人事会与你确认最终时间。请勿在备注中填写证件号码、账号口令等信息。')}</p></section>
   </div>}</>}
 </main></PublicPage>;
}
