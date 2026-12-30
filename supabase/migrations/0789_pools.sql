-- 0789 投稿池做成常规的一套：一个会的一轮是一个投稿池，几个池子可以同时开着（中心负责人 2026-12-30）
--   以前只办得了 ARR：只认一轮「本轮」，方向、重投规则、四步、检查各项都写死，名额只有一份，换会只写一句建议。
--   一、沿用原来的表，不另建一套：arr_cycle 一行就是一个投稿池，arr_registration 是申请，arr_claim 是担保人或互审人，arr_check 是投前检查。
--       这样做是因为已有的申请、担保、检查和编号一行都不用搬，地址、接口和智能体调用照旧；另建一套就要两边同步，或者搬动正在用的数据。
--       新加的列默认值就是 ARR 的规则，以前的轮次不用补。每个池子各有几行的（名额、检查清单）另放 arr_pool_cap、arr_pool_item。
--   二、同一个会只有最近开的那一轮能办；开新一轮，这个会上一轮没决定的申请随之结束，别的会不受影响。arr_current() 仍是 ARR 的本轮，
--       接口里不写投稿池的，就是它。
--   三、规则在开池子时定，可以从以前的池子或预设带出：各个日期、时区、名额、方向、检查各项、重投规则、官方链接。只有中心负责人能开和改；
--       ARR 仍可以由人事岗在设置里开启新一轮，规则照上一轮。
--   四、步骤是同一套：允许投稿、定审稿的人、取号、投前检查。第 2 步 ARR 是担保人（从登记过资格的人里派），ICML 是互审人（从作者里有审稿资格的人里定），不需要的会跳过；
--       第 3、4 步可以关。谁能办哪一步，和以前一样。
--   五、作者的审稿资格由申请人填、中心负责人通过时确认，正则核对不了，只核对填的前后一致和篇数。
--   六、换会：目标会有开着的池子，就把题目、作者、联系人和研究单元带过去，成为那边一份待决定的新申请，和原来的那份互相连着；
--       原来的留着决定和理由。没有开着的，照旧只写建议。以前已经建议换会的，池子开了以后可以再转。带过去的缺哪几项，补齐以前不能通过。
--   七、谁看得到：和以前一样，按池子分开。要盯名额的作者，只看得到盯着他的那几个池子（ARR 的照旧看全部轮次）。
--   八、不加待办，不加通知：ARR 分配担保人的那条私信照旧，别的池子不发；担保得币也只算 ARR 的。
--   九、现有申请的内容不改，只把 ARR 各轮显示的名字写成「ARR 2027 年 1 月」这样，编号（name）不变。
--   ICML 2027 的规则作为预设放进来（https://icml.cc/Conferences/2027/CallForPapers，2026-12-29 核对），不替中心负责人开池子。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/unit-owner.md、director.md、hr.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0789：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、表 ----------
alter table arr_cycle add column if not exists title text check (length(title) between 1 and 30);   -- 显示的名字；空的就是 name
alter table arr_cycle add column if not exists venue text not null default 'ARR' check (length(venue) between 1 and 20);
alter table arr_cycle add column if not exists abstract_at timestamptz;                  -- 摘要截止；过了作者不能增减
alter table arr_cycle add column if not exists dates jsonb not null default '[]';        -- 别的日期 [{label, when}]，when 是北京时间，照原样显示
alter table arr_cycle add column if not exists tracks text[] not null default '{}';      -- 可选的方向；空的由申请人自己写
alter table arr_cycle add column if not exists links jsonb not null default '[]';        -- 官方链接 [{label, url}]
alter table arr_cycle add column if not exists note text check (length(note) <= 1000);   -- 规则说明，申请人看得到
alter table arr_cycle add column if not exists resub_rule text not null default 'arr' check (resub_rule in ('arr', 'none'));
alter table arr_cycle add column if not exists reviewer_mode text not null default 'registry' check (reviewer_mode in ('registry', 'author', 'none'));
alter table arr_cycle add column if not exists reviewer_cap int not null default 2 check (reviewer_cap between 1 and 50);
alter table arr_cycle add column if not exists need_number boolean not null default true;
alter table arr_cycle add column if not exists need_check boolean not null default true;
alter table arr_cycle add column if not exists author_cap int default 20 check (author_cap > 0);   -- 每人最多几篇
alter table arr_cycle add column if not exists first_cap int default 5 check (first_cap > 0);      -- 第一作者和共同一作最多几篇
alter table arr_cycle add column if not exists serve_from int check (serve_from > 0);              -- 几篇起须报名审稿
alter table arr_cycle add column if not exists inelig_cap int check (inelig_cap > 0);              -- 没有审稿资格的作者最多几篇
alter table arr_cycle add column if not exists none_cap int check (none_cap > 0);                  -- 作者都没有资格的稿子，每人最多几篇
create or replace trigger audit after insert or update or delete on arr_cycle for each row execute function trg_audit();

-- 这个池子盯哪几位作者、各几篇。arr_tracked 是作者本人的一行（名字、别的写法）；它的 cap、active 仍是 ARR 本轮的
create table if not exists arr_pool_cap (
  id         uuid primary key default gen_random_uuid(),
  cycle      text not null references arr_cycle(name),
  tracked_id uuid not null references arr_tracked(id),
  cap        int not null check (cap between 1 and 100),
  unique (cycle, tracked_id)
);
-- 这个池子自己的检查清单。一项都没有的 ARR 轮次，用 arr_check_item 那一份
create table if not exists arr_pool_item (
  id         uuid primary key default gen_random_uuid(),
  cycle      text not null references arr_cycle(name),
  code       text not null,
  ord        int not null,
  label      text not null check (length(label) between 1 and 40),
  explain    text not null default '' check (length(explain) <= 300),
  resub_only boolean not null default false,
  source     text,
  unique (cycle, code)
);
create table if not exists arr_preset (code text primary key, ord int not null, rules jsonb not null);
select seal('arr_pool_cap', 'arr_pool_item', 'arr_preset');
create or replace trigger audit after insert or update or delete on arr_pool_cap  for each row execute function trg_audit();
create or replace trigger audit after insert or update or delete on arr_pool_item for each row execute function trg_audit();

alter table arr_registration add column if not exists from_id uuid references arr_registration(id);   -- 从哪一份换会过来
create unique index if not exists arr_reg_from on arr_registration (from_id) where from_id is not null and status in ('pending', 'approved', 'returned');
alter table arr_registration alter column track drop not null;    -- 换会带过来、还没补的
alter table arr_registration alter column resub drop not null;
alter table arr_reg_author add column if not exists eligible boolean;   -- 有没有审稿资格，申请人填

-- 预设：开池子时带出来，可以改
insert into arr_preset (code, ord, rules) values
('ARR', 1, jsonb_build_object('venue', 'ARR', 'tz', 'AoE', 'resub', 'arr', 'reviewer', 'registry', 'reviewer_cap', 2, 'number', true, 'check', true, 'author_cap', 20, 'first_cap', 5,
  'links', '[{"label":"ARR 征稿说明","url":"https://aclrollingreview.org/cfp"}]'::jsonb,
  'tracks', to_jsonb(array['Clinical and Biomedical Applications', 'Computational Social Science and Cultural Analytics', 'Dialogue and Interactive Systems', 'Discourse and Pragmatics', 'Efficient Methods for NLP', 'Ethics, Bias, and Fairness', 'Generation',
    'Human-Centered NLP and Human-AI Interaction', 'Information Extraction', 'Information Retrieval and Text Mining', 'Interpretability and Analysis of Models for NLP', 'Language Diversity and NLP for Low-resourced Languages', 'Language Modeling',
    'Linguistic Theories, Cognitive Modeling, and Psycholinguistics', 'Machine Learning for NLP', 'Machine Translation', 'Multilingualism and Cross-Lingual NLP', 'Multimodality and Language Grounding to Vision, Robotics and Beyond', 'NLP and Code Models',
    'NLP and Symbolic Reasoning', 'NLP Applications', 'Phonology, Morphology, and Word Segmentation', 'Question Answering', 'Resources and Evaluation', 'Semantics: Lexical and Sentence-Level', 'Sentiment Analysis, Stylistic Analysis, and Argument Mining',
    'Speech Recognition, Text-to-Speech and Spoken Language Understanding', 'Summarization', 'Syntax: Tagging, Chunking and Parsing', 'Theme Track']))),
('ICML', 2, jsonb_build_object('venue', 'ICML', 'title', 'ICML 2027', 'tz', 'AoE', 'abstract', '2027-01-14 23:59', 'deadline', '2027-01-22 23:59', 'closes_on', '2027-01-12', 'resub', 'none', 'reviewer', 'author', 'reviewer_cap', 6,
  'number', true, 'check', true, 'author_cap', 20, 'serve_from', 3, 'inelig_cap', 2, 'none_cap', 1,
  'dates', '[{"label":"建好 OpenReview 账号","when":"2027-01-01 19:59 前"},{"label":"开放投稿","when":"2027-01-08"},{"label":"交投稿费","when":"2027-01-29 19:59 前"},{"label":"互审","when":"2027-02-24 到 2027-03-16"}]'::jsonb,
  'links', '[{"label":"ICML 2027 征稿说明","url":"https://icml.cc/Conferences/2027/CallForPapers"}]'::jsonb,
  'note', E'每人最多 20 篇。每篇要从作者里定一位有审稿资格的互审人，一个人最多 6 篇。\n有资格：2027 年 1 月 14 日前至少有一篇论文被这些会议或期刊录用：ICML、NeurIPS、ICLR、UAI、AISTATS、JMLR、TMLR、ACL、EMNLP、EACL、NAACL、IJCNLP-AACL（都含 Findings）、CL、TACL、COLM、CVPR、ICCV、ECCV、TPAMI、AAAI、IJCAI、JAIR、3DV、ICRA、IROS、RSS、CoRL、KDD、COLT。\n没有资格的作者最多 2 篇；作者都没有资格的稿子，每人最多 1 篇。署名 3 篇以上的作者须担任审稿人。\n每篇投稿费 20 美元。没有综述这一类。',
  'items', '[{"label":"页数和模板","explain":"正文不超过 8 页，用 ICML 2027 官方模板；参考文献、影响声明和附录不限页，和正文放在同一个文件里。"},
    {"label":"影响声明","explain":"有单独一节 Impact Statement，放在参考文献之前。"},{"label":"AI 使用声明","explain":"有 AI Disclosure Statement，如实写了怎么用的。"},
    {"label":"匿名","explain":"正文、附录和链接里看不出作者是谁，没有写明正在投 ICML。"},{"label":"作者名单","explain":"作者已经定下；摘要截止以后不能增减，只能调先后。"},
    {"label":"互审人","explain":"投稿表里填的就是中心定的这位，本人知道要在 2 月 24 日到 3 月 16 日审稿。"},{"label":"没有写给机器看的话","explain":"没有藏着给审稿模型的指令。"},
    {"label":"没有一稿多投","explain":"没有相同或大体相同的稿子同时在别处审，或已经发表。"},{"label":"投稿费","explain":"知道每篇 20 美元，北京时间 1 月 29 日 19:59 前要交，不交会被直接拒稿。"}]'::jsonb))
on conflict (code) do update set ord = excluded.ord, rules = excluded.rules;

-- 以前的轮次：显示的名字前面加「ARR」，方向的清单照原来页面上的那一份。只补一次
update arr_cycle set title = case when name ~* '^ARR' then name else left('ARR ' || name, 30) end, tracks = array(select jsonb_array_elements_text(p.rules->'tracks') from arr_preset p where p.code = 'ARR')
  where title is null and venue = 'ARR';

-- ---------- 二、哪个池子、能不能办 ----------
create or replace function arr_current() returns text language sql stable security definer set search_path = public as $$
  select name from arr_cycle where venue = 'ARR' order by opened_at desc, name desc limit 1 $$;
create or replace function arr_title(p_cycle text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(title, name) from arr_cycle where name = p_cycle), p_cycle) $$;
create or replace function arr_is(p_cycle text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select venue = 'ARR' from arr_cycle where name = p_cycle), false) $$;
-- 还能办的：这个会最近开的一轮
create or replace function arr_live(p_cycle text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select c.name = (select x.name from arr_cycle x where lower(x.venue) = lower(c.venue) order by x.opened_at desc, x.name desc limit 1) from arr_cycle c where c.name = p_cycle), false) $$;
-- 按写的名字找池子：编号、显示的名字都认；只写会议的，是这个会能办的那一轮
create or replace function arr_find_pool(p text) returns text language sql stable security definer set search_path = public as $$
  select name from arr_cycle c where arr_norm(p) <> '' and (arr_norm(p) in (arr_norm(name), arr_norm(title)) or (arr_norm(p) = arr_norm(venue) and arr_live(name)))
  order by (arr_norm(p) = arr_norm(name)) desc, arr_live(name) desc, opened_at desc limit 1 $$;
