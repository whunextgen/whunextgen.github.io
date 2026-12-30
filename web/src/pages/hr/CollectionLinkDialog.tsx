import {useEffect,useRef,useState} from 'react';
import { t } from '../../i18n';
import { Button, FormSheet, Input, Labeled, Note } from '../../native/kit';
export function CollectionLinkDialog({link,onClose,sent}:{link:string;onClose:()=>void;sent?:boolean}){
 const personal=link.includes('/hr-personal/');
 const input=useRef<HTMLInputElement>(null);const[copied,setCopied]=useState(false);
 useEffect(()=>{input.current?.select();},[]);
 const copy=async()=>{try{await navigator.clipboard.writeText(link);setCopied(true);}catch{input.current?.focus();input.current?.select();}};
 return <FormSheet open wide onClose={onClose} title={personal?t('新人资料收集链接已生成'):t('候选人收集链接已生成')}
  description={personal?t('将链接发给新人，无需登录即可填写入组个人资料。有效期七天，私密资料不会展示，加密保存。'):t('将下面的链接发给候选人，无需登录即可填写十天内空闲时间和备注。')}>
  <div className="space-y-4">
   {sent&&<Note>{t('已由正则私信发给本人。')}</Note>}
   <Labeled id="hr-link" label={t('候选人收集链接')} hint={t('当前是本机测试地址，只能在这台电脑打开；外部人员使用须等待公网部署。')}>
    <Input id="hr-link" ref={input} aria-label={t('已生成的候选人收集链接')} readOnly value={link} onFocus={e=>e.target.select()}/></Labeled>
   <div className="flex flex-wrap gap-2"><Button kind="primary" onClick={()=>void copy()}>{copied?t('已复制'):t('复制链接')}</Button>
    <Button href={link}>{personal?t('打开新人资料表'):t('打开候选人收集表')}</Button></div>
   <p className="text-small text-muted-foreground">{t('链接提交一次后失效，重新生成将使旧链接失效。请现在复制保存；刷新或切换身份后不会显示完整链接。')}</p>
  </div></FormSheet>;
}
