-- 0663 研究单元改名作为主线任务（职责）下达，改到合规自动完成
--   中心负责人 2026-12-21 定：12-18 命名规矩（0654）的改名截止已到，名字仍不合规矩的研究单元，由负责人改名，作为主线任务下达，
--   逾期按 0645 的学期计次办理。两条：
--     duty_thesis_rename  毕业论文研究单元改用论文题目命名（个别下达）
--     duty_unit_rename    研究单元按命名规矩改名（其余不合规矩的单元）
--   条目由中心负责人逐个下达（director_task_item，project_id / obj_id 为研究单元），没有开关、不自动批量生成。
--   完成：unit_name_problems(name, thesis) 为空即完成，时间取最近一次改名事件（object_event renamed），没有则取判定时。
--   不再成立：研究单元已停用或换了负责人。
-- 指南：不涉及（命名规矩已在 0654 写入指南）
insert into director_task (code, title, detail, kinds, cond, overdue, active, manual) values
  ('duty_thesis_rename', '毕业论文研究单元改用论文题目命名', '按 12-18 的研究单元命名规矩，毕业论文研究单元用论文题目命名，不写人名和「毕业论文」字样。改到正则不再提示有问题即自动完成。', '{}', 'duty_thesis_rename', 'meet', true, false),
  ('duty_unit_rename', '研究单元按命名规矩改名', '按 12-18 的研究单元命名规矩：名字说出研究的问题或贡献，不只写体裁，不带人名；毕业论文研究单元用论文题目。改到正则不再提示有问题即自动完成。', '{}', 'duty_unit_rename', 'meet', true, false)
on conflict (code) do nothing;

do $d$ declare f text;
begin
  f := pg_get_functiondef('dtask_item_done'::regproc);
  if f !~ 'duty_unit_rename' then
    f := replace(f, $x$when 'duty_vote' then$x$, $x$when 'duty_unit_rename' then (select case when coalesce(cardinality(unit_name_problems(p.name, p.thesis)), 0) = 0 then coalesce((select max(e.at) from object_event e where e.obj_kind = 'unit' and e.obj_id = p.id and e.event = 'renamed'), app_now()) end from project p where p.id = i.project_id)
     when 'duty_thesis_rename' then (select case when coalesce(cardinality(unit_name_problems(p.name, p.thesis)), 0) = 0 then coalesce((select max(e.at) from object_event e where e.obj_kind = 'unit' and e.obj_id = p.id and e.event = 'renamed'), app_now()) end from project p where p.id = i.project_id)
     when 'duty_vote' then$x$);
    execute f;
  end if;
  f := pg_get_functiondef('dtask_item_valid'::regproc);
  if f !~ 'duty_unit_rename' then
    f := replace(f, $x$when 'duty_unit_consent' then$x$, $x$when 'duty_unit_rename' then exists (select 1 from project p where p.id = i.project_id and p.active and p.owner_id = i.user_id)
    when 'duty_thesis_rename' then exists (select 1 from project p where p.id = i.project_id and p.active and p.owner_id = i.user_id)
    when 'duty_unit_consent' then$x$);
    execute f;
  end if;
end $d$;
