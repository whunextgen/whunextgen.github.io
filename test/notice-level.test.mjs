// 通知分级别（0790、0791）：四级各自什么时候发；info 合并、只合一次、晚到的挪到明天；大群两处拦截；群里不发要办的、不写个人的事；
// 办理按钮只认收件人；投稿池只给看得到的人；总开关；上线以前排着的不动、照旧能发或过时作废；没标级别的只留记录；每一处通知都标了级别。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what = '对不上') => { assert.deepEqual(a, b, what); n++; }, ok = (v, what) => { assert.ok(v, what); n++; };
const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), sqlOf = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
const q = async (sql, p = []) => (await db.query(sql, p)).rows, one = async (sql, p = []) => (await q(sql, p))[0];
// 编号以后可能要挪（合并别的分支时），按文件名后半截认
const LEVEL = files.find((f) => f.endsWith('_notice_level.sql')), CALLERS = files.find((f) => f.endsWith('_notice_callers.sql'));
for (const f of files.filter((x) => x < LEVEL)) await db.exec(sqlOf(f));
const D = (await one("insert into app_user(name,role,feishu_open_id) values('虚构主任','director','ou_demolevel0001') returning id")).id;
let k = 1;
const user = async (name, oid = `ou_demolevel${String(++k).padStart(4, '0')}`) => (await one('insert into app_user(name,feishu_open_id) values($1,$2) returning id', [name, oid])).id;
const A = await user('虚构甲'), B = await user('虚构乙'), N = await user('虚构无飞书', null);

// ---------- 一、上线：总开关和排着没发的都不动；关掉以后没过时的照旧能发，过时的作废，大群的要有凭据；可以重跑 ----------
await q("update path_param set value = 'true'::jsonb where key = 'notice_paused'");
const oldRow = async (target, payload, u = null, age = '0 hours') => (await one("insert into feishu_outbox(target,payload,user_id,created_at) values($1,$2,$3,now()-$4::interval) returning id", [target, JSON.stringify(payload), u, age])).id;
const promo = async (t) => { const o = await oldRow('group', { text: t }); await q("insert into promotion(user_id,content,has_notice,notice,status,channels,final_text,decided_by,decided_at,published) values($1,'虚构',true,$2,'approved','{feishu}',$2,$1,now(),jsonb_build_object('feishu',jsonb_build_object('outbox_id',$3::bigint)))", [D, t, o]); };
await oldRow('ou_demolevel0002', { text: '虚构旧消息' }, A); await oldRow('ou_demolevel0002', { text: '虚构旧的过时' }, A, '25 hours'); await oldRow('group', { text: '虚构旧群消息' }); await promo('虚构旧宣传。'); await oldRow('assist', { text: '虚构旧协助群' });
const olds = async () => (await q("select to_jsonb(o) - 'level' - 'src' - 'merged_into' r from feishu_outbox o order by id")).map((x) => x.r), old0 = await olds(), par0 = await q("select key, value from path_param where key like 'notice%' or key like 'outbox%' order by key");
const fresh = files.filter((x) => x >= LEVEL);
// 0802 给 api.arr_registration 加了列，在它以后重跑 0792 的旧视图会报错（上线时每个迁移只跑一次），第二遍前先去掉视图，由 0792 建回来
for (let i = 0; i < 2; i++) { await db.exec('drop view if exists api.arr_registration'); for (const f of fresh) await db.exec(sqlOf(f)); }
eq(await olds(), old0, '迁移跑两遍，排着的一条不发、不删、不重复，也不改'); eq((await one('select count(level)::int c from feishu_outbox')).c, 0);
eq(await q("select key, value from path_param where key like 'notice%' or key like 'outbox%' order by key"), par0, '总开关的值不动'); eq((await one('select notice_paused() v')).v, true);
eq([...await q('select * from outbox_take(50)'), ...await q("select * from outbox_take_lane('daily',50)")], [], '总开关开着，一条不取');
await q("update path_param set value = 'false'::jsonb where key = 'notice_paused'");
const at = (t) => q("select set_config('app.now',$1,false), set_config('app.today',$2,false)", [t, t.slice(0, 10)]);
const take = async () => [...await q('select * from outbox_take(50)'), ...await q("select * from outbox_take_lane('daily',50)")];
eq((await take()).map((x) => [x.target_id, x.body.text, x.body.big ?? null]).sort(), [['assist', '虚构旧协助群', null], ['group', '虚构旧宣传。', 'promo'], ['ou_demolevel0002', '虚构旧消息', null]].sort(), '没过时的照旧能发，审批过的宣传补上凭据');
eq((await q("select payload->>'text' t, status from feishu_outbox where payload->>'text' in ('虚构旧的过时','虚构旧群消息') order by id")).map((x) => [x.t, x.status]), [['虚构旧的过时', 'failed'], ['虚构旧群消息', 'log']], '满 24 小时作废，没有凭据的大群消息不发'); eq(await take(), [], '不重复');
eq((await one('select count(*)::int c from notice_return')).c, 0, '不当成发送失败，不添待办');

const tell = (lv, to, text, o = {}) => q('select notice($1,$2,$3,$4,$5,$6,$7)', [lv, to, text, o.url ?? null, o.btn ?? null, o.act ? JSON.stringify(o.act) : null, o.key ?? null]);
const get = async (text) => one("select *, to_char(next_at at time zone 'Asia/Shanghai','YYYY-MM-DD HH24:MI') due from feishu_outbox where payload->>'text' = $1 order by id desc limit 1", [text]);
// 发送程序按级别定样式：取件时带着级别；没有级别的旧消息不带。在事务里取，取完撤回，不影响后面
{ await q('begin'); await q("insert into feishu_outbox (target, payload) values ('ou_demolevel0002', '{\"text\":\"虚构样式甲\",\"level\":\"meeting:urgent\"}')");
  const r = (await q('select * from outbox_take(50)')).find((x) => x.body.text === '虚构样式甲'); eq(r?.body.level, 'urgent', '取件时带着级别');
  eq((await one("select payload ? 'level' has from feishu_outbox where payload->>'text' = '虚构样式甲'")).has, false, '存的内容里不带级别'); await q('rollback'); }
