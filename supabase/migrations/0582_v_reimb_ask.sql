-- 联动修补第三轮 v 线（经费）之三：报销咨询查不到时可以提问。
-- 成员在「报销咨询」页提问（ask_reimb）→ reimb_ask.asked 事件，v_on_reimb_ask 私信财务岗，待办 v_reimb_ask 列给财务岗；
-- 财务岗答复（answer_reimb_ask）时选经费卡和支出类型，答复同时经 add_ruling 记入报销要求（来源「成员咨询」），
-- reimb_ask.answered 事件私信提问人；提问人可撤回（withdraw_reimb_ask）。页面 Ask.tsx，MCP 经 api.reimb_ask 与三个函数。

create table if not exists reimb_ask (
  id              uuid primary key default gen_random_uuid(),
  asked_by        uuid not null references app_user,
  topic           text not null,                 -- 成员说的支出类型叫法
  question        text not null,
  card_id         uuid references fund_card,     -- 答复时财务岗选定
  expense_type_id uuid references expense_type,
  status          text not null default 'open' check (status in ('open', 'answered', 'withdrawn')),
  verdict         text check (verdict in ('yes', 'no', 'conditional')),
  answer          text,
  ruling_id       uuid references reimb_ruling,
  answered_by     uuid references app_user,
  answered_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists reimb_ask_open on reimb_ask (status, created_at);
select seal('reimb_ask');
drop trigger if exists audit on reimb_ask;
create trigger audit after insert or update or delete on reimb_ask for each row execute function trg_audit();

create or replace function public.ask_reimb(p_topic text, p_question text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare tp text := nullif(btrim(coalesce(p_topic, '')), ''); qs text := nullif(btrim(coalesce(p_question, '')), ''); v uuid;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if tp is null then raise exception '请写明是哪一类支出'; end if;
  if qs is null then raise exception '请写明要问的情况'; end if;
  if length(tp) > 60 then raise exception '支出类型不超过 60 个字'; end if;
  if length(qs) > 1000 then raise exception '问题不超过 1000 个字'; end if;
  if (select count(*) from reimb_ask where asked_by = app_uid() and status = 'open') >= 10 then raise exception '还有 10 条提问没答复，等答复后再问'; end if;
  insert into reimb_ask (asked_by, topic, question) values (app_uid(), tp, qs) returning id into v;
  perform emit_event('reimb_ask', v, 'asked', null, 'open', jsonb_build_object('topic', tp));
  return v;
end $function$;

create or replace function public.withdraw_reimb_ask(p_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  update reimb_ask set status = 'withdrawn' where id = p_id and asked_by = app_uid() and status = 'open';
  if not found then raise exception '只能撤回本人还没答复的提问'; end if;
  perform emit_event('reimb_ask', p_id, 'withdrawn', 'open', 'withdrawn', '{}'::jsonb);
end $function$;

create or replace function public.answer_reimb_ask(p_id uuid, p_verdict text, p_answer text, p_card uuid, p_type uuid, p_on date default null, p_by text default null)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare a reimb_ask; n text := nullif(btrim(coalesce(p_answer, '')), ''); rid uuid;
begin
  perform need_role('finance', 'director');
  select * into a from reimb_ask where id = p_id for update;
  if not found then raise exception '提问不存在'; end if;
  if a.status <> 'open' then raise exception '这条提问已答复或已撤回'; end if;
  if p_verdict is null or p_verdict not in ('yes', 'no', 'conditional') then raise exception '结论只能是可报销、不可报销或有条件报销'; end if;
  if n is null then raise exception '请写答复'; end if;
  if length(n) > 1000 then raise exception '答复不超过 1000 个字'; end if;
  if p_card is null or p_type is null then raise exception '请选经费卡和支出类型，答复会记入这张卡的报销要求'; end if;
  rid := add_ruling(p_card, p_type, coalesce(p_on, app_today()), coalesce(nullif(btrim(coalesce(p_by, '')), ''), '学校财务'), p_verdict, n, '成员咨询');
  update reimb_ask set status = 'answered', verdict = p_verdict, answer = n, card_id = p_card, expense_type_id = p_type, ruling_id = rid,
         answered_by = app_uid(), answered_at = now() where id = p_id;
  perform emit_event('reimb_ask', p_id, 'answered', 'open', 'answered', jsonb_build_object('verdict', p_verdict, 'ruling_id', rid));
  return rid;
end $function$;

create or replace function public.v_on_reimb_ask(e object_event)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare a reimb_ask; u uuid; ty text;
begin
  select * into a from reimb_ask where id = e.obj_id;
  if not found then return; end if;
  if e.event = 'asked' then
    for u in select x.id from app_user x where x.active and x.role = 'finance' loop
      perform notify_user_link(u, format('报销咨询：%s 问「%s」能不能报：%s', coalesce((select name from app_user where id = a.asked_by), '成员'), a.topic, text_flat(a.question, 120)),
        '#/ask', '去答复');
    end loop;
  elsif e.event = 'answered' then
    select name into ty from expense_type where id = a.expense_type_id;
    perform notify_user_link(a.asked_by, format('你问的「%s」财务岗已答复：%s。%s（已记入「%s」的报销要求）',
      a.topic, case a.verdict when 'yes' then '可报销' when 'no' then '不可报销' else '有条件报销' end, a.answer, coalesce(ty, a.topic)), '#/ask', '查看');
  end if;
end $function$;
revoke all on function public.v_on_reimb_ask(object_event) from public;

insert into event_rule (obj_kind, event, handler, note) values
  ('reimb_ask', 'asked', 'v_on_reimb_ask', '报销咨询提问：私信财务岗'),
  ('reimb_ask', 'answered', 'v_on_reimb_ask', '报销咨询答复：私信提问人，答复已记入报销要求')
on conflict do nothing;

create or replace view todo_src_v_reimb_ask as
  select u.id as user_id, 'v_reimb_ask'::text as kind, 'reimb_ask'::text as obj_kind, a.id as obj_id,
         format('报销咨询：%s 问「%s」', coalesce(w.name, '成员'), a.topic) as title,
         '#/ask'::text as link, a.created_at as since, null::date as due
  from reimb_ask a left join app_user w on w.id = a.asked_by
  cross join lateral (select x.id from app_user x where x.active and x.role = 'finance') u
  where a.status = 'open';

insert into todo_kind (kind, tag, tone, go, sort, daily) values
  ('v_reimb_ask', '报销咨询', 'pri', '答复', 85, '待答复的报销咨询 {n} 条')
on conflict (kind) do nothing;

create or replace view api.reimb_ask as
  select a.id, a.asked_by, w.name as asker_name, a.topic, a.question, a.status, a.verdict, a.answer,
         a.card_id, c.card_no, a.expense_type_id, t.name as type_name, a.ruling_id,
         b.name as answered_by_name, a.answered_at, a.created_at,
         (a.asked_by = app_uid()) as mine,
         (a.status = 'open' and app_role() in ('finance', 'director')) as can_answer
  from reimb_ask a left join app_user w on w.id = a.asked_by left join app_user b on b.id = a.answered_by
  left join fund_card c on c.id = a.card_id left join expense_type t on t.id = a.expense_type_id
  where app_role() is not null and (a.asked_by = app_uid() or app_role() in ('finance', 'director'));
grant select on api.reimb_ask to app_api;

select rebuild_my_todo();
