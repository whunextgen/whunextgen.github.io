// Isolated browser QA fixture. Never opens data/hr-local or imports real rosters.
import {mkdtemp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {openLocal,root} from './hr-local-db.mjs';
import {startLocal} from './hr-local.mjs';
process.env.HR_IMAP_ENABLED='off';process.env.HR_SMTP_ENABLED='off';delete process.env.HR_MAIL_DIR;
const dir=await mkdtemp(resolve(root,'data/qa-onboarding-'));
const l=await openLocal(dir),u=Object.fromEntries(l.accounts.map(x=>[x.key,x.id]));
await l.service(u.hr,async tx=>{
 await tx.query("select hr_set_direction('humanities',$1,$2)",[u.judge1,u.judge2]);
 const id=(await tx.query("select hr_action('application',null,'create',$1,0) id",[JSON.stringify({candidate_name:'虚构·入职新人',email:'newcomer@example.invalid',kind:'ra'})])).rows[0].id;
 await tx.query("update hr_application set state='onboarding',second_result='pass' where id=$1",[id]);
 const oid=(await tx.query("select hr_action('application',$1,'onboard','{}',0) id",[id])).rows[0].id;
 await tx.query("select hr_onboarding_action($1,'notified','{}',0)",[oid]);
});
await l.close();const app=await startLocal({port:5181,dataDir:dir,simulateLogin:true});
console.log('隔离测试环境：http://127.0.0.1:5181/__local');
console.log('虚构数据目录：'+dir);
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await app.close();process.exit(0);});
