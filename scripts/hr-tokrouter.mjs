import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {extractMailAi as extractCore} from './hr-tokrouter-core.mjs';
export * from './hr-tokrouter-core.mjs';
export async function resumeText(file){
 return new Promise((ok,fail)=>{const p=execFile(process.env.HR_PYTHON||'python3',[fileURLToPath(new URL('./hr-resume-text.py',import.meta.url))],{timeout:20000,maxBuffer:500000},(err,out)=>{if(err)return ok({text:'',warning:'附件解析失败，请人工查看原件'});try{ok(JSON.parse(out));}catch{fail(Error('附件解析响应无效'));}});p.stdin.end(JSON.stringify(file));});
}

export function extractTokRouter(mail,attachments,{apiKey=process.env.TOKROUTER_API_KEY,model=process.env.TOKROUTER_MODEL,fetcher=fetch,parse=resumeText}={}) {
 return extractCore(mail,attachments,{provider:'tokrouter',apiKey,model,fetcher,parse});
}

export function extractConfiguredMail(mail,attachments,config) {
 return extractCore(mail,attachments,{...config,parse:resumeText});
}
