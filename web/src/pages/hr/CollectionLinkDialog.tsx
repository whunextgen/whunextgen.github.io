import {useEffect,useRef,useState} from 'react';
import { t } from '../../i18n';
export function CollectionLinkDialog({link,onClose,sent}:{link:string;onClose:()=>void;sent?:boolean}){
 const personal=link.includes('/hr-personal/');
 const dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null);const[copied,setCopied]=useState(false);
 useEffect(()=>{dialog.current?.showModal();input.current?.select();},[]);
 return <dialog ref={dialog} onClose={onClose} style={{width:'min(680px,90vw)'}}><h3>{personal?t('新人资料收集链接已生成'):t('候选人收集链接已生成')}</h3><p>{personal?t('将链接发给新人，无需登录即可填写入组个人资料。有效期七天，私密资料不会展示，加密保存。'):t('将下面的链接发给候选人，无需登录即可选择研究方向、填写十天内空闲时间和备注。')}</p>{sent&&<p className="msg">{t('已由正则私信发给本人。')}</p>}<p className="hint">{t('当前是本机测试地址，只能在这台电脑打开；外部人员使用须等待公网部署。')}</p><label>{t('候选人收集链接')}<input ref={input} aria-label={t('已生成的候选人收集链接')} readOnly value={link} onFocus={e=>e.target.select()} style={{width:'100%'}}/></label><div className="acts"><button onClick={async()=>{try{await navigator.clipboard.writeText(link);setCopied(true);}catch{input.current?.focus();input.current?.select();}}}>{copied?t('已复制'):t('复制链接')}</button><a className="btn" href={link} target="_blank" rel="noreferrer">{personal?t('打开新人资料表'):t('打开候选人收集表')}</a><button className="ghost" onClick={onClose}>{t('关闭')}</button></div><p className="hint">{t('链接提交一次后失效，重新生成将使旧链接失效。请现在复制保存；刷新或切换身份后不会显示完整链接。')}</p></dialog>;
}