const as = async (uid, sql, p = []) => { await q("select set_config('app.uid',$1,false)", [uid ?? '']); await db.exec('set role app_api'); try { return await q(sql, p); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); } };
const refuse = async (re, f) => { await assert.rejects(f, re); n++; };

// ---------- 二、四级各自什么时候发 ----------
await at('2026-12-29T22:30:00+08:00');
await tell('task:log', A, '虚构记录'); await tell('task:info', A, '虚构知会'); await tell('task:action', A, '虚构要办'); await tell('task:urgent', A, '虚构急事');
let r = await get('虚构记录'); eq([r.status, r.level, r.src, r.last_error], ['log', 'log', 'task', null], 'log 不发，只留记录');
r = await get('虚构知会'); eq([r.status, r.due], ['held', '2026-12-30 09:00'], 'info 等第二天 9:00');
r = await get('虚构要办'); eq([r.status, r.due], ['queued', '2026-12-30 09:00'], '晚上的 action 等第二天 9:00');
r = await get('虚构急事'); eq([r.status, r.next_at], ['queued', null], 'urgent 马上发');
for (const [t, due] of [['2026-12-30T08:59:59+08:00', '2026-12-30 09:00'], ['2026-12-30T09:00:00+08:00', null], ['2026-12-30T20:59:59+08:00', null], ['2026-12-30T21:00:00+08:00', '2026-12-31 09:00']]) {
  await at(t); await tell('task:action', A, `虚构要办 ${t}`); eq((await get(`虚构要办 ${t}`)).due, due, `action ${t}`);
}
// 取件时再看一次时间：21:00 以后不取 action（重发的、失败重试的也一样）
await q("update feishu_outbox set next_at = null where level = 'action' and status = 'queued'");
await at('2026-12-30T21:00:00+08:00'); eq((await take()).map((x) => x.body.text), ['虚构急事'], '夜里只取 urgent');
await at('2026-12-30T10:00:00+08:00'); eq((await take()).every((x) => /^虚构要办/.test(x.body.text)), true, '白天取 action');
await q("update feishu_outbox set status = 'sent' where status = 'sending'");
// 没带级别的一律按 log；写错的报错
await q("select notify_sys($1,'虚构没标级别')", [A]); r = await get('虚构没标级别'); eq([r.status, r.level, r.src], ['log', 'log', null], '没带级别按 log');
await q("insert into feishu_outbox(target,payload) values('assist','{\"text\":\"虚构直接写表\"}')"); eq((await get('虚构直接写表')).status, 'log', '直接写表、没带级别的也按 log');
await refuse(/级别/, () => tell('task:高', A, '虚构')); await refuse(/级别/, () => q("select notify_sys('任务'::name,$1,'虚构')", [A]));
await refuse(/不认识的去向/, () => tell('task:info', 'group', '虚构'));
// 旧函数带级别：里面再调别的发送函数，级别一路带下去，用完放回
await q("select notify_directors('finance:action'::name,'虚构给主任')"); r = await get('虚构给主任'); eq([r.level, r.src, r.user_id], ['action', 'finance', D], '旧函数带级别');
eq((await one("select current_setting('fp.level',true) v")).v || null, null, '用完放回');
// 一件一条、不重复催
const T = '00000000-0000-0000-0000-0000000000a1';
const ask = () => q("insert into feishu_outbox(target,payload,user_id,obj_kind,obj_id) values('ou_demolevel0002','{\"text\":\"虚构请核对\",\"level\":\"task:action\"}',$1,'thing',$2)", [A, T]);
await ask(); await q("update feishu_outbox set created_at = now() - interval '2 days' where obj_id = $1", [T]); await ask();
eq((await q('select status, last_error from feishu_outbox where obj_id = $1 order by id', [T])).map((x) => [x.status, x.last_error]), [['queued', null], ['log', '已经发过，不重复催']], '同一件事不重复催');
await q("select outbox_card_close('thing',$1,$2,null)", [T, A]);
eq((await one('select status, last_error from feishu_outbox where obj_id = $1 order by id limit 1', [T])).last_error, '还没发就已经办了', '还没发就办了的不再发');

// ---------- 三、正文 ----------
const say = async (t) => (await one('select notice_say($1) s', [t])).s;
eq(await say('派任务通知：甲把「虚构」派给你，12月31日前办完。'), '甲把「虚构」派给你，12月31日前办完。', '去掉「某某通知：」');
eq(await say('关于虚构安排：改到 20:00'), '关于虚构安排：改到 20:00', '说事的开头留着');
const long = '第一句话说事。' + '后面很长'.repeat(20) + '；' + '再后面'.repeat(30) + '。';
ok((await say(long)).length <= 120 && /。$/.test(await say(long)), '超出的截到整句'); eq((await say('长'.repeat(300))).length, 120, '没有句号的也不超 120');
await tell('task:urgent', A, long); r = await get(long); ok(r.payload.text === long && r.payload.say.length <= 120, '原文留在记录里');