-- 换会能转进去的：写的就是它，能办，还没截稿
create or replace function arr_open_pool(p text, p_not text default null) returns text language sql stable security definer set search_path = public as $$
  select c.name from arr_cycle c where c.name = arr_find_pool(p) and c.name is distinct from p_not and arr_live(c.name) and c.month is not null and app_now() <= c.deadline $$;
-- 要不要问每位作者有没有审稿资格
create or replace function arr_asks(c arr_cycle) returns boolean language sql stable set search_path = public as $$
  select c.reviewer_mode = 'author' or c.inelig_cap is not null or c.none_cap is not null $$;
create or replace function arr_watch(p_cycle text) returns table (id uuid, person_id uuid, name text, cap int, aliases text[]) language sql stable security definer set search_path = public as $$
  select t.id, t.person_id, coalesce(p.name, t.name), w.cap, t.aliases from arr_pool_cap w join arr_tracked t on t.id = w.tracked_id left join person p on p.id = t.person_id where w.cycle = p_cycle $$;
create or replace function arr_items(p_cycle text) returns table (code text, ord int, label text, explain text, resub_only boolean, source text) language sql stable security definer set search_path = public as $$
  select i.code, i.ord, i.label, i.explain, i.resub_only, i.source from arr_pool_item i where i.cycle = p_cycle
  union all select i.code, i.ord, i.label, i.explain, i.resub_only, i.source from arr_check_item i where arr_is(p_cycle) and not exists (select 1 from arr_pool_item x where x.cycle = p_cycle) $$;

-- ARR 的上一轮、下一轮只看 ARR，别的会的年月不算
create or replace function arr_next(p_month date) returns date language sql stable security definer set search_path = public as $$
  select min(m) from (select (x || '-01')::date as m from path_param, jsonb_array_elements_text(value) x where key = 'arr_schedule'
    union select month from arr_cycle where month is not null and venue = 'ARR') s where m > p_month $$;
create or replace function arr_before(p_month date) returns date language sql stable security definer set search_path = public as $$
  select max(m) from (select (x || '-01')::date as m from path_param, jsonb_array_elements_text(value) x where key = 'arr_schedule'
    union select month from arr_cycle where month is not null and venue = 'ARR') s where m < p_month $$;

-- ---------- 三、谁看得到：按池子分 ----------
create or replace function arr_pool_all(p_cycle text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() = 'director' or ((p_cycle is null or arr_is(p_cycle)) and arr_all())
    or (app_role() is not null and exists (select 1 from arr_watch(p_cycle) w join person p on p.id = w.person_id where p.user_id = app_uid())), false) $$;
create or replace function arr_pool_outside(p_cycle text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(arr_pool_all(p_cycle) or has_perm('budget.evaluate'), false) $$;
-- 每个池子都看得全的：审计和事件记录不分池子，只给这样的人
create or replace function arr_all_pools() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() = 'director' or (arr_all() and not exists (select 1 from arr_cycle c where not arr_pool_all(c.name))), false) $$;
create or replace function arr_can_edit(r arr_registration) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case when r.project_id is null then arr_pool_outside(r.cycle)
    else app_role() = 'director' or exists (select 1 from project p where p.id = r.project_id and p.owner_id = app_uid()) end, false) $$;
create or replace function arr_can_see(r arr_registration) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_role() is not null and (arr_pool_all(r.cycle) or arr_can_edit(r)
    or exists (select 1 from arr_reg_author a join person p on p.id = a.person_id where a.reg_id = r.id and p.user_id = app_uid())), false) $$;
select pg_temp.fn_sub('object_event_visible(text,uuid)', 'or arr_all())', 'or arr_all_pools())');

-- 现有的申请用的名额：照设置里现在的，记到这一轮上。只在刚建表时补
do $do$
begin
  if not exists (select 1 from arr_pool_cap) then
    insert into arr_pool_cap (cycle, tracked_id, cap) select c.name, t.id, t.cap from arr_cycle c, arr_tracked t
      where t.active and c.venue = 'ARR' and (c.name = arr_current() or exists (select 1 from arr_registration r where r.cycle = c.name));
  end if;
end $do$;

-- ---------- 四、算问题 ----------
-- 同一位作者：系统里的、要盯的按编号认，别的按名字认
create or replace function arr_same(a arr_reg_author, b arr_reg_author) returns boolean language sql immutable set search_path = public as $$
  select case when coalesce(a.person_id, a.tracked_id) is not null then coalesce(coalesce(a.person_id, a.tracked_id) in (b.person_id, b.tracked_id), false)
    else b.person_id is null and b.tracked_id is null and arr_norm(a.name) = arr_norm(b.name) end $$;
create or replace function arr_none_eligible(p_reg uuid) returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from arr_reg_author where reg_id = p_reg and eligible is distinct from false) $$;

create or replace function arr_reg_issues(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r arr_registration; cy arr_cycle; mon date; s submission; sc numeric; pc date; nx date; out jsonb := '[]'; x record; miss jsonb; none boolean;
begin
  select * into r from arr_registration where id = p_id;
  if not found or r.status not in ('pending', 'approved', 'returned') then return out; end if;
  select * into cy from arr_cycle where name = r.cycle;
  mon := cy.month;
  -- 换会带过来还没补齐的，或池子后来多问的
  miss := to_jsonb(array_remove(array[case when r.track is null then 'track' end, case when r.resub is null then 'resub' end,
    case when arr_asks(cy) and exists (select 1 from arr_reg_author where reg_id = r.id and eligible is null) then 'eligible' end], null));
  if miss <> '[]' then out := out || jsonb_build_object('code', 'missing', 'block', true, 'what', miss); end if;
  if cy.resub_rule = 'arr' then
    if r.resub then
      select * into s from submission where id = r.prev_id;
      sc := coalesce(s.ac_overall, r.prev_score); pc := coalesce(s.cycle, r.prev_cycle); nx := arr_next(pc);
      if sc <= 1 or (r.project_id is not null and exists (select 1 from submission y where y.project_id = r.project_id and y.relation = 'self' and arr_venue(y.venue) and y.cycle < mon and y.ac_overall <= 1)) then
        out := out || jsonb_build_object('code', 'score1', 'block', true);
      elsif sc <= 1.5 and (nx is null or mon <= nx) then
        out := out || jsonb_build_object('code', 'score15', 'block', true, 'prev', to_char(pc, 'YYYY-MM'));
      elsif sc is null then out := out || jsonb_build_object('code', 'no_score', 'block', false); end if;
      if s.status = 'withdrawn' then out := out || jsonb_build_object('code', 'prev_withdrawn', 'block', false); end if;
    elsif r.project_id is not null and r.resub is not null then
      s := arr_prev(r.project_id, mon);
      if s.id is not null then out := out || jsonb_build_object('code', 'not_resub', 'block', false, 'prev', to_char(s.cycle, 'YYYY-MM'), 'score', s.ac_overall); end if;
    end if;
  end if;
  for x in select a.name, coalesce(t.cap, cy.author_cap) as cap, (a.ord = 1 or a.joint) as lead,
      arr_count(k.id, r.cycle, '{approved}', false, r.id) as n, arr_count(k.id, r.cycle, '{approved,pending}', false, r.id) + 1 as m,
      arr_count(k.id, r.cycle, '{approved}', true, r.id) as fn, arr_count(k.id, r.cycle, '{approved,pending}', true, r.id) + 1 as fm
    from arr_reg_author a cross join lateral (select coalesce(a.person_id, a.tracked_id) as id) k
      left join arr_watch(r.cycle) t on k.id in (t.person_id, t.id) where a.reg_id = r.id and k.id is not null order by a.ord
  loop
    if x.n >= x.cap then out := out || jsonb_build_object('code', 'cap', 'block', true, 'who', x.name, 'n', x.n, 'cap', x.cap);
    elsif x.m > x.cap then out := out || jsonb_build_object('code', 'cap_tight', 'block', false, 'who', x.name, 'n', x.m, 'cap', x.cap); end if;
    if x.lead and x.fn >= cy.first_cap then out := out || jsonb_build_object('code', 'first', 'block', true, 'who', x.name, 'n', x.fn, 'cap', cy.first_cap);
    elsif x.lead and x.fm > cy.first_cap then out := out || jsonb_build_object('code', 'first_tight', 'block', false, 'who', x.name, 'n', x.fm, 'cap', cy.first_cap); end if;
  end loop;
  -- 问审稿资格的会：按填的核对
  if arr_asks(cy) then
    none := arr_none_eligible(r.id);
    if none then out := out || jsonb_build_object('code', 'none_elig', 'block', false, 'cap', cy.none_cap); end if;
    for x in select a.name, a.eligible, coalesce(a.person_id, a.tracked_id) as key, z.* from arr_reg_author a cross join lateral (
        select count(*) filter (where q.status = 'approved')::int as n, count(*)::int + 1 as m, coalesce(bool_or(q.status = 'approved' and b.eligible <> a.eligible), false) as clash,
          count(*) filter (where q.status = 'approved' and none and arr_none_eligible(q.id))::int as nn, (count(*) filter (where none and arr_none_eligible(q.id)))::int + 1 as nm
        from arr_registration q join arr_reg_author b on b.reg_id = q.id where q.cycle = r.cycle and q.id <> r.id and q.status in ('approved', 'pending') and arr_same(a, b)) z
      where a.reg_id = r.id order by a.ord
    loop
      if x.clash then out := out || jsonb_build_object('code', 'clash', 'block', true, 'who', x.name); end if;
      if x.key is null and x.n >= cy.author_cap then out := out || jsonb_build_object('code', 'cap', 'block', true, 'who', x.name, 'n', x.n, 'cap', cy.author_cap); end if;
      if not x.eligible and x.n >= cy.inelig_cap then out := out || jsonb_build_object('code', 'inelig', 'block', true, 'who', x.name, 'n', x.n, 'cap', cy.inelig_cap);
      elsif not x.eligible and x.m > cy.inelig_cap then out := out || jsonb_build_object('code', 'inelig_tight', 'block', false, 'who', x.name, 'n', x.m, 'cap', cy.inelig_cap); end if;
      if none and x.nn >= cy.none_cap then out := out || jsonb_build_object('code', 'none', 'block', true, 'who', x.name, 'n', x.nn, 'cap', cy.none_cap);
      elsif none and x.nm > cy.none_cap then out := out || jsonb_build_object('code', 'none_tight', 'block', false, 'who', x.name, 'n', x.nm, 'cap', cy.none_cap); end if;
      if x.n + 1 >= cy.serve_from then out := out || jsonb_build_object('code', 'serve', 'block', false, 'who', x.name, 'n', x.n + 1, 'cap', cy.serve_from); end if;
    end loop;
  end if;
  return out;
end $$;
create or replace function arr_issue_text(p jsonb) returns text language sql immutable as $$
  select case p->>'code'
    when 'missing' then '还没填完：' || (select string_agg(case x when 'track' then '方向' when 'resub' then '是不是重投' else '作者有没有审稿资格' end, '、') from jsonb_array_elements_text(p->'what') x)
    when 'score1' then '以前的版本主审分是 1 分，按 ARR 规定不能再投'
    when 'score15' then format('上一版（%s）主审分是 1.5 分，按 ARR 规定下一轮不能重投，要再隔一轮', p->>'prev')
    when 'cap' then format('%s 这一轮已通过 %s 篇，达到上限 %s 篇', p->>'who', p->>'n', p->>'cap')
    when 'first' then format('%s 这一轮作为第一作者或共同一作已通过 %s 篇，达到上限 %s 篇', p->>'who', p->>'n', p->>'cap')
    when 'clash' then format('%s 的审稿资格，和已通过的另一篇里填的不一样', p->>'who')
    when 'inelig' then format('%s 没有审稿资格，已通过 %s 篇，达到上限 %s 篇', p->>'who', p->>'n', p->>'cap')
    when 'none' then format('%s 已有 %s 篇作者都没有审稿资格的稿子，达到上限 %s 篇', p->>'who', p->>'n', p->>'cap') end $$;
-- 说到别人稿子的，只给看全部的人；自己稿子的问题申请人也看得到
create or replace function arr_issues_for(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by o), '[]') from jsonb_array_elements(arr_reg_issues(p_id)) with ordinality z(x, o)
  where arr_can_see_id(p_id) and (arr_pool_all((select cycle from arr_registration where id = p_id)) or x->>'code' in ('missing', 'score1', 'score15', 'no_score', 'prev_withdrawn', 'not_resub', 'none_elig')) $$;

