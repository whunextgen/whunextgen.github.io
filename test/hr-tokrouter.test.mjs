import assert from 'node:assert/strict';import {extractTokRouter,extractMailAi,validateExtraction,mailAiConfig} from '../scripts/hr-tokrouter.mjs';
const source='我叫虚构申请人，申请RA，本科在读（虚构学院，金融科技，2028预计毕业）。';
const data={is_application:true,name:'虚构申请人',email:'fictional@example.invalid',kind:'ra',category:'ra',profile:{education:[{school:'虚构学院',degree:'本科在读',current:true}],summary:'虚构材料'},recommendation:'interview',reason:'具备材料明确陈述的研究基础',evidence:[{field:'kind',quote:'申请RA'}]};
assert.equal(validateExtraction(data,source).profile.school,'虚构学院');assert.equal(validateExtraction(data,source,['扫描件']).recommendation,'uncertain');
assert.throws(()=>validateExtraction({...data,category:'invented'},source));assert.throws(()=>validateExtraction({...data,evidence:[{field:'school',quote:'不存在的证据'}]},source));
let request;const fetcher=async(url,opts)=>{assert.equal(url,'https://tokrouter.ai/api/v1/chat/completions');assert.equal(opts.headers.authorization,'Bearer fictional-key');assert.equal(opts.redirect,'manual');request=JSON.parse(opts.body);assert.equal(request.model,'fictional-model');return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}]})}};
const result=await extractTokRouter({body:source,subject:'虚构RA申请'},[],{model:'fictional-model',apiKey:'fictional-key',fetcher});assert.equal(result.provider,'tokrouter');assert(request.response_format.type==='json_object');assert(!JSON.stringify(request).includes('fictional-key'));
await assert.rejects(extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async()=>({ok:false})}));
await assert.rejects(extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async()=>({ok:true,json:async()=>({choices:[{finish_reason:'length'}]})})}));
await assert.rejects(extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async()=>({ok:false,status:429})}),/请求受限/);
await assert.rejects(extractTokRouter({body:source},[],{model:' ',apiKey:'fictional',fetcher:async()=>assert.fail('Missing model must fail before calling API')}),/模型 ID/);
await assert.rejects(extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async()=>({ok:false,status:302})}),/重定向/);
await assert.rejects(extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async()=>{throw new TypeError('fetch failed')}}),/未收到 TokRouter 响应/);
assert(request.messages[0].content.includes('最新年度 QS'));
console.log('PASS structured JSON, school fallback, evidence validation, incomplete attachments, provider errors and truncated response; no live API called');

assert.deepEqual(mailAiConfig({HR_MAIL_AI_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'fixture'}),{provider:'deepseek',apiKey:'fixture',model:'deepseek-flash'});
assert.equal(mailAiConfig({HR_MAIL_AI_PROVIDER:'deepseek',TOKROUTER_API_KEY:'fixture',TOKROUTER_MODEL:'fixture'}),null);
assert.deepEqual(mailAiConfig({TOKROUTER_API_KEY:'fixture',TOKROUTER_MODEL:'fixture'}),{provider:'tokrouter',apiKey:'fixture',model:'fixture'});

const extractFromDeepSeek = output => extractMailAi({
 body:source+' 本人邮箱：candidate@example.invalid\n转发人：forwarder@example.invalid',
 subject:'Fw: 虚构申请',
 sender:'forwarder@example.invalid',
},[],{
 provider:'deepseek',apiKey:'fixture-key',
 fetcher:async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(output)}}]}),
});
const confirmed = await extractFromDeepSeek({...data,email:'CANDIDATE@example.invalid'});
assert.equal(confirmed.email,'CANDIDATE@example.invalid');
assert.equal(confirmed.profile.school,'虚构学院');
assert.equal(confirmed.recommendation,'interview');

const partial = await extractFromDeepSeek({
 ...data, email:'forwarder@example.invalid', evidence:[...data.evidence,{field:'school',quote:'虚构但不存在的引文'}],
});
assert.equal(partial.email,null);
assert.equal(partial.recommendation,'uncertain');
assert.deepEqual(partial.evidence,data.evidence);

const requiresReview = await extractFromDeepSeek({
 ...data, name:'无出处姓名',email:'idate@example.invalid',profile:{school:'无出处院校'},
 evidence:[null,{field:'kind',quote:'凭空生成的引文'}],
});
assert.equal(requiresReview.name,null);
assert.equal(requiresReview.email,null);
assert.equal(requiresReview.profile.school,'');
assert.equal(requiresReview.recommendation,'uncertain');
assert.equal(requiresReview.evidence[0].field,'材料原文节选');
assert.ok(requiresReview.evidence[0].quote.startsWith(source));