// ---------- 四、info 合并 ----------
const tick = async (as_) => (await one(`select ${as_ ?? 'notice_digest_tick'}() v`)).v;
const digests = () => q("select id, user_id, target, payload, lane from feishu_outbox where payload ? 'digest' order by id");
await q("delete from feishu_outbox where status = 'held'");
await at('2027-01-04T15:00:00+08:00');
await tell('task:info', A, '虚构通知：第一件办完了。', { url: '#/tasks' }); await tell('finance:info', A, '虚构第二件到账。'); await tell('finance:info', A, '虚构第二件到账。');
await tell('people:info', B, '虚构乙只有一件。', { url: '#/people' });
await tell('submission:info', A, '池子 1 篇', { key: 'p' }); await tell('submission:info', A, '池子 2 篇', { key: 'p' });
await at('2027-01-05T08:59:00+08:00'); eq(await tick(), 0, '9 点以前不合');
await at('2027-01-05T09:00:00+08:00');
await q("update path_param set value = 'true'::jsonb where key = 'notice_paused'"); eq(await tick(), 0, '暂停时不合并'); await q("update path_param set value = 'false'::jsonb where key = 'notice_paused'");
eq(await tick('daily_card_tick'), 2, '一人一条，走原来每日卡片的定时步骤'); eq(await tick(), 0, '同一天只合一次');
let d = await digests(); eq(d.map((x) => [x.user_id, x.lane, x.payload.digest]).sort(), [[A, 'daily', 3], [B, 'daily', 1]].sort());
const da = d.find((x) => x.user_id === A).payload, dbb = d.find((x) => x.user_id === B).payload;
eq(da.say, '第一件办完了。\n虚构第二件到账。\n池子 2 篇', '几件各一行，同样的只写一次，带合并键的只留最新'); eq(da.items.length, 3);
eq([dbb.say, dbb.url], ['虚构乙只有一件。', '#/people'], '只有一件的就发那一件');
eq((await q("select distinct status from feishu_outbox where merged_into is not null")).map((x) => x.status), ['merged']);
// 没有事就不发；9 点之后来的等明天；晚到的挪到明天；过了中午不补
await tell('task:info', B, '虚构上午十点的事'); eq((await get('虚构上午十点的事')).due, '2027-01-06 09:00');
await q("insert into feishu_outbox(target,payload,user_id) values('ou_demolevel0003','{\"text\":\"虚构晚到\",\"level\":\"task:info\"}',$1)", [B]); await q("update feishu_outbox set next_at = '2027-01-05T09:00:00+08' where payload->>'text' = '虚构晚到'");
await at('2027-01-05T10:00:00+08:00'); eq(await tick(), 0); eq((await get('虚构晚到')).due, '2027-01-06 09:00', '晚到的挪到明天');
await at('2027-01-06T12:00:00+08:00'); eq(await tick(), 0, '过了中午不补');
await at('2027-01-07T09:00:00+08:00'); eq(await tick(), 0); eq((await get('虚构晚到')).status, 'log', '过了的不再发');
// 本人不收每天那一条的
await as(A, 'select set_daily_card(false)'); await tell('task:info', A, '虚构不想收'); await at('2027-01-08T09:00:00+08:00'); eq(await tick(), 0); eq((await get('虚构不想收')).status, 'log'); await as(A, 'select set_daily_card(true)');
// 多于 8 件的写明还有几条
for (let i = 1; i <= 11; i++) await tell('task:info', A, `虚构第 ${i} 件。`);
await at('2027-01-09T09:30:00+08:00'); await tick(); d = await digests(); ok(d.at(-1).payload.items.length === 8 && /另有 3 条/.test(d.at(-1).payload.say), '最多列 8 件');
await refuse(/当前角色/, () => as(A, 'select daily_card_tick()'));
// 同一条反馈、同一场会改了的，合并时按最新的写；定时步骤照旧由 cron 带起
ok(/'daily_card_tick'/.test((await one("select pg_get_functiondef('cron_solo()'::regprocedure) d").catch(() => one("select string_agg(pg_get_functiondef(oid),'') d from pg_proc where proname = 'cron_solo'"))).d), '沿用每天 9 点的定时步骤');

// ---------- 五、大群只收置顶通知和宣传 ----------
await at('2027-01-11T10:00:00+08:00');
await q("select notify_group('虚构系统消息')"); r = await get('虚构系统消息'); eq([r.status, r.last_error], ['log', '全员大群只发置顶通知和宣传，这一条没有发'], '入队时拦下、留记录');
await q("insert into feishu_outbox(target,payload) values('group','{\"text\":\"虚构冒充\",\"level\":\"task:urgent\",\"big\":\"pin\",\"promotion\":\"x\"}')"); eq((await get('虚构冒充')).status, 'log', '自称置顶、没有凭据的不发');
await q("update path_param set value = '\"oc_demobigchat0001\"' where key = 'notice_chat'"); await q("insert into path_param(key,value) select 'notice_chat','\"oc_demobigchat0001\"' where not exists (select 1 from path_param where key='notice_chat')");
if ((await one('select notice_chat c from group_chat_ids()')).c === 'oc_demobigchat0001') { await tell('task:urgent', 'oc_demobigchat0001', '虚构绕道'); eq((await get('虚构绕道')).status, 'log', '直接写大群编号的也拦'); }
await as(D, 'select set_promotion_approver($1)', [B]);
await as(D, "select post_promotion_notice('虚构放假安排','1 月 20 日起放假。','看安排','https://example.invalid/a',false)"); r = await get('1 月 20 日起放假。');
eq([r.status, r.payload.big, r.payload.say, r.src], ['queued', 'pin', '虚构放假安排。1 月 20 日起放假。', 'promo'], '中心负责人直接发的是置顶通知');
await as(B, "select post_promotion_notice('虚构讲座','周五讲座。',null,null,false)"); r = await get('周五讲座。'); eq([r.status, r.payload.big], ['queued', 'promo'], '审批人直接发的是宣传');
await as(A, "select submit_promotion('虚构录用',true,'虚构论文录用。','发通知')"); await as(B, "select decide_promotion((select max(seq) from api.promotion),'approve','发通知')"); eq((await get('虚构论文录用。')).payload.big, 'promo', '经审批的是宣传');
await refuse(/120 字/, () => as(D, 'select post_promotion_notice(null,$1,null,null,false)', ['长'.repeat(130)]));
await as(D, 'select post_promotion_notice(null,$1,$2,$3,false)', ['长'.repeat(130), '看全文', 'https://example.invalid/b']); eq((await get('长'.repeat(130))).status, 'queued', '附了链接的可以长，群里截短');
await as(D, "select release_record('9.9.0','虚构','abc1234',array[202],'虚构上线')"); eq((await one('select target from release_note')).target, 'assist', '次版本的更新说明也发协助群');
await refuse(/只发协助群/, () => as(D, "select release_note_send('9.9.0','虚构说明','group')"));
// 取件时再拦一次：绕过入队、凭据事后没了的
await q("insert into feishu_outbox(target,payload,level,status) values('group','{\"text\":\"虚构漏网\"}','urgent','sent')"); await q("update feishu_outbox set status='queued' where payload->>'text' = '虚构漏网'");
await q("update promotion set status = 'withdrawn' where final_text = '周五讲座。'").catch(() => q("update promotion set status = 'rejected' where final_text = '周五讲座。'"));
const big = (await take()).filter((x) => x.target_id === 'group').map((x) => x.body.text); ok(big.includes('1 月 20 日起放假。') && !big.includes('虚构漏网') && !big.includes('周五讲座。'), '取件时拦下');
eq((await get('虚构漏网')).status, 'log');
// 发送程序那一道
const pin = await get('1 月 20 日起放假。'); await refuse(/当前角色/, () => as(A, 'select outbox_refuse($1,$2)', [pin.id, 'x'])); await as(null, 'select outbox_refuse($1,$2)', [pin.id, '虚构原因']); eq((await get('1 月 20 日起放假。')).last_error, '虚构原因');

