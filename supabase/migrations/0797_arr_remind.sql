-- 0797 不能通过的投稿申请：私信提醒申请人；一位合格作者都没有的不能通过（中心负责人 2026-12-30）
--   一、投稿池多一条规则 need_eligible：至少要有一位合格作者（有审稿资格、能当互审人）。互审人从作者里定的池子才有这一条，默认开着，在「改投稿池」里能关。
--       开着的，作者都没有资格的申请不能通过；已经通过的不动。关掉的照旧按 none_cap 限篇数。
--   二、remind_arr：中心负责人给申请人发一条私信，写明哪里不对、哪天以前改好，申请不退回。同一份一天一次；通知暂停中的不发，也不记成提醒过。
--   三、申请人看得到自己申请里填得不对的几条；篇数到上限的，提醒过以后才写给他，不写数字。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/director.md、unit-owner.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure); x text;
begin
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0797：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- ---------- 一、规则 ----------
do $$
begin
  -- 只在加这一列的时候打开，重跑不改中心负责人后来的设置
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'arr_cycle' and column_name = 'need_eligible') then
    alter table arr_cycle add column need_eligible boolean not null default false;
    update arr_cycle set need_eligible = true where reviewer_mode = 'author';
  end if;
end $$;
comment on column arr_cycle.need_eligible is '作者里至少要有一位合格作者，没有的不能通过';
update arr_preset set rules = rules || '{"need_eligible": true}' where rules->>'reviewer' = 'author' and not rules ? 'need_eligible';
select pg_temp.fn_sub('arr_pool_rules(text)', $x$'none_cap', c.none_cap,$x$, $x$'none_cap', c.none_cap, 'need_eligible', c.need_eligible,$x$);
select pg_temp.fn_sub('save_arr_pool(text,jsonb,text)', $x$'inelig_cap','none_cap','items'$x$, $x$'inelig_cap','none_cap','need_eligible','items'$x$);
select pg_temp.fn_sub('save_arr_pool(text,jsonb,text)', $x$'作者都没有资格的最多几篇', 100);$x$, $x$'作者都没有资格的最多几篇', 100);
  begin c.need_eligible := c.reviewer_mode = 'author' and coalesce((r->>'need_eligible')::boolean, true); exception when others then raise exception 'need_eligible 写 true 或 false'; end;$x$);
select pg_temp.fn_sub('save_arr_pool(text,jsonb,text)', $x$none_cap = c.none_cap where$x$, $x$none_cap = c.none_cap, need_eligible = c.need_eligible where$x$);

select pg_temp.fn_sub('arr_reg_issues(uuid)', $x$jsonb_build_object('code', 'none_elig', 'block', false, 'cap', cy.none_cap); end if;$x$,
  $x$jsonb_build_object('code', 'none_elig', 'block', cy.need_eligible and r.status <> 'approved', 'cap', cy.none_cap, 'venue', cy.venue); none := not cy.need_eligible; end if;$x$);
-- 没填完的带上会议：ICML 的那一项叫「投稿类型」，和申请表一致
select pg_temp.fn_sub('arr_reg_issues(uuid)', $x$jsonb_build_object('code', 'missing', 'block', true, 'what', miss)$x$, $x$jsonb_build_object('code', 'missing', 'block', true, 'what', miss, 'venue', cy.venue)$x$);
-- 还没通过的，第 2 步照样是「填互审人」；以前没有合格作者就通过了的，照旧跳过
select pg_temp.fn_sub('arr_needs_reviewer(arr_registration)', $x$not arr_none_eligible(r.id)$x$, $x$(not arr_none_eligible(r.id) or (c.need_eligible and r.status <> 'approved'))$x$);

