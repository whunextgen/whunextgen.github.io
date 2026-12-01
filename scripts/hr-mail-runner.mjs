// Long-lived deterministic process for a controlled host, not a browser or agent.
// Load credentials via node --env-file=/private/path/hr.env scripts/hr-mail-runner.mjs
import postgres from 'postgres';
import {createMailJobs} from './hr-mail-daily.mjs';
if(!process.env.HR_JOB_DATABASE_URL||! /^[a-f0-9-]{36}$/i.test(process.env.HR_JOB_USER_ID||''))throw Error('配置HR_JOB_DATABASE_URL及有人事权限的HR_JOB_USER_ID');
const sql=postgres(process.env.HR_JOB_DATABASE_URL,{max:1,ssl:process.env.HR_JOB_DATABASE_SSL==='off'?false:'require',connect_timeout:10});
const uid=process.env.HR_JOB_USER_ID;
const local={accounts:[{key:'hr',id:uid}],run:async(who,fn)=>sql.begin(async tx=>{await tx.unsafe('set local role app_api');await tx`select set_config('app.uid',${who},true)`;return fn({query:async(text,params=[])=>({rows:await tx.unsafe(text,params)})});})};
const jobs=createMailJobs(local);
const run=()=>jobs.tick().catch(()=>console.error('人事后台任务失败，请核对后台运行状态；未输出邮件或凭证'));
await run();const timer=setInterval(run,30000);
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{clearInterval(timer);await jobs.drain().catch(()=>{});await sql.end();process.exit(0);});
console.log('人事邮件后台已启动：每日北京时间09:00拉取，待处理资料通过TokRouter API抽取');