-- ---------- 五、走到第几步 ----------
create or replace function arr_needs_reviewer(r arr_registration) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select c.reviewer_mode = 'registry' or (c.reviewer_mode = 'author' and not arr_none_eligible(r.id)) from arr_cycle c where c.name = r.cycle), true) $$;
create or replace function arr_step_of(r arr_registration, out step int, out state text) language plpgsql stable security definer set search_path = public as $$
declare k arr_check; cy arr_cycle;
begin
  if r.status in ('pending', 'returned') then step := 1; state := case r.status when 'pending' then 'decide' else 'fix' end; return; end if;
  if r.status <> 'approved' then state := 'closed'; return; end if;
  select * into cy from arr_cycle where name = r.cycle;
  if arr_needs_reviewer(r) and not exists (select 1 from arr_claim c where c.reg_id = r.id and c.status = 'agreed') then step := 2; state := 'sponsor'; return; end if;
  if cy.need_number and arr_number(r) is null then step := 3; state := 'number'; return; end if;
  step := 4;
  if not cy.need_check then state := 'done'; return; end if;
  select * into k from arr_check where reg_id = r.id and status <> 'replaced';
  state := case when k.id is null then 'todo' when k.status = 'returned' then 'check_fix' when k.snapshot is distinct from arr_snapshot(r) then 'changed' when k.status = 'passed' then 'done' else 'checking' end;
end $$;
-- flow：这篇要走的几步。step 仍是 1 到 4，页面按 flow 数是第几步
create or replace function arr_steps(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r arr_registration; s record; k arr_check; cy arr_cycle; dir boolean := coalesce(app_role() = 'director', false); live boolean; open boolean; dl boolean; dl2 boolean; fo text;
begin
  if not arr_can_see_id(p_id) then return null; end if;
  select * into r from arr_registration where id = p_id;
  select * into cy from arr_cycle where name = r.cycle;
  select * into s from arr_step_of(r);
  select * into k from arr_check where reg_id = p_id and status <> 'replaced';
  live := arr_live(r.cycle); open := live and arr_can_edit(r);
  dl := app_now() <= cy.deadline; dl2 := app_now() <= cy.deadline + interval '48 hours';
  fo := arr_forum(r);
  return jsonb_build_object('step', s.step, 'state', s.state, 'number', arr_number(r), 'link', 'https://openreview.net/forum?id=' || fo,
    'flow', to_jsonb(array_remove(array[1, case when arr_needs_reviewer(r) then 2 end, case when cy.need_number then 3 end, case when cy.need_check then 4 end], null)),
    'can_number', coalesce(open and cy.need_number and s.step >= 3 and (dir or dl2), false), 'can_check', coalesce(open and s.state in ('todo', 'changed', 'check_fix') and (dir or dl), false),
    'can_judge', dir and live and cy.need_check and coalesce(s.state in ('checking', 'done'), false),
    'check', case when k.id is not null then jsonb_build_object('status', k.status, 'items', k.items, 'submitted_by', (select name from app_user where id = k.submitted_by), 'submitted_at', k.submitted_at,
      'decided_by', (select name from app_user where id = k.decided_by), 'decided_at', k.decided_at, 'note', k.note) end);
end $$;
create or replace function arr_step_lock(p_id uuid, p_grace interval default interval '0') returns arr_registration language plpgsql security definer set search_path = public as $$
declare r arr_registration; cy arr_cycle;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into r from arr_registration where id = p_id for update;
  if not found or not arr_can_see(r) then raise exception '这份申请不存在，或你没有权限查看' using errcode = '42501'; end if;
  if not arr_can_edit(r) then raise exception '由申请的负责人或中心负责人办' using errcode = '42501'; end if;
  if not arr_live(r.cycle) then raise exception '「%」一轮已经结束', arr_title(r.cycle); end if;
  if r.status <> 'approved' then raise exception '申请通过以后才能办这一步'; end if;
  select * into cy from arr_cycle where name = r.cycle;
  if arr_needs_reviewer(r) and not exists (select 1 from arr_claim where reg_id = p_id and status = 'agreed') then
    raise exception '定了%以后才能办这一步', case cy.reviewer_mode when 'author' then '互审人' else '担保人' end; end if;
  if app_role() is distinct from 'director' and not coalesce(app_now() <= cy.deadline + p_grace, false) then
    raise exception '「%」一轮已经截稿，要改的请找中心负责人', arr_title(r.cycle); end if;
  return r;
end $$;
select pg_temp.fn_sub('record_arr_number(uuid,integer,text)', $x$  if p_number is null or p_number <= 0$x$, $x$  if not (select need_number from arr_cycle where name = r.cycle) then raise exception '这个投稿池不用填投稿编号'; end if;
  if p_number is null or p_number <= 0$x$);
create or replace function submit_arr_check(p_id uuid, p_items text[]) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; s record; miss text;
begin
  r := arr_step_lock(p_id);
  if not (select need_check from arr_cycle where name = r.cycle) then raise exception '这个投稿池不用投前检查'; end if;
  select * into s from arr_step_of(r);
  if s.state = 'number' then raise exception '先填 OpenReview 投稿编号，再提交检查'; end if;
  if s.state = 'checking' then raise exception '已经提交，等中心负责人看'; end if;
  if s.state = 'done' then raise exception '检查已经通过，不用再提交'; end if;
  select string_agg(i.label, '、' order by i.ord) into miss from arr_items(r.cycle) i where (r.resub or not i.resub_only) and i.code <> all (coalesce(p_items, '{}'));
  if miss is not null then raise exception '还有没勾的：%', miss; end if;
  update arr_check set status = 'replaced' where reg_id = p_id and status <> 'replaced';
  insert into arr_check (reg_id, snapshot, items, submitted_by)
    values (p_id, arr_snapshot(r), coalesce((select array_agg(i.code order by i.ord) from arr_items(r.cycle) i where r.resub or not i.resub_only), '{}'), app_uid());
end $$;
select pg_temp.fn_sub('decide_arr_check(uuid,boolean,text)', $x$if r.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', r.cycle;$x$, $x$if not arr_live(r.cycle) then raise exception '「%」一轮已经结束', arr_title(r.cycle);$x$);

-- ---------- 六、开池子、改池子 ----------
-- 名单里手填的名字，正是这个池子要盯的作者：认到本人
create or replace function arr_adopt(p_cycle text) returns void language sql security definer set search_path = public as $$
  update arr_reg_author a set person_id = t.person_id, tracked_id = case when t.person_id is null then t.id end, name = t.name from arr_registration r, arr_watch(p_cycle) t
  where r.id = a.reg_id and r.cycle = p_cycle and a.person_id is null and a.tracked_id is null and arr_norm(a.name) in (select arr_norm(y) from unnest(t.aliases || t.name) y)
    and not exists (select 1 from arr_reg_author b where b.reg_id = a.reg_id and (b.person_id = t.person_id or b.tracked_id = t.id or (b.person_id is null and b.ord < a.ord and arr_norm(b.name) in (select arr_norm(y) from unnest(t.aliases || t.name) y)))) $$;
-- 开新一轮：这个会上一轮没决定的申请随之结束
create or replace function arr_close_round(p_venue text) returns void language plpgsql security definer set search_path = public as $$
declare c record;
begin
  for c in select r.id from arr_registration r join arr_cycle y on y.name = r.cycle where lower(y.venue) = lower(p_venue) and r.status in ('pending', 'returned') loop
    perform center_close('arr_register', c.id, null, 'withdrawn', '新一轮已开启');
    update arr_registration set status = 'expired', updated_at = now() where id = c.id;
  end loop;
end $$;

-- 设置里开启 ARR 新一轮（人事岗）：规则照上一轮，名额照设置里在用的
create or replace function open_arr_cycle(p_name text, p_deadline_on date, p_closes_on date, p_deadline_time text default '23:59', p_tz text default 'AoE') returns void
language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(p_name, '')); z text := coalesce(p_tz, 'AoE'); d timestamptz; o arr_cycle; ti text;
begin
  perform need_perm('people.manage');
  if n = '' then raise exception '请填写轮次名称，例如 2026 年 12 月'; end if;
  if length(n) > 30 then raise exception '轮次名称不得超过 30 个字'; end if;
  ti := case when n ~* '^ARR' then n else left('ARR ' || n, 30) end;
  if exists (select 1 from arr_cycle where name = n or arr_norm(coalesce(title, name)) = arr_norm(ti)) then raise exception '已有名为「%」的轮次', n; end if;
  d := arr_cycle_check(p_deadline_on, p_deadline_time, z, p_closes_on);
  select * into o from arr_cycle where name = arr_current();
  perform arr_close_round('ARR');
  insert into arr_cycle (name, title, opened_by, month, deadline, tz, closes_on, tracks) values (n, ti, app_uid(), date_trunc('month', p_deadline_on)::date, d, z, p_closes_on,
    array(select jsonb_array_elements_text(rules->'tracks') from arr_preset where code = 'ARR'));
  if o.title is not null then
    update arr_cycle set tracks = o.tracks, links = o.links, note = o.note, resub_rule = o.resub_rule, reviewer_mode = o.reviewer_mode, reviewer_cap = o.reviewer_cap, need_number = o.need_number, need_check = o.need_check,
      author_cap = o.author_cap, first_cap = o.first_cap, serve_from = o.serve_from, inelig_cap = o.inelig_cap, none_cap = o.none_cap where name = n;
    insert into arr_pool_item (cycle, code, ord, label, explain, resub_only, source) select n, code, ord, label, explain, resub_only, source from arr_pool_item where cycle = o.name;
  end if;
  insert into arr_pool_cap (cycle, tracked_id, cap) select n, id, cap from arr_tracked where active;
end $$;
-- 设置里改要盯的作者，就是改 ARR 本轮的名额
select pg_temp.fn_sub('save_arr_tracked(uuid,integer,text,boolean,text,uuid)', $x$  -- 本轮已经申请、手填成名字的，认到这位作者$x$, $x$  if arr_current() is not null and coalesce(p_active, true) then
    insert into arr_pool_cap (cycle, tracked_id, cap) values (arr_current(), tid, p_cap) on conflict (cycle, tracked_id) do update set cap = excluded.cap;
  else delete from arr_pool_cap where cycle = arr_current() and tracked_id = tid; end if;
  -- 本轮已经申请、手填成名字的，认到这位作者$x$);

-- 一个池子的规则，写成开池子时填的那个样子；日期按它自己的时区。不含名额（名额只给看全部的人）
create or replace function arr_pool_rules(p_cycle text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('venue', c.venue, 'title', coalesce(c.title, c.name), 'tz', coalesce(c.tz, 'AoE'), 'abstract', to_char(c.abstract_at at time zone z.i, 'YYYY-MM-DD HH24:MI'), 'deadline', to_char(c.deadline at time zone z.i, 'YYYY-MM-DD HH24:MI'),
    'closes_on', c.closes_on, 'dates', c.dates, 'tracks', to_jsonb(c.tracks), 'links', c.links, 'note', c.note, 'resub', c.resub_rule, 'reviewer', c.reviewer_mode, 'reviewer_cap', c.reviewer_cap, 'number', c.need_number, 'check', c.need_check,
    'author_cap', c.author_cap, 'first_cap', c.first_cap, 'serve_from', c.serve_from, 'inelig_cap', c.inelig_cap, 'none_cap', c.none_cap,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('code', i.code, 'label', i.label, 'explain', i.explain, 'resub_only', i.resub_only, 'source', i.source) order by i.ord), '[]') from arr_items(c.name) i))
  from arr_cycle c cross join lateral (select case when coalesce(c.tz, 'AoE') = 'AoE' then interval '-12 hours' else interval '8 hours' end as i) z where c.name = p_cycle $$;

