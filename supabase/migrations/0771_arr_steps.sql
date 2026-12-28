-- 0771 ARR 申请走四步：允许投稿、定担保人、OpenReview 取号、投前检查（中心负责人 2026-12-28 定的先后）
--   前两步 0770 已有。这里加后两步，并让每份申请说得出自己走到第几步。
--   一、走到第几步不另存，由 arr_steps() 按数据算：申请的决定、有没有担保人、有没有编号、检查的结果。申请人、投稿池、申请页读的是同一份。
--       担保人做不了或撤回分配，回到第 2 步；申请改了要重新决定，回到第 1 步。编号和检查记录都留着，补齐以后接着走。
--   二、取号：通过并且定了担保人以后，由能改申请的人填 OpenReview 投稿编号，链接可以不填。同一轮不能重号，截稿后 48 小时内还可以填和改，再往后只有中心负责人能改。
--       挂上的投稿记录（submission）里已经有编号的，直接用那一个，不用再填一遍；两处都有的，以申请里填的为准。
--   三、投前检查：一张固定清单，申请人逐项勾完才能提交，中心负责人通过或退回（写原因）。送检时记下当时的编号、题目、作者和是否重投，
--       其中任何一项后来改了，那次检查就不算数，要重新提交。检查结果存在 arr_check，不进「决定」页，不产生待办，不发通知。
--   四、谁看得到：和 0770 一样。担保人在自己那一项里多看到一个投稿编号（填担保登记表要用），没有链接，没有检查。
--   清单只收 ARR 官方页面写明的规定，2026-12-28 核对：
--     https://aclrollingreview.org/cfp （页数、模板、Limitations、匿名、重投、作者资料、担保登记、直接拒稿的原因）
--     https://aclrollingreview.org/authorchecklist （投稿前自查表）
--     https://aclrollingreview.org/authors （投稿表、担保登记表和 Responsible NLP 清单的时限、修改说明用 PDF）
--     https://acl-org.github.io/ACLPUB/formatting.html （A4、边距、附录双栏、Limitations 的位置）
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/unit-owner.md、director.md）

-- ---------- 一、表 ----------
alter table arr_registration add column if not exists or_number int check (or_number > 0);
alter table arr_registration add column if not exists or_forum text check (or_forum ~ '^[A-Za-z0-9_-]{6,40}$');   -- 帖子编号，和 submission.forum 同一种写法
create unique index if not exists arr_reg_number on arr_registration (cycle, or_number) where or_number is not null and status in ('pending', 'approved', 'returned');

-- 清单。sources 是规定所在的官方页面；resub_only 的只有重投的稿子要勾
create table if not exists arr_check_item (
  code       text primary key,
  ord        int not null,
  label      text not null,
  explain    text not null,
  resub_only boolean not null default false,
  source     text not null
);
insert into arr_check_item (code, ord, label, explain, resub_only, source) values
  ('format', 1, '页数和模板', '正文长文不超过 8 页、短文不超过 4 页；用官方 ACL 模板，打开 review 选项，没有改边距和字号，附录也是双栏。', false, 'https://aclrollingreview.org/cfp'),
  ('limitations', 2, 'Limitations 一节', '结论之后、参考文献之前有题为 Limitations 的一节，只写局限，没有放新的实验、图表和分析。', false, 'https://aclrollingreview.org/cfp'),
  ('anonymous', 3, '匿名', '正文、致谢、附件里看不出作者是谁；代码和数据的链接也是匿名的，没有用 Google Drive、Dropbox 这类网盘。', false, 'https://aclrollingreview.org/cfp'),
  ('nlp', 4, 'Responsible NLP 清单', '投稿以后在 OpenReview 里另填的那张表已经如实填好，该写章节号和理由的都写了，没有一律选「是」。', false, 'https://aclrollingreview.org/authorchecklist'),
  ('authors', 5, '作者名单和资料', '作者和先后已经定下，投稿以后不能再改；每位作者的 OpenReview 资料都填全了，有 ORCID。', false, 'https://aclrollingreview.org/authorchecklist'),
  ('contributor', 6, '担保人', '投稿表里提名的就是中心分配的这位担保人，对方知道要在截稿后 48 小时内填好登记表。', false, 'https://aclrollingreview.org/authors'),
  ('references', 7, '参考文献', '每一条都核对过，文献真实存在，也支持文中的说法，没有智能体编出来的。', false, 'https://aclrollingreview.org/cfp'),
  ('human', 8, '没有写给机器看的话', '全文都是写给人看的，也看得见，没有藏着给审稿模型的指令。', false, 'https://aclrollingreview.org/cfp'),
  ('dual', 9, '没有一稿多投', '这篇稿子没有同时在别处审，也没有被别的作者重复投进 ARR。', false, 'https://aclrollingreview.org/authorchecklist'),
  ('resub', 10, '重投的说明', '填了上一版的链接，附了逐条回应上一轮意见的修改说明（PDF），说明里没有露出作者是谁。', true, 'https://aclrollingreview.org/authors')
