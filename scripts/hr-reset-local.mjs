// Explicitly invoked local-only reset. Full recoverable backup is required before mutation.
import {cp,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openLocal,root} from './hr-local-db.mjs';
export async function resetLocal(){
 const data=resolve(root,'data/hr-local'),stamp=new Date().toISOString().replaceAll(':','-'),backup=resolve(root,'data/reset-backups',stamp);
 await mkdir(backup,{recursive:true});await cp(data,resolve(backup,'hr-local'),{recursive:true,errorOnExist:true});
 const l=await openLocal(data);let report;
 try{report=await l.service(null,async tx=>{
  const before=(await tx.query("select (select count(*) from person)::int people,(select count(*) from hr_application)::int applications,(select count(*) from hr_onboarding)::int onboarding,(select count(*) from hr_record)::int records,(select count(*) from hr_template)::int templates")).rows[0];
  // Exact IDs created by the independent onboarding workflow, not a name-based roster deletion.
  const created=(await tx.query('select p.id,p.user_id from person p join hr_onboarding o on o.person_id=p.id left join hr_roster_source r on r.person_id=p.id where r.person_id is null and not exists(select 1 from _hr_local_accounts a where a.user_id=p.user_id)')).rows;
  const pids=created.map(x=>x.id),uids=created.map(x=>x.user_id).filter(Boolean);
  const tids=(await tx.query('select task_id from hr_work_item where task_id is not null union select task_id from hr_reminder where task_id is not null')).rows.map(x=>x.task_id);
  // HR notification records are identified by their linked task IDs or their HR/application wording.
  await tx.query("delete from feishu_outbox where payload::text like '%人事%' or payload::text like '%二面%' or payload::text like '%初面%' or exists(select 1 from unnest($1::uuid[]) id where payload::text like '%'||id::text||'%')",[tids]);
  await tx.exec('delete from hr_work_item');await tx.exec('delete from hr_reminder');
  await tx.query('delete from task_step where task_id=any($1::uuid[])',[tids]);
  await tx.query('delete from task where id=any($1::uuid[])',[tids]);
  if((await tx.query("select to_regclass('_hr_local_attendance_key') t")).rows[0].t)await tx.exec('delete from _hr_local_attendance_key');
  // 申请人在 candidate（0721 起）；旧表 hr_talent 只读，不动
  if((await tx.query("select to_regclass('candidate') t")).rows[0].t){
   await tx.exec('update hr_mail set related_talent_id=null');
   await tx.exec('update candidate set application_id=null,mail_id=null');
   await tx.exec('update person set candidate_id=null');
   await tx.exec('delete from hr_attachment where not exists(select 1 from hr_template t where hr_attachment.id=any(t.attachment_ids))');
  }
  for(const table of ['hr_event','hr_approval','hr_invitation','hr_mail','hr_interview_assignment','hr_score','hr_collection','hr_contract_file','hr_personal_link','hr_personal_private','hr_reminder','hr_record','hr_handover','hr_exit','hr_group_choice','hr_onboarding','hr_application'])await tx.exec('delete from '+table);
  await tx.exec('delete from people_merge_map');await tx.exec('delete from candidate');
  if(pids.length){await tx.query('delete from hr_person_unit where person_id=any($1::uuid[])',[pids]);await tx.query('delete from hr_profile where person_id=any($1::uuid[])',[pids]);await tx.query('delete from person where id=any($1::uuid[])',[pids]);}
  // Newcomer accounts are workflow-owned and have no roles beyond member; FK checks protect unrelated uses.
  if(uids.length)await tx.query('delete from app_user where id=any($1::uuid[]) and role=\'member\'',[uids]);
  const after=(await tx.query("select (select count(*) from person)::int people,(select count(*) from hr_application)::int applications,(select count(*) from hr_onboarding)::int onboarding,(select count(*) from hr_record)::int records,(select count(*) from hr_template)::int templates,(select count(*) from hr_work_item)::int hr_tasks,(select count(*) from hr_score)::int scores,(select count(*) from hr_reminder)::int reminders,(select count(*) from hr_roster_source)::int roster_sources")).rows[0];
  return {before,after,removedWorkflowPeople:pids.length,backup};
 });await writeFile(resolve(backup,'reset-report.json'),JSON.stringify(report,null,2),{mode:0o600});return report;}finally{await l.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){if(process.argv[2]!=='--confirmed')throw Error('先停止本地服务，并明确确认仅清空HR流程记录后使用 --confirmed');console.log(JSON.stringify(await resetLocal(),null,2));}
