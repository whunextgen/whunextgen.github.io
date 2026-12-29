-- 0776 公共课题里指定的一个可以挂研究单元（中心负责人 2026-12-28 定：「所有人在新建研究单元的时候，可以选」P-03）
-- project.hosts_units：公共课题默认不挂研究单元，标了的才可以。现在只标编号 P-03 的公共课题，其余公共课题照旧。
-- 课题本身仍是公共课题：预算固定、不评档次、不设上限、谁能从它支出、支出由谁批、不兑名义币，都不变。挂在它下面的研究单元是普通研究单元（kind = 'project'）。
-- 支出申请写明了在用的研究单元的，记在那个研究单元上；审批照公共课题原来的走法。公共设备的申领照旧记在课题上。
-- 按库里当前的函数体、视图替换，可以重跑；不依赖 0772、0773、0774、0775。
-- 指南：已同步（web/src/guide.tsx；docs/manual/unit-owner.md、topic-owner.md、member.md）
alter table project add column if not exists hosts_units boolean not null default false;
comment on column project.hosts_units is '公共课题可以挂研究单元（0776）；普通课题本来就可以，不看这一列';
update project set hosts_units = true where code = 'P-03' and layer = 'big' and kind = 'public' and not hosts_units;

do $$
declare r record; d text; o text;
begin
  for r in select * from (values
    -- 一、申请、挂靠、换课题：标了的公共课题可以选，研究单元记为普通研究单元
    ('public.propose_unit(uuid, uuid, text, date, date, text, text)', $x$if par.kind = 'public' then raise$x$, $x$if par.kind = 'public' and not par.hosts_units then raise$x$),
    ('public.propose_unit(uuid, uuid, text, date, date, text, text)', $x$values (c, n, par.kind, app_uid(),$x$, $x$values (c, n, case when par.hosts_units then 'project' else par.kind end, app_uid(),$x$),
    ('public.trg_project_parent()', $x$if par.kind = 'public' then raise$x$, $x$if par.kind = 'public' and not par.hosts_units then raise$x$),
    ('public.unit_adjust(uuid, uuid, uuid)', $x$or not t.active or t.kind = 'public' then$x$, $x$or not t.active or (t.kind = 'public' and not t.hosts_units) then$x$),
    ('public.save_project(uuid, text, text, text, uuid, boolean, uuid)', $x$    k := par.kind;$x$, $x$    k := case when par.hosts_units then 'project' else par.kind end;$x$),
    ('public.save_project(uuid, text, text, text, uuid, boolean, uuid)', $x$    update project set kind = k where parent_id = pid and kind <> k;$x$,
      $x$    update project set kind = k where parent_id = pid and kind <> k and not (select h.hosts_units from project h where h.id = pid);$x$),
    -- 二、成员和人数：经研究单元的成员算进这个课题
    ('public.topic_member_effective(uuid)', $x$and not t.proposed and t.kind <> 'public'$x$, $x$and not t.proposed and (t.kind <> 'public' or t.hosts_units)$x$),
    ('public.project_member_count(uuid, boolean)', $x$and root.kind <> 'public'$x$, $x$and (root.kind <> 'public' or root.hosts_units)$x$),
    ('public.project_member_counts()', $x$and not p.proposed and p.kind <> 'public'$x$, $x$and not p.proposed and (p.kind <> 'public' or p.hosts_units)$x$),
    -- 三、支出申请：写明研究单元的核对名单后记在研究单元上，不写的照旧记在课题上
    ('public.request_owner(uuid, uuid)', $x$  if t.kind = 'public' then$x$, $x$  if t.kind = 'public' and not (t.hosts_units and p_unit is not null and p_unit <> p_topic) then$x$),
    -- 公共设备的申领不分研究单元：批示人照旧
    ('public.save_resource_request(uuid, text, uuid, uuid, numeric, date, text, text, boolean, uuid)', $x$tgt := request_owner(l.project_id, p_unit);$x$,
      $x$tgt := request_owner(l.project_id, case when (select kind from project where id = l.project_id) = 'public' then null else p_unit end);$x$),
    -- 公共课题的预算不兑名义币：以前靠下面没有研究单元拦着，现在写明
    ('public.exchange_budget(uuid, uuid, numeric)', $x$  if not (can_manage_project(topic) or has_perm('budget.issue')) then$x$,
      $x$  if (select kind from project where id = topic) = 'public' then raise exception '公共课题的预算不兑换名义币'; end if;
  if not (can_manage_project(topic) or has_perm('budget.issue')) then$x$)
  ) v(fn, was, now_) loop
    d := pg_get_functiondef(r.fn::regprocedure);
    if position(r.now_ in d) > 0 then continue; end if;   -- 已经换过
    if (length(d) - length(replace(d, r.was, ''))) / length(r.was) <> 1 then raise exception '%：没有找到要换的一处：%', r.fn, r.was; end if;
    execute replace(d, r.was, r.now_);
  end loop;

  -- 四、视图：api.project 末尾加 hosts_units；arrange_person 的课题一列算上它
  for r in select * from (values
    ('api.project', $x$ AS can_recall$x$, E' AS can_recall,\n    p.hosts_units'),
    ('api.arrange_person', $x$(b.kind <> 'public'::text)$x$, $x$((b.kind <> 'public'::text) OR b.hosts_units)$x$)
  ) v(vw, was, now_) loop
    d := pg_get_viewdef(r.vw::regclass);
    if d ~ 'hosts_units' then continue; end if;
    if (length(d) - length(replace(d, r.was, ''))) / length(r.was) <> 1 then raise exception '%：没有找到要换的一处', r.vw; end if;
    select case when c.reloptions is not null then 'with (' || array_to_string(c.reloptions, ', ') || ')' else '' end into o from pg_class c where c.oid = r.vw::regclass;
    execute format('create or replace view %s %s as %s', r.vw, o, replace(d, r.was, r.now_));
  end loop;
end $$;
