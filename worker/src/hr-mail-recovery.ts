import {EXTRACTION_RULES, SYSTEM_PROMPT, validateExtraction} from '../../scripts/hr-tokrouter-core.mjs';
import type {Run} from './index.ts';

const leasePattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const leaseProperty = {type:'string', description:'领取时返回的租约编号'};
export const HR_RECOVERY_TOOLS = [
  {name:'hr_claim_failed_mail', description:'领取一封抽取失败的申请邮件。同一令牌持有未到期租约时返回原任务。没有待办时返回 null。',
    inputSchema:{type:'object',properties:{}}},
  {name:'hr_submit_mail_recovery', description:'提交补抽 JSON。不得擅自忽略邮件或决定录用。原文校验失败后，可在当前租约有效期内修正并重新提交。',
    inputSchema:{type:'object',properties:{lease:leaseProperty,result:{type:'object',description:'领取说明中的抽取 JSON'}},required:['lease','result']}},
  {name:'hr_return_mail_recovery', description:'无法核实材料时退回人事，邮件继续留在待处理列表。',
    inputSchema:{type:'object',properties:{lease:leaseProperty},required:['lease']}},
];

export async function hrMailRecoveryTool(run:Run, uid:string, token:string, name:string, args:Record<string,unknown>) {
  const query=(sql:string,params:unknown[])=>run(uid,sql,params);
  if (name==='hr_claim_failed_mail') {
    const [row] = await query('select hr_claim_mail_recovery($1::text::uuid) as item',[token]);
    return row?.item ? {...row.item,instructions:SYSTEM_PROMPT+'\n只补录有依据的申请邮件。无法确定或疑似非申请邮件时，交回人事。'} : null;
  }
  if(name!=='hr_submit_mail_recovery'&&name!=='hr_return_mail_recovery')throw Error('未知的邮件补抽工具');
  const lease=args.lease;
  if(typeof lease!=='string'||!leasePattern.test(lease))throw Error('请提供有效的邮件补抽租约');
  let result:null|object=null;
  const submitting=name==='hr_submit_mail_recovery';
  if (submitting && (!args.result || typeof args.result!=='object' || Array.isArray(args.result) || JSON.stringify(args.result).length>18000)) {
    throw Error('邮件补抽结果格式有误或内容过长');
  }
  // 提交和退回都先确认本令牌的租约仍有效，过期或跨令牌的租约不会落到数据库写入。
  const [row] = await query('select hr_read_mail_recovery($1::text::uuid,$2::text::uuid) as item',[token,lease]);
  const item=row?.item;
  if(!item)throw Error('补抽任务已过期或邮件已处理');
  if(submitting) {
    const attachments: {text:string;warning?:string}[] = item.attachments;
    const warnings=attachments.flatMap(file=>file.warning?[file.warning]:[]);
    if(item.attachments_omitted)warnings.push('部分附件未包含可校验文字，请人事查看原件');
    const original=[item.body??'',...attachments.map(file=>file.text)];
    const validated=validateExtraction(args.result,[item.subject??'',...original],warnings);
    if(!validated.is_application)throw Error('智能体只能补录有原文依据的申请邮件，请交回人事');
    const originalEmail = [...original, ...(/^(?:fwd?|转发)[\s:：]/i.test(item.subject??'')?[]:[item.sender??''])]
      .flatMap(text=>text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)??[]);
    if(validated.email&&!originalEmail.some(email=>email.toLowerCase()===validated.email?.toLowerCase())){
      throw Error('申请者邮箱没有对应原文，请核对或留空');
    }
    result={...validated,model:'mcp-recovery/'+EXTRACTION_RULES};
  }
  const expected=result===null?'returned':'submitted';
  const [finished] = await query('select hr_finish_mail_recovery($1::text::uuid,$2::text::uuid,$3::text::jsonb) as status',
    [token,lease,result===null?null:JSON.stringify(result)]);
  if(finished?.status!==expected)throw Error('补抽结果未能写入，请重新领取后再试');
  return {status:expected};
}
