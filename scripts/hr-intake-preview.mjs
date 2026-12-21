// Fictional preview. --mail-ai enables manual calls to the official DeepSeek API with fictional emails.
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {openLocal,root} from './hr-local-db.mjs';
import {startLocal} from './hr-local.mjs';

const mailAiPreview=process.argv.includes('--mail-ai');
process.env.HR_IMAP_ENABLED='off';
process.env.HR_SMTP_ENABLED='off';
if(mailAiPreview){
  process.env.HR_GMAIL_ENABLED='off';
  process.env.HR_MAIL_AI_ENABLED='off';
}
delete process.env.HR_MAIL_DIR;

const tokrouterConfig=resolve(root,'data/integrations/tokrouter.env');
if(!mailAiPreview&&existsSync(tokrouterConfig))process.loadEnvFile(tokrouterConfig);
process.env.HR_TOKROUTER_ENABLED=mailAiPreview?'off':'manual';

const dir=mailAiPreview
  ? await mkdtemp(resolve(tmpdir(),'hr-mail-ai-preview-'))
  : resolve(root,'data/hr-intake-preview');
const local=await openLocal(dir);
const hr=local.accounts.find(account=>account.key==='hr').id;

await local.run(hr,async tx=>{
  const exists=(await tx.query("select id from api.hr_talent where name='虚构·硕士保研申请者'")).rows.length;
  if(!exists){
    const categories=[
      ['master_recommendation','master','硕士保研'],
      ['ra','ra','RA'],
      ['phd','phd','博士'],
      ['ri','ri','RI实习'],
      ['international','ra','国际人才'],
      ['other',null,'其他'],
    ];
    for(const [category,kind,label] of categories){
      await tx.query("select hr_talent_action('create',null,$1,0)",[JSON.stringify({
        name:'虚构·'+label+'申请者',
        email:'fictional-'+category+'@example.invalid',
        kind,
        category,
        profile:{
          school:'虚构示例学院',
          summary:'纯虚构资料，仅用于验证分类、筛选和人员档案关联。',
        },
      })]);
    }
  }

  if(mailAiPreview){
    const messages=[
      {
        key:'fixture-ra',
        sender:'forwarder@example.invalid',
        subject:'Fw: 虚构科研助理申请',
        body:'原发件人：示例甲 <candidate-a@example.invalid>\n我叫示例甲，申请科研助理（RA），现就读于虚构学院。',
        attachment:'示例甲\n虚构学院\n计算机科学专业\n实习经历：整理虚构评测集。',
      },
      {
        key:'fixture-ri',
        sender:'candidate-b@example.invalid',
        subject:'虚构研究实习申请',
        body:'我叫示例乙，申请研究实习生（RI）。主要做虚构数据分析。',
      },
    ];

    for(const message of messages){
      const {rows:[mail]}=await tx.query('select hr_import_mail($1,$2,$3,$4) id',[
        message.key,message.sender,message.subject,message.body,
      ]);
      if(message.attachment){
        await tx.query('select hr_store_attachment($1)',[JSON.stringify({
          mail_id:mail.id,
          filename:'示例简历.txt',
          mime:'text/plain',
          base64:Buffer.from(message.attachment).toString('base64'),
        })]);
      }
    }
  }
});
await local.close();

const app=await startLocal({
  port:mailAiPreview?0:5183,
  dataDir:dir,
  simulateLogin:true,
  gmailSetupEnabled:!mailAiPreview,
});
console.log('新版整合人事预览 http://127.0.0.1:'+app.port+'/__local');

let closing=false;
for(const signal of ['SIGINT','SIGTERM']){
  process.on(signal,async()=>{
    if(closing)return;
    closing=true;
    try{
      await app.close();
      if(mailAiPreview)await rm(dir,{recursive:true,force:true});
      process.exit(0);
    }catch(error){
      console.error('预览清理失败：',error.message);
      process.exit(1);
    }
  });
}
