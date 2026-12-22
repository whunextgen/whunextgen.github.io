// 联动修补 x 线（0686，议题 269）：中心网站手工改动的回读核对。人员条目、论文条目与档案、成果对照；
// 对不上的进人事岗 / 研究单元负责人待办，核对过的不再提；不是正则提的提交在协助群通报。只用虚构数据。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0];
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const as = async (uid, fn) => {
  await q("select set_config('app.uid',$1,false)", [uid || '']);
  await db.exec('set role app_api');
  try { return await fn(); } finally { await db.exec('reset role'); await q("select set_config('app.uid','',false)"); }
};
const call = (uid, sql, p = []) => as(uid, () => q(sql, p));
const raises = async (re, fn) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.match(e.message, re); n++; } };
// Worker：服务端身份
const srv = async (sql, p = []) => { await q("select set_config('app.uid','',false)"); return q(sql, p); };
const oneSrv = async (sql, p = []) => (await srv(sql, p))[0];
const sha = (c) => c.repeat(40);
let k = 0;
const user = async (name, role = 'member') => (await one('insert into app_user(name,role,active,feishu_union_id) values($1,$2,true,$3) returning id',
  [name, role, `on_testsitew${String(++k).padStart(3, '0')}`])).id;

const D = await user('虚构中心负责人', 'director');
const H = await user('虚构人事岗');
await q("insert into rbac_grant(user_id,role_id,from_date) select $1,id,'2026-01-01' from rbac_role where code='hr'", [H]);
const M = await user('虚构单元负责人');
const M2 = await user('虚构另一位');
const topic = (await one("insert into project(code,name,owner_id,layer,active,proposed,kind) values('T-W','虚构课题',$1,'big',true,false,'project') returning id", [D])).id;
const unit = (await one("insert into project(code,name,owner_id,layer,parent_id,active,proposed,kind) values('T-W-1','虚构单元',$1,'paper',$2,true,false,'project') returning id", [M, topic])).id;
const P1 = (await one("insert into person(name,name_en,status,rank,site_person_slug) values('虚构甲','Display One','active','researcher','display-one') returning id")).id;
const P2 = (await one("insert into person(name,name_en,status,rank) values('虚构乙','Unlinked Two','active','assistant') returning id")).id;
const P3 = (await one("insert into person(name,name_en,status,rank,site_person_slug) values('虚构丙','Gone Three','active','intern','gone-three') returning id")).id;
const A1 = (await one("insert into achievement(project_id,title,venue,year,link,site_paper_slug) values($1,'A Demo Paper','ACL',2026,'https://example.org/demo-paper','2026-a-demo-paper') returning id", [unit])).id;

const paths1 = ['content/people/display-one.yml', 'content/people/unlinked-two.yml', 'content/people/extra-person.yml',
  'content/publications/2026-a-demo-paper.yml', 'content/publications/2026-unknown-paper.yml'];
const file = (path, s, fields) => ({ path, sha: sha(s), fields });
const files1 = [
  file(paths1[0], 'a', { id: 'zhengze-1', name: 'Display One', nameZh: '虚构甲', category: 'Researcher', avatar: 'https://example.org/a.png', order: '9000', leftAt: '2026-01', tags: [] }),
  file(paths1[1], 'b', { name: 'Unlinked Two', nameZh: '虚构乙', category: 'RA' }),
  file(paths1[2], 'c', { name: 'Extra Person', nameZh: '虚构丙', category: 'Intern' }),
  file(paths1[3], 'd', { title: 'A Demo Paper', venue: 'ACL', year: '2026', link: 'https://example.org/demo-paper', type: 'Conference' }),
  file(paths1[4], 'e', { title: 'Unknown Paper', venue: 'ICML', year: '2026' }),
];
const direct1 = { sha: sha('1'), message: 'CMS: update people and papers', author: 'site-admin', date: '2026-12-01T02:00:00Z', url: 'https://github.com/demo/site/commit/1' };