// 投票结果、特批、研究单元成立不进大群：没有凭据，照样拦下；新论文支持要先过组内宣传审批（paper_post.test.mjs）
for (const fn of ['h_tick', 'special_notice', 'confirm_unit']) ok(!/notice_big_ok|promotion_enqueue|'big'/.test((await one('select prosrc s from pg_proc where proname = $1', [fn])).s), fn);

// ---------- 六、其他群 ----------
await tell('task:action', 'assist', '虚构请办'); eq((await get('虚构请办')).last_error, '群里不发要人办的事');
for (const t of ['虚构甲的申请退回了', '虚构甲未交阶段稿', '虚构甲报销 300 元', '虚构甲得 5 名义币', '虚构甲这篇 3.5 分']) { await tell('meeting:urgent', 'oc_demoother0001', t); eq((await get(t)).status, 'log', t); }
for (const t of ['研究单元「虚构」今晚讨论', '每篇 10 分钟，共 3 篇', '虚构更新说明']) { await tell('meeting:urgent', 'oc_demoother0001', t, { act: { kind: 'req_confirm', id: T } }); r = await get(t); eq([r.status, 'act' in r.payload], ['queued', false], t); }
await q("insert into feishu_chat(id,name) values('oc_demoseminar01','虚构研讨会群')"); await q("update seminar set chat_id = 'oc_demoseminar01' where code = 'cog'"); await tell('meeting:urgent', 'seminar:cog', '虚构研讨会改到明天'); eq((await get('虚构研讨会改到明天')).target, 'oc_demoseminar01', '研讨会的发自己的群');
const S = (await one("insert into meeting_session(kind,seminar,held_on,starts_at,minutes,cfp_until) values('seminar','cog','2027-01-20','2027-01-20T19:00:00+08',60,'2027-01-19T18:00:00+08') returning id")).id; eq((await one('select session_targets($1) t', [S])).t, ['oc_demoseminar01'], '有自己群的研讨会不再抄送大群');

