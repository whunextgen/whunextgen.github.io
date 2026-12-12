-- 0364 人这条线（b）之五：招聘邮箱
--   一、收信进程仍以一个有 hr.manage 的账号运行（HR_JOB_USER_ID 或邮件令牌的主人），但新邮件、由它抽出的人才、相应待办
--       不再挂在这个固定账号上，而是挂给 hr_mail_owner()：参数 hr_mail_owner 指定且在用、有 recruit.manage 的人；
--       没设的取当前有 recruit.manage 的人（多人时取手上未办事项最少的）；都没有才退回运行账号。
--   二、简历附件保留期（参数 hr_resume_retention_days，默认不设＝一直保留，同现行）：设了天数的，人才已婉拒或面试已关闭、
--       未录用，且邮件收到满这么多天的，附件删掉（hr_attachment），在邮件备注里记一笔。每轮定时提醒时清理。

create or replace function hr_mail_owner()
returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid;
begin
  begin v := (hr_param('hr_mail_owner') #>> '{}')::uuid; exception when others then v := null; end;
  if v is not null and user_perm(v, 'recruit.manage') then return v; end if;
  v := hr_default_handler('recruit.manage');
  return coalesce(v, app_uid());
end $$;

create or replace function hr_import_mail(p_key text, p_sender text, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare rid uuid; own uuid;
begin
 perform need_perm('hr.manage');
 if nullif(btrim(p_key),'') is null or length(p_body)>100000 then raise exception '邮件标识为空或正文过长';end if;
 own := hr_mail_owner();
 insert into hr_mail(message_key,sender,subject,body,owner_id) values(p_key,left(p_sender,1000),left(p_subject,1000),p_body,own) on conflict(message_key) do nothing returning id into rid;
 if rid is not null then perform hr_task(own,'mail',rid,'核对新邮件并登记招聘申请');end if;
 return rid;
end $$;

-- 简历附件到期清理；返回删掉的附件数
create or replace function hr_attachment_purge()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare d int; k int; n int := 0; m record;
begin
  begin d := (hr_param('hr_resume_retention_days') #>> '{}')::int; exception when others then d := null; end;
  if d is null or d <= 0 then return 0; end if;
  for m in
    select x.id from hr_mail x
    where x.received_at < now() - make_interval(days => d)
      and exists (select 1 from hr_attachment a where a.mail_id = x.id)
      -- 有关联人才的：人才已婉拒，或其面试已关闭且未录用；没有录用的人
      and not exists (select 1 from hr_talent t where t.mail_id = x.id and (t.state in ('screening','invitation_queued','awaiting_slots') or (t.state = 'recruiting' and t.application_id is null)))
      and not exists (select 1 from hr_talent t join hr_application h on h.id = t.application_id
                      where t.mail_id = x.id and (h.closed_at is null and h.state not in ('rejected') or h.person_id is not null))
      and not exists (select 1 from hr_application h where h.id = x.application_id and (h.closed_at is null and h.state not in ('rejected') or h.person_id is not null))
  loop
    delete from hr_attachment where mail_id = m.id;
    get diagnostics k = row_count;
    n := n + k;
    update hr_mail set analysis_note = left(concat_ws('；', analysis_note, format('%s 附件按保留期删除', to_char(now() at time zone 'Asia/Shanghai', 'YYYY-MM-DD'))), 1000) where id = m.id;
  end loop;
  return n;
end $$;