// ---------- 一、第一次读：记基线；人员、论文对不上的各自进待办 ----------
{
  eq((await oneSrv('select due from site_scan_due()')).due, true, '第一次该读');
  eq((await oneSrv('select known from site_scan_due()')).known, [], '还不知道任何文件');
  const r = await oneSrv('select site_scan_save($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb) as n',
    [sha('9'), JSON.stringify(paths1), JSON.stringify(files1), JSON.stringify([direct1])]);
  eq(Number(r.n), 5, '第一次读回：人员不一致、没填条目、网站多的人、网站找不到的人、多出的论文');
  eq((await oneSrv('select count(*)::int c from site_file where gone_at is null')).c, 5, '记下 5 个网站条目');
  eq((await oneSrv('select due from site_scan_due()')).due, false, '读过了，不到时间不再读');

  const kinds = (await q('select kind, slug from site_drift where state=\'open\' order by kind')).map((x) => x.kind + ':' + x.slug);
  eq(kinds, ['paper_extra:2026-unknown-paper', 'person_diff:display-one', 'person_extra:extra-person',
    'person_missing:gone-three', 'person_unlinked:unlinked-two'], '五类对不上');
  const diff = await one("select diffs, title from site_drift where kind='person_diff'");
  eq(diff.diffs.leftAt, { 网站: '2026-01', 正则: '（在岗，没有离开年月）' }, '离开年月对不上，两边都记下');
  ok(!diff.diffs.name && !diff.diffs.category && !diff.diffs.nameZh, '照片、排序不算差别，名字和类别一致也不报');
  ok(/人员条目与档案不一致（离开年月）/.test(diff.title), '待办标题写明是哪个字段');

  // 第一次读只记基线：以前的提交不通报
  eq((await oneSrv("select count(*)::int c from site_direct where told_at is null")).c, 0, '基线提交不再通报');
  eq((await oneSrv("select count(*)::int c from feishu_outbox where target='assist' and payload->>'text' like '%不是正则提的改动%'")).c, 0, '第一次读不通报');

  // 待办：人员进人事岗，多出的论文进中心负责人；单元负责人先看不到论文待办
  const todo = async (uid, kind) => (await one('select count(*)::int c from my_todo_all where user_id=$1 and kind=$2', [uid, kind])).c;
  eq(await todo(H, 'site_person_check'), 1, '第一次对照的合成一条，不一下子塞 4 条');
  ok(/有 4 项和正则对不上/.test((await one("select title from my_todo_all where user_id=$1 and kind='site_person_check'", [H])).title), '写明几项');
  eq(await todo(M, 'site_paper_check'), 0, '还没有本单元的论文待核对');
  eq(await todo(D, 'site_paper_check'), 1, '找不到成果的论文进中心负责人待办');
  eq((await one("select daily from todo_kind where kind='site_person_check'")).daily, '中心网站人员条目待核对 {n} 项', '每日卡片写法');

  // 页面：人事岗只看人员，单元负责人只看本单元的成果，中心负责人看全部
  eq((await call(H, 'select count(*)::int c from api.site_drift'))[0].c, 4, '人事岗看到 4 项人员');
  eq((await call(M, 'select count(*)::int c from api.site_drift'))[0].c, 0, '单元负责人看不到人员的，也没有本单元成果');
  eq((await call(D, 'select count(*)::int c from api.site_drift'))[0].c, 5, '中心负责人看全部');

  // 读回只有 Worker 能调
  await raises(/不能执行/, () => call(H, 'select * from site_scan_due()'));
  await raises(/不能执行/, () => call(H, "select site_scan_save($1,'[]'::jsonb,'[]'::jsonb,'[]'::jsonb)", [sha('9')]));
  await raises(/不能执行/, () => call(H, "select site_commits_save('[]'::jsonb)"));
}

