import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mailRecoveryActive,readMailAiSettings,writeMailAiSettings} from '../web/src/pages/hr/mail-ai-settings.ts';

const values=new Map();
const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
const first={active:'deepseek',providers:{deepseek:{apiKey:'fixture',model:'deepseek-flash'}}};
assert.deepEqual(readMailAiSettings(storage,'fixture-a'),{active:'deepseek',providers:{}});
writeMailAiSettings(storage,'fixture-a',first);
assert.deepEqual(readMailAiSettings(storage,'fixture-a'),first);
assert.deepEqual(readMailAiSettings(storage,'fixture-b'),{active:'deepseek',providers:{}});
const switched={active:'tokrouter',providers:{...first.providers,tokrouter:{apiKey:'fixture-router',model:'router-model'}}};
writeMailAiSettings(storage,'fixture-a',switched);
assert.deepEqual(readMailAiSettings(storage,'fixture-a'),switched);
const replaced={active:'deepseek',providers:{...switched.providers,deepseek:{apiKey:'fixture-updated',model:'deepseek-flash'}}};
writeMailAiSettings(storage,'fixture-a',replaced);
assert.deepEqual(readMailAiSettings(storage,'fixture-a'),replaced);
writeMailAiSettings(storage,'fixture-a',{active:'deepseek',providers:{tokrouter:replaced.providers.tokrouter}});
assert.deepEqual(readMailAiSettings(storage,'fixture-a').providers,{tokrouter:replaced.providers.tokrouter});
assert.deepEqual(readMailAiSettings({getItem:()=>'{invalid'},'fixture-a'),{active:'deepseek',providers:{}});
console.log('PASS local settings persist across reads and keep providers and accounts independent');
for (const invalid of ['', [], {apiKey:' ',model:'valid'}, {apiKey:'x'.repeat(513),model:'valid'},
  {apiKey:'fixture',model:'x'.repeat(161)}, {apiKey:'fixture',model:'invalid model'}]) {
  const raw = {active:'tokrouter',providers:{tokrouter:invalid,deepseek:first.providers.deepseek}};
  assert.deepEqual(readMailAiSettings({getItem:()=>JSON.stringify(raw)},'fixture-a'),first);
}
assert.deepEqual(readMailAiSettings({getItem:()=>'{"active":"tokrouter","providers":{}}'},'missing'),
  {active:'deepseek',providers:{}});

// 邮件详情的直接抽取入口与顶部批量入口一致：已交给 Codex 补抽的邮件不再显示。
assert.equal(mailRecoveryActive('queued'),true);
assert.equal(mailRecoveryActive('running'),true);
assert.equal(mailRecoveryActive('review'),false);
assert.equal(mailRecoveryActive(undefined),false);
const talentSource=readFileSync(new URL('../web/src/pages/hr/Talent.tsx',import.meta.url),'utf8');
assert.match(talentSource,/\{portalExtractAvailable&&m\.analysis_state==='pending'&&!hasCorruptBody\(m\)&&!recoveryActive\(m\.id\)&&<>/);
console.log('PASS detail extraction is hidden while Codex recovery is queued or running');
