import assert from 'node:assert/strict';
import {hrMailAi} from '../src/hr-tokrouter.ts';
import type {Run} from '../src/index.ts';

const calls: string[] = [];
const run: Run = async (_uid, sql) => {
  calls.push(sql);
  assert.match(sql, /has_perm/);
  return [{ok:true}];
};
const output = {
  is_application:true,name:'示例申请人',kind:'ra',category:'ra',
  profile:{school:'虚构学院'},recommendation:'uncertain',reason:'虚构测试',
  evidence:[{field:'kind',quote:'申请科研助理'}]
};
let requests = 0;
for (const [provider, url, model] of [
  ['deepseek','https://api.deepseek.com/chat/completions','deepseek-flash'],
  ['tokrouter','https://tokrouter.ai/api/v1/chat/completions','fixture-model'],
  ['deepseek','https://api.deepseek.com/chat/completions','deepseek-flash'],
]) {
  const fetcher: typeof fetch = async (input, init) => {
    requests++;
    assert.equal(input,url);
    assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer fixture-'+provider);
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.model,model);
    assert.equal(payload.thinking?.type,provider === 'deepseek' ? 'disabled' : undefined);
    assert.match(payload.messages[1].content,/虚构科研助理申请/);
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(output)}}]});
  };
  const req = new Request('https://portal.example.invalid/api/hr/mail-ai',{method:'POST',body:JSON.stringify({
    provider,mode:'test',apiKey:'fixture-'+provider,model:provider==='deepseek'?'':model,
  })});
  const response = await hrMailAi(req,'fixture',run,fetcher);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true,provider,model});
}
assert.equal(requests,3);
assert.equal(calls.length,3);
const bad = new Request('https://portal.example.invalid/api/hr/mail-ai',{method:'POST',
  body:JSON.stringify({provider:'https://unexpected.example.invalid',mode:'test',apiKey:'fixture',model:'fixture'})});
assert.equal((await hrMailAi(bad,'fixture',run,async()=>assert.fail('unexpected request'))).status,400);
console.log('PASS mail AI provider switching, isolated test fixtures and endpoint allowlist');