create or replace function arr_rule_int(r jsonb, k text, lbl text, hi int) returns int language plpgsql immutable as $$
declare v text := nullif(btrim(coalesce(r->>k, '')), '');
begin
  if v is null then return null; end if;
  if v !~ '^\d{1,4}$' or v::int < 1 or v::int > hi then raise exception '%须是 1 到 % 的整数', lbl, hi; end if;
  return v::int;
end $$;
create or replace function arr_rule_at(r jsonb, k text, lbl text, z text) returns timestamptz language plpgsql immutable set search_path = public as $$
declare v text := replace(btrim(coalesce(r->>k, '')), 'T', ' '); x timestamptz;
begin
  if v = '' then return null; end if;
  if v !~ '^\d{4}-\d{2}-\d{2}( \d{1,2}:\d{2})?$' then raise exception '%请写成 2027-01-22 23:59 这样', lbl; end if;
  begin x := arr_cycle_when(left(v, 10)::date, substr(v, 12), z); exception when datetime_field_overflow or invalid_datetime_format then raise exception '%没有这一天', lbl; end;
  return x;
end $$;

-- p_name 空的是开新池子，返回它的编号；p_from 从哪个池子或预设（ARR、ICML）带规则，日期和名字不从旧池子带。
-- p_rules 只写要改的几项：title、venue、tz（AoE 或 Asia/Shanghai）、abstract、deadline（都写 2027-01-22 23:59，按 tz）、closes_on（北京时间的日期）、dates [{label,when}]、tracks [文字]、
--   items [{label,explain}]、links [{label,url}]、note、resub（arr、none）、reviewer（registry 担保人名单、author 作者里定、none 不用）、reviewer_cap、number、check、
--   author_cap、first_cap、serve_from、inelig_cap、none_cap（空的是不限）、caps [{id 或 person_id 或 name, cap}]（写了就以这次的为准）
create or replace function save_arr_pool(p_name text, p_rules jsonb, p_from text default null) returns text language plpgsql security definer set search_path = public as $$
declare o arr_cycle; c arr_cycle; r jsonb; src text; base jsonb := '{"tz":"AoE","resub":"none","reviewer":"none","number":true,"check":true}'; bad text; x jsonb; tid uuid; tr arr_tracked; ids uuid[] := '{}'; cap int; n int := 0; nm text; pid uuid; url text; ti text; its jsonb; was jsonb;
begin
  if app_role() is distinct from 'director' then raise exception '投稿池由中心负责人开启和修改' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_rules, '{}')) <> 'object' then raise exception '规则要写成 {"title":…} 这样'; end if;
  select string_agg(k, '、') into bad from jsonb_object_keys(coalesce(p_rules, '{}')) k where k <> all (array['venue','title','tz','abstract','deadline','closes_on','dates','tracks','links','note','resub','reviewer','reviewer_cap','number','check','author_cap','first_cap','serve_from','inelig_cap','none_cap','items','caps']);
  if bad is not null then raise exception '没有这几项规则：%', bad; end if;
  if nullif(btrim(p_name), '') is not null then
    select * into o from arr_cycle where name = arr_find_pool(p_name) for update;
    if not found then raise exception '没有名为「%」的投稿池', p_name; end if;
    if not arr_live(o.name) then raise exception '「%」一轮已经结束', arr_title(o.name); end if;
    base := arr_pool_rules(o.name);
  elsif nullif(btrim(p_from), '') is not null then
    select rules into base from arr_preset where code = p_from;
    if not found then
      src := arr_find_pool(p_from);
      if src is null then raise exception '没有名为「%」的投稿池', p_from; end if;
      base := arr_pool_rules(src) - '{title,abstract,deadline,closes_on,dates}'::text[];
    end if;
  end if;
  r := base || coalesce(p_rules, '{}');

  c.venue := btrim(coalesce(r->>'venue', '')); ti := btrim(coalesce(r->>'title', ''));
  if c.venue = '' then raise exception '请填写会议，例如 ICML'; end if;
  if length(c.venue) > 20 then raise exception '会议不得超过 20 个字'; end if;
  if lower(c.venue) = 'arr' then c.venue := 'ARR'; end if;
  if ti = '' then raise exception '请填写名称，例如 ICML 2027'; end if;
  if length(ti) > 30 then raise exception '名称不得超过 30 个字'; end if;
  if exists (select 1 from arr_cycle y where y.name is distinct from o.name and arr_norm(ti) in (arr_norm(y.name), arr_norm(y.title))) then raise exception '已有名为「%」的投稿池', ti; end if;
  if lower(o.venue) <> lower(c.venue) and exists (select 1 from arr_registration where cycle = o.name) then raise exception '已经有申请，不能改成别的会；请另开一个投稿池'; end if;
  if lower(o.venue) <> lower(c.venue) and exists (select 1 from arr_cycle where lower(venue) = lower(c.venue)) then raise exception '% 已有投稿池，请另开一轮', c.venue; end if;
  c.tz := coalesce(r->>'tz', 'AoE');
  if c.tz not in ('AoE', 'Asia/Shanghai') then raise exception '时区只能选 AoE 或北京时间'; end if;
  c.deadline := arr_rule_at(r, 'deadline', '全文截止', c.tz); c.abstract_at := arr_rule_at(r, 'abstract', '摘要截止', c.tz);
  if c.deadline is null then raise exception '请填写全文截止'; end if;
  if c.abstract_at > c.deadline then raise exception '摘要截止不能晚于全文截止'; end if;
  begin c.closes_on := nullif(r->>'closes_on', '')::date; exception when others then raise exception '申请截止日请写成 2027-01-12 这样'; end;
  if c.closes_on is null then raise exception '请填写申请截止日'; end if;
  if c.closes_on > (coalesce(c.abstract_at, c.deadline) at time zone 'Asia/Shanghai')::date then raise exception '申请截止日不能晚于%', case when c.abstract_at is null then '截稿日' else '摘要截止' end; end if;
  c.month := date_trunc('month', left(r->>'deadline', 10)::date)::date;
  c.resub_rule := coalesce(r->>'resub', 'none'); c.reviewer_mode := coalesce(r->>'reviewer', 'none');
  if c.resub_rule not in ('arr', 'none') then raise exception '重投规则只有 arr 和 none'; end if;
  if c.reviewer_mode not in ('registry', 'author', 'none') then raise exception '审稿的人只有 registry、author 和 none'; end if;
  if c.venue <> 'ARR' and c.resub_rule = 'arr' then raise exception 'ARR 的重投规则只用于 ARR'; end if;
  if c.venue <> 'ARR' and c.reviewer_mode = 'registry' then raise exception '担保人名单只用于 ARR，别的会从作者里定，或者不用'; end if;
  c.reviewer_cap := coalesce(arr_rule_int(r, 'reviewer_cap', '一人最多审几篇', 50), 2);
  begin c.need_number := coalesce((r->>'number')::boolean, true); c.need_check := coalesce((r->>'check')::boolean, true); exception when others then raise exception 'number、check 写 true 或 false'; end;
  c.author_cap := arr_rule_int(r, 'author_cap', '每人最多几篇', 100); c.first_cap := arr_rule_int(r, 'first_cap', '第一作者最多几篇', 100); c.serve_from := arr_rule_int(r, 'serve_from', '几篇起须审稿', 100);
  c.inelig_cap := arr_rule_int(r, 'inelig_cap', '没有审稿资格的最多几篇', 100); c.none_cap := arr_rule_int(r, 'none_cap', '作者都没有资格的最多几篇', 100);
  c.note := nullif(btrim(coalesce(r->>'note', '')), '');
  if length(c.note) > 1000 then raise exception '规则说明不得超过 1000 个字'; end if;
  for nm in select unnest(array['dates', 'tracks', 'links', 'items', 'caps']) loop
    if r ? nm and jsonb_typeof(r->nm) not in ('array', 'null') then raise exception '% 要写成列表', nm; end if;
    if jsonb_typeof(r->nm) = 'null' then r := r - nm; end if;
    if jsonb_array_length(coalesce(r->nm, '[]')) > 100 then raise exception '% 不得超过 100 项', nm; end if;
  end loop;
  if c.venue = 'ARR' and not r ? 'items' then r := r || jsonb_build_object('items', (select jsonb_agg(jsonb_build_object('label', label, 'explain', explain) order by ord) from arr_check_item)); end if;
  c.dates := '[]'; c.links := '[]';
  for x in select * from jsonb_array_elements(coalesce(r->'dates', '[]')) loop
    if btrim(coalesce(x->>'label', '')) = '' or btrim(coalesce(x->>'when', '')) = '' or length(x->>'label') > 60 or length(x->>'when') > 60 then raise exception '别的日期每条写名称和时间，各不超过 60 个字'; end if;
    c.dates := c.dates || jsonb_build_object('label', btrim(x->>'label'), 'when', btrim(x->>'when'));
  end loop;
  for x in select * from jsonb_array_elements(coalesce(r->'links', '[]')) loop
    url := btrim(coalesce(x->>'url', ''));
    if url !~ '^https?://[^\s"<>]+$' or length(url) > 500 then raise exception '官方链接要以 https:// 开头'; end if;
    c.links := c.links || jsonb_build_object('label', left(coalesce(nullif(btrim(x->>'label'), ''), url), 60), 'url', url);
  end loop;
  select coalesce(array_agg(btrim(v) order by k), '{}') into c.tracks from jsonb_array_elements_text(coalesce(r->'tracks', '[]')) with ordinality z(v, k) where btrim(v) <> '';
  if exists (select 1 from unnest(c.tracks) v where length(v) > 100) then raise exception '方向不得超过 100 个字'; end if;

  if o.name is null then
    perform arr_close_round(c.venue);
    insert into arr_cycle (name, opened_by, venue) values (ti, app_uid(), c.venue) returning name into c.name;
  else c.name := o.name; end if;
  update arr_cycle set title = ti, venue = c.venue, tz = c.tz, deadline = c.deadline, abstract_at = c.abstract_at, closes_on = c.closes_on, month = c.month, dates = c.dates, tracks = c.tracks, links = c.links, note = c.note,
    resub_rule = c.resub_rule, reviewer_mode = c.reviewer_mode, reviewer_cap = c.reviewer_cap, need_number = c.need_number, need_check = c.need_check,
    author_cap = c.author_cap, first_cap = c.first_cap, serve_from = c.serve_from, inelig_cap = c.inelig_cap, none_cap = c.none_cap where name = c.name;

  -- 检查各项：名称没变的沿用编号和出处，勾过的仍然对得上。和现在一样的不重写
  select coalesce(jsonb_agg(jsonb_build_object('label', btrim(v->>'label'), 'explain', btrim(coalesce(v->>'explain', ''))) order by k), '[]') into its from jsonb_array_elements(coalesce(r->'items', '[]')) with ordinality z(v, k);
  if exists (select 1 from jsonb_array_elements(its) v where coalesce(length(v->>'label'), 0) not between 1 and 40 or length(v->>'explain') > 300) then raise exception '检查各项每条写名称和说明：名称不超过 40 个字，说明不超过 300 个字'; end if;
  if (select count(*) <> count(distinct v->>'label') from jsonb_array_elements(its) v) then raise exception '检查各项有重名的'; end if;
  if c.need_check and its = '[]' then raise exception '要做投前检查的，请写检查哪几项'; end if;
  if its is distinct from (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'explain', explain) order by ord), '[]') from arr_items(c.name)) then
    select coalesce(jsonb_object_agg(q.label, jsonb_build_object('code', q.code, 'resub_only', q.resub_only, 'source', q.source)), '{}') into was from (
      select distinct on (z.label) z.* from (select 1 as o, i.* from arr_items(c.name) i union all select 2, i.* from arr_items(src) i) z order by z.label, z.o) q;
    delete from arr_pool_item where cycle = c.name;
    for x in select * from jsonb_array_elements(its) loop
      n := n + 1;
      insert into arr_pool_item (cycle, code, ord, label, explain, resub_only, source)
        values (c.name, coalesce(was->(x->>'label')->>'code', 'i' || substr(md5(x->>'label'), 1, 10)), n, x->>'label', x->>'explain', coalesce((was->(x->>'label')->>'resub_only')::boolean, false), coalesce(was->(x->>'label')->>'source', c.links->0->>'url'));
    end loop;
  end if;

  -- 名额。没写 caps 的：改池子不动，从旧池子带的照抄，ARR 新一轮照设置里在用的
  if r ? 'caps' then
    for x in select * from jsonb_array_elements(r->'caps') loop
      tid := nullif(x->>'id', '')::uuid; pid := nullif(x->>'person_id', '')::uuid; nm := nullif(btrim(coalesce(x->>'name', '')), ''); cap := arr_rule_int(x, 'cap', '名额', 100);
      if cap is null then raise exception '请填写最多几篇'; end if;
      if tid is not null then
        if not exists (select 1 from arr_tracked where id = tid) then raise exception '这位作者不在名单里'; end if;
      elsif pid is not null then
        if not exists (select 1 from person where id = pid) then raise exception '人员不存在'; end if;
        select id into tid from arr_tracked where person_id = pid;
        if tid is null then insert into arr_tracked (person_id, cap, active, updated_by) values (pid, least(cap, 100), false, app_uid()) returning id into tid; end if;
      elsif nm is null then raise exception '请选择人员，系统外的老师请写名字';
      else
        if length(nm) > 80 then raise exception '名字不得超过 80 个字'; end if;
        select t.id into tid from arr_tracked t left join person q on q.id = t.person_id where arr_norm(nm) in (select arr_norm(y) from unnest(t.aliases || array[t.name, q.name, q.name_en]) y where arr_norm(y) <> '') limit 1;
        if tid is null and exists (select 1 from person where arr_norm(nm) in (arr_norm(name), arr_norm(nullif(name_en, '')))) then raise exception '「%」在系统里，请从人员里选', nm; end if;
        if tid is null then insert into arr_tracked (name, cap, active, updated_by) values (nm, cap, false, app_uid()) returning id into tid; end if;
      end if;
      if tid = any (ids) then raise exception '要盯的作者填了两次'; end if;
      ids := ids || tid;
      insert into arr_pool_cap (cycle, tracked_id, cap) values (c.name, tid, cap) on conflict (cycle, tracked_id) do update set cap = excluded.cap where arr_pool_cap.cap <> excluded.cap;
    end loop;
    delete from arr_pool_cap where cycle = c.name and tracked_id <> all (ids);
    if c.name = arr_current() then
      update arr_tracked t set active = (t.id = any (ids)), cap = coalesce((select w.cap from arr_pool_cap w where w.cycle = c.name and w.tracked_id = t.id), t.cap), updated_by = app_uid(), updated_at = now()
        where (t.active, t.cap) is distinct from ((t.id = any (ids)), coalesce((select w.cap from arr_pool_cap w where w.cycle = c.name and w.tracked_id = t.id), t.cap));
    end if;
  elsif o.name is null and c.venue = 'ARR' then insert into arr_pool_cap (cycle, tracked_id, cap) select c.name, id, t.cap from arr_tracked t where active;
  elsif o.name is null and src is not null then insert into arr_pool_cap (cycle, tracked_id, cap) select c.name, tracked_id, w.cap from arr_pool_cap w where w.cycle = src;
  end if;
  perform arr_adopt(c.name);
  return c.name;
