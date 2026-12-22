import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLocal } from '../scripts/hr-local.mjs';
const dir=await mkdtemp(join(tmpdir(),'hr-local-test-'));
let app;
try {
 let deepSeekCalls=0;
 const mailAiFetch=async (url,init)=>{
  assert.equal(url,'https://api.deepseek.com/chat/completions');
  assert.equal(new Headers(init.headers).get('authorization'),'Bearer fixture-key');
  const request=JSON.parse(init.body);
  assert.equal(request.model,'deepseek-flash');
  assert.match(request.messages[1].content,/应聘科研助理/);
  if(++deepSeekCalls===1)return Response.json({}, {status:401});
  const output={
   is_application:true,name:'虚构乙',email:'candidate@example.invalid',kind:'ra',category:'ra',
   profile:{school:'虚构学院'},recommendation:'interview',reason:'虚构检查',
   evidence:[{field:'kind',quote:'应聘科研助理'}],
  };
  if(deepSeekCalls===3)output.evidence=[{field:'kind',quote:'不存在的引文'}];
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(output)}}]});
 };
 app=await startLocal({port:0,dataDir:dir,mailAiFetch});const origin=`http://127.0.0.1:${app.port}`;
 const get=async(path,opts={})=>fetch(origin+path,opts);
 assert.equal((await get('/api/v/me')).status,401);
 assert.equal((await get('/__local/switch',{method:'POST',headers:{origin:'https://outside.invalid','content-type':'application/json'},body:'{"key":"hr"}'})).status,403);
 let res=await get('/__local/switch',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{"key":"hr"}'});assert.equal(res.status,200);
 const cookie=res.headers.get('set-cookie').split(';')[0];
 const headers={cookie,origin,'content-type':'application/json'};
 res=await get('/api/v/me',{headers});assert.equal(res.status,200);assert.equal((await res.json())[0].role,'finance');
 res=await get('/api/v/hr_people',{headers});assert((await res.json()).length>=6);
 const batch='/api/batch?q='+encodeURIComponent(JSON.stringify([['hr_people',{}],['hr_template',{unknown_column:'fictional'}],['hr_talent',{}]]));
 assert.equal((await get(batch)).status,401);
 const views=await (await get(batch,{headers})).json();
 assert(views[0].rows.length>=6);
 assert.equal(views[1].error,'服务器错误');
 assert(Array.isArray(views[2].rows));
 const jobs=await (await get('/api/hr/mail-jobs',{headers})).json();
 assert.equal(jobs.gmailSetupAvailable,false);
 const post=(path,body)=>get(path,{method:'POST',headers,body:JSON.stringify(body)});
 const imported=await post('/api/rpc/hr_import_mail',{
  key:'fixture-deepseek-route',sender:'candidate@example.invalid',subject:'虚构来信',
  body:'我叫虚构乙，就读于虚构学院，应聘科研助理。本人邮箱：candidate@example.invalid',
 });
 assert.equal(imported.status,200);
 const {result:mailId}=await imported.json();
 const extract=()=>post('/api/hr/mail-ai',{id:mailId,provider:'deepseek',apiKey:'fixture-key'});
 let extraction=await extract();
 assert.equal(extraction.status,422);
 assert.match((await extraction.json()).error,/密钥无效/);
 const mailState=async()=> (await (await get('/api/v/hr_mail?id='+mailId,{headers})).json())[0].analysis_state;
 assert.equal(await mailState(),'pending');
 extraction=await extract();
 assert.equal(extraction.status,200);
 assert.equal(await mailState(),'extracted');
 assert.equal((await extract()).status,409);
 assert.equal(deepSeekCalls,2);
 assert.equal((await post('/api/rpc/hr_generate_screening_lists',{})).status,200);
 const candidates=await (await get('/api/v/hr_talent?mail_id='+mailId,{headers})).json();
 assert.equal(candidates.length,1);
 assert.equal(candidates[0].screening_list,'passed');
 assert.equal(candidates[0].state,'screening');
 const secondImport=await post('/api/rpc/hr_import_mail',{
  key:'fixture-deepseek-review',sender:'another@example.invalid',subject:'第二封虚构来信',
  body:'我叫虚构乙，就读于虚构学院，应聘科研助理。',
 });
 assert.equal(secondImport.status,200);
 const {result:secondId}=await secondImport.json();
 const secondExtraction=await post('/api/hr/mail-ai',{id:secondId,provider:'deepseek',apiKey:'fixture-key'});
 assert.deepEqual(await secondExtraction.json(),{ok:true,outcome:'application'});
 assert.equal((await post('/api/rpc/hr_generate_screening_lists',{})).status,200);
 const reviewRows=await (await get('/api/v/hr_talent?mail_id='+secondId,{headers})).json();
 assert.equal(reviewRows.length,1);
 assert.equal(reviewRows[0].screening_list,'review');
 assert.equal(reviewRows[0].evidence[0].field,'材料原文节选');
 res=await get('/api/rpc/hr_action',{method:'POST',headers,body:JSON.stringify({kind:'template',id:null,action:'save',payload:{name:'Persistence test',kind:'ra',body:'fictional'},revision:0})});assert.equal(res.status,200);
 assert.equal((await get('/api/rpc/hr_action',{method:'POST',headers:{...headers,origin:'https://outside.invalid'},body:'{}'})).status,403);
 assert.equal((await get('/api/rpc/no_such_action',{method:'POST',headers,body:'{}'})).status,404);
 const candidate=(await(await get('/api/v/hr_application',{headers})).json())[0];
 res=await get('/api/rpc/hr_create_collection',{method:'POST',headers,body:JSON.stringify({id:candidate.id})});const token=(await res.json()).result.token;
 const form=await(await get('/public/hr/collection?token='+token)).json();assert.equal(form.directions.length,4);
 const start=new Date(Date.now()+86400000);const submission={token,direction:'medical',slots:[{start:start.toISOString(),end:new Date(+start+3600000).toISOString()}],note:'虚构HTTP测试'};
 res=await get('/public/hr/collection',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({...submission,direction:''})});assert.equal(res.status,400);
 res=await get('/public/hr/collection',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(submission)});assert.equal(res.status,200);
 const after=(await(await get('/api/v/hr_application',{headers})).json())[0];assert.equal(after.direction,'医疗');assert.equal(after.state,'direction_pending');
 await app.close();app=await startLocal({port:0,dataDir:dir});
 const rows=await (await fetch(`http://127.0.0.1:${app.port}/api/v/hr_template`,{headers:{cookie}})).json();assert(rows.some(x=>x.name==='Persistence test'));
 console.log('PASS local HTTP identity, CSRF, view/RPC catalog, DeepSeek failure and retry, screening and database persistence');
} finally {if(app) await app.close();await rm(dir,{recursive:true,force:true});}
