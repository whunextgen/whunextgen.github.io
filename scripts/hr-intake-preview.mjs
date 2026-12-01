// Stable fictional preview of the integrated latest portal, no external mail/model calls.
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';import {openLocal,root} from './hr-local-db.mjs';import {startLocal} from './hr-local.mjs';
process.env.HR_IMAP_ENABLED='off';process.env.HR_SMTP_ENABLED='off';const tokrouterConfig=resolve(root,'data/integrations/tokrouter.env');
if(existsSync(tokrouterConfig))process.loadEnvFile(tokrouterConfig);
process.env.HR_TOKROUTER_ENABLED='manual';delete process.env.HR_MAIL_DIR;
const dir=resolve(root,'data/hr-intake-preview'),l=await openLocal(dir),hr=l.accounts.find(a=>a.key==='hr').id;
await l.run(hr,async tx=>{
 const exists=(await tx.query("select id from api.hr_talent where name='虚构·硕士保研申请者'")).rows.length;
 if(!exists)for(const [category,kind,label] of [['master_recommendation','master','硕士保研'],['ra','ra','RA'],['phd','phd','博士'],['ri','ri','RI实习'],['international','ra','国际人才'],['other',null,'其他']])await tx.query("select hr_talent_action('create',null,$1,0)",[JSON.stringify({name:'虚构·'+label+'申请者',email:'fictional-'+category+'@example.invalid',kind,category,profile:{school:'虚构示例学院',summary:'纯虚构资料，仅用于验证分类、筛选和人员档案关联；未连接邮箱或TokRouter。'}})]);
});await l.close();const app=await startLocal({port:5183,dataDir:dir,simulateLogin:true,gmailSetupEnabled:true});
console.log('新版整合人事预览 http://127.0.0.1:5183/__local');
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await app.close();process.exit(0);});