end $$;

-- ---------- 七、申请 ----------
-- 送中心负责人决定，写明是哪个池子；不另发通知
create or replace function arr_send(p_id uuid, p_by uuid) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; cy arr_cycle; u project;
begin
  select * into r from arr_registration where id = p_id;
  select * into cy from arr_cycle where name = r.cycle;
  select * into u from project where id = r.project_id;
  perform set_config('app.center_quiet', 'on', true);
  perform center_submit('arr_register', r.id, null, format('%s 投稿：%s', cy.venue, left(r.title, 100)),
    concat_ws(E'\n', format('轮次：%s', coalesce(cy.title, cy.name)),
      case when r.project_id is null then format('中心以外的投稿，联系人：%s', r.contact) else format('研究单元：%s（%s）', u.name, u.code) end, format('方向：%s', coalesce(r.track, '还没填')),
      format('作者：%s', (select string_agg(a.name || case when a.joint then '（共同一作）' else '' end || case when arr_asks(cy) then case a.eligible when true then '（有审稿资格）' when false then '（没有审稿资格）' else '（资格还没填）' end else '' end, '、' order by a.ord) from arr_reg_author a where a.reg_id = r.id)),
      case when cy.resub_rule = 'arr' then case when r.resub then format('重投，上一轮 %s', to_char(r.prev_cycle, 'YYYY-MM')) when r.resub is null then '是不是重投：还没填' else '不是重投' end end,
      (select format('从 %s 换会过来', arr_title(q.cycle)) from arr_registration q where q.id = r.from_id)), p_by);
  perform set_config('app.center_quiet', '', true);
end $$;

