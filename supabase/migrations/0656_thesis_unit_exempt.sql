-- 0656 毕业论文研究单元不受成长路径身份和数量限制（议题 #327，合并 #318、#322、#324、#326）
-- 原在 finance-portal 分支编号 0635，并入 nas-rewrite 时改号为 0656，并改在 0645、0654 之上：
--   propose_unit 以 0654 的定义为底（命名规矩、0645 的 Intern 与 Assistant 两个上限照旧），只在毕业论文入口跳过身份检查、两个上限不算毕业论文研究单元；
--   set_unit_thesis 以 0654 的定义为底（标记时查名字里的「毕业论文」字样照旧），只在取消一侧加补查；两个上限的补查按 0645 的口径，Intern 与 Assistant 同样适用；
--   propose_thesis_unit 先按毕业论文研究单元查命名规矩（0654 第四条）。
-- 依据：培养路径第八条，主线上的成果「本人对自己主线上的草稿负责，不受负责研究单元须为 Assistant 的限制」。
-- 一、新入口 propose_thesis_unit：在读硕士、博士研究生（app_user.kind 为 master 或 phd、人员档案在岗，与 0614 主线任务「建立毕业论文研究单元」
--     的对象口径一致）申请本人的毕业论文研究单元时，不受 unit_apply_min_rank，也不受 Intern、Assistant 同时负责两个研究单元的上限（0645）。
--     其余照旧：课题负责人同意、联席会议成立、名单、同名检查都走 propose_unit；每人只有一个毕业论文研究单元（0614 的 set_unit_thesis 和唯一索引）；
--     提交后即标记为毕业论文研究单元，硕士的默认合作者照 0614 补上。修改申请中的毕业论文研究单元照旧走 propose_unit（修改不查身份和上限）。
-- 二、propose_unit 的两条身份检查只在这个入口里跳过（事务内标志 app.thesis_apply，由 propose_thesis_unit 设置）；
--     Intern、Assistant 两个研究单元的上限不再把毕业论文研究单元算进去。
-- 三、豁免只给毕业论文研究单元，取消标记时补查（set_unit_thesis 取消一侧；改标另一个须先取消这一个，同样经过这里）：
--     经本入口建立（project.thesis_applied）的，负责人身份不到 unit_apply_min_rank 的不能取消标记，只能撤回或结束；
--     Intern、Assistant 取消标记后普通研究单元（申请中、进行中，不含毕业论文研究单元）会超过两个的，也不能取消。
--     身份检查的口径与 propose_unit 相同（中心负责人、没有在岗或离岗人员档案的不查）。
--     负责人换人时标记随之取消（0614 的触发器），单元随之离开本人名下，本人不留下普通研究单元；换人是交接时的行政操作，照旧不查接手人的身份。
-- 指南：已同步（web/src/guide.tsx 主线任务一条；docs/manual/member.md、unit-owner.md）

alter table project add column if not exists thesis_applied boolean not null default false;

-- 内部判断，只在 propose_thesis_unit（security definer）里用，不对外开放
create or replace function is_thesis_student(p_user uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from app_user u where u.id = p_user and u.active and u.kind in ('master', 'phd')
                   and exists (select 1 from person pr where pr.user_id = u.id and pr.status = 'active'))
$$;
do $$ declare r text; begin
  revoke all on function is_thesis_student(uuid) from public;
  foreach r in array array['anon', 'authenticated', 'app_api'] loop
    if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function is_thesis_student(uuid) from %I', r); end if;
  end loop;
end $$;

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
  perform unit_name_assert(btrim(coalesce(p_name, '')), true);   -- 命名规矩（0654）：毕业论文研究单元用论文题目命名
  perform set_config('app.thesis_apply', 'on', true);
  uid := propose_unit(null, p_parent, p_name, p_meeting_on, p_minutes_on, p_note, p_members);
  perform set_config('app.thesis_apply', '', true);
  update project set thesis_applied = true where id = uid;
  perform set_unit_thesis(uid, true);
  return uid;
end $$;
select expose('propose_thesis_unit(uuid, text, date, date, text, text)');

-- 负责人本人标记或取消：0654 的 set_unit_thesis（标记时查名字），取消时补查：取消后它就是普通研究单元，须符合 propose_unit 的身份和上限（0645 口径）
create or replace function set_unit_thesis(p_unit uuid, p_on boolean) returns text language plpgsql security definer set search_path = public as $$
declare p project; other project; added text; msg text := ''; mr text;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' or p.parent_id is null then raise exception '研究单元不存在'; end if;
  if p.owner_id is distinct from app_uid() then raise exception '毕业论文研究单元由负责人本人标记' using errcode = '42501'; end if;
  if coalesce(p_on, true) then
    if not p.active then raise exception '研究单元已结束，不能标记为毕业论文研究单元'; end if;
    if not p.thesis then
      if exists (select 1 from unit_name_findings(p.name, true) f where f.code = 'thesis') then
        raise exception '毕业论文研究单元用论文题目命名：请先把「%」改成论文题目，再标记', p.name;
      end if;
      select * into other from project where owner_id = app_uid() and thesis and active and layer = 'paper' and id <> p.id;
      if found then raise exception '本人已将「%」标记为毕业论文研究单元，每人只标记一个；请先取消那一个的标记', other.name; end if;
      update project set thesis = true, thesis_at = app_now() where id = p.id;
    end if;
    added := thesis_add_senior(p.id);
    if added is not null then msg := format('已将所挂课题的负责人%s加入名单，作为默认合作者。', added); end if;
    if thesis_need_senior(p.id) then
      msg := msg || '按章程第二十九条，硕士研究生负责的研究单元，名单中须有一位博士研究生或博士后，请在「名单与招募」中加入。';
    end if;
    return coalesce(nullif(msg, ''), '已标记为本人的毕业论文研究单元。');
  end if;
  if p.thesis and p.active and app_role() is distinct from 'director'
     and exists (select 1 from person where user_id = app_uid() and status in ('active','offroll')) then
    mr := coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant');
    if p.thesis_applied and not user_rank_at_least(app_uid(), mr) then
      raise exception '「%」是按毕业论文研究单元申请的，不受成长路径身份限制；取消标记后它就成了普通研究单元，须 % 及以上身份负责。不再作为毕业论文研究单元的，请撤回申请或结束研究单元', p.name, initcap(mr);
    end if;
    if user_rank(app_uid()) in ('intern', 'assistant')
       and (select count(*) from project where owner_id = app_uid() and layer = 'paper' and active and not thesis and id <> p.id) >= 2 then
      raise exception '% 同时负责的研究单元不超过两个；本人已负责两个普通研究单元，取消标记后「%」会成为第三个。请先撤回或结束一个，或者结束这个研究单元', rank_label(user_rank(app_uid())), p.name;
    end if;
  end if;
  update project set thesis = false, thesis_at = null where id = p.id;
  return '已取消毕业论文研究单元的标记。';
end $$;
select expose('set_unit_thesis(uuid, boolean)');
