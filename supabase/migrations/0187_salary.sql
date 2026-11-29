-- 0187 工资进正则（黄济民 2026-11-29「工资绩效和招聘开始进入」「只有基本工资，项目津贴全部取消，而且发放基本工资名单由财务手动选定」）
--   原来在飞书「工资绩效表」按职级 × 序列算基本工资、补贴、全勤奖、加班费、项目津贴和成果奖励。
--   现在只发基本工资：职级 × 序列定一个基本工资；每月一张工资表，名单由财务岗从人员档案里手动选定，不自动生成。
--   工资条金额默认取职级的基本工资，财务岗可以改，改了必须写原因；确认后锁定，要改须撤回确认并写原因。
--   谁能看：财务岗和中心负责人看全部（salary.read）；本人只看自己已确认的工资条；人事岗和其他人看不到金额。
--   历史：飞书原表导入为已确认的历史工资表（legacy），金额按当时实发记，不按新口径重算。
--   与「人员经费」（劳务费按月挂经费卡）暂不打通，工资从哪张经费卡出以后再接。

insert into rbac_perm (code, name, grp, scope, sort) values
  ('salary.manage', '维护职级，编制和确认每月工资表', '人员劳务', 'global', 45),
  ('salary.read',   '查看全部人员的工资', '人员劳务', 'global', 46)
on conflict (code) do nothing;
insert into rbac_role_perm (role_id, perm)
select r.id, p from rbac_role r, unnest(array['salary.manage', 'salary.read']) p where r.code in ('finance', 'director')
on conflict do nothing;

-- ---------- 职级 ----------
create table pay_grade (
  id         uuid primary key default gen_random_uuid(),
  track      text not null check (track in ('admin', 'research', 'professor')),   -- 序列：行政、研究、教授
  grade      text not null check (length(btrim(grade)) between 1 and 10),        -- 职级，如「九级」
  base       numeric(12,2) not null check (base >= 0),                            -- 每月基本工资（元）
  active     boolean not null default true,
  updated_by uuid references app_user(id),
  updated_at timestamptz not null default now(),
  unique (track, grade)
);
create function pay_grade_label(g pay_grade) returns text language sql immutable as $$
  select case g.track when 'admin' then '行政' when 'research' then '研究' else '教授' end || ' ' || g.grade
$$;
alter table person add column pay_grade_id uuid references pay_grade(id);

-- ---------- 每月工资表 ----------
create table salary_month (
  month        date primary key check (extract(day from month) = 1),
  status       text not null default 'draft' check (status in ('draft', 'confirmed')),
  legacy       boolean not null default false,          -- 自飞书导入的历史工资表
  note         text check (note is null or length(note) <= 300),
  created_by   uuid references app_user(id),
  created_at   timestamptz not null default now(),
  confirmed_by uuid references app_user(id),
  confirmed_at timestamptz
);
create table salary_line (
  id          uuid primary key default gen_random_uuid(),
  month       date not null references salary_month(month) on delete cascade,
  person_id   uuid not null references person(id),
  grade_id    uuid references pay_grade(id),
  grade_label text,                                      -- 当月的职级，留存下来，职级以后改了也不变
  base        numeric(12,2) not null check (base >= 0),   -- 当月职级的基本工资
  amount      numeric(12,2) not null check (amount >= 0), -- 实发
  adjust_note text check (adjust_note is null or length(adjust_note) <= 200),
  campus      text check (campus in ('in', 'out')),       -- 校内、校外
  created_by  uuid references app_user(id),
  created_at  timestamptz not null default now(),
  unique (month, person_id),
  check (amount = base or adjust_note is not null)
);
create index on salary_line (person_id);
select seal('pay_grade', 'salary_month', 'salary_line');
create trigger audit after insert or update or delete on pay_grade    for each row execute function trg_audit();
create trigger audit after insert or update or delete on salary_month for each row execute function trg_audit();
create trigger audit after insert or update or delete on salary_line  for each row execute function trg_audit();

-- ---------- 函数 ----------
create function salary_draft(p_month date) returns salary_month language plpgsql stable security definer set search_path = public as $$
declare m salary_month;
begin
  select * into m from salary_month where month = p_month;
  if not found then raise exception '没有这个月的工资表'; end if;
  if m.status <> 'draft' then raise exception '工资表已确认，要改请先撤回确认'; end if;
  return m;
end $$;

