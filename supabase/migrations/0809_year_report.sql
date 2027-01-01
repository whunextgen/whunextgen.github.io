-- 0809 2026年终报告：每人一份自己的一年，后面接中心的一年、研究地图和一封信
--   一、year_report 一人一年一行。只有本人读得到，而且要本人先授权；别人一律读不到，中心负责人、人事、财务也一样。
--   二、授权记在 year_report_consent：只能由本人在网页上点，不能代办，访问令牌（MCP）不收；可以随时撤回，撤回后马上读不到，可以再授权。
--       没有授权时接口只说「有报告、待授权」。授权、撤回不写审计：审计中心负责人看得到，他只该知道总数。
--   三、year_report_center 一年一行：中心的一年、研究地图、信，和两个开关。opened_at 为空是没有开放，过了 closes_on 就结束，都读不到内容；
--       letter_ready 为 false 时不返回信。没有开放时，中心负责人授权后可以看自己的那一份作预览。
--   四、两个开关只有中心负责人在网页上动；动开关不发通知、不进待办。中心负责人另看得到已授权几人，不列名字。
--   五、内容由管理员执行 year_report_import(jsonb) 导入，可以重复执行；接口角色没有这个函数的权限。信改了内容的，「成员可读」自动关上，要重新打开。
--       用法（在库所在的机器上，以管理员身份）：
--         select public.year_report_import(pg_read_file('/路径/report.json')::jsonb);
--       内容的写法见 docs/year-report.md。
--   可重复执行。
-- 指南：已同步（web/src/guide.tsx「年终报告」、docs/manual/member.md 一之三、docs/manual/director.md「设置 · 年终报告」）

-- ---------- 一、表 ----------
create table if not exists year_report (
  year      int  not null check (year between 2000 and 2100),
  person_id uuid not null references person(id) on delete cascade,
  data      jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key (year, person_id)
);
create index if not exists year_report_person on year_report (person_id);

create table if not exists year_report_center (
  year         int primary key check (year between 2000 and 2100),
  data         jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  letter       jsonb check (jsonb_typeof(letter) = 'object'),
  letter_ready boolean not null default false,
  opened_at    timestamptz,   -- 空：没有开放
  closes_on    date           -- 看到哪天为止（含当天），之后入口消失、内容也读不到
);
-- 本人的授权。withdrawn_at 有值的是撤回了；再授权时改 agreed_at、清掉 withdrawn_at
create table if not exists year_report_consent (
  person_id    uuid not null references person(id) on delete cascade,
  year         int  not null check (year between 2000 and 2100),
  agreed_at    timestamptz not null default now(),
  withdrawn_at timestamptz,
  primary key (person_id, year)
);
select seal('year_report', 'year_report_center', 'year_report_consent');
comment on table year_report is '年终报告，一人一年一份。只有本人授权后自己读得到';
comment on table year_report_center is '年终报告里中心的部分、信，和开放、信可读两个开关';
comment on table year_report_consent is '年终报告的本人授权：只能本人在网页上办，不写审计';

-- ---------- 二、读 ----------
-- 内部用，不给接口角色：本人现在能进的几份（开放期内的；没有开放时只有中心负责人自己的）。授权写的是在网页上看，所以经访问令牌来的也没有
create or replace view v_year_report_mine as
  select r.year, r.person_id, p.name, r.data, c.data as center, case when c.letter_ready or app_role() = 'director' then c.letter end as letter, c.letter_ready,
         c.opened_at is not null as open, exists (select 1 from year_report_consent k where k.person_id = r.person_id and k.year = r.year and k.withdrawn_at is null) as agreed
    from year_report r join year_report_center c on c.year = r.year join person p on p.id = r.person_id
   where p.user_id = app_uid() and app_role() is not null and coalesce(app_via(), '') not like 'token:%'
     and case when c.opened_at is null then app_role() = 'director' else coalesce(c.closes_on >= app_today(), true) end;

-- 侧栏和授权页只读这一张：有没有、开放没有、授权没有
create or replace view api.year_report_entry as select year, open, agreed from public.v_year_report_mine;
-- 内容：授权以后才有行，中心的部分和信也在这一行里
create or replace view api.year_report as select year, name, data, center, letter, letter_ready, open from public.v_year_report_mine where agreed;
-- 中心负责人管开关用的：只有数，没有名字，也没有内容
create or replace view api.year_report_admin as
  select c.year, c.opened_at, c.closes_on, c.letter is not null as has_letter, c.letter_ready,
         (select count(*) from public.year_report r where r.year = c.year)::int as reports,
         (select count(*) from public.year_report_consent k join public.year_report r on r.person_id = k.person_id and r.year = k.year where k.year = c.year and k.withdrawn_at is null)::int as agreed
    from public.year_report_center c where app_role() = 'director';
