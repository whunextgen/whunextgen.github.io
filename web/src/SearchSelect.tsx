import {useId,useState} from 'react';
import { t } from './i18n';
/** Search filters native options; the native select retains form validation and keyboard support. */
export function SearchSelect({options,value,onChange,required=false,label=t('选项')}:{options:[string,string][];value:string;onChange:(v:string)=>void;required?:boolean;label?:string}){
 const [q,setQ]=useState('');const id=useId();
 const visible=options.filter(([v,n])=>v===value||n.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()));
 return <span className="search-select"><input aria-label={t('搜索{label}', { label })} placeholder={t('输入姓名或关键词搜索…')} value={q} onChange={e=>setQ(e.target.value)} autoComplete="off" aria-controls={id}/><select id={id} aria-label={label} required={required} value={value} onChange={e=>onChange(e.target.value)}><option value="">{t('请选择')}</option>{visible.filter(([v])=>v!=='').map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>{q&&visible.filter(([v])=>v!==value).length===0&&!visible.some(([,n])=>n.toLowerCase().includes(q.toLowerCase()))&&<small role="status">{t('没有匹配选项')}</small>}</span>;
}