// ---------- 会议：讲座算宣传，发大群；24 小时内的改期、取消马上发，更早的在下一个 9:00 ----------
eq((await q("select a::text k, meet_level(a, b) v from (values ('2027-01-12T10:00+08'::timestamptz, null::timestamptz), ('2027-01-12T10:01+08', null), ('2027-01-20T10:00+08', '2027-01-11T20:00+08'), ('2027-01-11T09:00+08', null)) t(a, b)")).map((x) => x.v), ['urgent', 'info', 'urgent', 'urgent'], '正好 24 小时算马上发，新旧时间取早的');
const lec = async (t) => (await one("insert into meeting_session(kind,held_on,starts_at,minutes) values('lecture',$1::date,$2::timestamptz,60) returning id", [t.slice(0, 10), t])).id;
const msgs = async (id, kind) => (await q("select id, user_id, target, status, level, payload->>'big' big, payload->>'text' txt, payload->>'edit_of' edit_of, payload->>'url' url, payload ? 'all' at_all, payload->>'say' say, to_char(next_at at time zone 'Asia/Shanghai','MM-DD HH24:MI') due from feishu_outbox where payload #>> '{ref,session}' = $1 and payload #>> '{ref,kind}' = $2 order by id", [id, kind]));
const move = async (id, t) => { const m = await one('select starts_at, cfp_until from meeting_session where id=$1', [id]); await q("update meeting_session set starts_at=$2::timestamptz, held_on=$3::date, cfp_until=case when kind='seminar' then $2::timestamptz - interval '2 hours' end where id=$1", [id, t, t.slice(0, 10)]); await q('select session_notify_change($1,$2,$3)', [id, m.starts_at, m.cfp_until]); };
const view = (x) => [x.target, x.status, x.level, x.due], L1 = await lec('2027-01-13T19:00:00+08:00');
await q("select session_card_send($1,'preview')", [L1]); await q('update meeting_session set preview_sent_at = app_now() where id=$1', [L1]); let mm = await msgs(L1, 'preview');
eq(mm.map((x) => [...view(x), x.big, x.url, x.at_all]), [['group', 'queued', 'info', '01-12 09:00', 'lecture', '#/meeting/' + L1, false]], '预告发大群，下一个 9:00，不用审批，不 @ 所有人');
await move(L1, '2027-01-13T20:00:00+08:00'); mm = await msgs(L1, 'preview'); ok(mm.length === 1 && mm[0].status === 'queued' && /20:00/.test(mm[0].txt) && /20:00/.test(mm[0].say), '还没发的预告直接改内容');
eq((await msgs(L1, 'time')).map(view), [['group', 'queued', 'info', '01-12 09:00']], '24 小时以外的改期在下一个 9:00 发');
// 预告已经发出：改时间原地改，同时发一句；改到别的日子也不重发预告
await q("update feishu_outbox set status='sent', next_at=null, message_id='om_demolecture1' where payload #>> '{ref,session}' = $1", [L1]); await at('2027-01-12T21:30:00+08:00');
await move(L1, '2027-01-13T21:00:00+08:00'); mm = await msgs(L1, 'preview'); ok(mm.length === 2 && mm[1].edit_of === String(mm[0].id) && mm[1].status === 'queued' && mm[1].due === null && /21:00/.test(mm[1].say), '发出去的预告原地改');
mm = await msgs(L1, 'time'); eq(view(mm.at(-1)), ['group', 'queued', 'urgent', null], '24 小时内的马上发，夜里也发');
await move(L1, '2027-01-14T20:00:00+08:00'); ok((await one('select preview_sent_at p from meeting_session where id=$1', [L1])).p, '每场只发一次预告');
await q("update meeting_session set status='cancelled' where id=$1", [L1]); await q("select session_notify_cancel($1,'虚构原因')", [L1]);
mm = await msgs(L1, 'time'); eq(mm.map((x) => x.status), ['sent', 'log', 'log', 'queued'], '还没发的旧改期不再发'); ok(/^周日讲座取消，原定 1 月 14 日（周四）20:00。原因：虚构原因。$/.test(mm.at(-1).txt) && mm.at(-1).level === 'info', '更早的取消在下一个 9:00');
mm = await msgs(L1, 'preview'); ok(mm.length === 2 && /^周日讲座取消，/.test(mm[1].txt), '预告原地改成取消');
// 预告还排着就取消、改到别的日子：撤下；改了日子的到时再发一次
const L3 = await lec('2027-01-14T10:00:00+08:00'), L4 = await lec('2027-01-14T15:00:00+08:00');
for (const x of [L3, L4]) { await q("select session_card_send($1,'preview')", [x]); await q('update meeting_session set preview_sent_at = app_now() where id=$1', [x]); }
await q("update meeting_session set status='cancelled' where id=$1", [L3]); await q("select session_notify_cancel($1,null)", [L3]); await move(L4, '2027-01-20T15:00:00+08:00');
eq([(await msgs(L3, 'preview')).map((x) => x.status), (await msgs(L4, 'preview')).map((x) => x.status), (await one('select preview_sent_at p from meeting_session where id=$1', [L4])).p], [['log'], ['log'], null]);
// 大群只放行讲座的预告和改期取消：编号不是讲座的、别的话、别的类型、已取消的预告都拦
const ref = (session, kind) => ({ ref: { session, kind } }), bigPut = async (text, extra) => { await q("insert into feishu_outbox(target,payload) values('group',$1)", [JSON.stringify({ text, level: 'meeting:urgent', ...extra })]); const r = await get(text); return [r.status, r.payload.big ?? null]; };
for (const t of ['讲座取消：虚构放行', '周日讲座「虚构主题」改到 1 月 20 日（周三）15:00。', '周日讲座取消，虚构放行。']) eq(await bigPut(t, ref(L4, 'time')), ['queued', 'lecture'], t);
for (const [t, e] of [['讲座取消：虚构研讨会冒充', ref(S, 'time')], ['虚构签到', ref(L4, 'signin')], ['虚构小结', ref(L4, 'time')], ['讲座预告：虚构已取消', ref(L3, 'preview')], ['讲座取消：虚构没有编号', { big: 'lecture' }]]) eq(await bigPut(t, e), ['log', null], t);
// 取件时再看一次：排着的预告，会已经取消就不发
await at('2027-01-12T22:00:00+08:00'); const L5 = await lec('2027-01-13T10:00:00+08:00'); await q("select session_card_send($1,'preview')", [L5]); await q("update feishu_outbox set next_at=null where payload #>> '{ref,session}' = $1", [L5]);
await q("update meeting_session set status='cancelled' where id=$1", [L5]); await take(); eq((await msgs(L5, 'preview')).map((x) => x.status), ['log']);
await at('2027-01-12T14:00:00+08:00'); const L2 = await lec('2027-01-12T19:00:00+08:00'); await q("select session_card_send($1,'preview')", [L2]); eq((await msgs(L2, 'preview')).map(view), [['group', 'queued', 'urgent', null]], '当天才排的讲座等不到下一个 9:00，马上发');
const ev = (await one("insert into attend_event(kind,held_on,recorded_by,started_at) values('lecture','2027-01-12',$1,app_now()) returning id", [D])).id; await q("update meeting_session set status='open', event_id=$2 where id=$1", [L2, ev]); await q('select meeting_live_tick()');
eq((await one("select count(*)::int c from feishu_outbox where payload->>'url' = $1", ['#/live/' + ev])).c, 0, '讲座的签到不另发');
// 研讨会同一个口径，发自己的群
await q("update meeting_session set cfp_sent_at = app_now(), starts_at='2027-01-14T19:00+08', held_on='2027-01-14', cfp_until='2027-01-14T17:00+08' where id=$1", [S]);
await move(S, '2027-01-14T20:00:00+08:00'); mm = (await msgs(S, 'time')).filter((x) => x.target !== 'group'); eq(mm.map((x) => [x.target, x.level]), [['oc_demoseminar01', 'info']], '研讨会更早的改期是 info');
await move(S, '2027-01-13T12:00:00+08:00'); mm = (await msgs(S, 'time')).filter((x) => x.target !== 'group'); eq(mm.map((x) => [x.level, x.status]), [['info', 'log'], ['urgent', 'queued']], '改到 24 小时内的马上发');
// 面谈
const meet = async (t) => (await one('insert into dmeet(host_id,guest_id,starts_at,minutes) values($1,$2,$3,30) returning id', [D, A, t]).catch(async () => one("insert into dmeet(host_id,guest_id,starts_at,minutes,office) values($1,$2,$3,30,true) returning id", [D, A, t]))).id;
for (const [t, lv] of [['2027-01-12T18:00:00+08:00', 'urgent'], ['2027-01-15T18:00:00+08:00', 'info']]) {
  const x = await meet(t); await q("select dmeet_tell($1,'info',$2,'虚构旧安排 ' || $3,'#/tasks/meet',null)", [x, A, t]); await as(D, "select dmeet_close($1,'cancelled','虚构原因')", [x]);
  eq((await q("select level, status from feishu_outbox where payload->>'key' = $1 order by id", ['dmeet:' + x])).map((y) => [y.level, y.status]), [['info', 'log'], [lv, lv === 'info' ? 'held' : 'queued']], `面谈取消 ${t}`);
}
await at('2027-01-11T10:00:00+08:00');

