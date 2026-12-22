-- 0677 申请中的研究单元也能直接改名（反馈 100106、100109）
--   原来 rename_project 对没成立的一律报「请在申请上修改名称」，在申请上改要整份重新提交、课题负责人重新同意，表决中还改不了；
--   而命名规矩（0654）和改名任务对申请中的同样要求改名。
--   改后：申请中的由申请人改（重名、命名规矩照查），课题负责人的同意、表决和已投的票都不动；联席会议的议案标题跟着改，正文末尾写明由什么改来。
--   已成立的不变：负责人、所挂课题的负责人、中心负责人。
-- 指南：已同步（web/src/guide.tsx「研究单元的名字」、docs/manual/unit-owner.md）
do $d$
declare f text := pg_get_functiondef('public.rename_project(uuid, text)'::regprocedure); g text;
begin
  g := replace(f, '  if r.proposed then raise exception ''尚未成立，请在申请上修改名称''; end if;',
    E'  if r.proposed and (r.layer <> ''paper'' or r.applied_at is null) then raise exception ''尚未成立，请在申请上修改名称''; end if;\n'
    || E'  if r.proposed and r.owner_id is distinct from me then raise exception ''申请中的研究单元由申请人改名'' using errcode = ''42501''; end if;');
  if g = f then raise exception '改名（申请中）没有改上'; end if; f := g;
  g := replace(f, '  update project set name = n where id = p_id;', $x$  if r.proposed and exists (select 1 from project where parent_id = r.parent_id and name = n and active and id <> r.id) then raise exception '该课题下已有同名研究单元「%」', n; end if;
  update project set name = n where id = p_id;
  if r.proposed then
    update motion set title = left(format('成立研究单元「%s」', n), 80),
      body = left(replace(body, '研究单元申请：' || r.name || E'\n', '研究单元申请：' || n || E'\n'), 11800)
             || format(E'\n\n（%s 申请人把名称由「%s」改为「%s」，其余不变。）', to_char(app_today(), 'YYYY-MM-DD'), r.name, n)
     where ref_kind = 'unit' and ref_id = p_id and status in ('proposed', 'seconded', 'voting');
  end if;$x$);
  if g = f then raise exception '改名（议案标题）没有改上'; end if;
  execute g;
end $d$;
