-- 研究单元绑定 Aldine 项目：填编号或直接贴项目地址
-- 负责人多数是从 Aldine 项目页复制地址，原来只收 /p/ 后面的编号，贴整段会被拒，也不知道编号在哪。
-- 现在两种都收：贴地址的按阶段稿链接同一规则取 /nas/aldine/p/ 后面那一段，大小写不敏感。
-- 编号仍是 4 到 20 位小写字母或数字；格式不对时的提示写明在哪新建项目、编号在哪。
-- 指南：已同步（研究单元基本项：Aldine 项目是什么、怎么建、编号在哪；绑定可填编号或地址）

create or replace function set_unit_aldine(p_unit uuid, p_aldine text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare p project; raw text := lower(btrim(coalesce(p_aldine, ''))); v text; other text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' then raise exception '研究单元不存在'; end if;
  if not can_manage_unit(p_unit) then raise exception '研究单元绑定的 Aldine 项目由负责人或中心负责人设定' using errcode = '42501'; end if;
  if p.unit_status = 'ended' and app_role() is distinct from 'director' then raise exception '研究单元已结束，绑定不再修改'; end if;
  v := nullif(raw, '');
  -- 贴的是 Aldine 项目地址：取 /nas/aldine/p/ 后面那一段（与阶段稿链接同一规则）；既不是编号也不是项目地址的报错，不当成解除绑定
  if v is not null and v !~ '^[a-z0-9]{4,20}$' then
    v := aldine_link_project(raw);
    if v is null then
      raise exception 'Aldine 项目编号是 4 到 20 位小写字母或数字：在 Aldine 里新建项目（模板选「CLAIN arXiv preprint」）后打开它，地址 /p/ 后面那一段就是；也可以把项目地址整段贴在这里';
    end if;
  end if;
  if v is not distinct from p.aldine_project_id then return; end if;
  other := aldine_bound_elsewhere(p_unit, v);
  if other is not null then raise exception '这个 Aldine 项目已绑定研究单元「%」，一个项目只绑一个研究单元', other; end if;
  update project set aldine_project_id = v where id = p_unit;
  perform emit_event('unit', p_unit, case when v is null then 'aldine_unbound' else 'aldine_bound' end, p.aldine_project_id, v, jsonb_build_object('by', 'owner'));
end $$;
