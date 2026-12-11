-- 0591 人员档案改为已离开也经老师审批（中心负责人 12 月定：乙路与离职登记同一道审批）
--   一、save_person_record 加参数 p_approver：在册的人改为已离开时不再当即离开，只建一条离开登记（via = record）送老师审批，
--       档案状态和账号都不动；离开日期不能在以后（以后的走离职登记），已有办理中的离开登记的不再另建
--   二、老师批准：按离开日期调 person_leave（停账号、撤授权、预填交接单），经办人收到私信和「为交接事项指定接手人」；
--       不批准或退回：档案保持原样，经办人收到私信
-- 指南：已同步

drop function if exists save_person_record(uuid, text, text, text, text, date, date, text, text, text, text, text);
CREATE FUNCTION public.save_person_record(p_id uuid, p_no text, p_name text, p_kind text, p_status text, p_joined date, p_left date, p_edu text, p_school text, p_direction text, p_mentor text, p_note text, p_approver uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n text := btrim(coalesce(p_name, '')); no_ text := nullif(btrim(coalesce(p_no, '')), ''); k text := nullif(btrim(coalesce(p_kind, '')), '');
  s text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'active'); old person; pid uuid; nx int; d date; xid uuid;
  t text[] := array[nullif(btrim(coalesce(p_edu, '')), ''), nullif(btrim(coalesce(p_school, '')), ''), nullif(btrim(coalesce(p_direction, '')), ''),
                    nullif(btrim(coalesce(p_mentor, '')), ''), nullif(btrim(coalesce(p_note, '')), '')];
begin
  perform need_perm('people.manage');
  if n = '' then raise exception '请填写姓名'; end if;
  if length(n) > 40 then raise exception '姓名不得超过 40 个字'; end if;
  if k is not null and k not in ('teacher','postdoc','phd','master','ra','ri','visitor','external') then
    raise exception '类别仅限教师、博士后、博士、硕士、研究助理、研究实习生、访问学生或外部人员';
  end if;
  if s not in ('active','offroll','left') then raise exception '状态仅限在岗、非编或已离开'; end if;
  if exists (select 1 from person where name = n and id is distinct from p_id) then raise exception '已有名为「%」的人员，同名请加备注区分', n; end if;
  if no_ is not null and length(no_) > 20 then raise exception '编号不得超过 20 个字符'; end if;
  if no_ is not null and exists (select 1 from person where no = no_ and id is distinct from p_id) then raise exception '编号「%」已被占用', no_; end if;
  if exists (select 1 from unnest(t) x where length(x) > 300) then raise exception '学历、学校、研究方向、导师和备注每项不得超过 300 个字'; end if;
  if p_joined is not null and p_left is not null and p_left < p_joined then raise exception '离开日期不得早于加入日期'; end if;
  if p_id is null then
    if no_ is null and k in ('ra','ri','master') then
      perform pg_advisory_xact_lock(hashtext('person_no'));
      select coalesce(max(substring(no from '-(\d+)$')::int), 0) + 1 into nx from person where no ~ '^[A-Za-z]+-\d+$';
      no_ := case k when 'ra' then 'RA' when 'ri' then 'RI' else 'Master' end || '-' || lpad(nx::text, 3, '0');
    end if;
    -- 新建即为已离开的是补录历史，没有账号、名下没有东西，不走离开办理
    insert into person (no, name, kind, status, joined_on, left_on, edu, school, direction, mentor, note)
    values (no_, n, k, s, p_joined, case when s = 'left' then coalesce(p_left, app_today()) end, t[1], t[2], t[3], t[4], t[5]) returning id into pid;
  else
    select * into old from person where id = p_id for update;
    if not found then raise exception '人员档案不存在'; end if;
    -- 改为已离开（0591）：与离职登记同一道老师审批，批准后才离开、停账号；这里只提交审批，档案状态先不变
    if s = 'left' and old.status <> 'left' then
      d := coalesce(p_left, app_today());
      if old.user_id is not null and old.user_id = app_uid() then raise exception '不得将本人登记为已离开'; end if;
      if d > app_today() then raise exception '离开日期在以后的，请在「人事 › 离职登记」登记'; end if;
      if exists (select 1 from hr_exit where person_id = p_id and state in ('draft','pending','approved')) then
        raise exception '此人已有办理中的离开登记，请在「人事 › 离职登记」办理';
      end if;
      if p_approver is null or not hr_teacher(p_approver) or p_approver = app_uid() or p_approver is not distinct from old.user_id then
        raise exception '改为已离开须经老师审批：请选择审批老师（不能是本人或被登记的人）';
      end if;
    end if;
    update person set no = no_, name = n, kind = k,
           status = case when s = 'left' and old.status <> 'left' then old.status else s end, joined_on = p_joined,
           left_on = case when s = 'left' and old.status = 'left' then coalesce(p_left, old.left_on, app_today()) when s = 'left' then old.left_on end,
           edu = t[1], school = t[2], direction = t[3], mentor = t[4], note = t[5], updated_at = now() where id = p_id;
    if s = 'left' and old.status <> 'left' then
      insert into hr_exit (person_id, owner_id, approver_id, kind, effective_on, public_note, state, via)
      values (p_id, app_uid(), p_approver, 'other', d, '人员档案改为已离开', 'pending', 'record') returning id into xid;
      insert into hr_approval (object_kind, object_id, stage, approver_id, requested_by, snapshot)
      select 'exit', xid, 'exit', p_approver, app_uid(), to_jsonb(x) from hr_exit x where x.id = xid;
      perform hr_task(p_approver, 'exit', xid, '老师审批离职登记');
      perform emit_event('hr_exit', xid, 'submitted', null, 'pending', jsonb_build_object('person_id', p_id, 'via', 'record'));
    end if;
    pid := p_id;
  end if;
  return pid;