on conflict (code) do update set ord = excluded.ord, label = excluded.label, explain = excluded.explain, resub_only = excluded.resub_only, source = excluded.source;

create table if not exists arr_check (
  id           uuid primary key default gen_random_uuid(),
  reg_id       uuid not null references arr_registration(id) on delete cascade,
  snapshot     jsonb not null,                 -- 送检时的编号、题目、作者、是否重投
  items        text[] not null,
  status       text not null default 'pending' check (status in ('pending', 'passed', 'returned', 'replaced')),
  submitted_by uuid not null references app_user(id),
  submitted_at timestamptz not null default now(),
  decided_by   uuid references app_user(id),
  decided_at   timestamptz,
  note         text check (length(note) <= 400)
);
create unique index if not exists arr_check_one on arr_check (reg_id) where status <> 'replaced';
create index if not exists arr_check_reg on arr_check (reg_id);
select seal('arr_check_item', 'arr_check');
create or replace trigger audit after insert or update or delete on arr_check for each row execute function trg_audit();

-- ---------- 二、走到第几步 ----------
create or replace function arr_number(r arr_registration) returns int language sql stable security definer set search_path = public as $$
  select coalesce(r.or_number, (select s.number from submission s where s.id = r.submission_id and s.number > 0)) $$;
create or replace function arr_forum(r arr_registration) returns text language sql stable security definer set search_path = public as $$
  select coalesce(r.or_forum, (select s.forum from submission s where s.id = r.submission_id and (r.or_number is null or r.or_number = s.number))) $$;
create or replace function arr_snapshot(r arr_registration) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('number', arr_number(r), 'title', r.title, 'resub', r.resub,
    'authors', (select jsonb_agg(jsonb_build_array(coalesce(a.person_id, a.tracked_id), case when coalesce(a.person_id, a.tracked_id) is null then arr_norm(a.name) end, a.joint) order by a.ord) from arr_reg_author a where a.reg_id = r.id)) $$;

-- state：decide 等决定，fix 申请退回待修改；sponsor 等担保人；number 等编号；
--        todo 等提交检查，changed 送检以后改过、要重新提交，checking 等中心负责人看，check_fix 检查退回，done 四步都办完。已撤回、换会、结束的没有 step
create or replace function arr_step_of(r arr_registration, out step int, out state text) language plpgsql stable security definer set search_path = public as $$
declare k arr_check;
begin
  if r.status in ('pending', 'returned') then step := 1; state := case r.status when 'pending' then 'decide' else 'fix' end; return; end if;
  if r.status <> 'approved' then state := 'closed'; return; end if;
  if not exists (select 1 from arr_claim c where c.reg_id = r.id and c.status = 'agreed') then step := 2; state := 'sponsor'; return; end if;
  if arr_number(r) is null then step := 3; state := 'number'; return; end if;
  step := 4;
  select * into k from arr_check where reg_id = r.id and status <> 'replaced';
  state := case when k.id is null then 'todo' when k.status = 'returned' then 'check_fix' when k.snapshot is distinct from arr_snapshot(r) then 'changed' when k.status = 'passed' then 'done' else 'checking' end;
end $$;

