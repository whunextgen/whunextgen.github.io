import assert from 'node:assert/strict';import {extractConfiguredMail,extractTokRouter,isMailAiConfigurationError,validateExtraction,mailAiConfig} from '../scripts/hr-tokrouter.mjs';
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
await assert.rejects(extractConfiguredMail({body:source},[],{}),isMailAiConfigurationError);
await assert.rejects(extractConfiguredMail({body:source},[],{provider:'deepseek'}),isMailAiConfigurationError);
await assert.rejects(extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async()=>({ok:false,status:302})}),/重定向/);
await assert.rejects(extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async()=>{throw new TypeError('fetch failed')}}),/未收到 TokRouter 响应/);
assert(request.messages[0].content.includes('最新年度 QS'));

assert.deepEqual(mailAiConfig({HR_MAIL_AI_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'fixture'}),{provider:'deepseek',apiKey:'fixture',model:'deepseek-flash'});
assert.equal(mailAiConfig({HR_MAIL_AI_PROVIDER:'deepseek',TOKROUTER_API_KEY:'fixture',TOKROUTER_MODEL:'fixture'}),null);
assert.deepEqual(mailAiConfig({TOKROUTER_API_KEY:'fixture',TOKROUTER_MODEL:'fixture'}),{provider:'tokrouter',apiKey:'fixture',model:'fixture'});

const lineWrapped = '我叫虚构申请人，申请\r\nRA，就读于虚构学院。';
const mixed = {...data,evidence:[{field:'kind',quote:'申请RA'},{field:'other',quote:'模型改写的句子'}]};
const grounded = validateExtraction(mixed,['虚构主题',lineWrapped]);
assert.deepEqual(grounded.evidence,[{field:'kind',quote:'申请\r\nRA'}]);
assert.equal(grounded.recommendation,'uncertain');
const unicodeSource = '📎 我叫𠮷\u200b同学，就读于虚构学院。申请\r\nRA，签名𠮷。';
const unicodeData = {...data,name:'𠮷同学',evidence:[
 {field:'kind',quote:'申请RA'},
 {field:'name',quote:'𠮷同学'},
 {field:'signature',quote:'签 名𠮷'},
]};
assert.deepEqual(validateExtraction(unicodeData,unicodeSource).evidence,[
 {field:'kind',quote:'申请\r\nRA'},
 {field:'name',quote:'𠮷\u200b同学'},
 {field:'signature',quote:'签名𠮷'},
]);
assert.throws(()=>validateExtraction({...data,evidence:[{field:'kind',quote:'申请RA'}]},['申请','RA']),/无法在邮件正文/);
let retries = 0;
const attempts = [];
const originalTimeout = AbortSignal.timeout;
AbortSignal.timeout = ms => {
 assert.equal(ms,45000);
 const timer = new AbortController();
 attempts.push(timer);
 return timer.signal;
};
try {
const retried = await extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async(_url,{signal})=>{
 assert.equal(signal.aborted,false);
 if(retries===0) attempts[0].abort(); // first request consumed its entire budget just after producing output
 const evidence = ++retries===1 ? [{field:'kind',quote:'模型改写的句子'}] : data.evidence;
 return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...data,evidence})}}]})};
}});
assert.equal(retries,2);
assert.deepEqual(retried.evidence,data.evidence);
assert.equal(attempts.length,2);
} finally {AbortSignal.timeout=originalTimeout;}

let badAttempts = 0;
await assert.rejects(extractTokRouter({body:source},[],{model:'fictional-model',apiKey:'fictional',fetcher:async()=>{
 badAttempts++;
 return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...data,evidence:[{field:'kind',quote:'模型改写的句子'}]})}}]})};
}}),/保留邮件/);
assert.equal(badAttempts,2);
console.log('PASS extraction structure, evidence grounding and retry limit, configured providers and HTTP errors');
