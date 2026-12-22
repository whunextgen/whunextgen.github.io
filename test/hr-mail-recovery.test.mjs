import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openLocal} from '../scripts/hr-local-db.mjs';
import {createMailJobs} from '../scripts/hr-mail-daily.mjs';
import {extractMailAi} from '../scripts/hr-tokrouter-core.mjs';
import {hrMailAi} from '../worker/src/hr-tokrouter.ts';
import worker,{mcp} from '../worker/src/index.ts';
import {hrMailRecoveryTool} from '../worker/src/hr-mail-recovery.ts';

const dir = await mkdtemp(join(tmpdir(),'hr-mail-recovery-test-'));
const local = await openLocal(dir);
try {
  const hr=local.accounts.find(account=>account.key==='hr').id;
  const newcomer=local.accounts.find(account=>account.key==='member').id;
  const run=(uid,sql,params=[])=>local.run(uid,async tx=>(await tx.query(sql,params)).rows);
  const query=(sql,params)=>run(hr,sql,params);
  const makeToken=async (sql,args=[])=>{
    const secret='clain_'+randomBytes(32).toString('base64url');
    const [row]=await query(sql,['虚构补抽测试',createHash('sha256').update(secret).digest('hex'),secret.slice(-4),...args]);
    return {secret,id:row.id};
  };
  await assert.rejects(run(newcomer,"select create_hr_recovery_token('测试','fixture','fake',30)"));
  const dedicated='select create_hr_recovery_token($1,$2,$3,30) id';
  const agent=await makeToken(dedicated);
  const secondAgent=await makeToken(dedicated);
  const full=await makeToken('select create_api_token($1,$2,$3,true,30) id');
  let index=0;
  async function rpc(token,method,params) {
    const response=await mcp(new Request('https://fixture.example.invalid/mcp',{method:'POST',
      headers:{authorization:'Bearer '+token.secret},
      body:JSON.stringify({jsonrpc:'2.0',id:++index,method,params})}),run);
    assert.equal(response.status,200);
    const result=(await response.json()).result;
    if(method==='tools/list')return result.tools.map(tool=>tool.name);
    return result.isError?{error:result.content[0].text}:JSON.parse(result.content[0].text);
  }
  const call=(token,name,args={})=>rpc(token,'tools/call',{name,arguments:args});
  const claim=()=>call(agent,'hr_claim_failed_mail');
  const source='我叫示例甲，申请科研助理。';
  const importMail=async (key,body=source)=>(await query('select hr_import_mail($1,$2,$3,$4) id',
    [key,'fictional@example.invalid','虚构科研助理申请',body]))[0].id;
  const origin='https://fixture.example.invalid';
  for (const action of ['hr_register_candidate_from_mail','hr_queue_mail_job','hr_finish_mail_recovery']) {
    const response=await worker.fetch(new Request(origin+'/api/rpc/'+action,{
      method:'POST',headers:{origin,authorization:'Bearer '+agent.secret,'content-type':'application/json'},
      body:'{}',
    }),{SITE_ORIGIN:origin,APP_ORIGIN:origin,SESSION_SECRET:'fixture-session-secret'});
    assert.equal(response.status,403);
    assert.match((await response.json()).error,/访问令牌请经 \/mcp 调用/);
  }
  const id=await importMail('fixture-recovery-1');
  assert.deepEqual(await rpc(agent,'tools/list'),['hr_claim_failed_mail','hr_submit_mail_recovery','hr_return_mail_recovery']);
  assert.match((await call(full,'hr_claim_failed_mail')).error,/专用可写令牌/);
  assert.match((await call(agent,'read_view',{view:'hr_mail'})).error,/专用可写令牌/);
  assert.match((await call(agent,'call_action',{action:'hr_take_invitation'})).error,/专用可写令牌/);
  assert.equal(await claim(),null);
  assert.equal((await query('select * from api.hr_mail_recovery_status')).length,0);

  const attachment=(await query('select hr_store_attachment($1) id',[{
    mail_id:id,mime:'text/plain',filename:'fixture.txt',base64:Buffer.from('虚构学院').toString('base64'),
  }]))[0].id;
  const request=new Request('https://fixture.example.invalid/api/hr/mail-ai',{method:'POST',body:JSON.stringify({
    id,provider:'deepseek',apiKey:'fictional-key',attachments:[{id:attachment,text:'虚构学院'}],
  })});
  const denied=await hrMailAi(request.clone(),hr,run,async()=>new Response('{}',{status:401}));
  assert.equal(denied.status,422);
  assert.equal(await claim(),null);
  assert.deepEqual(await query('select * from api.hr_mail_recovery_status'),[{mail_id:id,status:'review'}]);
  const failed=await hrMailAi(request,hr,run,async()=>new Response('{}',{status:503}));
  assert.equal(failed.status,422);
  assert.match((await failed.json()).error,/待补抽/);
  assert.deepEqual(await query('select * from api.hr_mail_recovery_status'),[{mail_id:id,status:'queued'}]);
  assert.deepEqual(await call(full,'read_view',{view:'hr_mail_recovery_status',filters:{mail_id:id}}),
    {count:1,rows:[{mail_id:id,status:'queued'}]});
  assert.deepEqual(await run(newcomer,'select * from api.hr_mail_recovery_status'),[]);
  const task=await claim();
  assert.equal((await query('select status from api.hr_mail_recovery_status where mail_id=$1',[id]))[0].status,'running');
  assert.deepEqual(await claim(),task);
  assert.equal(task.attachments[0].text,'虚构学院');
  assert.equal(task.attachments_omitted,false);
  assert.equal(await call(secondAgent,'hr_claim_failed_mail'),null);

  const extracted={
    is_application:true,name:'示例甲',kind:'ra',category:'ra',profile:{school:'虚构学院'},
    recommendation:'interview',reason:'虚构联调',evidence:[{field:'school',quote:'虚构学院'}],
  };
  await assert.rejects(query('select hr_finish_mail_recovery($1,$2,$3)',
    [agent.id,task.lease,{...extracted,evidence:[{field:'school',quote:'无中生有'}]}]),/证据必须对应原文/);
  for (const [overrides, error] of [
    [{name:'虚构未出现姓名'}, /姓名或院校必须对应原文/],
    [{profile:{school:'虚构未出现院校'}}, /姓名或院校必须对应原文/],
    [{email:'other@example.invalid'}, /申请者邮箱必须对应原文/],
    [{reason:'   '}, /补抽结果结构无效/],
  ]) {
    await assert.rejects(query('select hr_finish_mail_recovery($1,$2,$3)',
      [agent.id,task.lease,{...extracted,...overrides}]),error);
  }
  assert.deepEqual(await query('select name from api.hr_talent where mail_id=$1',[id]),[]);
  const submit=(token, result)=>call(token,'hr_submit_mail_recovery',{lease:task.lease,result});
  assert.match((await call(agent,'hr_submit_mail_recovery',{lease:'invalid',result:extracted})).error,/有效的邮件补抽租约/);
  assert.match((await submit(agent,[])).error,/补抽结果格式有误/);
  assert.match((await submit(agent,{...extracted,reason:'a'.repeat(18001)})).error,/补抽结果格式有误/);
  assert.match((await submit(secondAgent,extracted)).error,/任务已过期/);
  assert.match((await submit(agent,{...extracted,email:'another@example.invalid'})).error,/邮箱没有对应原文/);
  assert.match((await submit(agent,{...extracted,evidence:[{field:'kind',quote:'无中生有'}]})).error,/模型证据/);
  assert.match((await submit(agent,{is_application:false})).error,/只能补录/);
  assert.deepEqual(await submit(agent,extracted),{status:'submitted'});
  assert.match((await submit(agent,extracted)).error,/任务已过期/);
  assert.deepEqual((await query('select name,source,recommendation from api.hr_talent where mail_id=$1',[id]))[0],
    {name:'示例甲',source:'agent',recommendation:'uncertain'});
  assert.equal((await query('select extraction_error from api.hr_mail where id=$1',[id]))[0].extraction_error,null);

  const id2=await importMail('fixture-recovery-2');
  await query("select hr_queue_mail_recovery($1,$2,'虚构失败','[]')",[id2,source]);
  const returned=await claim();
  assert.deepEqual(await call(agent,'hr_return_mail_recovery',{lease:returned.lease}),{status:'returned'});
  assert.match((await query('select extraction_error from api.hr_mail_pending where id=$1',[id2]))[0].extraction_error,/人事重试/);
  assert.equal((await query('select status from api.hr_mail_recovery_status where mail_id=$1',[id2]))[0].status,'review');
  assert.equal(await claim(),null);
  const id3=await importMail('fixture-recovery-stale');
  await query("select hr_queue_mail_recovery($1,$2,'虚构失败','[]')",[id3,source]);
  const stale=await claim();
  await query("select hr_commit_portal_mail_extraction($1,$2,$3)",[id3,source,{
    ...extracted,profile:{},evidence:[{field:'kind',quote:'申请科研助理'}],model:'fixture-primary',
  }]);
  assert.match((await call(agent,'hr_submit_mail_recovery',{lease:stale.lease,result:extracted})).error,/任务已过期/);
  assert.equal(await claim(),null);
  const id4=await importMail('fixture-recovery-expiry');
  await query("select hr_queue_mail_recovery($1,$2,'虚构失败','[]')",[id4,source]);
  const initial=await claim();
  const expire=()=>local.service(null,tx=>tx.query("update hr_mail_recovery set lease_until=now()-interval '1 minute' where mail_id=$1",[id4]));
  await expire();
  const retry=await call(secondAgent,'hr_claim_failed_mail');
  assert.notEqual(retry.lease,initial.lease);
  assert.match((await call(agent,'hr_return_mail_recovery',{lease:initial.lease})).error,/任务已过期/);
  await expire();
  assert.equal(await claim(),null);
  const boundaryMail=await importMail('fixture-recovery-retention');
  await query("select hr_queue_mail_recovery($1,$2,'虚构失败','[]')",[boundaryMail,source]);
  const boundaryTask=await claim();
  await local.service(null,tx=>tx.query("update hr_mail_recovery set queued_at=now()-interval '3 days 1 minute' where mail_id=$1",[boundaryMail]));
  assert.equal((await query('select status from api.hr_mail_recovery_status where mail_id=$1',[boundaryMail]))[0].status,'running');
  const nextMail=await importMail('fixture-recovery-next');
  await query("select hr_queue_mail_recovery($1,$2,'虚构失败','[]')",[nextMail,source]);
  const nextTask=await call(secondAgent,'hr_claim_failed_mail');
  assert.deepEqual(await claim(),boundaryTask);
  // 退回前先确认租约属于本令牌：用别的令牌退回同一租约，不会改动邮件状态。
  assert.match((await call(secondAgent,'hr_return_mail_recovery',{lease:boundaryTask.lease})).error,/任务已过期/);
  assert.equal((await query('select status from api.hr_mail_recovery_status where mail_id=$1',[boundaryMail]))[0].status,'running');
  assert.deepEqual(await call(agent,'hr_return_mail_recovery',{lease:boundaryTask.lease}),{status:'returned'});
  assert.equal((await query('select hr_finish_mail_recovery($1,$2,null) status',[secondAgent.id,nextTask.lease]))[0].status,'returned');
  // 数据库没有确认写入时，Worker 不返回成功。
  const silent=async (_uid,sql)=>sql.includes('hr_read_mail_recovery')
    ?[{item:{body:source,subject:'虚构科研助理申请',sender:'fictional@example.invalid',attachments:[]}}]:[{status:null}];
  await assert.rejects(hrMailRecoveryTool(silent,hr,agent.id,'hr_return_mail_recovery',{lease:nextTask.lease}),/未能写入/);
  await assert.rejects(hrMailRecoveryTool(silent,hr,agent.id,'hr_submit_mail_recovery',{lease:nextTask.lease,
    result:{...extracted,profile:{},evidence:[{field:'kind',quote:'申请科研助理'}]}}),/未能写入/);
  const expiredLease=async (_uid,sql)=>sql.includes('hr_read_mail_recovery')?[{item:null}]:assert.fail('不应写入');
  await assert.rejects(hrMailRecoveryTool(expiredLease,hr,agent.id,'hr_return_mail_recovery',{lease:nextTask.lease}),/任务已过期/);
  const manualMail=await importMail('fixture-manual-fallback');
  await query("select hr_queue_mail_recovery($1,$2,'虚构失败','[]')",[manualMail,source]);
  await assert.rejects(run(newcomer,'select hr_register_candidate_from_mail($1,$2)',[manualMail,{}]));
  const manual=(await query('select hr_register_candidate_from_mail($1,$2) id',[manualMail,{name:'示例甲',category:'ra',kind:'ra'}]))[0].id;
  assert.equal((await query('select hr_register_candidate_from_mail($1,$2) id',[manualMail,{}]))[0].id,manual);
  assert.equal((await query('select source,mail_id from api.hr_talent where id=$1',[manual]))[0].source,'manual');
  assert.deepEqual(await query('select mail_id from api.hr_mail_recovery_status where mail_id=$1',[manualMail]),[]);
  const backgroundMail=await importMail('fixture-background');
  const backgroundAttachment=(await query('select hr_store_attachment($1) id',[{
    mail_id:backgroundMail,mime:'text/plain',filename:'background.txt',base64:Buffer.from('后台虚构附件').toString('base64'),
  }]))[0].id;
  const env={HR_MAIL_AI_ENABLED:'manual',HR_MAIL_AI_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'fictional-key'};
  let status=401;
  const jobs=createMailJobs(local,{env,extract:(mail,files,onMaterials)=>extractMailAi(mail,files,{
    provider:'deepseek',apiKey:'fictional-key',fetcher:async()=>new Response('{}',{status}),onMaterials,
    parse:async file=>({text:Buffer.from(file.base64,'base64').toString('utf8')}),
  })});
  await assert.rejects(jobs.extractOne(backgroundMail),/密钥无效/);
  assert.equal(await claim(),null);
  assert.match((await query('select extraction_error from api.hr_mail_pending where id=$1',[backgroundMail]))[0].extraction_error,/密钥无效/);
  status=503;
  await assert.rejects(jobs.extractOne(backgroundMail),/服务暂不可用/);
  const backgroundTask=await claim();
  assert.equal(backgroundTask.attachments[0].id,backgroundAttachment);
  assert.equal(backgroundTask.attachments[0].text,'后台虚构附件');
  assert.equal(backgroundTask.attachments_omitted,false);
  console.log('PASS failure queue, MCP token isolation, leases, original evidence, idempotent candidate intake and manual return');
} finally {
  await local.close();
  await rm(dir,{recursive:true,force:true});
}
