-- 0635 毕业论文研究单元不受成长路径身份和数量限制（议题 #327，合并 #318、#322、#324、#326）
-- 依据：培养路径第八条，主线上的成果「本人对自己主线上的草稿负责，不受负责研究单元须为 Assistant 的限制」。
-- 一、新入口 propose_thesis_unit：在读硕士、博士研究生（app_user.kind 为 master 或 phd、人员档案在岗，与 0614 主线任务「建立毕业论文研究单元」
--     的对象口径一致）申请本人的毕业论文研究单元时，不受 unit_apply_min_rank（Intern 也可以提），也不受 Assistant 同时负责两个研究单元的上限。
--     其余照旧：课题负责人同意、联席会议成立、名单、同名检查都走 propose_unit；每人只有一个毕业论文研究单元（0614 的 set_unit_thesis 和唯一索引）；
--     提交后即标记为毕业论文研究单元，硕士的默认合作者照 0614 补上。
-- 二、propose_unit 的两条身份检查只在这个入口里跳过（事务内标志 app.thesis_apply，由 propose_thesis_unit 设置）；
--     Assistant 两个研究单元的上限不再把毕业论文研究单元算进去。
-- 指南：已同步（web/src/guide.tsx 主线任务一条；docs/manual/member.md、unit-owner.md）

create or replace function is_thesis_student(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user u where u.id = p_user and u.active and u.kind in ('master', 'phd')
                   and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active'))
$$;
revoke execute on function is_thesis_student(uuid) from public;

-- propose_unit 的两条身份检查：毕业论文入口里跳过；两个上限不算毕业论文研究单元
do $$
declare d text := pg_get_functiondef('public.propose_unit(uuid, uuid, text, date, date, text, text)'::regprocedure); n text;
begin
  n := replace(d, $a$if app_role() is distinct from 'director' and exists (select 1 from person where user_id = app_uid() and status in ('active','offroll')) then$a$,
                  $b$if app_role() is distinct from 'director' and coalesce(current_setting('app.thesis_apply', true), '') <> 'on' and exists (select 1 from person where user_id = app_uid() and status in ('active','offroll')) then$b$);
  if n = d then raise exception 'propose_unit：没有找到身份检查'; end if;
  d := n;
  n := replace(d, $a$(select count(*) from project where owner_id = app_uid() and layer = 'paper' and active) >= 2$a$,
                  $b$(select count(*) from project where owner_id = app_uid() and layer = 'paper' and active and not thesis) >= 2$b$);
  if n = d then raise exception 'propose_unit：没有找到两个研究单元上限的检查'; end if;
  execute n;
end $$;

create or replace function propose_thesis_unit(p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid; other project;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not is_thesis_student(app_uid()) then raise exception '毕业论文研究单元由在读硕士、博士研究生本人申请'; end if;
  select * into other from project where owner_id = app_uid() and thesis and active and layer = 'paper';
  if found then raise exception '本人已有毕业论文研究单元「%」，每人只能有一个', other.name; end if;
  perform set_config('app.thesis_apply', 'on', true);
  uid := propose_unit(null, p_parent, p_name, p_meeting_on, p_minutes_on, p_note, p_members);
  perform set_config('app.thesis_apply', '', true);
  perform set_unit_thesis(uid, true);
  return uid;
end $$;
select expose('propose_thesis_unit(uuid, text, date, date, text, text)');