// ---------- 七、办理按钮：只认收件人，权限照原来的办事函数 ----------
await tell('finance:action', A, '虚构申请请确认', { act: { kind: 'req_confirm', id: T } }); r = await get('虚构申请请确认'); ok(r.payload.act && r.user_id === A, 'action 带办理动作');
await refuse(/找不到这条通知/, () => as(B, 'select card_act_do($1,$2)', [r.id, 'yes'])); await refuse(/请先登录/, () => as(null, 'select card_act_do($1,$2)', [r.id, 'yes']));
await assert.rejects(() => as(A, 'select card_act_do($1,$2)', [r.id, 'yes']), 'A 点了也要过原来函数的检查'); n++; ok(!(await one('select closed_at from feishu_outbox where id=$1', [r.id])).closed_at, '没办成的不算办了');
await tell('finance:info', A, '虚构知会带动作', { act: { kind: 'req_confirm', id: T } }); ok(!('act' in (await get('虚构知会带动作')).payload), '知会不带办理按钮');
// 收件人没有飞书身份：log 不进「没送达」，要办的照旧进
await q("select set_config('app.uid',$1,false)", [D]); await tell('task:log', N, '虚构记录给无飞书'); await tell('task:action', N, '虚构要办给无飞书'); await q("select set_config('app.uid','',false)");
eq((await q('select payload->>\'text\' t, payload->>\'level\' l from notice_undelivered where user_id=$1', [N])).map((x) => [x.t, x.l]), [['虚构要办给无飞书', 'task:action']], '没送达的记着级别');

