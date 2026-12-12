-- n 线：云空间「已替换」文件夹到期清理
-- worker 每天一次列出「已替换」里的文件，没记过的记下首次看到的时间（drive_retired.seen_at）；
-- 看到满 drive_replaced_keep_days 天、仍在「已替换」里、又没被阶段稿或报告材料用着的，删掉。删不掉的记原因，满 5 次不再试

create table if not exists drive_retired (
  file_token text primary key check (file_token ~ '^[A-Za-z0-9_-]{8,100}$'),
  seen_at    timestamptz not null default now(),
  deleted_at timestamptz,
  attempts   int not null default 0,
  last_error text
);
select seal('drive_retired');

insert into path_param (key, value) values ('drive_replaced_keep_days', '90'), ('drive_cleanup_batch', '20')
on conflict (key) do nothing;

-- 记下这一轮在「已替换」里看到的文件（已记过的不动）
create or replace function drive_retired_note(p_tokens text[]) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  insert into drive_retired (file_token)
  select distinct x from unnest(coalesce(p_tokens, '{}')) x where x ~ '^[A-Za-z0-9_-]{8,100}$'
  on conflict (file_token) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- 到期该删的：满期限、没删过、没试满 5 次、没被阶段稿或报告材料用着
create or replace function drive_retired_take() returns table (file_token text) language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  return query
    select d.file_token from drive_retired d
    where d.deleted_at is null and d.attempts < 5
      and d.seen_at < now() - make_interval(days => pp_int('drive_replaced_keep_days', 90))
      and not exists (select 1 from snapshot_pdf s where s.file_token = d.file_token)
      and not exists (select 1 from pitch_material m where m.file_token = d.file_token)
    order by d.seen_at limit pp_int('drive_cleanup_batch', 20);
end $$;

-- 回报：删掉了（或已不在「已替换」里，不再管）记 deleted_at；没删掉的记原因
create or replace function drive_retired_done(p_token text, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  update drive_retired set deleted_at = case when p_ok then now() end,
    attempts = case when p_ok then attempts else attempts + 1 end, last_error = case when p_ok then left(p_error, 300) else left(coalesce(p_error, '原因不明'), 300) end
  where file_token = p_token;
end $$;
select expose('drive_retired_note(text[])', 'drive_retired_take()', 'drive_retired_done(text, boolean, text)');