-- 给页面和智能体看的一份。没有权限看申请的，返回空
create or replace function arr_steps(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r arr_registration; s record; k arr_check; dir boolean := coalesce(app_role() = 'director', false); open boolean; dl boolean; dl2 boolean; fo text;
begin
  if not arr_can_see_id(p_id) then return null; end if;
  select * into r from arr_registration where id = p_id;
  select * into s from arr_step_of(r);
  select * into k from arr_check where reg_id = p_id and status <> 'replaced';
  open := r.cycle is not distinct from arr_current() and arr_can_edit(r);
  select app_now() <= deadline, app_now() <= deadline + interval '48 hours' into dl, dl2 from arr_cycle where name = r.cycle;
  fo := arr_forum(r);
  return jsonb_build_object('step', s.step, 'state', s.state, 'number', arr_number(r), 'link', 'https://openreview.net/forum?id=' || fo,
    'can_number', coalesce(open and s.step >= 3 and (dir or dl2), false), 'can_check', coalesce(open and s.state in ('todo', 'changed', 'check_fix') and (dir or dl), false),
    'can_judge', dir and r.cycle is not distinct from arr_current() and coalesce(s.state in ('checking', 'done'), false),
    'check', case when k.id is not null then jsonb_build_object('status', k.status, 'items', k.items, 'submitted_by', (select name from app_user where id = k.submitted_by), 'submitted_at', k.submitted_at,
      'decided_by', (select name from app_user where id = k.decided_by), 'decided_at', k.decided_at, 'note', k.note) end);
end $$;
revoke execute on function arr_forum(arr_registration), arr_snapshot(arr_registration), arr_step_of(arr_registration) from public;
select expose('arr_number(arr_registration)', 'arr_steps(uuid)');

-- ---------- 三、第 3 步：取号 ----------
-- 锁住申请，核对能不能改、在不在本轮、过没过截稿。取号和送检共用
create or replace function arr_step_lock(p_id uuid, p_grace interval default interval '0') returns arr_registration language plpgsql security definer set search_path = public as $$
declare r arr_registration;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into r from arr_registration where id = p_id for update;
  if not found or not arr_can_see(r) then raise exception '这份申请不存在，或你没有权限查看' using errcode = '42501'; end if;
  if not arr_can_edit(r) then raise exception '由申请的负责人或中心负责人办' using errcode = '42501'; end if;
  if r.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', r.cycle; end if;
  if r.status <> 'approved' then raise exception '申请通过以后才能办这一步'; end if;
  if not exists (select 1 from arr_claim where reg_id = p_id and status = 'agreed') then raise exception '定了担保人以后才能办这一步'; end if;
  if app_role() is distinct from 'director' and not coalesce((select app_now() <= deadline + p_grace from arr_cycle where name = r.cycle), false) then
    raise exception '「%」一轮已经截稿，要改的请找中心负责人', r.cycle; end if;
  return r;
end $$;
revoke execute on function arr_step_lock(uuid, interval) from public;

create or replace function record_arr_number(p_id uuid, p_number int, p_link text default null) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; ln text := nullif(btrim(coalesce(p_link, '')), ''); fo text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  r := arr_step_lock(p_id, interval '48 hours');   -- 压着截稿投完的，回来还填得上
  if p_number is null or p_number <= 0 then raise exception '投稿编号是大于 0 的整数，在 OpenReview 的投稿页上看'; end if;
  if ln is not null then
    fo := substring(ln from '^https://openreview\.net/[A-Za-z]+\?(?:[^#\s]*&)?id=([A-Za-z0-9_-]{6,40})(?:[&#]\S*)?$');
    if fo is null then raise exception '链接要是这篇稿子在 openreview.net 上的地址，如 https://openreview.net/forum?id=…'; end if;
  end if;
  -- 同一轮的编号一个一个登，免得两个人同时填同一个
  perform 1 from arr_cycle where name = r.cycle for no key update;
  if exists (select 1 from arr_registration x where x.cycle = r.cycle and x.id <> p_id and x.status in ('pending', 'approved', 'returned') and arr_number(x) = p_number) then
    raise exception '编号 % 这一轮已经有人填过，请核对', p_number; end if;
  update arr_registration set or_number = p_number, or_forum = fo, updated_at = now() where id = p_id and (or_number, or_forum) is distinct from (p_number, fo);
end $$;

-- ---------- 四、第 4 步：投前检查 ----------
create or replace function submit_arr_check(p_id uuid, p_items text[]) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; s record; miss text;
begin
  r := arr_step_lock(p_id);
  select * into s from arr_step_of(r);
  if s.state = 'number' then raise exception '先填 OpenReview 投稿编号，再提交检查'; end if;
  if s.state = 'checking' then raise exception '已经提交，等中心负责人看'; end if;
  if s.state = 'done' then raise exception '检查已经通过，不用再提交'; end if;
  select string_agg(i.label, '、' order by i.ord) into miss from arr_check_item i where (r.resub or not i.resub_only) and i.code <> all (coalesce(p_items, '{}'));
  if miss is not null then raise exception '还有没勾的：%', miss; end if;
  update arr_check set status = 'replaced' where reg_id = p_id and status <> 'replaced';
  insert into arr_check (reg_id, snapshot, items, submitted_by)
    values (p_id, arr_snapshot(r), (select array_agg(i.code order by i.ord) from arr_check_item i where r.resub or not i.resub_only), app_uid());
end $$;

-- 通过，或退回并写原因。通过以后发现问题，也可以再退回
create or replace function decide_arr_check(p_id uuid, p_pass boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare r arr_registration; s record; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '投前检查由中心负责人定' using errcode = '42501'; end if;
  if p_pass is null then raise exception '请选择通过或退回'; end if;
  select * into r from arr_registration where id = p_id for update;
  if not found then raise exception '这份申请不存在'; end if;
  if r.cycle is distinct from arr_current() then raise exception '「%」一轮已经结束', r.cycle; end if;
  select * into s from arr_step_of(r);
  if s.state = 'changed' then raise exception '送检以后稿件信息改过，要等申请人重新提交'; end if;
  if not (coalesce(s.state, '') = 'checking' or (s.state = 'done' and not p_pass)) then raise exception '这份申请现在没有要看的检查'; end if;
  if not p_pass and nt is null then raise exception '请写明退回的原因'; end if;
  if length(nt) > 400 then raise exception '原因不超过 400 字'; end if;
  update arr_check set status = case when p_pass then 'passed' else 'returned' end, note = nt, decided_by = app_uid(), decided_at = now() where reg_id = p_id and status <> 'replaced';
end $$;
select expose('record_arr_number(uuid, int, text)', 'submit_arr_check(uuid, text[])', 'decide_arr_check(uuid, boolean, text)');

-- ---------- 五、页面读的 ----------
create or replace view api.arr_check_item as select code, ord, label, explain, resub_only, source from arr_check_item where app_role() is not null;
grant select on api.arr_check_item to app_api;
do $do$
declare v text; x text;
begin
  -- 申请：末尾加 steps
  v := pg_get_viewdef('api.arr_registration'::regclass);
  if position('arr_steps(' in v) = 0 then
    x := regexp_replace(v, '(\mAS earlier)(\s+FROM)', E'\\1,\n    arr_steps(r.id) AS steps\\2');
    if x = v then raise exception '0771：api.arr_registration 找不到 earlier'; end if;
    execute 'create or replace view api.arr_registration as ' || x;
  end if;
  -- 担保：末尾加投稿编号。退回、撤回以后就不给了
  v := pg_get_viewdef('api.arr_claim'::regclass);
  if position('arr_number(' in v) = 0 then
    x := regexp_replace(v, '(\mAS can_decline)(\s+FROM)', E'\\1,\n    CASE WHEN c.status = ''agreed'' AND r.status = ''approved'' THEN arr_number(r.*) END AS number\\2');
    if x = v then raise exception '0771：api.arr_claim 找不到 can_decline'; end if;
    execute 'create or replace view api.arr_claim as ' || x;
  end if;
  -- 审计：检查记录和申请一样，只有看得到全部申请的人能查
  v := pg_get_viewdef('api.audit_log'::regclass);
  if position('''arr_check''' in v) = 0 then
    x := replace(v, $x$'arr_reg_author'::text, $x$, $x$'arr_reg_author'::text, 'arr_check'::text, $x$);
    if x = v then raise exception '0771：api.audit_log 找不到 arr_reg_author'; end if;
    execute 'create or replace view api.audit_log as ' || x;
  end if;
end $do$;
