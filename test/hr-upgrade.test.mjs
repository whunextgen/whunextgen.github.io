import {PGlite} from '@electric-sql/pglite';import {readFileSync,readdirSync} from 'node:fs';import assert from 'node:assert/strict';
const db=new PGlite();try{
const files=readdirSync('supabase/migrations').sort();for(const f of files.filter(x=>x<'0200'))await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
const q=async(s,p=[])=>(await db.query(s,p)).rows;
const uid=(await q("insert into app_user(name,role) values('虚构现有人员','finance') returning id"))[0].id;
const pid=(await q("insert into person(name,user_id,kind,status,school) values('虚构原档案',$1,'ra','active','虚构原学校') returning id",[uid]))[0].id;
await q("select set_config('app.uid',$1,false)",[uid]);
const tid=(await q("insert into task(title,assignee,created_by) values('虚构原任务',$1,$1) returning id",[uid]))[0].id;
await q("select set_config('app.uid','',false)");   // 线上跑迁移没有登录人（0705 末尾跑一次的定时函数只给定时程序）
const before=(await q('select to_jsonb(p) row from person p where id=$1',[pid]))[0].row;
for(const f of files.filter(x=>x>='0200'))await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
{const after=(await q('select to_jsonb(p) row from person p where id=$1',[pid]))[0].row;assert.deepEqual(Object.fromEntries(Object.keys(before).map(k=>[k,after[k]])),before);for(const k of Object.keys(after))if(!(k in before))assert.ok(after[k]===null||(Array.isArray(after[k])&&after[k].length===0),'新增列默认为空：'+k);}
assert.equal((await q('select status from task where id=$1',[tid]))[0].status,'open');
await q("select set_config('app.uid',$1,false)",[uid]);
assert.equal((await q('select manage from api.hr_navigation'))[0].manage,false);
console.log('PASS populated original schema upgraded; bound personnel and existing task preserved; HR grant remains explicit');
}finally{await db.close()}