// ---------- 八、投稿池：只给看得到的人，申请人只收自己的结果 ----------
await at('2027-01-11T10:00:00+08:00');
const cyc = (name, venue, o = {}) => q("insert into arr_cycle(name,title,venue,opened_at,month,closes_on,deadline,resub_rule,reviewer_mode,inelig_cap,tracks) values($1,$2,$3,'2027-01-01','2027-01-01',$4,$5,$6,$7,$8,$9)", [name, o.title ?? name, venue, o.closes ?? '2027-01-12', o.deadline ?? '2027-01-22T23:59:00+08:00', o.resub ?? 'arr', o.mode ?? 'registry', o.inelig ?? null, o.tracks ?? []]);
await cyc('虚构轮', 'ARR'); await cyc('虚构会轮', '虚构会', { title: '虚构会 2027', resub: 'none', mode: 'author', inelig: 2 }); await cyc('虚构简会轮', '虚构简会', { resub: 'none', mode: 'none', tracks: ['虚构方向'], closes: '2027-01-10' });
await db.exec('alter table arr_registration disable trigger user; alter table arr_registration enable trigger arr_notice');   // 只测通知，业务上的检查在 arr-register、pools 里
const reg = async (by, title, cycle = '虚构轮') => (await one("insert into arr_registration(cycle,contact,title,track,resub,created_by,created_at) values($3,'虚构联系人',$1,'虚构方向',false,$2,app_now()) returning id", [title, by, cycle])).id;
const pool = () => q("select user_id, payload->>'text' t from feishu_outbox where status='held' and payload->>'key' like 'arr_pool:%' order by id");
const g1 = await reg(A, '虚构机密题目'); await reg(B, '虚构题目二');
eq(await pool(), [{ user_id: D, t: '「虚构轮」投稿池共 2 篇，其中 2 篇还没决定。' }], '池子的情况只给看得到这个投稿池的人，只留最新');
await q("update arr_registration set status='approved', decided_by=$2, decided_at=now() where id=$1", [g1, D]); eq((await pool())[0].t, '「虚构轮」投稿池共 2 篇，其中 1 篇还没决定。', '池子变了跟着改');
const mail = (id) => q("select user_id, target, level, status, payload->>'text' t, payload->>'url' u, payload->>'btn' b from feishu_outbox where payload->>'key' = $1 order by id", ['arr:' + id]);
let ms = await mail(g1);
eq(ms.map((x) => [x.user_id, x.level, x.t, x.u]), [[A, 'info', '你 1 月 11 日交的「虚构轮」投稿申请通过了，接下来由中心分配担保人。', '#/outcome/arr/' + g1]], '通过是知会，申请人只收自己那篇的结果，不写题目');
// 退回：要申请人办，写明到哪天
const g2 = await reg(A, '虚构题目三'), upd = (id, st, ex = '') => q(`update arr_registration set status='${st}'${ex} where id=$1`, [id]);
await upd(g2, 'returned'); ms = await mail(g2); eq([ms[0].level, ms[0].status, ms[0].t, ms[0].b], ['action', 'queued', '你 1 月 11 日交的「虚构轮」投稿申请退回了，请在 1 月 12 日前改好再交，要改什么点开看。', '修改'], '退回是要办的');
const g3 = await reg(A, '虚构题目四', '虚构简会轮'); await upd(g3, 'returned'); ok(/请在 1 月 22 日前/.test((await mail(g3))[0].t), '申请截止已过的，写截稿那天');
// 换会：转过去只发一条，缺什么写什么；不缺的只知会
await q("insert into arr_reg_author(reg_id,ord,name,joint) values($1,1,'外校甲',false)", [g2]);
await upd(g2, 'pending'); await upd(g2, 'moved', ", suggest_venue='虚构会 2027'"); const g4 = (await one("select arr_transfer($1,'虚构会轮') id", [g2])).id;
ms = await mail(g4); eq(ms.map((x) => [x.user_id, x.level, x.t, x.u, x.b]), [[A, 'action', '你的稿件已转到「虚构会 2027」，请补上投稿方向和作者的审稿资格，1 月 12 日前补完。', '#/outcome/arr/' + g4, '补充信息']], '转过去、缺几项的是要办的');
eq((await mail(g2)).at(-1).status, 'log', '「建议改投」并成这一条'); eq((await mail(g2)).at(-1).level, 'info');
await q("select arr_send($1,$2)", [g4, A]); eq((await mail(g4))[0].status, 'log', '还没发就补齐的，不再发');
await upd(g1, 'moved', ", suggest_venue='虚构简会'"); ms = await mail(g1); eq([ms.at(-1).level, ms.at(-1).t], ['info', '你 1 月 11 日交的「虚构轮」投稿申请没有通过，建议改投 虚构简会，理由点开看。'], '只有建议的是知会'); const g5 = (await one("select arr_transfer($1,'虚构简会轮') id", [g1])).id; ms = await mail(g5); eq([ms[0].level, ms[0].t], ['info', '你的稿件已转到「虚构简会轮」，不用再填，等中心负责人决定。']);
// 担保人：要填表，是要办的；没发出去就撤了的不发，发过的再说一声
await q("insert into arr_sponsor(user_id,qualified,quota) values($1,true,2)", [B]); const g6 = await reg(A, '虚构题目五'); await upd(g6, 'approved');
const claim = async () => (await as(D, 'select assign_arr($1,$2) id', [g6, B]))[0].id, cm = (id) => q("select user_id, level, status, payload->>'text' t, payload->>'url' u from feishu_outbox where payload->>'key' = $1", ['claim:' + id]);
const c1 = await claim(); eq(await cm(c1), [{ user_id: B, level: 'action', status: 'queued', t: '「虚构轮」有一篇投稿由你担保，请在 1 月 24 日 23:59 前到 OpenReview 填担保表。做不了的，点开写明原因。', u: '#/outcome/arr/' + g6 }], '分配担保人是要办的');
const back = () => q("select 1 from feishu_outbox where user_id = $1 and payload->>'text' like '%分给你担保的一篇投稿已撤回%'", [B]);
await as(D, 'select withdraw_arr($1)', [c1]); eq([(await cm(c1))[0].status, (await back()).length], ['log', 0], '还没发就撤回的，两条都不发');
const c2 = await claim(); await q("update feishu_outbox set status='sent' where payload->>'key' = $1", ['claim:' + c2]); await as(D, 'select withdraw_arr($1)', [c2]); eq((await back()).length, 1, '发过的告诉本人不用填了');
eq((await one("select count(*)::int c from feishu_outbox where src = 'submission' and (user_id is null or target in ('group','assist') or target like 'oc\\_%')")).c, 0, '投稿的消息都是私信');

// ---------- 八之二、取消了的事不再发：质疑、联席会议、双周表、停滞、试做 ----------
{ const lines = sqlOf(CALLERS).match(/\$m\$\n([\s\S]*?)\n\$m\$/)[1].split('\n').map((x) => x.split(' ')), lv = (fn) => lines.find((x) => x[1] === fn)?.slice(2);
  for (const fn of ['add_query_member', 'h_on_query', 'pitch_finish', 'close_pitch', 'i_on_query_join_asked', 'i_on_query_join_declined', 'j_leave_query', 'transcript_drafts_save', 'transcript_save', 'council_meeting_result_post', 'council_member_drop', 'council_vote_open_post', 'council_vote_result_post', 'd_motion_withdrawn_notify', 'h_on_council_rep_voted', 'h_on_motion_vote_opened', 's_council_on_rank', 'session_carry', 'set_meeting_minutes', 'motion_set_executor']) ok(lv(fn)?.every((x) => x === 'L'), `${fn} 只留记录`);
  for (const fn of ['h_n_biweekly_task_ticked', 'biweekly_task_mark', 'unit_stall_tick', 'unit_pause_sync']) ok(!lv(fn), `${fn} 不在登记表里`);
  const still = [];
  for (const { p, s } of await q("select proname p, prosrc s from pg_proc where pronamespace='public'::regnamespace")) for (const m of s.matchAll(/\/\*lv\*\/\('[a-z]+:(info|action|urgent)'\)::name, \/\*lv\*\/(.{0,400})/gs)) { const t = m[2].split(/perform |\);\s*\n/)[0]; if (/质疑|双周表|停滞|联席会议|试做|双选/.test(t)) still.push(`${p}：${t}`); }
  eq(still, [], '还在发取消了的事'); }

