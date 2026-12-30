import { routeHash } from '../../bridge';
import {useEffect,useState} from 'react';
import { t } from '../../i18n';
import { Button, Card, Input, Labeled, Note, SelectBox } from '../../native/kit';
import { Hero, PublicPage } from './publicPage';
import { invalidate } from '../../api';   // 人事资料写入后清掉页面缓存里的人事视图（12-14）
export async function hrRequest(path:string,body?:unknown){let r:Response;try{r=await fetch(path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),referrerPolicy:'no-referrer'});}catch{throw Error(t('连接已中断，请确认本地服务运行后刷新核对，避免重复提交。'));}const b=await r.json().catch(()=>({}));if(body!==undefined&&path.startsWith('/api/'))invalidate?.(['hr']);if(!r.ok)throw Error(b.error||t('资料服务尚未接入，请联系人事'));return b;}
const fields=[
 ['name',t('姓名'),t('请填与身份证一致的姓名。'),true],['phone',t('手机号'),t('常用手机号，用于入组通知与紧急联系。'),true],['email',t('个人邮箱'),t('常用邮箱，用于接收通知与文件。'),true],['identity',t('身份证号'),t('18位身份证号；不会展示，加密保存。'),true],['student_no',t('学号'),t('本校在读填学号，外校或没有学号填“无”。'),true],['school',t('院校／毕业院校'),t('包括学院、专业。'),true],['campus',t('是否本校'),t('本校在读或毕业选本校。'),true],['english_level',t('英语水平'),t('选择最高一项。'),true],['english_score',t('英语成绩'),t('如 CET-6 528、雅思6.5；没有填“无”。'),true],['age',t('年龄'),t('填写阿拉伯数字。'),true],['birthday',t('生日'),t('请选择真实年月日。'),true],['bank',t('开卡银行'),t('劳务费收款银行卡的发卡银行。'),false],['bank_branch',t('开户支行名称'),t('须写支行全称，不能只写总行。'),false],['bank_number',t('银行卡号'),t('逐位核对，无空格；加密保存。'),false],['hobbies',t('兴趣爱好'),t('一两项即可，方便活动安排。'),false],['research_interests',t('组里感兴趣方向'),t('认知、金融、人文、医疗或具体课题；不确定填“待定”。'),true],['allergies',t('食物过敏情况'),t('写明过敏原与程度；没有填“无”。'),false]
] as const;
export function PersonalForm({person,onSaved}:{person?:string;onSaved?:()=>void}){
 const token=routeHash().split('/')[2]||'';const [values,setValues]=useState<Record<string,string>>({}),[ready,setReady]=useState(!!person),[error,setError]=useState(''),[busy,setBusy]=useState(false),[done,setDone]=useState(false);
 useEffect(()=>{if(!person)hrRequest('/public/hr/personal?token='+encodeURIComponent(token)).then(()=>setReady(true)).catch(e=>setError(e.message));},[person,token]);
 // 站内（带 person）和各页一样，标题由外面的页写；公开链接有单独的页头
 const save=async()=>{setBusy(true);setError('');try{await hrRequest(person?'/api/hr/personal':'/public/hr/personal',person?{person,data:values}:{token,data:values});setDone(true);setValues({});onSaved?.();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const set=(k:string,x:string)=>setValues(v=>({...v,[k]:x}));
 const form=<div className="space-y-4">{error&&<Note tone="bad">{error}</Note>}{done?<Card className="space-y-3 md:p-6"><h2 className="text-title font-semibold">{t('资料已提交')}</h2><p className="text-body text-muted-foreground">{t('人事可继续办理后续事项。如需更正，可从「我的档案」重新填写或联系人事。')}</p>{person&&<Button onClick={()=>{setDone(false);setValues({});}}>{t('重新填写')}</Button>}</Card>
  :ready?<form onSubmit={e=>{e.preventDefault();void save();}}><Card className="md:p-6">
   <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">{fields.map(([k,label,hint,required])=>{const id=`hr-personal-${k}`;return <Labeled key={k} id={id} label={<>{label}{required?' *':''}</>} hint={hint}>
    {k==='campus'||k==='english_level'?<SelectBox id={id} required={required} value={values[k]||''} onChange={x=>set(k,x)} blank={t('请选择')} options={(k==='campus'?['本校','外校']:['未考','CET-4','CET-6','专四','专八','雅思','托福','其他']).map((x):[string,string]=>[x,t(x)])}/>
     :<Input id={id} required={required} maxLength={k==='identity'?18:k==='bank_number'?30:2000} autoComplete="off" type={k==='birthday'?'date':k==='email'?'email':k==='age'?'number':'text'} value={values[k]||''} onInput={e=>set(k,e.currentTarget.value)} onChange={e=>set(k,e.target.value)}/>}</Labeled>;})}</div>
   <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-sep pt-4"><p className="min-w-60 flex-1 text-small text-muted-foreground">{t('为保护私密信息，此表不会回显既有证件与银行卡。重新提交请完整填写，以本次内容为准。')}</p>
    <Button kind="primary" type="submit" className="max-md:w-full" disabled={busy}>{busy?t('提交中…'):t('提交个人资料')}</Button></div></Card></form>
  :!error&&<p className="text-body text-muted-foreground">{t('正在验证收集链接…')}</p>}</div>;
 if(person)return form;
 return <PublicPage brand={t('CLAIN · 人员资料')}><main><Hero eyebrow="YOUR PEOPLE PROFILE" title={t('完善个人资料')}><p>{t('用于入组、合同与劳务办理。带 * 为必填；私密资料不会展示，加密保存。学校与研究方向会同步至现有人员档案。')}</p></Hero>{form}</main></PublicPage>;
}
