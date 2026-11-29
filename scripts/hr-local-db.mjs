import { PGlite } from '@electric-sql/pglite';
import { readFile,readdir,mkdir } from 'node:fs/promises';
import { dirname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export async function openLocal(dataDir=resolve(root,'data/hr-local')) {
 await mkdir(dataDir,{recursive:true});
 const db=new PGlite(dataDir);
 await db.exec('create table if not exists _hr_local_migrations(name text primary key)');
 for(const f of (await readdir(resolve(root,'supabase/migrations'))).sort()) {
  if((await db.query('select name from _hr_local_migrations where name=$1',[f])).rows.length)continue;
  await db.transaction(async tx=>{await tx.exec(await readFile(resolve(root,'supabase/migrations',f),'utf8'));await tx.query('insert into _hr_local_migrations values($1)',[f]);});
 }
 await db.exec('create table if not exists _hr_local_accounts(key text primary key, user_id uuid not null references app_user)');
 if(!(await db.query('select * from _hr_local_accounts')).rows.length) {
  await db.transaction(async tx=>{
   for(const [key,name,role,kind] of [['hr','演示·人事经办','finance','ra'],['teacher','演示·审批老师','member','teacher'],['judge1','演示·博士一','member','phd'],['judge2','演示·博士二','member','phd'],['second','演示·二面负责人','member','ra'],['member','演示·普通成员','member','ra'],['director','演示·系统负责人','director','teacher']]) {
    const u=(await tx.query('insert into app_user(name,role) values($1,$2) returning id',[name,role])).rows[0];
    await tx.query('insert into person(name,user_id,kind,joined_on) values($1,$2,$3,$4)',[name,u.id,kind,'2026-10-31']);
    await tx.query('insert into _hr_local_accounts values($1,$2)',[key,u.id]);
   }
   const users=Object.fromEntries((await tx.query('select * from _hr_local_accounts')).rows.map(r=>[r.key,r.user_id]));
   await tx.query("insert into rbac_grant(user_id,role_id,from_date) select $1,id,current_date from rbac_role where code='hr'",[users.hr]);
   await tx.query("select set_config('app.uid',$1,true)",[users.hr]);
   await tx.query("select hr_action('application',null,'create',$1::jsonb,0)",[JSON.stringify({candidate_name:'虚构·候选人甲',email:'candidate@example.invalid',kind:'ra',direction:'AI Agent',material_ref:'虚构资料，无真实附件',judge1_id:users.judge1,judge2_id:users.judge2,second_manager_id:users.second,approver_id:users.teacher,duration:30})]);
   await tx.query("select hr_action('template',null,'save',$1::jsonb,0)",[JSON.stringify({name:'RA 自主研究准备（演示）',kind:'ra',body:'请用五天完成自主研究准备，面试时间以最终通知为准。本模板仅为虚构演示。'})]);
   await tx.query("select hr_action('template',null,'save',$1::jsonb,0)",[JSON.stringify({name:'博士研读与实验（演示）',kind:'phd',body:'请研读指定论文，调研 AI Agent，提出改进建议并完成最小实验。准备期限另行确认。'})]);
   const person=(await tx.query('select id from person where user_id=$1',[users.member])).rows[0];
   await tx.query("select hr_action('record',null,'create',$1::jsonb,0)",[JSON.stringify({person_id:person.id,kind:'contract',data:{type:'RA',start_on:'2026-10-31',end_on:'2027-03-31',signed:false,reference:'仅演示合同状态，无原件'}})]);
  });
 }
 if(!(await db.query('select * from hr_recruit_settings')).rows.length){
  await db.exec("insert into hr_recruit_settings select true,t.user_id,c.user_id from _hr_local_accounts t cross join _hr_local_accounts c where t.key='teacher' and c.key='second'");
 }
 await db.exec("insert into rbac_grant(user_id,role_id,from_date) select a.user_id,r.id,current_date from _hr_local_accounts a cross join rbac_role r where a.key='hr' and r.code='hr' and not exists(select 1 from rbac_grant g where g.user_id=a.user_id and g.role_id=r.id and g.revoked_at is null)");
 const accounts=(await db.query('select a.key,u.id,u.name from _hr_local_accounts a join app_user u on u.id=a.user_id order by a.key')).rows;
 let tail=Promise.resolve();
 const run=(uid,fn)=>{
  const result=tail.then(()=>db.transaction(async tx=>{await tx.exec('set local role app_api');await tx.query("select set_config('app.uid',$1,true)",[uid||'']);return fn(tx);}));
  tail=result.catch(()=>{});return result;
 };
 const service=(uid,fn)=>{const result=tail.then(()=>db.transaction(async tx=>{await tx.query("select set_config('app.uid',$1,true)",[uid||'']);return fn(tx);}));tail=result.catch(()=>{});return result;};
 return {db,accounts,run,service,close:async()=>{await tail;await db.close();}};
}