-- 页面、报错、私信用同一套话。没带篇数的（写给申请人的）只说到了上限
create or replace function arr_issue_text(p jsonb) returns text language sql immutable as $$
  select case p->>'code'
    when 'missing' then '还没填完：' || (select string_agg(case x when 'track' then case when btrim(p->>'venue') ~* '^ICML' then '投稿类型' else '方向' end when 'resub' then '是不是重投' else '作者有没有审稿资格' end, '、') from jsonb_array_elements_text(p->'what') x)
    when 'score1' then '以前的版本主审分是 1 分，按 ARR 规定不能再投'
    when 'score15' then format('上一版（%s）主审分是 1.5 分，按 ARR 规定下一轮不能重投，要再隔一轮', p->>'prev')
    when 'none_elig' then format('%s 的投稿要有至少一位合格作者，由这位作者担任互审人', p->>'venue')
    when 'clash' then format('%s 的审稿资格，和已通过的另一份申请里填的相反，请向本人核对', p->>'who')
    when 'cap' then p->>'who' || case when p ? 'n' then format(' 这一轮已通过 %s 篇，达到上限 %s 篇', p->>'n', p->>'cap') else ' 这一轮的篇数已到上限' end
    when 'first' then p->>'who' || case when p ? 'n' then format(' 这一轮作为第一作者或共同一作已通过 %s 篇，达到上限 %s 篇', p->>'n', p->>'cap') else ' 这一轮作为第一作者或共同一作的篇数已到上限' end
    when 'inelig' then p->>'who' || case when p ? 'n' then format(' 没有审稿资格，已通过 %s 篇，达到上限 %s 篇', p->>'n', p->>'cap') else ' 没有审稿资格，这一轮的篇数已到上限' end
    when 'none' then p->>'who' || case when p ? 'n' then format(' 已有 %s 篇作者都没有审稿资格的稿子，达到上限 %s 篇', p->>'n', p->>'cap') else ' 作者都没有审稿资格的稿子已到上限' end end $$;

-- ---------- 二、提醒 ----------
create table if not exists arr_remind (
  id        uuid primary key default gen_random_uuid(),
  reg_id    uuid not null references arr_registration(id) on delete cascade,
  to_id     uuid not null references app_user(id),
  by_id     uuid references app_user(id),
  at        timestamptz not null default now(),
  text      text not null,
  note      text,
  outbox_id bigint
);
create index if not exists arr_remind_reg on arr_remind (reg_id, at desc);
select seal('arr_remind');
create or replace trigger audit after insert or update or delete on arr_remind for each row execute function trg_audit();

-- 发给谁：提交的人。中心负责人自己代交的，发给研究单元负责人
create or replace function arr_remind_to(r arr_registration) returns uuid language sql stable security definer set search_path = public as $$
  select case when r.created_by is distinct from app_uid() then r.created_by else (select nullif(owner_id, app_uid()) from project where id = r.project_id) end $$;
-- 发不了的原因；能发的是空
create or replace function arr_remind_no(p_to uuid) returns text language sql stable security definer set search_path = public as $$
  select case when p_to is null or not exists (select 1 from app_user where id = p_to) then '找不到提交的人，请当面告诉他'
    else (select case when u.active and coalesce(u.feishu_union_id, u.feishu_open_id) is not null then null else u.name || ' 没有能收私信的账号，请当面告诉他' end from app_user u where u.id = p_to) end $$;
-- 正文：不能通过的几条，至多 120 字，放不下的写还有几处。没有不能通过的是空
create or replace function arr_remind_text(r arr_registration) returns text language plpgsql stable security definer set search_path = public as $$
declare head text := format('你的「%s」投稿申请现在不能通过：', arr_title(r.cycle)); tail text := format('。请在 %s前改好。', arr_until(r.cycle)); s text := ''; x text; n int := 0; k int; xs text[];
begin
  select array_agg(arr_issue_text(i - 'n' - 'cap') order by o) into xs from jsonb_array_elements(arr_reg_issues(r.id)) with ordinality z(i, o) where (i->>'block')::boolean;
  k := coalesce(array_length(xs, 1), 0);
  if k = 0 then return null; end if;
  foreach x in array xs loop
    exit when n > 0 and length(head || s || '；' || x || tail) + case when n + 1 < k then 9 else 0 end > 120;
    s := s || case when n > 0 then '；' else '' end || x; n := n + 1;
  end loop;
  return head || s || case when n < k then format('；另有 %s 处', k - n) else '' end || tail;
end $$;

