-- 0659 人员档案加「工作方式」（原在 finance-portal 分支编号 0649）（反馈 #83 / 议题 #305）：线上 / 线下，与在岗、非编等状态分开。
--   一、person 加列 work_mode（可空，只允许 online / offline），存量默认留空，由人事岗补填。
--   二、save_person_record 加参数 p_work_mode：仅线上、线下或留空；只作记录和筛选，不影响在岗判断、劳务排布和权限。
--   三、api.person 加 work_mode，人员名单（人员档案页）可按工作方式筛选、显示。
--   改动留痕沿用人员档案其它字段同一道审计（person 表的 audit 触发器记 old/new），这里不另起表。
-- 指南：已同步

alter table person add column work_mode text check (work_mode is null or work_mode in ('online','offline'));

-- ---- save_person_record（自 0591 定义起改：末尾加 p_work_mode）----
drop function if exists save_person_record(uuid, text, text, text, text, date, date, text, text, text, text, text, uuid);
CREATE FUNCTION public.save_person_record(p_id uuid, p_no text, p_name text, p_kind text, p_status text, p_joined date, p_left date, p_edu text, p_school text, p_direction text, p_mentor text, p_note text, p_approver uuid DEFAULT NULL::uuid, p_work_mode text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n text := btrim(coalesce(p_name, '')); no_ text := nullif(btrim(coalesce(p_no, '')), ''); k text := nullif(btrim(coalesce(p_kind, '')), '');
  s text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'active'); old person; pid uuid; nx int; d date; xid uuid; wm text;
  t text[] := array[nullif(btrim(coalesce(p_edu, '')), ''), nullif(btrim(coalesce(p_school, '')), ''), nullif(btrim(coalesce(p_direction, '')), ''),
                    nullif(btrim(coalesce(p_mentor, '')), ''), nullif(btrim(coalesce(p_note, '')), '')];
begin
  perform need_perm('people.manage');
  wm := nullif(btrim(coalesce(p_work_mode, '')), '');
  if n = '' then raise exception '请填写姓名'; end if;
  if length(n) > 40 then raise exception '姓名不得超过 40 个字'; end if;
  if k is not null and k not in ('teacher','postdoc','phd','master','ra','ri','visitor','external') then
    raise exception '类别仅限教师、博士后、博士、硕士、研究助理、研究实习生、访问学生或外部人员';
  end if;
  if s not in ('active','offroll','left') then raise exception '状态仅限在岗、非编或已离开'; end if;
  if wm is not null and wm not in ('online','offline') then raise exception '工作方式仅限线上或线下'; end if;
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
    insert into person (no, name, kind, status, joined_on, left_on, edu, school, direction, mentor, note, work_mode)
    values (no_, n, k, s, p_joined, case when s = 'left' then coalesce(p_left, app_today()) end, t[1], t[2], t[3], t[4], t[5], wm) returning id into pid;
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
           edu = t[1], school = t[2], direction = t[3], mentor = t[4], note = t[5], work_mode = wm, updated_at = now() where id = p_id;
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
select expose('save_person_record(uuid, text, text, text, text, date, date, text, text, text, text, text, uuid, text)');

-- ---- api.person：加 work_mode（沿用 0645 的列，含 away_since、term_late，末尾加一列）----
create or replace view api.person as
  select p.id, p.name, p.no, p.kind, p.status, p.joined_on, p.left_on, p.edu, p.school, p.direction, p.mentor, p.note,
         p.user_id, u.name as account_name, u.active as account_active, (p.feishu_union_id is not null) as has_feishu,
         exists (select 1 from staff_assignment s where s.person_id = p.id) as has_pay, p.updated_at,
         p.ignore_note, p.ignored_at, (select name from app_user where id = p.ignored_by) as ignored_by_name,
         (select coalesce(jsonb_agg(jsonb_build_object('id', pj.id, 'code', pj.code, 'name', pj.name, 'layer', pj.layer, 'joined_on', m.joined_on) order by pj.code), '[]'::jsonb)
            from project_member m join project pj on pj.id = m.project_id where m.person_id = p.id and m.left_on is null) as units,
         (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'project_id', pj.id, 'code', pj.code, 'name', pj.name, 'end_on', t.end_on) order by t.end_on), '[]'::jsonb)
            from trial t join project pj on pj.id = t.project_id where t.person_id = p.id and t.status = 'running') as trials,
         (select coalesce(jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) order by s.seq), '[]'::jsonb)
            from seminar_organizer o join seminar s on s.code = o.seminar where o.person_id = p.id) as organizes,
         p.away_since, case when p.user_id is not null then dtask_term_count(p.user_id) end as term_late,
         p.work_mode
  from person p left join app_user u on u.id = p.user_id
  where has_perm('read.people');
