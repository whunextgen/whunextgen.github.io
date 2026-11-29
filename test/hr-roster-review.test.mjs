import {openLocal} from '../scripts/hr-local-db.mjs';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import assert from 'node:assert/strict';
const dir=await mkdtemp(join(tmpdir(),'hr-roster-review-')),local=await openLocal(dir);try{
const uid=local.accounts.find(x=>x.key==='hr').id,q=(s,p=[])=>local.run(uid,async tx=>(await tx.query(s,p)).rows);
const pid=(await q('select id from api.hr_people where user_id=$1',[uid]))[0].id;
const rows=[{source_id:'fictional-source-1',person_id:pid,name:'虚构·人事经办',kind:'ra',status:'active',school:'虚构学院'}];
const preview=async()=> (await q('select hr_roster_preview($1,$2) p',['fictional',JSON.stringify(rows)]))[0].p;
let p=await preview();assert.equal(p.blocked,false);assert.equal(p.entries[0].action,'update');
await q('select hr_roster_apply($1,$2,$3)',['fictional',JSON.stringify(rows),p.revision]);
assert.equal((await q('select user_id from api.hr_people where id=$1',[pid]))[0].user_id,uid,'bound account preserved');
await assert.rejects(q('select hr_roster_apply($1,$2,$3)',['fictional',JSON.stringify(rows),p.revision]),/变化/);
delete rows[0].person_id;p=await preview();assert.equal(p.entries[0].person_id,pid,'stable source identity resolves');
const ambiguous=[{source_id:'fictional-other',name:'虚构·人事经办',kind:'ra',status:'active'}];
assert.equal((await q('select hr_roster_preview($1,$2) p',['other',JSON.stringify(ambiguous)]))[0].p.blocked,true);
await assert.rejects(q('select hr_roster_apply($1,$2,$3)',['other',JSON.stringify(ambiguous),'bad']));
rows[0].identity='do-not-import';assert.equal((await preview()).blocked,true);
console.log('PASS roster preview, stale revision rejection, stable ID matching, account preservation, ambiguous-name and private-field rejection');
}finally{await local.close();await rm(dir,{recursive:true,force:true})}
