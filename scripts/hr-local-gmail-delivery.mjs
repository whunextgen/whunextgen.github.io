import {gmailSendAuthorized} from './hr-gmail-oauth.mjs';
import {sendGmailInvitation,resolveMailOwnerId} from './hr-gmail-api.mjs';

// The local preview may contain real applicants. Process only the configured test recipient.
export async function deliverLocalTestInvitation(local, tokenPath, recipient) {
 if (!recipient || !await gmailSendAuthorized(tokenPath)) return;
 const hr = await resolveMailOwnerId(local);
 if (!hr) return;
 const item = await local.service(hr, async tx => {
  const {rows:[invitation]} = await tx.query(`
   select i.* from hr_invitation i join hr_application a on a.id=i.application_id
   join candidate_intake t on t.application_id=a.id
   where i.state='queued' and i.recipient=$1 and a.state in ('new','collecting')
     and not a.pause_invite and t.profile->'test_only'='true'::jsonb
   order by i.created_at, i.id limit 1 for update of i,a skip locked
  `, [recipient]);
  if (!invitation) return null;
  invitation.attachments = [];
  for (const id of invitation.attachment_ids || []) {
   const {rows:[{file}]} = await tx.query('select hr_read_attachment($1) file', [id]);
   if (!file) throw Error('邀约附件不存在');
   invitation.attachments.push(file);
  }
  await tx.query("update hr_invitation set state='sending' where id=$1", [invitation.id]);
  return invitation;
 });
 if (!item) return;
 let result;
 try {
  result = await sendGmailInvitation(item, {tokenPath});
 } catch {
  await local.run(hr, tx => tx.query('select hr_finish_invitation($1,false,$2)',
   [item.id, 'Gmail 投递未确认，请核对发件箱后处理']));
  return;
 }
 await local.run(hr, tx => tx.query('select hr_finish_invitation($1,true,$2)',
  [item.id, 'Gmail API 已接受，发件记录编号：'+result.id]));
}
