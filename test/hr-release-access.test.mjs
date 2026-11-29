import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();try{
for(const f of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
const q=async(s,p=[])=>(await db.query(s,p)).rows;
const finance=(await q("insert into app_user(name,role) values('虚构财务','finance') returning id"))[0].id;
await q("select set_config('app.uid',$1,false)",[finance]);
assert.equal((await q('select manage from api.hr_navigation'))[0].manage,false);
await assert.rejects(q("select hr_import_mail('private-test','x@example.invalid','虚构','虚构')"));
assert.equal((await q('select * from api.hr_talent')).length,0);
assert.equal((await q("select has_perm('people.manage') ok"))[0].ok,true,'original finance permission retained');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,current_date from rbac_role where code='hr'",[finance]);
assert.equal((await q('select manage from api.hr_navigation'))[0].manage,true);
await q("select hr_import_mail('private-test','x@example.invalid','虚构','虚构')");
console.log('PASS explicit HR grant required; finance permission and original roles preserved');
}finally{await db.close()}
