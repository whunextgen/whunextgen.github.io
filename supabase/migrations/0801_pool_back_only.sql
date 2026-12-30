-- 投稿池只在后台（中心负责人 2026-12-30）：成员看到的是会，申请和进度都在自己的研究单元里。
--   一、通知里的按钮：开池、截止申请的到「研究」；一份申请的到那个研究单元的「投稿和成果」，中心以外的投稿没有研究单元，照旧到申请页。
--       发出去的旧按钮（#/outcome/arr…）照旧能点开，由网页转过去。
--   二、成员看得到的话里不再写「投稿池」。谁能看、能办什么都没有变，也不改已有的数据。
-- 本文件可以重跑。
-- 指南：已同步（web/src/guide.tsx、docs/manual/unit-owner.md、member.md、director.md）
create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text; x text;
begin
  if to_regprocedure(p_fn) is null then return; end if;   -- scripts/notice-callers.mjs 把 0791 放在最后跑，这时有几个函数还没有
  d := pg_get_functiondef(p_fn::regprocedure);
  if position(p_to in d) > 0 then return; end if;
  x := replace(d, p_from, p_to);
  if x = d then raise exception '0801：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute x;
end $$;

-- 一份申请的地址
create or replace function arr_link(p_reg uuid) returns text language sql stable security definer set search_path = public as $$
  select case when r.project_id is null then '#/outcome/arr/' || r.id else '#/unit/' || r.project_id || '/outcome/a-' || r.id end from arr_registration r where r.id = p_reg $$;
revoke all on function arr_link(uuid) from public;

do $$
begin
  perform pg_temp.fn_sub('trg_arr_notice()', $x$'#/outcome/arr/' || new.id$x$, $x$arr_link(new.id)$x$);
  perform pg_temp.fn_sub('arr_moved_tell(uuid)', $x$'#/outcome/arr/' || r.id$x$, $x$arr_link(r.id)$x$);
  perform pg_temp.fn_sub('decline_arr(uuid,text)', $x$'#/outcome/arr/' || r.id$x$, $x$arr_link(r.id)$x$);
  perform pg_temp.fn_sub('remind_arr(uuid,text)', $x$'#/outcome/arr/' || r.id$x$, $x$arr_link(r.id)$x$);
  perform pg_temp.fn_sub('trg_arr_claim_notice()', $x$'#/outcome/arr'$x$, $x$'#/research'$x$);
  perform pg_temp.fn_sub('arr_tell_all(text,text)', $x$'#/outcome/arr'$x$, $x$'#/research'$x$);
  perform pg_temp.fn_sub('arr_open_text(date)', $x$新开 %s 个投稿池$x$, $x$新开 %s 个会$x$);
  perform pg_temp.fn_sub('arr_close_tick()', $x$有 %s 个投稿池今晚$x$, $x$有 %s 个会今晚$x$);
  perform pg_temp.fn_sub('set_arr_reviewer(uuid,uuid,text)', $x$这个投稿池不用填互审人$x$, $x$这个会不用填互审人$x$);
  perform pg_temp.fn_sub('arr_set_reviewer(uuid,uuid,text)', $x$这个投稿池不用填互审人$x$, $x$这个会不用填互审人$x$);
  perform pg_temp.fn_sub('record_arr_number(uuid,integer,text)', $x$这个投稿池不用填投稿编号$x$, $x$这个会不用填投稿编号$x$);
  perform pg_temp.fn_sub('submit_arr_check(uuid,text[])', $x$这个投稿池不用投前检查$x$, $x$这个会不用投前检查$x$);
end $$;
