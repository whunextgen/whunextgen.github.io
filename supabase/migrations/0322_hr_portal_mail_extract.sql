-- 0322 人事在线抽取邮件（经 TokRouter，Key 只用于本次请求、不入库）与乱码正文修复
create or replace function hr_commit_portal_mail_extraction(p_id uuid, p_body text, p_result jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare mail hr_mail;
begin
  perform need_perm('hr.manage');
  select * into mail from hr_mail where id=p_id for update;
  if not found or mail.analysis_state <> 'pending' or mail.body is distinct from p_body then
    raise exception '邮件状态已变化';
  end if;
  if p_result->'is_application' = 'false'::jsonb then
    perform hr_talent_action('ignore_mail', p_id, '{"note":"TokRouter 判定为非申请邮件，待人事核对"}', 0);
  elsif p_result->'is_application' = 'true'::jsonb then
    if hr_mail_link_candidate(p_id, p_result->>'email') is null then
      perform hr_talent_action('extract', null,
        p_result || jsonb_build_object('mail_id',p_id,'provider','tokrouter'), 0);
    end if;
  else
    raise exception '抽取结果缺少申请类型';
  end if;
  perform hr_mail_extraction_result(p_id, null);
end $$;

create or replace function hr_repair_mail_body(p_id uuid, p_previous text, p_body text)
returns void language plpgsql security definer set search_path=public as $$
begin
  perform need_perm('hr.manage');
  if nullif(btrim(p_body),'') is null or length(p_body)>100000 or position(chr(65533) in p_body)>0 then
    raise exception '请粘贴 Gmail 原文，正文须在 10 万字内且无替换字符';
  end if;
  update hr_mail set body=p_body, extraction_error=null
  where id=p_id and body=p_previous and position(chr(65533) in body)>0 and analysis_state<>'extracted';
  if not found then raise exception '邮件已改变、已抽取或无需修复'; end if;
end $$;
select expose('hr_commit_portal_mail_extraction(uuid,text,jsonb)','hr_repair_mail_body(uuid,text,text)');