revoke all on v_year_report_mine from public;
grant select on api.year_report_entry, api.year_report, api.year_report_admin to app_api;

-- ---------- 授权、撤回：只有本人，只在网页 ----------
-- p_person 可以不写；写了又不是本人的，报错，不当成替自己办
create or replace function year_report_self(p_person uuid) returns uuid language plpgsql stable set search_path = public as $$
declare me uuid;
begin
  if app_uid() is null or app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if app_via() like 'token:%' then raise exception '授权只能由本人在网页上办' using errcode = '42501'; end if;
  select id into me from person where user_id = app_uid();
  if p_person is not null and p_person is distinct from me then raise exception '授权只能由本人办，不能代办' using errcode = '42501'; end if;
  return me;
end $$;

create or replace function agree_year_report(p_year int, p_person uuid default null) returns void language plpgsql security definer set search_path = public as $$
declare me uuid := year_report_self(p_person);
begin
  if not exists (select 1 from v_year_report_mine v where v.year = p_year) then raise exception '现在没有可以看的年终报告'; end if;
  insert into year_report_consent (person_id, year) values (me, p_year)
  on conflict (person_id, year) do update set agreed_at = now(), withdrawn_at = null where year_report_consent.withdrawn_at is not null;
end $$;

create or replace function withdraw_year_report(p_year int, p_person uuid default null) returns void language plpgsql security definer set search_path = public as $$
declare me uuid := year_report_self(p_person);
begin
  update year_report_consent set withdrawn_at = now() where person_id = me and year = p_year and withdrawn_at is null;
end $$;

-- ---------- 三、两个开关 ----------
create or replace function year_report_director() returns void language plpgsql stable set search_path = public as $$
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人办理' using errcode = '42501'; end if;
  if app_via() like 'token:%' then raise exception '请在网页「设置 › 年终报告」办理' using errcode = '42501'; end if;
end $$;

-- p_open = true：开放，或改看到哪天为止（已开放的不改开放时间）；false：收回
create or replace function set_year_report_open(p_year int, p_open boolean, p_closes_on date default null) returns void language plpgsql security definer set search_path = public as $$
declare c year_report_center;
begin
  perform year_report_director();
  select * into c from year_report_center where year = p_year for update;
  if not found then raise exception '% 年的年终报告还没有导入', p_year; end if;
  if p_open is null then raise exception '请写明开放还是收回'; end if;
  if p_open then
    if not exists (select 1 from year_report where year = p_year) then raise exception '% 年还没有导入任何人的年终报告', p_year; end if;
    if p_closes_on is null or p_closes_on < app_today() then raise exception '请填写看到哪天为止，不能早于今天'; end if;
    update year_report_center set opened_at = coalesce(opened_at, now()), closes_on = p_closes_on where year = p_year;
  else
    update year_report_center set opened_at = null where year = p_year;
  end if;
  insert into audit_log (actor, action, entity, detail) values (app_uid(), 'update', 'year_report_center',
    jsonb_build_object('year', p_year, 'open', p_open, 'was_open', c.opened_at is not null, 'closes_on', p_closes_on));
end $$;

create or replace function set_year_letter_ready(p_year int, p_ready boolean) returns void language plpgsql security definer set search_path = public as $$
declare c year_report_center;
begin
  perform year_report_director();
  select * into c from year_report_center where year = p_year for update;
  if not found then raise exception '% 年的年终报告还没有导入', p_year; end if;
  if p_ready is null then raise exception '请写明信给不给成员看'; end if;
  if p_ready and c.letter is null then raise exception '信还没有导入'; end if;
  update year_report_center set letter_ready = p_ready where year = p_year;
  insert into audit_log (actor, action, entity, detail) values (app_uid(), 'update', 'year_report_center', jsonb_build_object('year', p_year, 'letter_ready', p_ready, 'was', c.letter_ready));
end $$;

-- ---------- 四、导入（只给管理员） ----------
-- 核对一份里的各屏：不认得的种类、缺了必有的项，整次报错，免得上线后页面上少一屏没人知道
create or replace function year_report_check(p_data jsonb, p_who text) returns void language plpgsql immutable set search_path = public as $$
declare s jsonb; k text; need text;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception '%：data 须是对象', p_who; end if;
  if coalesce(jsonb_typeof(p_data->'screens'), 'null') not in ('array', 'null') then raise exception '%：screens 须是数组', p_who; end if;
  if coalesce(jsonb_typeof(p_data->'mine'), 'null') not in ('array', 'null') then raise exception '%：mine 须是数组', p_who; end if;
  if coalesce(p_data->>'joined', '2000-01-01') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '%：joined 须写成 YYYY-MM-DD 或空', p_who; end if;
  if coalesce(p_data->>'lang', 'zh') not in ('zh', 'en') then raise exception '%：lang 只能是 zh 或 en', p_who; end if;
  if coalesce(jsonb_typeof(p_data->'day'), 'null') not in ('number', 'null') then raise exception '%：day 须是数字或空', p_who; end if;
  for s in select x from jsonb_array_elements(case when jsonb_typeof(p_data->'screens') = 'array' then p_data->'screens' else '[]' end) x loop
    k := s->>'k';
    need := case when k in ('came', 'wrote', 'did') then 'items' when k = 'projects' then 'groups' when k = 'question' then 'big' when k = 'dates' then 'rows' when k = 'mates' then 'names' end;
    if need is null then raise exception '%：不认得的一屏「%」', p_who, coalesce(k, '空'); end if;
    if jsonb_typeof(s->need) is distinct from 'array' then raise exception '%：「%」一屏的 % 须是数组', p_who, k, need; end if;
  end loop;
