-- 0795 科研和后台分成两个界面（1.20.35）
--   一、api.draft_period：每一期有几个研究单元交了阶段稿，后台「研究」总览的柱状图用。只有期次和个数，登录的人都读得到，和 api.snapshot 一样。
--   二、arr_watched：一份作者名单里有没有名额要盯的作者，申请表据此写「占谁的名额」，不再单独问。认法和 register_arr 相同（编号，或名字、别的写法），
--       只返回 arr_cycle.watch 里本来就写着的名字；提交时的核对不变。
-- 可以重复执行。
-- 指南：已同步（web/src/guide.tsx「科研和后台」「投稿申请」、docs/manual）

create or replace view api.draft_period as
  select s.period_start, count(distinct s.project_id)::int as n from snapshot s where app_role() is not null and s.person_id is null group by s.period_start;
grant select on api.draft_period to app_api;

create or replace function arr_watched(p_pool text, p_authors jsonb) returns text language plpgsql stable security definer set search_path = public as $$
declare pool text; out_names text;
begin
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if p_authors is null or jsonb_typeof(p_authors) <> 'array' or jsonb_array_length(p_authors) > 100 then return null; end if;
  pool := case when nullif(btrim(coalesce(p_pool, '')), '') is null then arr_current() else arr_find_pool(p_pool) end;
  select string_agg(t.name, '、' order by t.name) into out_names from arr_watch(pool) t
    left join person q on q.id = t.person_id
    where exists (select 1 from jsonb_array_elements(p_authors) x
      where case when nullif(x->>'person_id', '') is not null then x->>'person_id' = t.person_id::text
        else arr_norm(x->>'name') <> '' and arr_norm(x->>'name') in (select arr_norm(y) from unnest(t.aliases || array[t.name, q.name, q.name_en]) y) end);
  return out_names;
end $$;
select expose('arr_watched(text, jsonb)');
