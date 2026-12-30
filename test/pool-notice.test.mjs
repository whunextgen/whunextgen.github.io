// 开池、截止当天自动通知（0799）：告诉谁、写什么、几个池子并成一条、改日期跟着改、上线以前开的不补、暂停不发。只用虚构数据
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
let n = 0;
const eq = (a, b, what) => { assert.deepEqual(a, b, what); n++; };
const db = new PGlite(), files = readdirSync('supabase/migrations').sort(), FILE = '0799_pool_notice.sql', sql = (f) => readFileSync('supabase/migrations/' + f, 'utf8');
for (const f of files.filter((x) => x < FILE)) await db.exec(sql(f));
const q = async (s, p = []) => (await db.query(s, p)).rows, one = async (s, p = []) => (await q(s, p))[0];
const clock = (day, time = '10:00') => q("select set_config('app.today',$1,false), set_config('app.now',$2,false)", [day, `${day} ${time}+08`]);
const pause = (v) => q("update path_param set value = $1::jsonb where key = 'notice_paused'", [String(v)]);
let k = 0;
const user = async (name, role = 'member', oid = `ou_demopool${String(++k).padStart(4, '0')}`, active = true) => (await one('insert into app_user(name,role,feishu_open_id,active) values($1,$2,$3,$4) returning id', [name, role, oid, active])).id;
await clock('2027-01-05'); await pause(false);
const D = await user('虚构主任', 'director'), A = await user('虚构成员甲'), B = await user('虚构成员乙'); await user('虚构没飞书', 'member', null); await user('虚构停用', 'member', undefined, false);
const pool = async (r, name = '') => { await q("select set_config('app.uid',$1,false), set_config('app.role_cache','',false), set_config('app.perm_cache','',false)", [D]); await db.exec('set role app_api');
  try { return (await one('select save_arr_pool($1,$2::jsonb,$3) r', [name, JSON.stringify(r), ''])).r; } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false), set_config('app.role_cache','',false)"); } };
const base = (venue, closes, o = {}) => ({ venue, title: `${venue} 2027`, tz: 'AoE', deadline: '2027-03-01 23:59', closes_on: closes, reviewer: 'none', check: false, tracks: ['甲'], ...o });
const held = async (key) => q("select user_id, level, payload->>'text' t, payload->>'say' say, payload->>'url' url, to_char(next_at at time zone 'Asia/Shanghai','YYYY-MM-DD HH24:MI') at from feishu_outbox where status='held' and payload->>'key' like $1 order by user_id", [key + '%']);
const all = [D, A, B].sort();

await pool(base('OLD', '2027-01-20')); eq((await held('arr_open')).length, 0, '装上以前不发');
await db.exec(sql(FILE)); await db.exec(sql(FILE)); await db.exec(sql('0801_pool_back_only.sql'));   // 按钮到「研究」，不写投稿池
eq((await held('arr_open')).length, 0, '以前开着的不补发');
await pool(base('AAA', '2027-01-12'));
let h = await held('arr_open'); eq(h.map((x) => x.user_id), all, '在用、有飞书的都收到，开池的本人也收到');
eq([h[0].t, h[0].say, h[0].url, h[0].level, h[0].at], ['投稿通道开放：AAA 2027 1 月 12 日截止。先在正则申请。', '投稿通道开放：AAA 2027 1 月 12 日截止。先在正则申请。', '#/research', 'info', '2027-01-06 09:00'], '第二天 9:00，知会');
await pool(base('BBB', '2027-01-12')); await pool(base('CCC', '2027-02-02'));
h = await held('arr_open'); eq([h.length, h[0].t], [3, '投稿通道开放：AAA 2027、BBB 2027 1 月 12 日截止，CCC 2027 2 月 2 日截止。先在正则申请。'], '同一天开的并成一条');
await pool({ closes_on: '2027-01-15' }, 'BBB 2027'); eq((await held('arr_open'))[0].t, '投稿通道开放：AAA 2027 1 月 12 日截止，BBB 2027 1 月 15 日截止，CCC 2027 2 月 2 日截止。先在正则申请。', '改了日期跟着改');
await pool(base('DDD', '2027-01-15', { title: '名字比较长的一个投稿池 2027 长文' })); await pool(base('FFF', '2027-01-15', { title: '另一个名字也比较长的投稿池 2027 长文' })); h = await held('arr_open'); eq([h.length, h[0].t], [3, '投稿通道开放：新开 5 个会，最早 1 月 12 日截止。先在正则申请。'], '写不下的写个数');
// 到点合并发出；以后改日期不再发
await clock('2027-01-06', '09:01'); await q('select daily_card_tick()'); eq((await held('arr_open')).length, 0); eq((await one("select count(*)::int c from feishu_outbox where src='digest' and payload->>'text' like '投稿通道开放%'")).c, 3, '每人一条');
await pool({ closes_on: '2027-01-14' }, 'BBB 2027'); eq((await held('arr_open')).length, 0, '发过以后改日期不再发');
// 9:00 以前开的，当天 9:00 发
await clock('2027-01-07', '08:00'); await pool(base('EEE', '2027-01-20')); eq((await held('arr_open'))[0].at, '2027-01-07 09:00');
await clock('2027-01-07', '09:01'); await q('select daily_card_tick()');

// ---------- 截止那天 ----------
const closing = async () => (await q("select payload->>'text' t, count(*)::int c from feishu_outbox where src='digest' and payload->>'text' like '%今晚 24:00%' group by 1"));
await clock('2027-01-11', '09:01'); await q('select daily_card_tick()'); eq(await closing(), [], '前一天不发');
await clock('2027-01-12', '08:00'); await q('select daily_card_tick()'); eq(await closing(), [], '9:00 以前不发');
await clock('2027-01-12', '09:01'); await q('select daily_card_tick()'); eq(await closing(), [{ t: 'AAA 2027 今晚 24:00 截止投稿申请，过时不再收。', c: 3 }], '当天 9:00');
await q('select daily_card_tick()'); eq((await closing())[0].c, 3, '不重复发'); eq((await held('arr_close')).length, 0);
await clock('2027-01-20', '09:02'); await q('select daily_card_tick()'); eq((await closing()).map((x) => x.t).sort()[1], 'OLD 2027、EEE 2027 今晚 24:00 截止投稿申请，过时不再收。', '以前开的截止照发，同一天的并成一条');
// 暂停的不发，也不算发过；过了中午不发
await clock('2027-02-02', '09:01'); await pause(true); await q('select daily_card_tick()'); eq((await one("select close_told from arr_cycle where name='CCC 2027'")).close_told, null, '暂停中');
await pause(false); await clock('2027-02-02', '13:00'); await q('select daily_card_tick()'); eq((await closing()).length, 2, '过了中午');
await clock('2027-02-02', '09:30'); await q('select daily_card_tick()'); eq((await closing()).length, 3);
console.log(`pool-notice: ${n} 项通过`); process.exit(0);
