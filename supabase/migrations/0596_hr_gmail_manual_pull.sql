-- 指南：已同步（人事邮件手动补拉、历史正文修复和抽取服务商切换）
create table hr_gmail_poll_state (
  singleton boolean primary key default true check (singleton),
  seen_at timestamptz not null
);
select seal('hr_gmail_poll_state');

create function hr_gmail_poll_active() returns boolean
language plpgsql stable security definer set search_path=public as $$
begin
  perform need_perm('hr.manage');
  return exists (select 1 from hr_gmail_poll_state where seen_at >= now() - interval '20 minutes');
end $$;

create function hr_claim_gmail_pull() returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  perform need_perm('hr.manage');
  insert into hr_gmail_poll_state values (true, now())
  on conflict (singleton) do update set seen_at = excluded.seen_at;

  -- Recover a run interrupted before it could report a result.
  update hr_mail_job set requested_at = coalesce(requested_at, now())
  where id = 'sync' and state = 'running' and lease_until <= now();
  return hr_claim_mail_job('sync', false);
end $$;

create function hr_finish_gmail_pull(p_lease uuid, p_ok boolean, p_processed integer, p_repaired integer) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform need_perm('hr.manage');
  if p_ok is null or p_processed is null or p_processed < 0 or p_repaired is null or p_repaired < 0 then
    raise exception '邮件同步结果无效';
  end if;
  perform hr_finish_mail_job('sync', p_lease, p_ok,
    jsonb_build_object('processed', p_processed, 'repaired', p_repaired) ||
    case when p_ok then '{}'::jsonb else jsonb_build_object('error', '同步未完成。请查看 Google Apps Script 执行记录后补拉。') end);
end $$;

-- Retry a bounded set of old messages with identifiable Gmail originals.
alter table hr_mail add column gmail_repair_checked_at timestamptz;

create function hr_gmail_repair_candidates(p_lease uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare keys jsonb;
begin
  perform need_perm('hr.manage');
  if not exists (select 1 from hr_mail_job where id='sync' and lease=p_lease and lease_until>now()) then
    raise exception '任务租约已失效';
  end if;
  with chosen as (
    select id from hr_mail
    where analysis_state <> 'extracted' and position(chr(65533) in body)>0
      and message_key ~ '^<[!-~]+@[!-~]+>$'
      and (gmail_repair_checked_at is null or gmail_repair_checked_at < now() - interval '1 day')
    order by gmail_repair_checked_at nulls first, received_at, id
    limit 10 for update skip locked
  ), marked as (
    update hr_mail m set gmail_repair_checked_at=now()
    from chosen where m.id=chosen.id returning m.message_key
  ) select coalesce(jsonb_agg(message_key),'[]'::jsonb) into keys from marked;
  return keys;
end $$;

create function hr_gmail_repair_body(p_lease uuid, p_key text, p_body text) returns boolean
language plpgsql security definer set search_path=public as $$
begin
  perform need_perm('hr.manage');
  if not exists (select 1 from hr_mail_job where id='sync' and lease=p_lease and lease_until>now()) then
    raise exception '任务租约已失效';
  end if;
  if nullif(btrim(p_body),'') is null or length(p_body)>100000 or position(chr(65533) in p_body)>0 then
    return false;
  end if;
  update hr_mail set body=p_body, extraction_error=null
  where message_key=p_key and analysis_state <> 'extracted' and position(chr(65533) in body)>0;
  return found;
end $$;

select expose('hr_gmail_poll_active()','hr_claim_gmail_pull()','hr_finish_gmail_pull(uuid,boolean,integer,integer)',
  'hr_gmail_repair_candidates(uuid)','hr_gmail_repair_body(uuid,text,text)');

create or replace function hr_commit_portal_mail_extraction(p_id uuid, p_body text, p_result jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare
  mail hr_mail;
  provider text := coalesce(p_result->>'provider','tokrouter');
begin
  perform need_perm('hr.manage');
  if provider not in ('deepseek','tokrouter') then raise exception '抽取服务商无效'; end if;
  select * into mail from hr_mail where id=p_id for update;
  if not found or mail.analysis_state <> 'pending' or mail.body is distinct from p_body then
    raise exception '邮件状态已变化';
  end if;
  if p_result->'is_application' = 'false'::jsonb then
    perform hr_talent_action('ignore_mail', p_id, jsonb_build_object('note','抽取服务判定为非申请邮件，待人事核对'), 0);
  elsif p_result->'is_application' = 'true'::jsonb then
    if hr_mail_link_candidate(p_id, p_result->>'email') is null then
      perform hr_talent_action('extract', null,
        p_result || jsonb_build_object('mail_id',p_id,'provider',provider), 0);
    end if;
  else
    raise exception '抽取结果缺少申请类型';
  end if;
  perform hr_mail_extraction_result(p_id, null);
end $$;