// ---------- 二、这一轮：站点上补齐两条、论文出处改了；直接改 main 的提交在协助群通报 ----------
const files2 = [
  file(paths1[3], 'f', { title: 'A Demo Paper', venue: 'EMNLP', year: '2026', link: 'https://example.org/demo-paper', type: 'Conference' }),
  file('content/people/gone-three.yml', '3', { name: 'Gone Three', nameZh: '虚构丙', category: 'Intern' }),
];
const paths2 = [...paths1, 'content/people/gone-three.yml'];
{
  // 网站上有、档案没填条目的：人事岗一键对上；没有权限的不行
  const un = await one("select id from site_drift where kind='person_unlinked' and state='open'");
  await raises(/人事岗或中心负责人/, () => call(M, 'select site_drift_link($1)', [un.id]));
  // 人事岗先把「网站上多的人」核对掉（网站上是校外访问学者，不进档案）
  const extra = await one("select id from site_drift where kind='person_extra'");
  await call(H, 'select site_drift_done($1,$2)', [extra.id, '网站上这条是访问学者，不进档案']);
  eq((await one("select state, done_by from site_drift where id=$1", [extra.id])).state, 'done', '核对过的关掉');

  await raises(/不能直接对上/, async () => call(H, 'select site_drift_link($1)', [(await one("select id from site_drift where kind='person_missing'")).id]));
  await call(H, 'select site_drift_link($1)', [un.id]);
  eq((await one('select site_person_slug s from person where id=$1', [P2])).s, 'unlinked-two', '对上后档案填好条目');
  const commits = [
    direct1,
    { sha: sha('2'), message: 'Update team page with CMS', author: 'cms-writer', date: '2026-12-02T02:00:00Z', url: 'https://github.com/demo/site/commit/2' },
    { sha: sha('3'), message: 'People: update Demo（正则网站改动第 12 号）', author: 'zhengze-bot', date: '2026-12-02T03:00:00Z', url: 'https://github.com/demo/site/commit/3' },
    { sha: sha('4'), message: 'news: 组内宣传第 3 号（zh）', author: 'zhengze-bot', date: '2026-12-02T04:00:00Z', url: 'https://github.com/demo/site/commit/4' },
    { sha: sha('5'), message: 'Merge pull request #9 from demo/site/paper-add-12\n\nPublications: add', author: 'site-maintainer', date: '2026-12-02T05:00:00Z', url: 'https://github.com/demo/site/pull/9' },
    { sha: sha('6'), message: 'deploy: build', author: 'github-actions[bot]', date: '2026-12-02T06:00:00Z', url: 'https://github.com/demo/site/commit/6' },
  ];
  const r = await oneSrv('select site_scan_save($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb) as n',
    [sha('8'), JSON.stringify(paths2), JSON.stringify(files2), JSON.stringify(commits)]);
  ok(Number(r.n) >= 1, '重新对照');
  eq((await oneSrv("select count(*)::int c from site_drift where state='open' and kind='person_unlinked'")).c, 0, '填上网站条目后自动消掉');
  eq((await oneSrv("select count(*)::int c from site_drift where state='open' and kind='person_missing'")).c, 0, '网站上补了条目后自动消掉');
  eq((await oneSrv("select count(*)::int c from site_drift where state='open' and kind='person_extra'")).c, 0, '核对过、内容没变的不再提');
  const pd = await one("select diffs from site_drift where state='open' and kind='paper_diff'");
  eq(pd.diffs.venue, { 网站: 'EMNLP', 正则: 'ACL' }, '论文出处对不上，两边都记下');
  eq((await call(M, 'select count(*)::int c from api.site_drift'))[0].c, 1, '本单元的论文待核对给负责人');
  eq((await one('select count(*)::int c from my_todo_all where user_id=$1 and kind=$2', [M, 'site_paper_check'])).c, 1, '单元负责人收到论文待核对');

  // 直接改 main 的只报不是正则提的那一条；机器人、合并正则分支、正则自己的提交都不报
  const msg = await one("select payload->>'text' t from feishu_outbox where target='assist' order by id desc limit 1");
  ok(/^中心网站有 1 处不是正则提的改动/.test(msg.t), '只算 1 处');
  ok(msg.t.includes('2222222') && msg.t.includes('cms-writer'), '通报里有那条提交');
  ok(!msg.t.includes('1111111') && !msg.t.includes('zhengze-bot'), '基线的、正则自己的不报');
  eq((await oneSrv("select count(*)::int c from site_direct")).c, 2, '两条不是正则提的提交记下来');
}

// ---------- 三、再读一遍：没有新的提交就不重复通报 ----------
{
  const r = await oneSrv('select site_scan_save($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb) as n',
    [sha('7'), JSON.stringify(paths2), JSON.stringify([]), JSON.stringify([direct1])]);
  ok(Number(r.n) >= 1, '没有变化也照常对照');
  eq((await oneSrv("select count(*)::int c from feishu_outbox where target='assist' and payload->>'text' like '%不是正则提的改动%'")).c, 1, '同一条提交只通报一次');
}

// ---------- 四、两边改哪一边都行；核对过的不再提，内容再变才重新提 ----------
{
  const id = (await one("select id from site_drift where state='open' and kind='paper_diff'")).id;
  // 研究单元负责人核对：先让另一位成员来，应被拒
  await raises(/研究单元负责人或中心负责人/, () => call(M2, "select site_drift_done($1)", [id]));
  await raises(/研究单元负责人或中心负责人/, () => call(H, "select site_drift_done($1)", [id]));
  await call(M, 'select site_drift_done($1)', [id]);
  // 再读一遍，内容没变：不再提
  await oneSrv('select site_scan_save($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb)',
    [sha('7'), JSON.stringify(paths2), JSON.stringify([]), JSON.stringify([])]);
  eq((await oneSrv("select count(*)::int c from site_drift where state='open' and kind='paper_diff'")).c, 0, '核对过的不再提');

  // 网站上又改成 NAACL：内容变了，重新提
  await oneSrv('select site_scan_save($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb)',
    [sha('7'), JSON.stringify(paths2),
      JSON.stringify([file(paths1[3], '4', { title: 'A Demo Paper', venue: 'NAACL', year: '2026', link: 'https://example.org/demo-paper' })]),
      JSON.stringify([])]);
  const again = await one("select diffs from site_drift where state='open' and kind='paper_diff'");
  eq(again.diffs.venue, { 网站: 'NAACL', 正则: 'ACL' }, '内容再变重新提');

  // 在正则里改成果：两边一致后自动关掉，不用点
  await q("update achievement set venue='NAACL' where id=$1", [A1]);
  await oneSrv('select site_scan_save($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb)',
    [sha('7'), JSON.stringify(paths2), JSON.stringify([]), JSON.stringify([])]);
  const closed = await one("select state, done_at, done_by from site_drift where kind='paper_diff' order by found_at desc limit 1");
  eq([closed.state, closed.done_by], ['done', null], '改成果后两边一致，自动关掉');
}