-- 人工发的提醒，隔天同样的话也照发；自动的照旧不重复催
select pg_temp.fn_sub('trg_outbox_level()', $x$if new.obj_id is not null and exists ($x$, $x$if coalesce(current_setting('fp.again', true), '') <> 'on' and new.obj_id is not null and exists ($x$);

create or replace function remind_arr(p_id uuid, p_note text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare r arr_registration; txt text; v_note text := nullif(btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), ''); who uuid; why text; last arr_remind; was bigint; o feishu_outbox;
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人提醒' using errcode = '42501'; end if;
  select * into r from arr_registration where id = p_id for update;
  if not found then raise exception '没有这份申请'; end if;
  if r.status <> 'pending' then raise exception '这份申请已经决定过，不用提醒'; end if;
  if not arr_live(r.cycle) then raise exception '这一轮已经结束，不能提醒'; end if;
  txt := arr_remind_text(r);
  if txt is null then raise exception '这份申请没有不能通过的地方，不用提醒'; end if;
  if length(v_note) > 100 then raise exception '补充的话不超过 100 个字'; end if;
  who := arr_remind_to(r); why := arr_remind_no(who);
  if why is not null then raise exception '%', why; end if;
  if notice_paused() then return jsonb_build_object('sent', false, 'why', 'paused', 'message', '通知暂停中，这条没有发出'); end if;
  select * into last from arr_remind where reg_id = r.id order by at desc limit 1;
  if (last.at at time zone 'Asia/Shanghai')::date = (app_now() at time zone 'Asia/Shanghai')::date then
    return jsonb_build_object('sent', false, 'why', 'today', 'at', last.at, 'message', format('今天 %s 已经提醒过，明天才能再发', to_char(last.at at time zone 'Asia/Shanghai', 'HH24:MI'))); end if;
  select coalesce(max(id), 0) into was from feishu_outbox;
  perform set_config('fp.again', 'on', true);
  perform notice('submission:action', who::text, txt, '#/outcome/arr/' || r.id, '修改申请', null, 'arr:' || r.id);
  perform set_config('fp.again', '', true);
  select * into o from feishu_outbox where id > was and user_id = who and payload->>'key' = 'arr:' || r.id order by id desc limit 1;
  -- 没有真正排上去的，不说发了
  if o.id is null or o.status <> 'queued' then return jsonb_build_object('sent', false, 'why', 'stopped', 'message', '没有发出' || coalesce('：' || o.last_error, '')); end if;
  -- 补充的话另起一行，不占正文的字数。分两次写：改了 text 会重算 say
  if v_note is not null then
    update feishu_outbox set payload = payload || jsonb_build_object('text', txt || E'\n' || v_note, 'more', v_note) where id = o.id;
    update feishu_outbox set payload = payload || jsonb_build_object('say', txt) where id = o.id;
  end if;
  insert into arr_remind (reg_id, to_id, by_id, at, text, note, outbox_id) values (r.id, who, app_uid(), app_now(), txt, v_note, o.id);
  return jsonb_build_object('sent', true, 'at', app_now(), 'to', (select name from app_user where id = who), 'message',
    case when o.next_at > app_now() then format('已排上，%s 发出', to_char(o.next_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')) else '已发出' end);
end $$;

-- 页面读的：能提醒的（待决定、不能通过）写好正文；提醒过的写最近一次是什么时候、谁发的
create or replace function arr_reminds() returns table (reg_id uuid, text text, no text, to_name text, at timestamptz, by_name text) language sql stable security definer set search_path = public as $$
  select r.id, m.txt, case when m.txt is not null then arr_remind_no(m.who) end, (select u.name from app_user u where u.id = m.who), k.at, (select u.name from app_user u where u.id = k.by_id)
  from arr_registration r cross join lateral (select case when r.status = 'pending' and arr_live(r.cycle) then arr_remind_text(r) end as txt, arr_remind_to(r) as who) m
    left join lateral (select x.at, x.by_id from arr_remind x where x.reg_id = r.id order by x.at desc limit 1) k on true
  where app_role() = 'director' and (m.txt is not null or k.at is not null) $$;
revoke execute on function arr_issue_text(jsonb), arr_remind_to(arr_registration), arr_remind_no(uuid), arr_remind_text(arr_registration) from public;
select expose('remind_arr(uuid, text)', 'arr_reminds()');
create or replace view api.arr_remind as select * from arr_reminds();
grant select on api.arr_remind to app_api;

do $do$
declare v text; x text;
begin
  -- 审计记录里的提醒，和名额一样只给每个池子都看得全的人
  v := pg_get_viewdef('api.audit_log'::regclass);
  if position('arr_remind' in v) = 0 then
    x := replace(v, $x$'arr_pool_cap'::text, $x$, $x$'arr_pool_cap'::text, 'arr_remind'::text, $x$);
    if x = v then raise exception '0797：api.audit_log 找不到 arr_pool_cap'; end if;
    execute 'create or replace view api.audit_log as ' || x;
  end if;
end $do$;

-- ---------- 三、申请人看得到的 ----------
create or replace function arr_issues_for(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(case when v.full then x else x - 'n' - 'cap' end order by o), '[]') from (select arr_pool_all((select cycle from arr_registration where id = p_id)) as full, exists (select 1 from arr_remind where reg_id = p_id) as told) v,
    jsonb_array_elements(arr_reg_issues(p_id)) with ordinality z(x, o)
  where arr_can_see_id(p_id) and (v.full or x->>'code' in ('missing', 'score1', 'score15', 'no_score', 'prev_withdrawn', 'not_resub', 'none_elig', 'clash') or ((x->>'block')::boolean and v.told)) $$;
