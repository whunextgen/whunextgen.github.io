-- 0361 人这条线（b）之二：身份变动后核对工资职级
--   promote / set_rank 记 person.rank_changed；处理函数私信有 salary.manage 的人，并在他们的待办里列「核对工资职级」，
--   直到有人为此人设过职级（set_person_grade）或点「职级不变」（ack_rank_pay）。网站人员条目的身份一栏排进 person_ext_request。

alter table rank_change add column if not exists pay_checked_at timestamptz;
alter table rank_change add column if not exists pay_checked_by uuid references app_user;
-- 上线前的身份变动不补待办
update rank_change set pay_checked_at = decided_at where pay_checked_at is null;

create or replace function promote(p_person uuid, p_rank text, p_basis text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare pr person; rid uuid;
begin
  select * into pr from person where id = p_person for update;
  if pr.rank = p_rank then return; end if;
  insert into rank_change (person_id, from_rank, to_rank, basis, decided_by) values (p_person, pr.rank, p_rank, left(p_basis, 300), app_uid()) returning id into rid;
  update person set rank = p_rank, updated_at = now() where id = p_person;
  if pr.user_id is not null then
    perform notify_user(pr.user_id, format('身份认定：你的身份已认定为 %s（原为 %s）。依据：%s', rank_label(p_rank), rank_label(pr.rank), p_basis));
  end if;
  perform emit_event('person', p_person, 'rank_changed', pr.rank, p_rank, jsonb_build_object('rank_change_id', rid, 'basis', left(p_basis, 300)));
end $$;

create or replace function set_rank(p_person uuid, p_rank text, p_basis text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare pr person; b text := btrim(coalesce(p_basis, '')); rid uuid;
begin
  if app_role() is distinct from 'director' then raise exception '身份由中心负责人认定' using errcode = '42501'; end if;
  select * into pr from person where id = p_person for update;
  if not found then raise exception '人员不存在'; end if;
  if p_rank is null or rank_label(p_rank) is null then raise exception '身份不在六种之内'; end if;
  if pr.rank = p_rank then raise exception '此人已是 %', rank_label(p_rank); end if;
  if b = '' then raise exception '请写明认定的依据，例如考核结论或联席会议决议'; end if;
  if length(b) > 300 then raise exception '依据不得超过 300 个字'; end if;
  insert into rank_change (person_id, from_rank, to_rank, basis, decided_by) values (p_person, pr.rank, p_rank, b, app_uid()) returning id into rid;
  update person set rank = p_rank, updated_at = now() where id = p_person;
  if pr.user_id is not null then
    perform notify_user(pr.user_id, format('身份认定：你的身份已由 %s 认定为 %s（原为 %s）。依据：%s', (select name from app_user where id = app_uid()), rank_label(p_rank), rank_label(pr.rank), b));
  end if;
  perform emit_event('person', p_person, 'rank_changed', pr.rank, p_rank, jsonb_build_object('rank_change_id', rid, 'basis', b));
end $$;

create or replace function b_on_rank_changed(e object_event)
returns void language plpgsql security definer set search_path to 'public' as $$
declare p person; who uuid;
begin
  select * into p from person where id = e.obj_id;
  if not found then return; end if;
  for who in select id from app_user where active and user_perm(id, 'salary.manage') loop
    perform notify_user_link(who, format('身份变动：%s 由 %s 认定为 %s，请核对工资职级', p.name, coalesce(rank_label(e.from_state), e.from_state), coalesce(rank_label(e.to_state), e.to_state)),
                             '#/staff/salary', '核对职级');
  end loop;
  perform person_ext_queue(p.id, 'website', 'update', jsonb_build_object('rank', e.to_state));
end $$;
insert into event_rule (obj_kind, event, handler, note) values
  ('person', 'rank_changed', 'b_on_rank_changed', '身份变动：通知编工资表的人核对工资职级；网站人员条目更新身份')
on conflict do nothing;

-- 设职级即视为已核对此人此前的身份变动
create or replace function set_person_grade(p_person uuid, p_grade uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform need_perm('salary.manage');
  if p_grade is not null and not exists (select 1 from pay_grade where id = p_grade and active) then raise exception '职级不存在或已停用'; end if;
  update person set pay_grade_id = p_grade, updated_at = now() where id = p_person;
  if not found then raise exception '没有这份人员档案'; end if;
  update rank_change set pay_checked_at = now(), pay_checked_by = app_uid() where person_id = p_person and pay_checked_at is null;
end $$;

-- 核对后职级不变
create or replace function ack_rank_pay(p_rank_change uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform need_perm('salary.manage');
  update rank_change set pay_checked_at = now(), pay_checked_by = app_uid() where id = p_rank_change and pay_checked_at is null;
  if not found then raise exception '这条身份变动已核对过'; end if;
end $$;