-- p_authors：按署名顺序的 [{"person_id":…,"name":…,"joint":true,"eligible":true}]，系统里有的给 person_id，没有的只给 name；eligible 只有问审稿资格的池子要填。
-- p_pool：投哪个池子（编号或名称），空的是 ARR 本轮；改申请时不用给
drop function if exists register_arr(uuid, uuid, text, text, text, jsonb, boolean, boolean, text, numeric, boolean, numeric, boolean, boolean);
create or replace function register_arr(p_id uuid, p_project uuid, p_contact text, p_title text, p_track text, p_authors jsonb, p_tracked boolean, p_resub boolean,
  p_prev_cycle text default null, p_prev_score numeric default null, p_prev_none boolean default false, p_prev_mean numeric default null,
  p_keep_reviewers boolean default null, p_keep_ac boolean default null, p_pool text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare o arr_registration; r arr_registration; cy arr_cycle; u project; s submission; x jsonb; i int := 0; pid uuid; tid uuid; nm text; ids uuid[] := '{}'; tids uuid[] := '{}'; names text[] := '{}'; js boolean[] := '{}'; es boolean[] := '{}';
  hit text; who text; oa jsonb; na jsonb; same boolean := false; dir boolean := coalesce(app_role() = 'director', false); asks boolean; ti text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_id is not null then
    -- 先锁决定、再锁申请，和「决定」那边同一个次序
    perform 1 from center_decision where kind = 'arr_register' and ref_id = p_id and status = 'open' for update;
    select * into o from arr_registration where id = p_id for update;
    if not found or not arr_can_see(o) then raise exception '这份申请不存在，或你没有权限查看' using errcode = '42501'; end if;
    r := o; p_project := o.project_id;
  else r.cycle := case when nullif(btrim(p_pool), '') is null then arr_current() else arr_find_pool(p_pool) end; end if;
  r.project_id := p_project;
  if not arr_can_edit(r) then
    raise exception '%', case when p_project is null then '中心以外的投稿由署名的那位老师、中心负责人或秘书登记' else '由研究单元的负责人申请' end using errcode = '42501';
  end if;
  if p_project is not null then
    select * into u from project where id = p_project;
    if u.layer <> 'paper' or not u.active or u.proposed then raise exception '只有已成立的研究单元可以申请'; end if;
  end if;
  select * into cy from arr_cycle where name = r.cycle;
  if not found then
    if nullif(btrim(p_pool), '') is not null then raise exception '没有名为「%」的投稿池', p_pool; end if;
    raise exception '尚未开启 ARR 轮次，请联系秘书'; end if;
  ti := coalesce(cy.title, cy.name); asks := arr_asks(cy);
  if o.id is null and not arr_live(cy.name) then raise exception '「%」一轮已经结束', ti; end if;
  if cy.month is null then raise exception '「%」一轮还没有填截稿时间，请联系秘书', ti; end if;
  if o.id is not null then
    if not arr_live(o.cycle) then raise exception '这是「%」一轮的申请，不能再改', ti; end if;
    if o.status not in ('pending', 'approved', 'returned') then raise exception '这份申请已结束，要投的请重新申请'; end if;
    if o.submission_id is not null and not dir then raise exception '稿子已经投出，申请不能再改；要改的请找中心负责人'; end if;
  elsif p_project is not null and exists (select 1 from arr_registration where cycle = cy.name and project_id = p_project and status in ('pending', 'approved', 'returned')) then
    raise exception '本研究单元在「%」一轮已经申请过', ti;
  end if;
  -- 申请截止以后只能改被退回的、换会带过来的；截稿以后都不能改。中心负责人不受限
  if not dir and app_today() > (cy.deadline at time zone 'Asia/Shanghai')::date then raise exception '「%」一轮已经截稿', ti; end if;
  if not dir and app_today() > cy.closes_on and o.status is distinct from 'returned' and o.from_id is null then raise exception '「%」一轮的申请已于 % 截止，确实要投的请找中心负责人', ti, cy.closes_on; end if;
  if not dir and o.id is null and app_now() > cy.abstract_at then raise exception '「%」的摘要已经截止，确实要投的请找中心负责人', ti; end if;

  r.title := btrim(coalesce(p_title, '')); r.track := btrim(coalesce(p_track, '')); r.contact := case when p_project is null then nullif(btrim(coalesce(p_contact, '')), '') end;
  if r.title = '' then raise exception '请填写稿件题目'; end if;
  if length(r.title) > 300 then raise exception '题目不得超过 300 个字'; end if;
  if r.track = '' then raise exception '请填写投稿方向（Track）'; end if;
  if length(r.track) > 100 then raise exception '方向不得超过 100 个字'; end if;
  if p_project is null and r.contact is null then raise exception '请填写这篇稿子的联系人'; end if;
  if length(r.contact) > 100 then raise exception '联系人不得超过 100 个字'; end if;

  -- 作者
  if p_authors is null or jsonb_typeof(p_authors) <> 'array' or jsonb_array_length(p_authors) = 0 then raise exception '请按署名顺序填写作者'; end if;
  if jsonb_array_length(p_authors) > 100 then raise exception '作者不得超过 100 位'; end if;
  for x in select * from jsonb_array_elements(p_authors) loop
    i := i + 1; pid := nullif(x->>'person_id', '')::uuid; tid := null; nm := btrim(coalesce(x->>'name', ''));
    if pid is null then
      if nm = '' then raise exception '第 % 位作者没有名字', i; end if;
      if length(nm) > 80 then raise exception '作者名字不得超过 80 个字'; end if;
      -- 手填的名字就是要盯的那位作者的，认到本人，免得漏算
      select p.id, case when p.id is null then t.id end, coalesce(t.name, nm) into pid, tid, nm from (select 1) one
        left join arr_watch(cy.name) t on arr_norm(nm) in (select arr_norm(y) from unnest(t.aliases || t.name || (select array[q.name, q.name_en] from person q where q.id = t.person_id)) y where arr_norm(y) <> '')
        left join person p on p.id = t.person_id limit 1;
      if tid = any (tids) then raise exception '作者「%」填了两次', nm; end if;
    end if;
    if pid is not null then
      select name into nm from person where id = pid;
      if not found then raise exception '第 % 位作者不在系统里', i; end if;
      if pid = any (ids) then raise exception '作者「%」填了两次', nm; end if;
    elsif exists (select 1 from generate_subscripts(names, 1) k where ids[k] is null and arr_norm(names[k]) = arr_norm(nm)) then raise exception '作者「%」填了两次', nm;
    end if;
    if asks and nullif(x->>'eligible', '') is null then raise exception '请注明 % 有没有审稿资格', nm; end if;
    ids := ids || pid; tids := tids || tid; names := names || nm; js := js || coalesce((x->>'joint')::boolean, false); es := es || case when asks then (x->>'eligible')::boolean end;
  end loop;
  -- 要盯的作者：单独问一次，和名单对得上才算
  select string_agg(t.name, '、' order by t.name), string_agg(t.name, '、' order by t.name) filter (where t.person_id = any (ids) or t.id = any (tids)) into who, hit from arr_watch(cy.name) t;
  if who is not null then
    if p_tracked is null then raise exception '请注明作者里有没有 %', who; end if;
    if p_tracked and hit is null then raise exception '填了有 % 署名，作者名单里却没有，请补上', who; end if;
    if not p_tracked and hit is not null then raise exception '作者名单里有 %，请把「有没有署名」改为有', hit; end if;
  end if;

  -- 重投和上一轮的分数：只有 ARR 问
  if cy.resub_rule = 'none' then p_resub := false; end if;
  if p_resub is null then raise exception '请注明是不是重投'; end if;
  r.resub := p_resub; r.prev_id := null; r.prev_cycle := null; r.prev_score := null; r.prev_none := false; r.prev_mean := null; r.keep_reviewers := null; r.keep_ac := null;
  if p_resub then
    if p_project is not null then s := arr_prev(p_project, cy.month); end if;
    if s.id is not null then r.prev_id := s.id; r.prev_cycle := s.cycle;
    else
      if coalesce(p_prev_cycle, '') !~ '^\d{4}-(0[1-9]|1[0-2])' then raise exception '请填写上一轮的年月'; end if;
      r.prev_cycle := (left(p_prev_cycle, 7) || '-01')::date;
      if r.prev_cycle >= cy.month then raise exception '上一轮须早于本轮（%）', to_char(cy.month, 'YYYY-MM'); end if;
    end if;
    if s.ac_overall is null then
      if p_prev_score is null and not coalesce(p_prev_none, false) then raise exception '上一轮（%）还没有主审分，请填写，或注明「结果还没出」', to_char(r.prev_cycle, 'YYYY-MM'); end if;
      if p_prev_score is not null and coalesce(p_prev_none, false) then raise exception '填了主审分，就不要再选「结果还没出」'; end if;
      if p_prev_score is not null and (p_prev_score < 1 or p_prev_score > 5 or p_prev_score * 2 <> trunc(p_prev_score * 2)) then raise exception '主审分在 1 到 5 之间，每 0.5 分一档'; end if;
      r.prev_score := p_prev_score; r.prev_none := p_prev_score is null;
    end if;
    if p_prev_mean is not null and (p_prev_mean < 1 or p_prev_mean > 5) then raise exception '审稿人均分在 1 到 5 之间'; end if;
    if s.id is null or not exists (select 1 from submission_review v where v.submission_id = s.id and v.overall is not null) then r.prev_mean := p_prev_mean; end if;
    if p_keep_reviewers is null or p_keep_ac is null then raise exception '重投的请注明审稿人和 AC 是沿用还是更换'; end if;
    r.keep_reviewers := p_keep_reviewers; r.keep_ac := p_keep_ac;
  end if;

  na := (select jsonb_agg(jsonb_build_array(ids[k], arr_norm(names[k]), js[k], es[k]) order by k) from generate_subscripts(names, 1) k);
  if o.id is null then
    insert into arr_registration (cycle, project_id, contact, title, track, resub, prev_id, prev_cycle, prev_score, prev_none, prev_mean, keep_reviewers, keep_ac, created_by)
    values (r.cycle, r.project_id, r.contact, r.title, r.track, r.resub, r.prev_id, r.prev_cycle, r.prev_score, r.prev_none, r.prev_mean, r.keep_reviewers, r.keep_ac, app_uid()) returning * into r;
  else
    oa := (select jsonb_agg(jsonb_build_array(a.person_id, arr_norm(a.name), a.joint, a.eligible) order by a.ord) from arr_reg_author a where a.reg_id = o.id);
    -- 摘要截止以后作者只能调先后，不能增减
    if not dir and app_now() > cy.abstract_at and (select jsonb_agg(e order by e::text) from (select jsonb_build_array(v->0, v->1) e from jsonb_array_elements(oa) v) q) is distinct from (select jsonb_agg(e order by e::text) from (select jsonb_build_array(v->0, v->1) e from jsonb_array_elements(na) v) q) then
      raise exception '「%」的摘要已经截止，作者不能增减', ti; end if;
    -- 已通过的：只改题目、联系人、沿用与否，通过仍然有效；改了作者、方向、重投和分数，要重新决定，担保也退出来
    same := o.status = 'approved' and oa = na and (o.track, o.resub, o.prev_id, o.prev_cycle, o.prev_score, o.prev_none) is not distinct from (r.track, r.resub, r.prev_id, r.prev_cycle, r.prev_score, r.prev_none);
    update arr_registration set contact = r.contact, title = r.title, track = r.track, resub = r.resub, prev_id = r.prev_id, prev_cycle = r.prev_cycle, prev_score = r.prev_score, prev_none = r.prev_none,
      prev_mean = r.prev_mean, keep_reviewers = r.keep_reviewers, keep_ac = r.keep_ac, updated_at = now(),
      status = case when same then 'approved' else 'pending' end, decided_by = case when same then decided_by end, decided_at = case when same then decided_at end, decide_note = case when same then decide_note end
    where id = o.id returning * into r;
    if o.status = 'approved' and not same then perform arr_free_claim(o.id, '申请改过，要重新决定'); end if;
  end if;
  if oa is distinct from na then
    delete from arr_reg_author where reg_id = r.id;
    insert into arr_reg_author (reg_id, ord, person_id, tracked_id, name, joint, eligible) select r.id, k, ids[k], tids[k], names[k], js[k], es[k] from generate_subscripts(names, 1) k;
  end if;
  if not same then perform arr_send(r.id, app_uid()); end if;
  return r.id;
end $$;

-- ---------- 八、决定和换会 ----------
-- 把一份申请带到另一个池子：题目、作者、联系人和研究单元照抄，别的由申请人在那边补
create or replace function arr_transfer(p_old uuid, p_pool text) returns uuid language plpgsql security definer set search_path = public as $$
declare o arr_registration; cy arr_cycle; nid uuid;
begin
  select * into o from arr_registration where id = p_old;
  select * into cy from arr_cycle where name = p_pool for no key update;
  if cy.name = o.cycle then raise exception '已经在「%」里', arr_title(o.cycle); end if;
  if not arr_live(cy.name) or cy.month is null then raise exception '「%」一轮已经结束', arr_title(p_pool); end if;
  if app_now() > cy.deadline then raise exception '「%」一轮已经截稿', arr_title(p_pool); end if;
  if exists (select 1 from arr_registration where from_id = o.id and status in ('pending', 'approved', 'returned')) then raise exception '这份申请已经转过了'; end if;
  if o.project_id is not null and not exists (select 1 from project where id = o.project_id and layer = 'paper' and active and not proposed) then raise exception '研究单元已经结束，不能再转'; end if;
  if o.project_id is not null and exists (select 1 from arr_registration where cycle = cy.name and project_id = o.project_id and status in ('pending', 'approved', 'returned')) then
    raise exception '这个研究单元在「%」里已有申请', arr_title(p_pool); end if;
  insert into arr_registration (cycle, project_id, contact, title, track, resub, from_id, created_by)
    values (cy.name, o.project_id, o.contact, o.title, case when o.track = any (cy.tracks) then o.track end, case when cy.resub_rule = 'none' then false end, o.id, o.created_by) returning id into nid;
  insert into arr_reg_author (reg_id, ord, person_id, tracked_id, name, joint) select nid, ord, person_id, tracked_id, name, joint from arr_reg_author where reg_id = o.id;
  perform arr_adopt(cy.name);
  perform arr_send(nid, o.created_by);
  return nid;
end $$;
-- 已经建议换会、当时没有池子的，开了以后转过去
create or replace function transfer_arr(p_id uuid, p_pool text) returns uuid language plpgsql security definer set search_path = public as $$
declare r arr_registration; pl text;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  select * into r from arr_registration where id = p_id for update;
  if not found then raise exception '这份申请不存在'; end if;
  if r.status <> 'moved' then raise exception '只有建议换会的申请可以转；还没决定的，请在决定时选换会'; end if;
  pl := arr_find_pool(p_pool);
  if pl is null then raise exception '没有名为「%」的投稿池', coalesce(p_pool, ''); end if;
  return arr_transfer(p_id, pl);
end $$;

-- p_verdict：approve 通过；move 换会；return 退回补信息。已通过、还没投出的，也可以改为换会或退回。
-- 换会时 p_pool 写投稿池，申请转过去；只写 p_venue 的，正好有这个会开着的池子也转过去，没有的只留建议
drop function if exists decide_arr(uuid, text, text, text);
create or replace function decide_arr(p_id uuid, p_verdict text, p_venue text default null, p_note text default null, p_pool text default null) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; nt text := nullif(btrim(coalesce(p_note, '')), ''); ve text := nullif(btrim(coalesce(p_venue, '')), ''); pl text := nullif(btrim(coalesce(p_pool, '')), ''); bad text; dest text;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人决定' using errcode = '42501'; end if;
  if p_verdict is null or p_verdict not in ('approve', 'move', 'return') then raise exception '请选择通过、换会或退回'; end if;
  if length(nt) > 400 then raise exception '理由不超过 400 字'; end if;
  perform 1 from center_decision where kind = 'arr_register' and ref_id = p_id and status = 'open' for update;
  select * into r from arr_registration where id = p_id for update;
  if not found then raise exception '这份申请不存在'; end if;
  if not arr_live(r.cycle) then raise exception '「%」一轮已经结束', arr_title(r.cycle); end if;
  if not (r.status = 'pending' or (r.status = 'approved' and p_verdict <> 'approve')) then raise exception '这份申请现在不用决定'; end if;
  if p_verdict = 'approve' then
    -- 同一轮一个一个来：等别人的通过落定以后再数
    perform 1 from arr_cycle where name = r.cycle for no key update;
    select string_agg(arr_issue_text(x), '；') into bad from jsonb_array_elements(arr_reg_issues(p_id)) x where (x->>'block')::boolean;
    if bad is not null then raise exception '不能通过：%', bad; end if;
  else
    if nt is null then raise exception '请写明理由'; end if;
    if p_verdict = 'move' then
      if pl is not null then
        dest := arr_find_pool(pl);
        if dest is null then raise exception '没有名为「%」的投稿池', pl; end if;
        ve := arr_title(dest);
      elsif ve is null then raise exception '请写明建议投哪个会';
      else dest := arr_open_pool(ve, r.cycle); end if;
    end if;
    if length(ve) > 100 then raise exception '会议名称不超过 100 字'; end if;
    if r.submission_id is not null then raise exception '稿子已经投出，不能再改决定；确实撤了稿的，用「撤回申请」'; end if;
    perform arr_free_claim(p_id, case p_verdict when 'move' then '申请改为换会' else '申请已退回' end);
  end if;
  update arr_registration set status = case p_verdict when 'approve' then 'approved' when 'move' then 'moved' else 'returned' end,
    suggest_venue = case when p_verdict = 'move' then ve end, decide_note = nt, decided_by = app_uid(), decided_at = now(), updated_at = now() where id = p_id;
  perform center_close('arr_register', p_id, null, case p_verdict when 'approve' then 'approved' else 'returned' end, case when p_verdict = 'move' then format('建议改投 %s：%s', ve, nt) else nt end);
  if dest is not null then perform arr_transfer(p_id, dest); end if;
end $$;

-- ---------- 九、第 2 步：担保人、互审人 ----------
-- 从作者里定的：这篇有资格的作者，各自在这个池子里已经审几篇
create or replace function arr_reviewer_used(p_cycle text, p_user uuid, p_name text) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from arr_claim where cycle = p_cycle and status in ('pending', 'agreed') and (case when p_user is null then sponsor_id is null and arr_norm(sponsor_name) = arr_norm(p_name) else sponsor_id = p_user end) $$;
create or replace function arr_reviewers(p_reg uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', a.name, 'left', greatest(0, c.reviewer_cap - arr_reviewer_used(c.name, p.user_id, a.name))) order by a.ord)
  from arr_registration r join arr_cycle c on c.name = r.cycle and c.reviewer_mode = 'author' join arr_reg_author a on a.reg_id = r.id and a.eligible left join person p on p.id = a.person_id where r.id = p_reg and arr_pool_all(r.cycle) $$;
select pg_temp.fn_sub('assign_arr(uuid,uuid,text)', $x$if r.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', r.cycle; end if;
  if r.status <> 'approved' then raise exception '申请通过以后才能分配担保人'; end if;$x$, $x$if not arr_live(r.cycle) then raise exception '「%」一轮已经结束', arr_title(r.cycle); end if;
  if r.status <> 'approved' then raise exception '申请通过以后才能分配担保人'; end if;
  -- 担保人名单以外的做法：从作者里定，或者这个会不用
  if (select reviewer_mode from arr_cycle where name = r.cycle) <> 'registry' then return arr_assign_author(r.id, p_sponsor, nm); end if;$x$);
select pg_temp.fn_sub('assign_arr(uuid,uuid,text)', '「成果 › ARR 申请」', '「成果 › 投稿申请」');
create or replace function arr_assign_author(p_reg uuid, p_user uuid, p_name text) returns uuid language plpgsql security definer set search_path = public as $$
declare r arr_registration; cy arr_cycle; a record; cid uuid; used int;
begin
  select * into r from arr_registration where id = p_reg;
  select * into cy from arr_cycle where name = r.cycle for no key update;   -- 一个一个来，篇数才数得准
  if cy.reviewer_mode = 'none' or not arr_needs_reviewer(r) then raise exception '这篇不用定互审人'; end if;
  if exists (select 1 from arr_claim where reg_id = r.id and status in ('pending', 'agreed')) then raise exception '这篇投稿已有互审人，要换人请先撤回'; end if;
  if p_user is null and p_name is null then raise exception '请选择互审人'; end if;
  select x.name, p.user_id into a from arr_reg_author x left join person p on p.id = x.person_id
    where x.reg_id = r.id and x.eligible and (case when p_user is null then arr_norm(x.name) = arr_norm(p_name) else p.user_id = p_user end) order by x.ord limit 1;
  if not found then raise exception '互审人要从这篇稿子有审稿资格的作者里选'; end if;
  used := arr_reviewer_used(r.cycle, a.user_id, a.name);
  if used >= cy.reviewer_cap then raise exception '% 在「%」已经互审 % 篇，一个人最多 % 篇', a.name, arr_title(r.cycle), used, cy.reviewer_cap; end if;
  insert into arr_claim (cycle, project_id, reg_id, sponsor_id, sponsor_name, asked_by, status, decided_at)
    values (r.cycle, r.project_id, r.id, a.user_id, case when a.user_id is null then a.name end, app_uid(), 'agreed', now()) returning id into cid;
  return cid;
end $$;
select pg_temp.fn_sub('decline_arr(uuid,text)', $x$if c.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', c.cycle;$x$, $x$if not arr_live(c.cycle) then raise exception '「%」一轮已经结束', arr_title(c.cycle);$x$);
select pg_temp.fn_sub('withdraw_arr(uuid)', $x$if c.sponsor_id is not null and$x$, $x$if arr_is(c.cycle) and c.sponsor_id is not null and$x$);
-- 「担保已对上投稿」那条私信也只发给 ARR 的担保人
select pg_temp.fn_sub('r_on_arr_linked(object_event)', 'if c.id is null or s.id is null then return; end if;', 'if c.id is null or s.id is null or not arr_is(c.cycle) then return; end if;');
-- 担保得币只算 ARR 的
select pg_temp.fn_sub('coin_task_tick()', $x$from arr_claim c where c.status = 'agreed'$x$, $x$from arr_claim c where arr_is(c.cycle) and c.status = 'agreed'$x$);

-- 投出以后对上申请：ARR 照旧；别的会按会议名和截稿的年月
create or replace function trg_r_arr_submission() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid; rid uuid;
begin
  if new.relation <> 'self' then return null; end if;
  select id into rid from arr_registration where submission_id = new.id;
  if not arr_venue(new.venue) then
    if rid is null then
      select r.id into rid from arr_registration r join arr_cycle c on c.name = r.cycle
      where r.project_id = new.project_id and r.status = 'approved' and r.submission_id is null and c.venue <> 'ARR' and c.month = new.cycle and starts_with(arr_norm(new.venue), arr_norm(c.venue)) limit 1;
      if rid is null then return null; end if;
      update arr_registration set submission_id = new.id, updated_at = now() where id = rid;
    end if;
    update arr_claim set submission_id = new.id where reg_id = rid and status = 'agreed' and submission_id is null returning id into cid;
    if cid is not null then perform emit_event('arr_claim', cid, 'linked', null, null, jsonb_build_object('submission', new.id, 'auto', true)); end if;
    return null;
  end if;
  if rid is null then
    -- 年月对得上才认：补登以前轮次的投稿，不占本轮的申请
    select r.id into rid from arr_registration r join arr_cycle c on c.name = r.cycle and c.venue = 'ARR'
    where r.project_id = new.project_id and r.status = 'approved' and r.submission_id is null and c.month = new.cycle limit 1;
    if rid is not null then update arr_registration set submission_id = new.id, updated_at = now() where id = rid; end if;
  end if;
  if exists (select 1 from arr_claim where submission_id = new.id) then return null; end if;
  select c.id into cid from arr_claim c
  where c.project_id = new.project_id and arr_is(c.cycle) and c.status in ('agreed','pending') and c.submission_id is null and (c.reg_id is null or c.reg_id = rid)
  order by (c.cycle = arr_current()) desc, (c.status = 'agreed') desc, c.asked_at desc limit 1;
  if cid is null then return null; end if;
  update arr_claim set submission_id = new.id where id = cid;
  perform emit_event('arr_claim', cid, 'linked', null, null, jsonb_build_object('submission', new.id, 'auto', true));
  return null;
end $$;

-- 「决定」里写明是哪个会
create or replace function arr_kind_label(p_kind text, p_ref uuid) returns text language sql stable security definer set search_path = public as $$
  select case when p_kind = 'arr_register' then coalesce((select c.venue from arr_registration r join arr_cycle c on c.name = r.cycle where r.id = p_ref), 'ARR') || ' 投稿申请' else center_kind_label(p_kind) end $$;

revoke execute on function arr_find_pool(text), arr_open_pool(text, text), arr_asks(arr_cycle), arr_watch(text), arr_items(text), arr_all_pools(), arr_same(arr_reg_author, arr_reg_author), arr_none_eligible(uuid), arr_needs_reviewer(arr_registration),
  arr_adopt(text), arr_close_round(text), arr_rule_int(jsonb, text, text, int), arr_rule_at(jsonb, text, text, text), arr_send(uuid, uuid), arr_transfer(uuid, text), arr_reviewer_used(text, uuid, text), arr_assign_author(uuid, uuid, text), arr_next(date), arr_reg_issues(uuid), arr_issue_text(jsonb),
  arr_step_of(arr_registration), arr_step_lock(uuid, interval) from public;
-- 只给视图用的，不在接口清单里，外面调不到
select expose('arr_title(text)', 'arr_is(text)', 'arr_live(text)', 'arr_pool_all(text)', 'arr_pool_outside(text)', 'arr_all_pools()', 'arr_pool_rules(text)', 'arr_reviewers(uuid)', 'arr_kind_label(text, uuid)', 'arr_open_pool(text, text)', 'arr_watch(text)', 'arr_asks(arr_cycle)', 'arr_needs_reviewer(arr_registration)');
select expose('save_arr_pool(text, jsonb, text)', 'transfer_arr(uuid, text)', 'open_arr_cycle(text, date, date, text, text)', 'decide_arr(uuid, text, text, text, text)',
  'register_arr(uuid, uuid, text, text, text, jsonb, boolean, boolean, text, numeric, boolean, numeric, boolean, boolean, text)');

-- ---------- 十、页面读的：新列都加在末尾 ----------
-- current 仍是 ARR 的本轮；live 是这个池子还能办；over 是截稿已过 48 小时，或者有了新一轮，列在「以前的」
create or replace view api.arr_cycle as
  select c.name, c.opened_at, (c.name = arr_current()) as current, c.month, c.deadline, c.tz, c.closes_on, coalesce(app_today() > c.closes_on, false) as closed,
         case when c.reviewer_mode = 'registry' then c.deadline + interval '48 hours' end as form_due,
         case when c.venue = 'ARR' then arr_before(c.month) end as before, (select string_agg(w.name, '、' order by w.name) from arr_watch(c.name) w) as watch,
         arr_pool_all(c.name) as can_pool, arr_pool_outside(c.name) as can_outside,
         coalesce(c.title, c.name) as title, c.venue, arr_live(c.name) as live, (not arr_live(c.name) or coalesce(app_now() > c.deadline + interval '48 hours', false)) as over, c.abstract_at,
         arr_asks(c) as ask_eligible, arr_pool_rules(c.name) as rules
  from arr_cycle c where app_role() is not null;

create or replace view api.arr_claim as
  select c.id, c.cycle, (c.cycle = arr_current()) as current, case when v.full then c.project_id end as project_id, case when v.full then p.code end as unit_code,
         case when v.full then coalesce(p.name, r.title) else r.title end as unit_name,
         c.sponsor_id, coalesce((select name from app_user where id = c.sponsor_id), c.sponsor_name) as sponsor_name, c.status,
         (select name from app_user where id = c.asked_by) as asked_by_name, c.asked_at, c.decided_at,
         case when v.full or c.status = 'declined' then c.note end as note,
         false as can_answer, coalesce(c.status in ('pending', 'agreed') and app_role() = 'director', false) as can_withdraw,
         c.submission_id, (select s.title from submission s where s.id = c.submission_id) as submission_title,
         coalesce(v.full and c.project_id is not null and c.reg_id is null and c.status in ('pending', 'agreed') and (p.owner_id = app_uid() or app_role() = 'director'), false) as can_link,
         c.reg_id, r.title, r.track, y.deadline, y.tz, case when y.reviewer_mode = 'registry' then y.deadline + interval '48 hours' end as form_due,
         coalesce(c.status = 'agreed' and c.sponsor_id = app_uid() and arr_live(c.cycle), false) as can_decline,
         case when c.status = 'agreed' and r.status = 'approved' then arr_number(r) end as number,
         coalesce(y.title, y.name) as pool_title, y.reviewer_mode
  from arr_claim c left join project p on p.id = c.project_id left join arr_registration r on r.id = c.reg_id left join arr_cycle y on y.name = c.cycle
    cross join lateral (select arr_pool_all(c.cycle) or c.reg_id is null as full) v
  where app_role() is not null and (arr_pool_all(c.cycle) or coalesce(c.sponsor_id = app_uid(), false) or (c.reg_id is null and coalesce(p.owner_id = app_uid() or c.asked_by = app_uid(), false)));

-- arr_cap 仍是 ARR 本轮的；各个池子的读 arr_pool_cap。只为别的会加进来的作者，不列在 ARR 的名单里
create or replace view api.arr_cap as
  select t.id, t.person_id, coalesce(p.name, t.name) as name, t.cap, arr_count(k.id, arr_current(), '{approved}') as approved, arr_count(k.id, arr_current(), '{pending}') as pending,
         greatest(0, t.cap - arr_count(k.id, arr_current(), '{approved}')) as remaining, t.aliases, t.active
  from arr_tracked t left join person p on p.id = t.person_id cross join lateral (select coalesce(t.person_id, t.id) as id) k
  where arr_all() and (t.active or not exists (select 1 from arr_pool_cap w where w.tracked_id = t.id) or exists (select 1 from arr_pool_cap w where w.tracked_id = t.id and arr_is(w.cycle)));
create or replace view api.arr_pool_cap as
  select w.id, w.cycle, w.tracked_id, t.person_id, coalesce(p.name, t.name) as name, w.cap, arr_count(k.id, w.cycle, '{approved}') as approved, arr_count(k.id, w.cycle, '{pending}') as pending,
         greatest(0, w.cap - arr_count(k.id, w.cycle, '{approved}')) as remaining
  from arr_pool_cap w join arr_tracked t on t.id = w.tracked_id left join person p on p.id = t.person_id cross join lateral (select coalesce(t.person_id, t.id) as id) k where arr_pool_all(w.cycle);
create or replace view api.arr_preset as select code, ord, rules || case when code = 'ARR' then jsonb_build_object('items', (select jsonb_agg(jsonb_build_object('label', i.label, 'explain', i.explain) order by i.ord) from arr_check_item i)) else '{}' end as rules from arr_preset where app_role() = 'director';

-- from_*：从哪份换会过来；moved_*：换会以后在那边的新申请；transfer_pool：建议的会正开着的池子，可以转过去
create or replace view api.arr_registration as
  select r.id, r.cycle, (r.cycle = arr_current()) as current, r.project_id, p.code as unit_code, p.name as unit_name, r.contact, r.title, r.track,
         (select jsonb_agg(jsonb_build_object('person_id', a.person_id, 'name', a.name, 'joint', a.joint, 'eligible', a.eligible) order by a.ord) from arr_reg_author a where a.reg_id = r.id) as authors,
         (select string_agg(a.name, '、' order by a.name) from arr_watch(r.cycle) t join arr_reg_author a on a.reg_id = r.id and (a.person_id = t.person_id or a.tracked_id = t.id)) as tracked_names,
         r.resub, r.prev_id, coalesce(s.cycle, r.prev_cycle) as prev_cycle, coalesce(s.ac_overall, r.prev_score) as prev_score, (r.prev_none and s.ac_overall is null) as prev_none,
         coalesce((select round(avg(w.overall), 2) from submission_review w where w.submission_id = s.id), r.prev_mean) as prev_mean,
         r.keep_reviewers, r.keep_ac, arr_issues_for(r.id) as issues,
         r.status, r.suggest_venue, r.decide_note, (select name from app_user where id = r.decided_by) as decided_by_name, r.decided_at,
         r.submission_id, (select x.title from submission x where x.id = r.submission_id) as submission_title,
         (select name from app_user where id = r.created_by) as created_by_name, r.created_at,
         (v.edit and v.live and r.status in ('pending', 'approved', 'returned') and (r.submission_id is null or app_role() = 'director')) as can_edit,
         (app_role() = 'director' and v.live and r.status in ('pending', 'approved') and r.submission_id is null) as can_decide,
         (app_role() = 'director' and v.live and r.status = 'approved' and k.id is null and arr_needs_reviewer(r)) as can_assign,
         (r.project_id is not null and r.status = 'approved' and v.edit) as can_link,
         coalesce((select name from app_user where id = k.sponsor_id), k.sponsor_name) as sponsor_name,
         case when v.pool then k.id end as claim_id, case when v.pool then k.sponsor_id end as sponsor_id, case when v.pool and c.reviewer_mode = 'registry' then (select x.tracks from arr_sponsor x where x.user_id = k.sponsor_id) end as sponsor_tracks,
         case when v.pool and k.id is null and r.status = 'approved' then (select jsonb_agg(jsonb_build_object('name', (select name from app_user where id = z.sponsor_id), 'note', z.note) order by z.decided_at desc)
           from arr_claim z where z.reg_id = r.id and z.status = 'declined') end as declined,
         case when v.pool and k.id is null then (select jsonb_build_object('user_id', z.sponsor_id, 'name', (select name from app_user where id = z.sponsor_id))
           from arr_claim z where z.reg_id is null and z.project_id = r.project_id and z.cycle = r.cycle and z.status = 'agreed' limit 1) end as earlier,
         arr_steps(r.id) as steps,
         coalesce(c.title, c.name) as pool_title, c.venue, v.live as live, r.from_id, (select arr_title(q.cycle) from arr_registration q where q.id = r.from_id) as from_title,
         n.id as moved_to, arr_title(n.cycle) as moved_title,
         case when r.status = 'moved' and n.id is null and app_role() = 'director' then arr_open_pool(r.suggest_venue, r.cycle) end as transfer_pool,
         case when v.pool and k.id is null and r.status = 'approved' then arr_reviewers(r.id) end as reviewers, c.reviewer_mode
  from arr_registration r join arr_cycle c on c.name = r.cycle left join project p on p.id = r.project_id left join submission s on s.id = r.prev_id
    left join arr_claim k on k.reg_id = r.id and k.status in ('pending', 'agreed')
    left join arr_registration n on n.from_id = r.id and n.status in ('pending', 'approved', 'returned') and arr_can_see_id(n.id)
    cross join lateral (select arr_can_edit(r) as edit, arr_pool_all(r.cycle) as pool, arr_live(r.cycle) as live) v
  where arr_can_see(r);
grant select on api.arr_cycle, api.arr_claim, api.arr_cap, api.arr_pool_cap, api.arr_preset, api.arr_registration to app_api;
do $do$
declare v text; x text;
begin
  v := pg_get_viewdef('api.center_decision'::regclass);
  if position('arr_kind_label' in v) = 0 then
    x := replace(v, 'center_kind_label(kind)', 'arr_kind_label(kind, ref_id)');
    if x = v then raise exception '0789：api.center_decision 找不到 kind_label'; end if;
    execute 'create or replace view api.center_decision as ' || x;
  end if;
  v := pg_get_viewdef('api.audit_log'::regclass);
  if position('arr_all_pools' in v) = 0 then
    x := replace(replace(v, 'arr_all()', 'arr_all_pools()'), $x$'arr_check'::text, $x$, $x$'arr_check'::text, 'arr_pool_cap'::text, $x$);
    if x = v then raise exception '0789：api.audit_log 找不到 arr_all'; end if;
    execute 'create or replace view api.audit_log as ' || x;
  end if;
end $do$;