end $function$;
select expose('save_person_record(uuid, text, text, text, text, date, date, text, text, text, text, text, uuid)');

-- ---------- 二、审批有了结论 ----------
-- 挂在审批单上：老师的理由写在 hr_approval 上，审批单落定时离开登记的状态也已改好
create or replace function trg_s_exit_record_decided() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare x hr_exit;
begin
  select * into x from hr_exit where id = new.object_id;
  if x.id is null or x.via is distinct from 'record' then return null; end if;
  perform emit_event('hr_exit', x.id, 'decided', 'pending', x.state,
    jsonb_build_object('person_id', x.person_id, 'via', x.via, 'owner_id', x.owner_id, 'decision', new.state, 'note', new.note));
  return null;
end $$;
drop trigger if exists zz_s_exit_record_decided on hr_approval;
create trigger zz_s_exit_record_decided after update of state on hr_approval
  for each row when (old.state = 'pending' and new.object_kind = 'exit' and new.state in ('approved','rejected','returned'))
  execute function trg_s_exit_record_decided();

create or replace function s_exit_record_decided(e object_event) returns void
language plpgsql security definer set search_path to 'public' as $$
declare x hr_exit; nm text; why text; prior text := current_setting('app.uid', true);
begin
  select * into x from hr_exit where id = e.obj_id;
  if x.id is null or x.via is distinct from 'record' then return; end if;
  select name into nm from person where id = x.person_id;
  if e.data->>'decision' = 'approved' and x.state = 'approved' then
    -- 以经办人（人事岗）的身份办离开，与离职登记办结时同一个函数
    perform set_config('app.uid', case when user_perm(x.owner_id, 'people.manage') then x.owner_id::text else '' end, true);
    perform person_leave(x.person_id, x.effective_on, x.public_note, 'record');
    if exists (select 1 from hr_handover where exit_id = x.id and not done) then
      perform hr_task(x.owner_id, 'exit', x.id, '为离开人员的交接事项指定接手人');
    end if;
    perform set_config('app.uid', coalesce(prior, ''), true);
    perform notify_user_link(x.owner_id, format('离开登记已获老师批准：%s 已登记为离开（%s），账号已停用。名下事项列在交接单里，请逐项指定接手人', nm, to_char(x.effective_on, 'YYYY-MM-DD')),
                             '#/hr/exit?case=' || x.id, '查看离开登记');
  else
    why := e.data->>'note';
    perform notify_user_link(x.owner_id, format('离开登记%s：%s 的人员档案保持原样，账号照常%s', case when e.data->>'decision' = 'returned' then '被老师退回' else '未获老师批准' end, nm,
                             coalesce('。理由：' || nullif(btrim(why), ''), '')), '#/hr/exit?case=' || x.id, '查看离开登记');
  end if;
end $$;

insert into event_rule (obj_kind, event, handler, note) values
  ('hr_exit', 'decided', 's_exit_record_decided', 's：档案改为已离开送审有了结论 → 批准即离开，不批准或退回告诉经办人（0591）')
on conflict (obj_kind, event, handler) do nothing;