end $$;

-- 信的正文：每段是一句话，或 {"h":"小标题"}
create or replace function year_letter_check(p_ps jsonb, p_who text) returns void language plpgsql immutable set search_path = public as $$
begin
  if jsonb_typeof(p_ps) is distinct from 'array' then raise exception '%的 ps 须是数组', p_who; end if;
  if exists (select 1 from jsonb_array_elements(p_ps) e where jsonb_typeof(e) <> 'string' and jsonb_typeof(e->'h') is distinct from 'string') then
    raise exception '%的每一段须是文字，或 {"h":"小标题"}', p_who; end if;
end $$;

-- {"year":2026, "people":[{"person_id":"…","data":{…}}], "center":{"data":{…},"letter":{…},"closes_on":"…"}}；people、center 和 center 里的各项都可以不写，不写的不动
create or replace function year_report_import(p jsonb) returns jsonb language plpgsql set search_path = public as $$
declare y int := (p->>'year')::int; ppl jsonb := coalesce(p->'people', '[]'); cen jsonb := p->'center'; bad text; x record; was jsonb; n int; changed boolean := false;
begin
  if y is null then raise exception '缺 year'; end if;
  if jsonb_typeof(ppl) <> 'array' then raise exception 'people 须是数组'; end if;
  select string_agg(coalesce(e->>'person_id', '空'), '、') into bad from jsonb_array_elements(ppl) e where not exists (select 1 from person q where q.id::text = lower(e->>'person_id'));
  if bad is not null then raise exception '没有这些人员档案，整次没有导入：%', bad; end if;
  select string_agg(d.id, '、') into bad from (select lower(e->>'person_id') as id from jsonb_array_elements(ppl) e group by 1 having count(*) > 1) d;
  if bad is not null then raise exception '同一个人写了两份，整次没有导入：%', bad; end if;
  for x in select e->>'person_id' as id, e->'data' as data from jsonb_array_elements(ppl) e loop perform year_report_check(x.data, x.id); end loop;
  insert into year_report (year, person_id, data) select y, (e->>'person_id')::uuid, e->'data' from jsonb_array_elements(ppl) e
  on conflict (year, person_id) do update set data = excluded.data;
  get diagnostics n = row_count;

  insert into year_report_center (year) values (y) on conflict (year) do nothing;
  if jsonb_typeof(cen) = 'object' then
    if jsonb_typeof(cen->'data') = 'object' then update year_report_center set data = cen->'data' where year = y; end if;
    if jsonb_typeof(cen->'letter') = 'object' then
      perform year_letter_check(cen->'letter'->'ps', '信');
      if cen->'letter' ? 'en' then perform year_letter_check(cen->'letter'->'en'->'ps', '信的英文版'); end if;
      if coalesce(cen->'letter'->>'sign', '') !~ '^(data:image/png;base64,[A-Za-z0-9+/=]+)?$' then raise exception '签名须是 data:image/png;base64, 开头的图'; end if;
      select letter into was from year_report_center where year = y for update;
      changed := was is distinct from cen->'letter';
      if changed then update year_report_center set letter = cen->'letter', letter_ready = false where year = y; end if;
    end if;
    if cen->>'closes_on' is not null then update year_report_center set closes_on = (cen->>'closes_on')::date where year = y and opened_at is null; end if;
  end if;
  return jsonb_build_object('year', y, 'people', n, 'letter_changed', changed);
end $$;

do $do$
declare r text; f text;
begin
  foreach f in array array['year_report_director()', 'year_report_self(uuid)', 'agree_year_report(int, uuid)', 'withdraw_year_report(int, uuid)', 'set_year_report_open(int, boolean, date)', 'set_year_letter_ready(int, boolean)', 'year_report_check(jsonb, text)', 'year_letter_check(jsonb, text)', 'year_report_import(jsonb)'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon', 'authenticated', 'app_api'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if;
    end loop;
  end loop;
end $do$;
grant execute on function set_year_report_open(int, boolean, date), set_year_letter_ready(int, boolean), agree_year_report(int, uuid), withdraw_year_report(int, uuid) to app_api;
