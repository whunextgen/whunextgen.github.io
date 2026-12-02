import {homedir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {readFile,stat} from 'node:fs/promises';
import {parseEnv} from 'node:util';
import {gmailAccessToken} from './hr-gmail-oauth.mjs';
import {receiveGmailPage} from './hr-gmail-api.mjs';
import {syncRemoteGmail} from './hr-mail-background.mjs';

const args=process.argv.slice(2);
const check=args.includes('--check');
const configPath=args.find(arg=>arg!=='--check')||join(homedir(),'.config','clain','hr-sync.env');
try {
 const file=await stat(configPath);
 if(!file.isFile()||(file.mode&0o077))throw Error('配置文件须为普通文件，且权限为 0600');
 const {HR_MAIL_SYNC_TOKEN,HR_GMAIL_TOKEN_FILE,HR_MAILBOX_KEY}=parseEnv(await readFile(configPath,'utf8'));
 if(!/^clain_[\w-]{43}$/.test(HR_MAIL_SYNC_TOKEN||''))throw Error('请填写有效格式的中台邮件同步令牌');
 if(!HR_GMAIL_TOKEN_FILE||!isAbsolute(HR_GMAIL_TOKEN_FILE))throw Error('请填写本机 Gmail 授权文件的绝对路径');
 const config={url:'https://clain-finance.pages.dev/mcp',headers:{authorization:'Bearer '+HR_MAIL_SYNC_TOKEN}};
 const mailbox=HR_MAILBOX_KEY||'gmail-api-inbox';
 if (check) {
  await gmailAccessToken(HR_GMAIL_TOKEN_FILE);
  console.log('本机 Gmail 授权有效');
  await syncRemoteGmail(config,{check:true,mailbox});
  console.log('线上中台接受 Gmail 同步令牌');
 } else {
  let processed=0;
  let result;
  do {
   result=await syncRemoteGmail(config,{
    mailbox,
    receive:cursor=>receiveGmailPage(cursor,{tokenPath:HR_GMAIL_TOKEN_FILE})
   });
   processed+=result.processed;
  } while(result.has_more);
  console.log('Gmail 同步完成，新增 '+processed+' 封邮件');
 }
} catch(error) {
 const safeErrors=['配置文件须为普通文件，且权限为 0600','请填写有效格式的中台邮件同步令牌','请填写本机 Gmail 授权文件的绝对路径','Gmail授权失效，请重新授权','Gmail历史进度过期，请管理员核对后重新建立范围','MCP request failed: 401','线上中台尚未开放 Gmail 同步接口，或令牌缺少邮件同步权限'];
 console.error(safeErrors.includes(error?.message)?error.message:'同步失败。请核对本机授权文件、网络及中台同步接口，再重试。');
 process.exitCode=1;
}
