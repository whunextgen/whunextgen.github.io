import {rpc} from '../../api';
import {pdfjs} from '../../pdfview';
import {hrRequest} from './PersonalForm';

export type MailAiConfig = {provider:'deepseek'|'tokrouter';apiKey:string;model:string};

export function testPortalMailAi(config: MailAiConfig) {
  return hrRequest('/api/hr/mail-ai',{...config,mode:'test'});
}

export async function extractPortalMail(id: string, files: {id:string;mime:string}[], config: MailAiConfig) {
  let budget = 40000;
  const attachments: {id:string;text:string;truncated:boolean}[] = [];
  for (const file of [...files].sort((a,b)=>a.id.localeCompare(b.id)).slice(0,5)) {
    if (budget <= 0) break;
    try {
      if (file.mime !== 'text/plain' && file.mime !== 'application/pdf') continue;
      const material = await rpc('hr_read_attachment',{id:file.id});
      const bytes = Uint8Array.from(atob(material.base64), character => character.charCodeAt(0));
      let text = '';
      let truncated = false;
      if (file.mime === 'text/plain') {
        text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      } else {
        const loading = (await pdfjs()).getDocument({data:bytes,isEvalSupported:false});
        try {
          const pdf = await loading.promise;
          let page = 1;
          for (; page <= Math.min(pdf.numPages,30) && text.length < budget; page++) {
            const content = await (await pdf.getPage(page)).getTextContent();
            text += content.items.map((item: {str?:string;hasEOL?:boolean})=>item.str ? item.str+(item.hasEOL?'\n':' ') : '').join('')+'\n';
          }
          truncated = page <= pdf.numPages;
        } finally {
          await loading.destroy();
        }
      }
      attachments.push({id:file.id,text:text.slice(0,budget),truncated:truncated||text.length>budget});
      budget -= attachments[attachments.length-1].text.length;
    } catch {
      // The Worker marks missing attachment text for manual review.
    }
  }
  const response = await hrRequest('/api/hr/mail-ai',{id,...config,attachments});
  if (response?.ok !== true) throw Error('中台未确认抽取结果，请刷新核对邮件状态');
  return response.outcome as 'application' | 'linked' | 'ignored' | undefined;
}