// ---------- 五、改时间后该读；不读时不取文件和提交 ----------
{
  await q("update site_scan set at = now() - interval '7 hours' where id=1");
  eq((await oneSrv('select due from site_scan_due()')).due, true, '过了 site_scan_hours 又该读');
  eq((await oneSrv('select sha from site_scan_due()')).sha, sha('7'), '记着上次 main 的提交');
  eq((await oneSrv('select count(*)::int c from jsonb_array_elements((select known from site_scan_due()))')).c, 6, '已知 6 个条目');
}

// ---------- 六、网站文件删掉了：档案里填的条目找不到，进待办 ----------
{
  const paths3 = paths2.filter((p) => p !== 'content/people/display-one.yml');
  await oneSrv('select site_scan_save($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb)',
    [sha('6'), JSON.stringify(paths3), JSON.stringify([]), JSON.stringify([])]);
  const missing = await one("select diffs, title from site_drift where state='open' and kind='person_missing' and slug='display-one'");
  ok(missing && /display-one 在网站上找不到/.test(missing.title), '网站删了条目，档案对不上进待办');
}

// ---------- 七、Worker 读回：解析 yml 的顶层键，只取变过的文件 ----------
{
  const W = await import('../worker/src/index.ts');
  const f = W.siteYamlFields('id: zhengze-1\nname: "Display One"\nnameZh: 虚构甲\nauthors:\n  - 张三\n  - "Roe, Jr."\ntags: []\nleftAt:\n# 注释\norder: 9000\n');
  eq([f.name, f.nameZh, f.order], ['Display One', '虚构甲', '9000'], '去掉引号，数字照原样');
  eq(f.authors, ['张三', 'Roe, Jr.'], '数组按项读');
  eq([f.tags, f.leftAt], [[], null], '空数组、空值');
  ok(!('注释' in f), '注释不算键');

  const calls = [];
  const runW = async (_uid, sql, p) => {
    calls.push({ sql, p });
    if (sql.includes('site_scan_due')) return [{ due: true, sha: null, known: [] }];
    return [{ n: 3 }];
  };
  const tree = { sha: sha('a'), tree: [
    { path: 'content/people/demo-x.yml', type: 'blob', sha: sha('b') },
    { path: 'content/people/README.md', type: 'blob', sha: sha('c') },
  ] };
  const go = async (url) => {
    if (url.includes('/git/trees/main')) return { ok: true, status: 200, json: async () => tree };
    if (url.includes(`/git/blobs/${sha('b')}`)) return { ok: true, status: 200, json: async () => ({ content: Buffer.from('name: Demo X\nnameZh: 虚构丁\ncategory: Intern\n').toString('base64') }) };
    if (url.includes('/commits')) return { ok: true, status: 200, json: async () => [{
      sha: sha('d'), html_url: 'https://github.com/demo/site/commit/d',
      author: { login: 'site-admin' }, commit: { message: 'CMS edit', author: { name: 'site-admin', date: '2026-12-03T00:00:00Z' } } }] };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const read = await W.siteReadSync({ GITHUB_NEWS_REPO: 'demo/site', GITHUB_NEWS_TOKEN: 'demo-token' }, runW, go);
  eq(read, 3, '返回这轮待核对的条数');
  const save = calls.find((c) => c.sql.includes('site_scan_save'));
  const [, pathsArg, filesArg, commitsArg] = save.p;
  eq(JSON.parse(pathsArg), ['content/people/demo-x.yml'], '只认 content/people、content/publications 下的 yml');
  eq(JSON.parse(filesArg), [{ path: 'content/people/demo-x.yml', sha: sha('b'), fields: { name: 'Demo X', nameZh: '虚构丁', category: 'Intern' } }], '只取这一个文件的内容');
  eq(JSON.parse(commitsArg)[0], { sha: sha('d'), message: 'CMS edit', author: 'site-admin', date: '2026-12-03T00:00:00Z', url: 'https://github.com/demo/site/commit/d' }, '带上最近的提交');

  // 目录没取全、文件或提交读不出来：整轮作罢，不写库（免得把没读到的当成网站删了，或把旧提交当新的通报）
  for (const broken of ['/git/trees/', '/git/blobs/', '/commits']) {
    const c2 = [];
    await raises(/失败/, () => W.siteReadSync({ GITHUB_NEWS_REPO: 'demo/site', GITHUB_NEWS_TOKEN: 'demo-token' },
      async (_u, sql) => { c2.push(sql); return [{ due: true, sha: null, known: [] }]; },
      async (url) => url.includes(broken) ? { ok: false, status: 500, json: async () => ({ message: 'x' }) } : go(url)));
    ok(!c2.some((s) => s.includes('site_scan_save')), `${broken} 失败时不写库`);
  }
  // 折行的题目接成一句；引号里的写法
  eq(W.siteYamlFields("title: >-\n  A Long\n  Title\nvenue: 'It''s'\nlink: https://example.org/a#b\nname: Demo\n  Name\nauthors:\n- 甲\n- 乙\n"),
    { title: 'A Long Title', venue: "It's", link: 'https://example.org/a#b', name: 'Demo Name', authors: ['甲', '乙'] }, '折行、引号、顶格的数组');

  // 不到时间：只问一次，不读目录、不读文件
  let asked = 0;
  const none = await W.siteReadSync({ GITHUB_NEWS_REPO: 'demo/site', GITHUB_NEWS_TOKEN: 'demo-token' },
    async () => { asked++; return [{ due: false }]; }, async () => { throw new Error('不该读 GitHub'); });
  eq([none, asked], [0, 1], '不到时间不读');
  // 没设仓库或令牌：不读
  eq(await W.siteReadSync({}, async () => { throw new Error('不该读库'); }, async () => { throw new Error('不该读 GitHub'); }), 0, '没设令牌不读');
}

// ---------- 八、少误报、少刷屏 ----------
{
  const scan = (files = [], commits = []) => oneSrv('select site_scan_save($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb) as n',
    [sha('5'), JSON.stringify(paths2), JSON.stringify(files), JSON.stringify(commits)]);
  const openDiff = () => one("select diffs, baseline from site_drift where state='open' and kind='person_diff' and slug='display-one'");
  const p1 = (more) => file(paths1[0], '7', { name: 'Display One', nameZh: '虚构甲', category: 'Researcher', ...more });
  await scan([p1({ category: 'PhD' })]);
  eq(await openDiff(), undefined, '网站类别是学籍（PhD）的不和身份比');
  await scan([{ ...p1({ category: 'Intern' }), sha: sha('8') }]);
  eq((await openDiff()).diffs.category, { 网站: 'Intern', 正则: 'Researcher' }, '身份类别不一致的报');
  eq((await one("select count(*)::int c from my_todo_all where user_id=$1 and kind='site_person_check' and obj_id=$2", [H, P1])).c, 1, '新出现的单独一条待办');
  // 还没核对时网站又改了：换成现在的值，不留旧的
  await scan([{ ...p1({ category: 'RA' }), sha: sha('9') }]);
  eq((await openDiff()).diffs.category, { 网站: 'RA', 正则: 'Researcher' }, '开着的待核对跟着更新');
  eq((await one("select count(*)::int c from site_drift where state='open' and slug='display-one'")).c, 1, '不重复开');
  // 正则自己的 PR 还没合并：先不比
  await q("insert into site_change(kind,obj_kind,obj_id,state) values('person_rank','person',$1,'pr_open')", [P1]);
  await scan();
  eq(await openDiff(), undefined, '正则的网站 PR 没合并时不报');
  // 很旧的提交又读到：不再通报
  const old = { sha: sha('e'), message: 'old hand edit', author: 'site-admin', date: '2026-01-02T00:00:00Z', url: 'https://github.com/demo/site/commit/e' };
  await scan([], [old]);
  eq((await one('select count(*)::int c from site_direct where sha=$1', [sha('e')])).c, 0, '30 天以前的提交不记不报');
  ok((await one("select 'siteReadSync' = any(cron_hourly_worker()) and 'chatSync' = any(cron_hourly_worker()) ok")).ok, '定时任务登记了，原有的还在');
}

console.log(`${n} passed, 0 failed`);