// ---------- 八之三、说法要短 ----------
const moved = async (id, t) => (await one('select session_moved_text($1,$2) t', [id, t])).t, cog = (await one("select name from seminar where code='cog'")).name;
await q("update meeting_session set starts_at='2027-01-13T12:00+08', held_on='2027-01-13', cfp_until='2027-01-13T10:00+08' where id=$1", [S]);
eq(await moved(S, '2027-01-14T20:00+08'), `「${cog}」研讨会改到 1 月 13 日（周三）12:00，原定 1 月 14 日 20:00。报告 1 月 13 日 10:00 截止。`, '改期只写新时间、原定时间和报告截止');
eq(await moved(S, '2027-01-13T12:00+08'), `「${cog}」研讨会的报告截止改到 1 月 13 日（周三）10:00，开会时间不变。`);
await q("update meeting_session set theme='虚构主题', status='scheduled', starts_at='2027-01-20T15:00+08' where id=$1", [L4]);
eq(await moved(L4, '2027-01-14T15:00+08'), '周日讲座「虚构主题」改到 1 月 20 日（周三）15:00，原定 1 月 14 日 15:00。');
await tell('task:action', A, '请在 1月13日（周三）12:00（北京时间）前办完虚构事。'); eq((await get('请在 1月13日（周三）12:00（北京时间）前办完虚构事。')).payload.say, '请在 1月13日（周三）12:00前办完虚构事。', '发出去的不注明北京时间');
{ const say = (p) => q('select notice_plain($1, $2) t', [JSON.stringify(p), '20:00（北京时间）']); eq([(await say({ promotion: 1 }))[0].t, (await say({}))[0].t], ['20:00（北京时间）', '20:00'], '人写的宣传一字不动');
  // 要办的、紧急的：写死的字不超过 60 个（填进去的名字、原因另算）；签到卡片带议程，不算
  const over = [];
  for (const { p, s } of await q("select proname p, prosrc s from pg_proc where pronamespace='public'::regnamespace and prosrc ~ '/\\*lv\\*/'")) { if (p === 'meeting_live_tick') continue;
    for (const m of s.split(/(?=\/\*lv\*\/\(?')/)) if (/^\/\*lv\*\/\(?(case[^)]*?)?'[a-z]+:(action|urgent)'/.test(m)) for (const l of m.split(/perform |;\s*\n/)[0].matchAll(/'((?:[^']|'')*)'/g)) { const k = l[1].replace(/%s/g, '').length; if (k > 60) over.push(`${p} ${k}：${l[1]}`); } }
  eq(over, [], '这些话太长'); }
// 改了说法的：没带链接的，按钮照样去得到该去的页
{ const src = readFileSync('worker/src/index.ts', 'utf8'), a = src.indexOf('const NOTICE_RULES'), rules = new Function('return ' + src.slice(src.indexOf('= [', a) + 2, src.indexOf('\n];', a) + 2))(), to = (t) => rules.find(([re]) => re.test(t.replace(/「[^」]*」/g, '「」')))?.[2] ?? '/';
  for (const [t, u] of [['「虚构」的第 3 次阶段稿申请在「金融」研讨会报告，请决定收不收、讲几分钟。', '/iterate'], ['平行投稿报备第 1 号：虚构甲 提交，「虚构」，合作单位「虚构」。请受理或退回。', '/parallel-report'], ['新的组内宣传申请（第 1 号）：虚构甲，虚构讲座，通知需要起草', '/promotion'], ['组内宣传第 1 号已由申请人撤回，不用再处理：虚构甲，虚构讲座', '/promotion'], ['网站第 3 号改动提交 PR 连续失败（虚构）。请人工改网站，或核对后重新提交。', '/people'],
    ['ZP1「虚构劳务」提报 2026-12 劳务：虚构助理，3,000.00 元。请确认或退回。', '/staff/salary'], ['「虚构」的成员 虚构甲 已移出，请更换这个单元的 API key：作废旧的，登记新的。', '/resource/api'], ['你的研究单元要在 Aldine 建项目，须先由你授权。', '/agent'], ['「虚构」二面通过，自动送决定没办成：虚构。', '/recruit']]) eq(to(t), u, t); }

// ---------- 九、查看：只有中心负责人和能看设置的人 ----------
const st = await as(D, 'select * from api.notice_level_stat'); ok(st.some((x) => x.src === 'task' && x.level === 'urgent' && x.n7 > 0) && st.some((x) => x.stopped > 0), '各系统每一级的条数');
eq(await as(A, 'select * from api.notice_level_stat'), [], '别人看不到');

// ---------- 十、每一处通知都标了级别 ----------
const names = (await q("select distinct proname p from pg_proc where proargnames[1] = 'p_level' and proname <> 'notice'")).map((x) => x.p);
const own = new Set([...names, 'notice', 'notify_group', 'notice_send', 'notice_digest_tick', 'outbox_card_close', 'promotion_enqueue', 'edit_promotion_notice', 'paper_post_edit_card', 'session_refresh_agenda', 'session_refresh_cards', 'session_live_queue', 'promotion_dm', 'session_tell', 'dmeet_tell']);
const miss = [];
for (const { proname, d: def } of await q("select proname, pg_get_functiondef(oid) d from pg_proc where pronamespace='public'::regnamespace and prokind='f' and prolang=(select oid from pg_language where lanname='plpgsql')")) {
  if (own.has(proname)) continue;
  const code = def.replace(/--[^\n]*/g, '');
  for (const m of code.matchAll(new RegExp(`perform\\s+(?:public\\.)?(${names.join('|')})\\s*\\((?!\\s*/\\*lv\\*/|\\s*'[a-z]+:(?:log|info|action|urgent)')`, 'gi'))) miss.push(`${proname} → ${m[1]}`);
  if (/insert into (public\.)?feishu_outbox/i.test(code) && !/'level'/.test(code)) miss.push(`${proname} → feishu_outbox`);
}
eq(miss, [], '这些地方发通知没有带级别：第一个参数写「系统:级别」，见 0791');
console.log(`notice-level: ${n} assertions passed`);
