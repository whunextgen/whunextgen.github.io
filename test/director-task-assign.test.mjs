// 给一个人单独下达主线任务、新建单独下达的任务（0672，#407）：权限、下达、私信时间、确认完成、逾期处理、撤销。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0, now = new Date();
const day = (d) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
const ctx = (uid) => q("select set_config('app.uid',$1,false), set_config('app.today',$2,false), set_config('app.now',$3,false), set_config('app.role_cache','',false)", [uid || '', day(now), now.toISOString()]);
const call = async (uid, sql, p = []) => { await ctx(uid); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); await ctx(null); } };
const raises = async (re, uid, sql, p = []) => { await assert.rejects(call(uid, sql, p), re); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ok = (c, m) => { assert.ok(c, m); n++; };
const user = async (name, role = 'member', feishu = true) => {
  const u = (await one("insert into app_user(name,role,kind,feishu_open_id) values($1,$2,'phd',$3) returning id", [name, role, feishu ? 'demo-' + name : null])).id;
  const p = (await one("insert into person(name,user_id,status,rank,kind) values($1,$2,'active','researcher','phd') returning id", [name, u])).id;
  return { u, p };
};
const D = await user('虚构中心负责人', 'director'), A = await user('虚构甲'), B = await user('虚构乙'), C = await user('虚构丙', 'member', false);
const T = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('DEMO-T','虚构课题',$1,'big',true,false,'project') returning id", [D.u])).id;
const U = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values('DEMO-T-01','虚构单元',$1,'paper',$2,true,false,'project',now()) returning id", [A.u, T])).id;
const due = new Date(Date.now() + 5 * 86400e3).toISOString();
const assign = async (uid, o) => (await call(uid, 'select director_task_assign($1,$2,$3,$4,$5,$6) v', [o.task ?? 'unit_rename', o.person ?? null, o.user ?? null, o.project ?? null, o.due ?? due, o.note ?? null]))[0].v;
const item = (id) => one('select * from director_task_item where id=$1', [id]);
const tick = async () => { await ctx(null); await q('select director_task_tick()'); };

// 一、新建
await raises(/由中心负责人布置/, A.u, "select director_task_create('unit_rename','虚构改名')");
const TK = (await call(D.u, "select director_task_create('unit_rename','虚构：研究单元按命名规矩改名','虚构说明') v"))[0].v;
await raises(/已经有了/, D.u, "select director_task_create('unit_rename','虚构')");
await raises(/留给职责/, D.u, "select director_task_create('duty_x','虚构')");
await raises(/任务代码用/, D.u, "select director_task_create('改名','虚构')");
await raises(/一次性的几种/, D.u, "select director_task_create('x_a','虚构',null,false,'meet','thesis_biweekly')");
eq((await call(D.u, 'select manual,recur,can_assign,cond_label from api.director_task where id=$1', [TK]))[0], { manual: true, recur: 'assign', can_assign: true, cond_label: '由中心负责人确认完成' });
eq((await call(A.u, 'select can_assign from api.director_task where id=$1', [TK]))[0].can_assign, false);
// 用原来的布置窗口改标题：对象可以不选，仍由人确认
await call(D.u, "select director_task_save($1,'虚构：改名',null,'','manual',null,null,null,'meet',true)", [TK]);
eq((await one('select manual, title from director_task where id=$1', [TK])), { manual: true, title: '虚构：改名' });

// 二、下达
await q("update path_param set value='false' where key='director_task_on'");
await assert.rejects(assign(D.u, { person: A.p }), /总开关）没有打开/); n++;
await q("update path_param set value='true' where key='director_task_on'");
await assert.rejects(assign(A.u, { person: B.p }), /由中心负责人下达/); n++;
await assert.rejects(assign(D.u, {}), /给一个/); await assert.rejects(assign(D.u, { person: A.p, user: A.u }), /给一个/);
await assert.rejects(assign(D.u, { person: A.p, task: 'nope' }), /没有代码为/); await assert.rejects(assign(D.u, { person: A.p, task: 'thesis_biweekly' }), /不单独下达/);
await assert.rejects(assign(D.u, { person: A.p, task: 'duty_vote' }), /不单独下达|没有启用/); await assert.rejects(assign(D.u, { person: B.p, project: U }), /不在「虚构单元」里/);
await assert.rejects(assign(D.u, { person: A.p, due: '2020-01-01 10:00' }), /现在之后/); n += 7;
const i1 = await assign(D.u, { person: A.p, project: U, note: '虚构：名字太短' });
const mine = (await call(A.u, 'select title,status,project_name,note,assigned,manual from api.director_task_item'));
eq(mine, [{ title: '虚构：改名', status: 'open', project_name: '虚构单元', note: '虚构：名字太短', assigned: true, manual: true }], '本人的任务列表看得到');
eq((await call(B.u, 'select * from api.director_task_item')).length, 0, '别人看不到');
ok((await call(A.u, 'select title from api.my_todo')).some((x) => /虚构：改名/.test(x.title)), '进本人待办');
const dm = await one("select * from feishu_outbox where user_id=$1 and payload->>'dtask_item'=$2", [A.u, i1]);
ok(/下达了「虚构：改名」（虚构单元）.*说明：虚构：名字太短/.test(dm.payload.text), dm.payload.text);
eq(new Date(new Date(dm.next_at).getTime() + 8 * 3600e3).toISOString().slice(11, 16), '09:00', '私信早 9 点发');
await assert.rejects(assign(D.u, { person: A.p, project: U }), /已有一条没办完/); n++;
// 截止比下一个早 9 点还早的，私信即刻发
const i2 = await assign(D.u, { user: B.u, due: new Date(Date.now() + 60e3).toISOString() });
const dm2 = await one("select next_at from feishu_outbox where payload->>'dtask_item'=$1", [i2]);
ok(new Date(dm2.next_at) - Date.now() < 60e3);
// 没有飞书身份的：任务照下，私信记成没送达
const i3 = await assign(D.u, { person: C.p }); ok(i3);
eq(Number((await one('select count(*) c from notice_undelivered where user_id=$1', [C.u])).c), 1);

// 三、每轮判定：没确认的留着；确认了记完成；到期没确认不记逾期，标了未完成才记
await tick(); eq((await item(i1)).status, 'open');
await call(D.u, 'select dtask_confirm($1,true)', [i1]); await tick(); eq((await item(i1)).status, 'done');
now = new Date(Date.now() + 3600e3);
await tick(); eq((await item(i2)).status, 'open', '到期没确认，不算本人逾期');
await q("update path_param set value='true' where key='dtask_down_on'");
await call(D.u, 'select dtask_confirm($1,false)', [i2]); await tick(); eq((await item(i2)).status, 'missed');
const events = async (id) => { for (const e of await q("select * from object_event where obj_id=$1 and to_state='missed'", [id])) await q('select dtask_late_on_overdue(e) from object_event e where e.id=$1', [e.id]); };
await events(i2); eq(Number((await one('select count(*) c from dtask_late where item_id=$1', [i2])).c), 1, '逾期处理为面谈的，计入本学期次数');
// 逾期处理选「不处理」的不计次数
await call(D.u, "select director_task_create('demo_none','虚构不处理',null,true,'none')");
now = new Date();
const i4 = await assign(D.u, { task: 'demo_none', user: B.u, due: new Date(Date.now() + 60e3).toISOString() });
now = new Date(Date.now() + 3600e3);
await call(D.u, 'select dtask_confirm($1,false)', [i4]); await tick(); eq((await item(i4)).status, 'missed'); await events(i4);
eq(Number((await one('select count(*) c from dtask_late where item_id=$1', [i4])).c), 0);

// 四、撤销：还没发的私信一并取消
now = new Date();
const i5 = await assign(D.u, { person: A.p, project: U });
await raises(/由中心负责人撤销/, A.u, 'select director_task_unassign($1)', [i5]);
await call(D.u, 'select director_task_unassign($1)', [i5]);
eq((await item(i5)).status, 'cancelled'); eq((await one("select status from feishu_outbox where payload->>'dtask_item'=$1", [i5])).status, 'cancelled');
// 研究单元停用后，挂在上面的条目撤销
const i6 = await assign(D.u, { person: A.p, project: U, note: '虚构：再下一次' });
await q('update project set active=false where id=$1', [U]); await tick(); eq((await item(i6)).status, 'cancelled');
// 新任务不会批量下达
eq(Number((await one("select count(*) c from director_task_item where task_id=$1 and assigned_by is null", [TK])).c), 0);
// 五、改名任务（0663）：须挂本人负责的研究单元，改到合规自动完成
const U2 = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind,checked_at) values('DEMO-T-02','虚构甲的论文',$1,'paper',$2,true,false,'project',now()) returning id", [A.u, T])).id;
await assert.rejects(assign(D.u, { task: 'duty_unit_rename', person: A.p }), /不适用/); n++;
const i7 = await assign(D.u, { task: 'duty_unit_rename', person: A.p, project: U2 });
await q("update project set name='论文' where id=$1", [U2]); await tick(); eq((await item(i7)).status, 'open');
await q("update project set name='多智能体协作中的错误传播机制研究' where id=$1", [U2]); await tick(); eq((await item(i7)).status, 'done');
console.log(`director-task-assign: ${n} 项通过`);