-- 新增或修改一档职级；p_id 为空即新增
create function save_pay_grade(p_id uuid, p_track text, p_grade text, p_base numeric, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  perform need_perm('salary.manage');
  if p_track not in ('admin', 'research', 'professor') then raise exception '序列只能是行政、研究或教授'; end if;
  if nullif(btrim(coalesce(p_grade, '')), '') is null then raise exception '请填写职级'; end if;
  if p_base is null or p_base < 0 then raise exception '基本工资不能为负'; end if;
  if exists (select 1 from pay_grade where track = p_track and grade = btrim(p_grade) and id is distinct from p_id) then raise exception '这一档职级已经有了'; end if;
  if p_id is null then
    insert into pay_grade (track, grade, base, active, updated_by) values (p_track, btrim(p_grade), round(p_base, 2), coalesce(p_active, true), app_uid()) returning id into v;
  else
    update pay_grade set track = p_track, grade = btrim(p_grade), base = round(p_base, 2), active = coalesce(p_active, true), updated_by = app_uid(), updated_at = now()
    where id = p_id returning id into v;
    if v is null then raise exception '没有这一档职级'; end if;
  end if;
  return v;
end $$;

-- 给某人定职级（只影响以后新加的工资条；已有的工资条不变）
create function set_person_grade(p_person uuid, p_grade uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('salary.manage');
  if p_grade is not null and not exists (select 1 from pay_grade where id = p_grade and active) then raise exception '职级不存在或已停用'; end if;
  update person set pay_grade_id = p_grade, updated_at = now() where id = p_person;
  if not found then raise exception '没有这份人员档案'; end if;
end $$;

-- 加一个人到某月工资表：金额取他当前职级的基本工资
create function add_salary_line(p_month date, p_person uuid, p_campus text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare pr person; g pay_grade; v uuid;
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  select * into pr from person where id = p_person;
  if not found then raise exception '没有这份人员档案'; end if;
  if pr.status not in ('active', 'offroll') then raise exception '%不在岗，不能列入工资表', pr.name; end if;
  select * into g from pay_grade where id = pr.pay_grade_id and active;
  if not found then raise exception '%还没有定职级，请先在职级一栏选定', pr.name; end if;
  if p_campus is not null and p_campus not in ('in', 'out') then raise exception '校内或校外填错了'; end if;
  if exists (select 1 from salary_line where month = p_month and person_id = p_person) then raise exception '%已在本月工资表里', pr.name; end if;
  insert into salary_line (month, person_id, grade_id, grade_label, base, amount, campus, created_by)
  values (p_month, p_person, g.id, pay_grade_label(g), g.base, g.base, p_campus, app_uid()) returning id into v;
  return v;
end $$;

create function remove_salary_line(p_line uuid) returns void language plpgsql security definer set search_path = public as $$
declare l salary_line;
begin
  perform need_perm('salary.manage');
  select * into l from salary_line where id = p_line;
  if not found then raise exception '没有这条工资条'; end if;
  perform salary_draft(l.month);
  delete from salary_line where id = p_line;
end $$;

-- 改实发金额：与基本工资不同的，必须写原因；改回基本工资即清掉原因
create function set_salary_amount(p_line uuid, p_amount numeric, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare l salary_line; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform need_perm('salary.manage');
  select * into l from salary_line where id = p_line;
  if not found then raise exception '没有这条工资条'; end if;
  perform salary_draft(l.month);
  if p_amount is null or p_amount < 0 then raise exception '金额不能为负'; end if;
  if round(p_amount, 2) <> l.base and n is null then raise exception '实发与基本工资不同，请写明原因'; end if;
  update salary_line set amount = round(p_amount, 2), adjust_note = case when round(p_amount, 2) = l.base then null else n end where id = p_line;
end $$;

-- 新建某月工资表；p_copy 为真时沿用上一张工资表的名单（金额按各人当前职级重新取）
create function open_salary_month(p_month date, p_copy boolean default false) returns int language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; prev date; n int := 0; r record;
begin
  perform need_perm('salary.manage');
  if p_month is null then raise exception '请选月份'; end if;
  if m > (date_trunc('month', app_today()) + interval '1 month')::date then raise exception '最多只能提前编下个月的工资表'; end if;
  if exists (select 1 from salary_month where month = m) then raise exception '这个月的工资表已经有了'; end if;
  insert into salary_month (month, created_by) values (m, app_uid());
  if p_copy then
    select max(month) into prev from salary_month where month < m;
    for r in select l.person_id, l.campus from salary_line l join person pr on pr.id = l.person_id join pay_grade g on g.id = pr.pay_grade_id and g.active
             where l.month = prev and pr.status in ('active', 'offroll') loop
      perform add_salary_line(m, r.person_id, r.campus); n := n + 1;
    end loop;
  end if;
  return n;
end $$;

create function confirm_salary_month(p_month date) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  update salary_month set status = 'confirmed', confirmed_by = app_uid(), confirmed_at = now() where month = p_month;
end $$;

create function unconfirm_salary_month(p_month date, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare m salary_month;
begin
  perform need_perm('salary.manage');
  select * into m from salary_month where month = p_month;
  if not found then raise exception '没有这个月的工资表'; end if;
  if m.status <> 'confirmed' then raise exception '工资表还没有确认'; end if;
  if m.legacy then raise exception '自飞书导入的历史工资表不能撤回'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception '请写明撤回确认的原因'; end if;
  update salary_month set status = 'draft', confirmed_by = null, confirmed_at = null,
    note = left(concat_ws('；', note, to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') || ' 撤回确认：' || btrim(p_note)), 300)
  where month = p_month;
end $$;

create function delete_salary_month(p_month date) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('salary.manage');
  perform salary_draft(p_month);
  delete from salary_month where month = p_month;
end $$;

select expose('save_pay_grade(uuid, text, text, numeric, boolean)', 'set_person_grade(uuid, uuid)', 'add_salary_line(date, uuid, text)',
  'remove_salary_line(uuid)', 'set_salary_amount(uuid, numeric, text)', 'open_salary_month(date, boolean)', 'confirm_salary_month(date)',
  'unconfirm_salary_month(date, text)', 'delete_salary_month(date)');

-- ---------- 视图 ----------
create view api.pay_grade as
  select g.id, g.track, g.grade, pay_grade_label(g) as label, g.base, g.active,
         (select count(*)::int from person p where p.pay_grade_id = g.id and p.status in ('active', 'offroll')) as people,
         u.name as updated_by_name, g.updated_at
  from pay_grade g left join app_user u on u.id = g.updated_by
  where has_perm('salary.read');
grant select on api.pay_grade to app_api;

-- 可以列入工资表的人：在岗和非编的人员档案，带当前职级
create view api.salary_people as
  select p.id, p.name, p.kind, p.status, p.pay_grade_id, (select pay_grade_label(g) from pay_grade g where g.id = p.pay_grade_id) as grade_label,
         (select g.base from pay_grade g where g.id = p.pay_grade_id) as base
  from person p
  where p.status in ('active', 'offroll') and has_perm('salary.read');
grant select on api.salary_people to app_api;

create view api.salary_month as
  select m.month, m.status, m.legacy, m.note, (select count(*)::int from salary_line l where l.month = m.month) as people,
         coalesce((select sum(l.amount) from salary_line l where l.month = m.month), 0) as total,
         c.name as created_by_name, m.created_at, f.name as confirmed_by_name, m.confirmed_at
  from salary_month m left join app_user c on c.id = m.created_by left join app_user f on f.id = m.confirmed_by
  where has_perm('salary.read');
grant select on api.salary_month to app_api;

-- 工资条：财务岗、中心负责人看全部；本人只看自己已确认月份的
create view api.salary_line as
  select l.id, l.month, l.person_id, p.name as person_name, l.grade_label, l.base, l.amount, l.adjust_note, l.campus, m.status, m.legacy,
         p.user_id = app_uid() as mine
  from salary_line l join salary_month m on m.month = l.month join person p on p.id = l.person_id
  where has_perm('salary.read') or (p.user_id = app_uid() and app_uid() is not null and m.status = 'confirmed');
grant select on api.salary_line to app_api;

-- 我的事项里显示「工资」入口：有本人已确认的工资条，或者能看全部工资
create or replace view api.me as
  select id, name, role, kind, my_perms() as perms,
    coalesce((select array_agg(distinct rp.perm order by rp.perm) from rbac_grant g join rbac_role_perm rp on rp.role_id = g.role_id
              where g.user_id = app_user.id and (g.project_id is not null or g.card_id is not null) and g.revoked_at is null
                and g.from_date <= app_today() and (g.to_date is null or g.to_date >= app_today())), '{}'::text[]) as scoped,
    scholar_url,
    rank_label(user_rank(id)) as rank_label,
    coalesce((select p.avatar_url from person p where p.user_id = app_user.id and p.avatar_url is not null order by p.updated_at desc limit 1), feishu_avatar_url) as avatar_url,
    exists (select 1 from salary_line l join salary_month m on m.month = l.month and m.status = 'confirmed' join person p on p.id = l.person_id
            where p.user_id = app_user.id) as has_salary
  from app_user
  where id = app_uid() and active;

-- 反馈分工：工资页的反馈由况紫嫣负责（财务岗只使用和反馈，不负责修）
insert into feedback_route (page, label, owner_id, sort)
select 'salary', '工资', (select id from app_user where name = '况紫嫣' and active order by created_at limit 1), 125
on conflict (page) do nothing;
