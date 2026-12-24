-- 0730 从简历邮件到面试（2026-12-23 定，业务见 docs/zhengze-mail-to-interview-1223.md）
--   一、信进库就分开：申请、已有申请人的回信、其他。拿不准的算申请；人改过的，同一组往来照改过的走。
--   二、按规则建申请人，不用大模型：转发的信取原信头里的姓名和邮箱；同一邮箱归到同一人；取不出的照样建一位，缺的空着。
--   三、去掉「开始筛选」：待处理的人直接约面试（candidate_invite），先定方向，信由人看过再发。
--   四、不再每封信派一条「核对新邮件」，也不再派「筛选新人才资料」；开着的一并办结，写明原因。
--   五、待处理里可以先放着；旧申请人可以成批办「不再考虑」，只有中心负责人能办，不发信。
--   六、留两个动作给以后的读信程序：取待读的信、写回结果。参数 hr_mail_read 没有设为 true 时什么都不返回，也写不进去。
--   可以重复执行。
-- 指南：已同步（「招聘」「招聘邮件」两节）

create or replace function pg_temp.fn_sub(p_fn text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure);
begin
  if position(p_to in d) > 0 then return; end if;   -- 换过了
  if position(p_from in d) = 0 then raise exception '0730：% 找不到要改的地方：%', p_fn, left(p_from, 60); end if;
  execute replace(d, p_from, p_to);
end $$;

-- ---------- 一、列 ----------
alter table hr_mail
  add column if not exists kind text check (kind in ('apply', 'reply', 'other')),
  add column if not exists kind_by uuid references app_user(id),
  add column if not exists kind_at timestamptz,
  add column if not exists auto_mail boolean not null default false,
  add column if not exists read_at timestamptz;
comment on column hr_mail.kind is '这封信是什么：apply 申请、reply 已有申请人的回信、other 其他（系统通知、合作等）；空是还没分';
comment on column hr_mail.kind_by is '谁改过归类；空是按规则分的';
comment on column hr_mail.auto_mail is '信头写明是系统自动发的或群发的';
comment on column hr_mail.read_at is '读信程序写回结果的时间';
create index if not exists hr_mail_related_idx on hr_mail (related_talent_id);
alter table candidate add column if not exists held_at timestamptz;
comment on column candidate.held_at is '待处理里「先放着」的时间，排到后面；又来信时清掉';
alter table hr_application add column if not exists direction_by uuid references app_user(id);
comment on column hr_application.direction_by is '约面试时由谁定的方向；空是由本人在链接里选';

-- ---------- 二、从信里取资料 ----------
create or replace function mail_addr(p text) returns text language sql immutable as $$
  select substring(lower(p) from '[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}') $$;

-- 「张三 <a@b.com>」里的姓名；不像人名的（单位、带数字的昵称、没有解码的）返回空
create or replace function mail_person(p text) returns text language plpgsql immutable as $$
declare s text := coalesce(p, '');
begin
  s := regexp_replace(s, '[<＜（(\[].*$', '');
  s := regexp_replace(s, '[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+', '', 'g');
  s := btrim(regexp_replace(s, '["“”''‘’;；|*　]', ' ', 'g'));
  if s ~ '^[一-龥]{2,4}$|^[一-龥]{1,8}·[一-龥·]{1,12}$' and s !~ '老师|同学|教授|招聘|大学|学院|中心|公司|团队|办公室|管理员|通知|客服|先生|女士' then return s; end if;
  if length(s) <= 40 and s ~ '^[A-Za-z][A-Za-z.''-]*( [A-Za-z][A-Za-z.''-]*){1,3}$' and s !~* '\m(team|support|service|admin|account|google|github|no|reply|office|center|centre|university|notification|security)\M' then return s; end if;
  return null;
end $$;

-- 「学校：某某大学」这样写明的一行
create or replace function mail_field(p_body text, p_label text) returns text language sql immutable as $$
  select nullif(btrim((regexp_match(p_body, '(?:^|\n)[ \t　·•*>-]*(?:' || p_label || ')[ \t　*]*[:：][ \t　*]*([^\n]{1,200})', 'i'))[1], E' \t\r　*;；,，。'), '') $$;

create or replace function mail_forwarded(p_subject text, p_body text) returns boolean language sql immutable as $$
  select coalesce(p_subject, '') ~* '^\s*(fw|fwd|转发|轉寄|转寄)\s*[:：]'
    or (coalesce(p_subject, '') !~* '^\s*(re|回复|答复|回覆)\s*[:：]' and coalesce(p_body, '') ~* '(forwarded message|转发邮件信息|转发的邮件|转发的郵件)') $$;

-- 正文里各层原信头的发件人
create or replace function mail_heads(p_body text) returns table (ord int, name text, email text, at int) language sql immutable as $$
  select x.n::int, mail_person(x.m[2]), mail_addr(x.m[2]), position(x.m[1] in p_body)
  from regexp_matches(coalesce(p_body, ''), '((?:^|\n)[\s>|*]*(?:From|发件人|寄件人|寄件者)[\s|*]*[:：|][\s|*]*([^\n]+))', 'gi') with ordinality x(m, n) $$;

create or replace function mail_ours(p_email text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_user where p_email in (lower(email), lower(verified_email))) $$;

-- 系统通知：信头写明自动发的、发件地址是通知用的、正文写明不要回复的。带了简历文件的不算，拿不准就当申请
create or replace function mail_notice(m hr_mail) returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from hr_attachment where mail_id = m.id and mime in ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'))
    and (m.auto_mail
      or split_part(coalesce(mail_addr(m.sender), ''), '@', 1) ~ '^(mailer-daemon|postmaster|bounces?|notifications?|notify|alerts?|security|newsletters?|marketing)([-_.+0-9].*)?$|(no|not)[-_.]?reply'
      or (m.subject !~ '申请|应聘|简历|自荐' and m.body ~* '系统自动发[出送]|请勿(直接)?回复(此|本)?(邮件|信)|do not reply to this (e-?mail|message)')) $$;

-- 按规则取得到的资料。对不上唯一一个的留空
create or replace function mail_facts(m hr_mail) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare fwd boolean := mail_forwarded(m.subject, m.body); body text := replace(coalesce(m.body, ''), E'\r', ''); subj text; frm text := mail_addr(m.sender); em text; nm text; ph text; org text; ed text; ak text; k text; dir_ text; src text; n int; cut int; hits text[]; s text;
begin
  select min(at) into cut from mail_heads(body);
  if fwd then
    -- 转发的老师和中心里的人不是申请人；剩下唯一一个才算
    select count(distinct h.email), min(h.email) into n, em from mail_heads(body) h where h.email is not null and h.email is distinct from frm and not mail_ours(h.email);
    if n <> 1 then em := null; end if;
    if em is not null then select h.name into nm from mail_heads(body) h where h.email = em and h.name is not null order by h.ord desc limit 1;
    elsif n = 0 and (select count(*) from mail_heads(body)) = 1 then select h.name into nm from mail_heads(body) h where h.email is null; end if;
    body := substring(body from coalesce(cut, 1));
  else
    if frm is not null and not mail_ours(frm) and not mail_notice(m) and frm !~ '(no|not)[-_.]?reply' then em := frm; nm := mail_person(m.sender); end if;
    if cut > 1 then body := left(body, cut - 1); end if;
  end if;
  subj := btrim(regexp_replace(coalesce(m.subject, ''), '^(\s*(re|fw|fwd|回复|答复|转发|轉寄|转寄)\s*[:：]\s*)+', '', 'i'));

  s := mail_field(body, '姓\s*名|申请人|申请人姓名|Name');
  nm := coalesce(mail_person(regexp_replace(coalesce(s, ''), '[，,、/].*$', '')), mail_person((regexp_match(body, '(?:我叫|我的名字是|我的姓名是)\s*([一-龥]{2,4})[，,。；;！!（(\s]'))[1]), nm);
  if em is null then
    s := mail_addr(mail_field(body, '邮\s*箱|电子邮箱|联系邮箱|E-?mail'));
    if s is distinct from frm and not mail_ours(s) then em := s; end if;
  end if;
  ph := substring(mail_field(body, '电\s*话|手机|手机号码?|联系电话|联系方式|Phone|Tel') from '1[3-9][0-9]{9}');
  org := mail_field(body, '学\s*校|院校|就读院校|就读学校|所在学校|目前就读|学校[、/]专业|School|University');
  if org is null then
    -- 主题里单独的一段写着学校。本校的不取：可能是申请去的地方
    select array_agg(distinct z) into hits from regexp_split_to_table(subj, '[-—_｜|/、,，+＋\s【】()（）]+') z where z ~ '^[一-龥]{2,14}(大学|学院)$';
    if cardinality(hits) = 1 and campus_of(hits[1]) is distinct from 'in' then org := hits[1]; end if;
  end if;
  s := mail_field(body, '学\s*历|最高学历|在读学历|Degree');
  select array_agg(z) into hits from unnest(array['本科', '硕士', '博士']) z where position(z in coalesce(s, '')) > 0;
  if cardinality(hits) = 1 then ed := hits[1]; end if;
  dir_ := mail_field(body, '研究方向|研究兴趣|感兴趣的方向|意向方向|Research Interests?');
  -- 申请岗位：正文写明的优先，其次看主题；只对上一种才算
  foreach src in array array[coalesce(mail_field(body, '申请岗位|应聘岗位|申请职位|意向岗位|申请类别'), ''), subj] loop
    s := replace(regexp_replace(src, '博士后|博导|硕导', '', 'g'), '直博', '@');
    hits := array_remove(array[case when src ~ '直博' then '直博' end, case when s ~ '博士' then '博士' end, case when s ~ '推免|保研' then '预推免' end, case when s ~ '学硕' then '学硕' end, case when s ~ '专硕' then '专硕' end,
      case when s ~ '研究助理|科研助理|(^|[^A-Za-z])RA([^A-Za-z]|$)' then '研究助理' end, case when s ~ '实习|(^|[^A-Za-z])RI([^A-Za-z]|$)' then '研究实习' end, case when s ~ '访问学者' then '访问学者' end, case when s ~ '夏令营' then '夏令营' end], null);
    if ak is null and cardinality(hits) = 1 then ak := hits[1]; end if;
  end loop;
  k := case when ak in ('博士', '直博') then 'phd' when ak in ('学硕', '专硕', '预推免') then 'master' when ak = '研究助理' then 'ra' when ak = '研究实习' then 'ri' end;
  return jsonb_strip_nulls(jsonb_build_object('forward', fwd, 'name', nm, 'email', em, 'phone', ph, 'origin', left(org, 120), 'edu', ed, 'direction', left(dir_, 300), 'apply_kind', ak, 'kind', k));
end $$;

-- 只补空格，已经有的不动。返回补了哪几格
create or replace function cand_fill_blank(p_id uuid, f jsonb) returns text[] language plpgsql security definer set search_path = public as $$
declare a candidate; b candidate; by_hand boolean; out_ text[];
begin
  select * into a from candidate where id = p_id for update;
  if not found then return '{}'; end if;
  -- 申请岗位「其他」可能是人选的：人登记过、改过的不动
  by_hand := exists (select 1 from object_event where obj_kind = 'candidate' and obj_id = p_id and event in ('created', 'updated'));
  update candidate set name = case when name = '未填姓名' then coalesce(left(f->>'name', 40), name) else name end,
    email = coalesce(email, case when not exists (select 1 from candidate y where y.id <> p_id and lower(btrim(y.email)) = f->>'email') then f->>'email' end),
    phone = coalesce(phone, f->>'phone'), origin = coalesce(origin, f->>'origin'), edu = coalesce(edu, f->>'edu'), direction = coalesce(direction, f->>'direction'),
    apply_kind = case when apply_kind = '其他' and not by_hand then coalesce(f->>'apply_kind', apply_kind) else apply_kind end,
    intake_kind = coalesce(intake_kind, f->>'kind') where id = p_id returning * into b;
  select coalesce(array_agg(x.key), '{}') into out_ from jsonb_each(to_jsonb(b)) x where x.key in ('name', 'email', 'phone', 'origin', 'edu', 'direction', 'apply_kind') and x.value is distinct from to_jsonb(a)->x.key;
  return out_;
end $$;

-- ---------- 三、分信、建申请人 ----------
-- 同一组往来里的其他信
create or replace function mail_peers(m hr_mail) returns setof hr_mail language sql stable security definer set search_path = public as $$
  select x.* from hr_mail x where x.id <> m.id and (
    (m.thread_key <> '' and m.thread_key not like 'subject:%' and (x.thread_key = m.thread_key or x.message_key = m.thread_key))
    or x.thread_key = m.message_key or x.message_key = m.in_reply_to or x.in_reply_to = m.message_key
    or x.message_key = any(string_to_array(coalesce(m.references_header, ''), ' '))) $$;

-- 按规则分一封信，是申请的建好申请人。分过的不再分；返回分到哪一类
create or replace function mail_intake(p_mail uuid) returns text language plpgsql security definer set search_path = public as $$
declare m hr_mail; f jsonb; k text; man text; own boolean; fwd boolean; target uuid; ids uuid[]; c candidate; re boolean; who text;
begin
  select * into m from hr_mail where id = p_mail for update;
  if not found then return null; end if;
  if m.kind is not null then return m.kind; end if;
  own := m.kind_by is not null;
  f := mail_facts(m); fwd := (f->>'forward')::boolean;
  re := m.subject ~* '^\s*(re|回复|答复|回覆)\s*[:：]';
  if own then man := 'apply'; else select x.kind into man from mail_peers(m) x where x.kind_by is not null order by x.kind_at desc limit 1; end if;
  if man = 'other' then k := 'other';
  else
    if not own and not fwd then
      select array_agg(distinct z.cid) into ids from (select coalesce(x.related_talent_id, (select id from candidate where mail_id = x.id)) as cid from mail_peers(m) x) z where z.cid is not null;
      if cardinality(ids) = 1 then target := ids[1];
      else
        -- 回的是正则发出去的信
        select coalesce(v.candidate_id, v.talent_id, h.candidate_id) into target from hr_invitation v left join hr_application h on h.id = v.application_id
          where position('<hr-' || v.id::text || '@' in concat_ws(' ', m.in_reply_to, m.references_header)) > 0 limit 1;
      end if;
      if target is not null then k := 'reply'; elsif man is null and mail_notice(m) then k := 'other'; end if;
    end if;
    if k is null then
      if f ? 'email' then
        perform pg_advisory_xact_lock(hashtext('hr_email:' || (f->>'email')));
        select id into target from candidate where lower(btrim(email)) = f->>'email' order by (status in ('new', 'interview', 'deciding')) desc, seq desc limit 1;
      end if;
      k := case when target is not null and re and not own then 'reply' else 'apply' end;
    end if;
  end if;

  if k = 'other' then
    update hr_mail set kind = k, related_talent_id = null, analysis_state = 'ignored' where id = m.id;
    return k;
  end if;
  if target is null then
    who := case when fwd then mail_person(m.sender) end;
    insert into candidate (name, email, phone, origin, edu, direction, apply_kind, source, entered_on, created_by, owner_id, mail_id, status, intake_at, intake_kind, intake_source, category)
    values (left(coalesce(f->>'name', '未填姓名'), 40), left(f->>'email', 320), f->>'phone', f->>'origin', f->>'edu', f->>'direction', coalesce(f->>'apply_kind', '其他'), left('招聘邮箱' || coalesce('，' || who || '转发', ''), 40), (m.received_at at time zone 'Asia/Shanghai')::date,
      app_uid(), m.owner_id, m.id, 'new', m.received_at, f->>'kind', 'import', coalesce(case f->>'kind' when 'master' then 'master_recommendation' else f->>'kind' end, 'other')) returning id into target;
  else
    if k = 'apply' then
      perform cand_fill_blank(target, f);
      update candidate set mail_id = m.id where id = target and mail_id is null and not exists (select 1 from candidate where mail_id = m.id);
      select * into c from candidate where id = target;
      -- 有过结论的人又来申请：回到待处理，不丢
      if c.status in ('reject', 'withdrawn') then perform cand_move(target, 'new', 'reopen', '又来信申请'); end if;
    end if;
    update candidate set held_at = null where id = target and held_at is not null;
  end if;
  update hr_mail set kind = k, related_talent_id = target, analysis_state = 'extracted', extraction_error = null where id = m.id;
  return k;
exception when others then
  -- 分的时候出错也不丢信、不挡收信：当申请，资料空着，原信附上
  select id into target from candidate where mail_id = p_mail;
  if target is null then
    insert into candidate (name, source, owner_id, created_by, mail_id, status, intake_at, intake_source, category) select '未填姓名', '招聘邮箱', owner_id, app_uid(), id, 'new', received_at, 'import', 'other' from hr_mail where id = p_mail returning id into target;
  end if;
  update hr_mail set kind = 'apply', related_talent_id = target, analysis_state = 'extracted', analysis_note = left(concat_ws('；', analysis_note, '没有取出资料：' || sqlerrm), 1000) where id = p_mail;
  return 'apply';
end $$;
comment on function mail_intake(uuid) is '内部：信进库后分类并建申请人，不判断权限；由收信的动作调用';

create or replace function hr_mail_sort(p_id uuid) returns text language plpgsql security definer set search_path = public as $$
begin perform need_perm('hr.manage'); return mail_intake(p_id); end $$;

-- 人改归类：同一组往来里没有单独改过的跟着改。返回这封信现在对应的申请人
create or replace function hr_mail_set_kind(p_id uuid, p_kind text) returns uuid language plpgsql security definer set search_path = public as $$
declare m hr_mail; x uuid; c candidate; next_ uuid; mails uuid[]; cands uuid[];
begin
  perform need_perm('hr.manage');
  if p_kind is null or p_kind not in ('apply', 'other') then raise exception '只能改为申请（apply）或不是申请（other）'; end if;
  select * into m from hr_mail where id = p_id for update;
  if not found then raise exception '没有这封信'; end if;
  if m.kind = p_kind then
    update hr_mail set kind_by = app_uid(), kind_at = now() where id = m.id;
    return m.related_talent_id;
  end if;
  if p_kind = 'other' then
    select array_agg(y.id) || m.id into mails from mail_peers(m) y where y.kind_by is null;
    mails := coalesce(mails, array[m.id]);
    select coalesce(array_agg(distinct z.cid), '{}') into cands from (select related_talent_id cid from hr_mail where id = any(mails) union select id from candidate where mail_id = any(mails)) z where z.cid is not null;
    foreach x in array cands loop
      select * into c from candidate where id = x for update;
      select id into next_ from hr_mail where related_talent_id = c.id and not id = any(mails) order by received_at limit 1;
      -- 只由这组信建出来的人：没有动过的去掉，动过的记为不录用；已经在办的，先在他那里办
      if next_ is null and c.intake_source = 'import' and c.source like '招聘邮箱%' then
        if c.status in ('interview', 'deciding', 'hired') then raise exception '「%」已经在办，不能改成不是申请', c.name; end if;
        if c.status = 'new' and c.revision = 0 and not exists (select 1 from object_event where obj_kind = 'candidate' and obj_id = c.id) and (select count(*) from status_change where obj_kind = 'candidate' and obj_id = c.id) <= 1 then
          update hr_mail set related_talent_id = null where related_talent_id = c.id;
          delete from candidate where id = c.id;
        elsif c.status = 'new' then perform cand_move(c.id, 'reject', 'reject', '来信不是申请'); end if;
      elsif c.mail_id = any(mails) then
        update candidate set mail_id = next_ where id = c.id;
      end if;
    end loop;
    update hr_mail set kind = 'other', related_talent_id = null, analysis_state = 'ignored' where id = any(mails);
    update hr_mail set kind_by = app_uid(), kind_at = now() where id = m.id;
    return null;
  end if;
  update hr_mail set kind = null, related_talent_id = null, kind_by = app_uid(), kind_at = now() where id = m.id;
  perform mail_intake(m.id);
  select * into m from hr_mail where id = m.id;
  for x in select y.id from mail_peers(m) y where y.kind_by is null and y.kind = 'other' order by y.received_at loop
    update hr_mail set kind = null where id = x;
    perform mail_intake(x);
  end loop;
  return m.related_talent_id;
end $$;

-- 正文修好以后，空着的再按规则补一次
create or replace function trg_mail_body_fixed() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'apply' and new.related_talent_id is not null then perform cand_fill_blank(new.related_talent_id, mail_facts(new)); end if;
  return null;
end $$;
drop trigger if exists zz_body_fixed on hr_mail;
create trigger zz_body_fixed after update of body on hr_mail for each row when (new.body is distinct from old.body) execute function trg_mail_body_fixed();
select pg_temp.fn_sub('hr_gmail_repair_candidates(uuid)', 'where analysis_state <> ''extracted'' and', 'where (analysis_state <> ''extracted'' or kind is not null) and');
select pg_temp.fn_sub('hr_gmail_repair_body(uuid,text,text)', 'and analysis_state <> ''extracted'' and', 'and (analysis_state <> ''extracted'' or kind is not null) and');
select pg_temp.fn_sub('hr_repair_mail_body(uuid,text,text)', 'and analysis_state<>''extracted''', 'and (analysis_state<>''extracted'' or kind is not null)');

-- ---------- 四、收信接上；不再派「核对新邮件」「筛选新人才资料」 ----------
select pg_temp.fn_sub('hr_import_mail(text,text,text,text)', 'if rid is not null then perform hr_task(own,''mail'',rid,''核对新邮件并登记招聘申请'');end if;', '-- 0730：不再每封信派一条事项，新来的人在「招聘 › 待处理」');
select pg_temp.fn_sub('hr_ingest_gmail_page(text,jsonb,jsonb,boolean)', 'update hr_mail set thread_key=coalesce(nullif(m->>''thread_key'',''''),thread_key) where id=rid;',
  'update hr_mail set thread_key=coalesce(nullif(m->>''thread_key'',''''),thread_key),in_reply_to=nullif(m->>''in_reply_to'',''''),references_header=nullif(m->>''references'',''''),auto_mail=coalesce((m->>''auto'')::boolean,false) where id=rid;');
select pg_temp.fn_sub('hr_ingest_gmail_page(text,jsonb,jsonb,boolean)', 'perform hr_mail_note(rid,(m->''attachment_issues'')::text);end if;', 'perform hr_mail_note(rid,(m->''attachment_issues'')::text);end if;
   perform mail_intake(rid);');
select pg_temp.fn_sub('hr_ingest_mail_batch(jsonb)', 'perform hr_mail_note(rid,(p_data->''mail''->''attachment_issues'')::text);end if;', 'perform hr_mail_note(rid,(p_data->''mail''->''attachment_issues'')::text);end if;
 update hr_mail set thread_key=coalesce(thread_key,nullif(p_data->''mail''->>''thread_key'','''')),in_reply_to=coalesce(in_reply_to,nullif(p_data->''mail''->>''in_reply_to'','''')),references_header=coalesce(references_header,nullif(p_data->''mail''->>''references'','''')),auto_mail=auto_mail or coalesce((p_data->''mail''->>''auto'')::boolean,false) where id=rid;
 perform mail_intake(rid);');
select pg_temp.fn_sub('hr_talent_action_before_daily(text,uuid,jsonb,integer)', 'perform hr_task(coalesce(m.owner_id,app_uid()),''talent'',rid,''筛选新人才资料'');return rid;', '/* 0730 建了不派事项 */return rid;');
select pg_temp.fn_sub('hr_talent_action_before_daily(text,uuid,jsonb,integer)', 'perform hr_task(t.owner_id,''talent'',t.id,''筛选新人才资料'');return t.id;', '/* 0730 取消了不派事项 */return t.id;');
select pg_temp.fn_sub('hr_open_candidate_intake(uuid)', 'perform hr_task(coalesce(c.owner_id, app_uid()), ''talent'', c.id, ''筛选新人才资料'');', '-- 0730：不派事项');

-- 开着的办结，写明原因
do $$
declare ids uuid[];
begin
  select coalesce(array_agg(task_id), '{}') into ids from hr_work_item where state = 'open' and (object_kind = 'mail' or object_kind = 'talent' and text = '筛选新人才资料');
  update hr_work_item set state = 'done' where state = 'open' and (object_kind = 'mail' or object_kind = 'talent' and text = '筛选新人才资料');
  update task set close_note = '不再每封信派一条：来信自动建申请人，在「人员 › 招聘」的「待处理」里看' where id = any(ids);
end $$;

-- 库里原来的信：处理过的照原来的结果记，没处理过的现在分
update hr_mail m set kind = case when m.related_talent_id is not null and not exists (select 1 from candidate where mail_id = m.id) then 'reply' else 'apply' end,
  related_talent_id = coalesce(m.related_talent_id, (select id from candidate where mail_id = m.id), (select candidate_id from hr_application where id = m.application_id)) where m.kind is null and (m.analysis_state = 'extracted' or m.application_id is not null);
update hr_mail set kind = 'other' where kind is null and analysis_state = 'ignored';
do $$ declare x uuid; begin
  for x in select id from hr_mail where kind is null order by received_at, id loop perform mail_intake(x); end loop;
end $$;

-- 附件保留期：还在待处理、面试、待决定和已录用的人，附件不删
select pg_temp.fn_sub('hr_attachment_purge()', '      and not exists (select 1 from hr_application h where h.id = x.application_id', '      and not exists (select 1 from candidate c where (c.mail_id = x.id or c.id = x.related_talent_id) and c.status in (''new'',''interview'',''deciding'',''hired''))
      and not exists (select 1 from hr_application h where h.id = x.application_id');

-- ---------- 五、约面试 ----------
-- 每个方向现在有哪几位能当一面的面试官；一面要两位
create or replace function interview_directions() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform need_perm('hr.manage');
  return (select coalesce(jsonb_agg(jsonb_build_object('code', d.code, 'name', d.name, 'judges', (select coalesce(jsonb_agg(u.name order by u.name), '[]') from hr_interviewer_rank(d.code, null) r join app_user u on u.id = r.user_id)) order by d.sort), '[]') from hr_direction d);
end $$;

-- 约面试：待处理直接到面试。发信的，正文由人看过传进来；不发信的，返回链接由人转给本人
create or replace function candidate_invite(p_id uuid, p_revision int, p_direction text, p_kind text, p_subject text, p_body text, p_base_url text, p_send boolean default true) returns jsonb language plpgsql security definer set search_path = public as $$
declare c candidate; d hr_direction; n int; tok text; url text; b text := btrim(coalesce(p_body, '')); s text := btrim(coalesce(p_subject, '')); tpl hr_template; send boolean := coalesce(p_send, true);
begin
  perform need_perm('hr.manage');
  select * into c from candidate where id = cand_ref(p_id) for update;
  if not found then raise exception '没有这位申请人'; end if;
  if c.status <> 'new' then raise exception '「%」现在是「%」，不用再约', c.name, status_label('candidate', c.status); end if;
  if c.revision is distinct from p_revision then raise exception '资料刚被改过，请刷新再办'; end if;
  if c.name = '未填姓名' then raise exception '请先补上申请人的姓名'; end if;
  if c.email is null or c.email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then raise exception '请先补上申请人的邮箱'; end if;
  if p_kind is null or p_kind not in ('ra', 'ri', 'master', 'intern', 'phd') then raise exception '请选择申请岗位'; end if;
  select * into d from hr_direction where code = p_direction;
  if not found then raise exception '请选择面试方向'; end if;
  select count(*) into n from hr_interviewer_rank(d.code, null);
  if n < 2 then raise exception '%方向现在有 % 位面试官，一面要两位；请先到「设置 › 招聘」的「面试官配置」加上', d.name, n; end if;
  if send then
    if s = '' or length(s) > 200 then raise exception '请填写标题，不超过 200 字'; end if;
    if b = '' or length(b) > 5000 then raise exception '请填写正文，不超过 5000 字'; end if;
  end if;
  update candidate set intake_at = coalesce(intake_at, now()), intake_kind = p_kind, intake_source = coalesce(intake_source, 'manual'), owner_id = coalesce(owner_id, app_uid()), completed_at = null, completed_by = null, held_at = null,
    category = case p_kind when 'master' then 'master_recommendation' when 'intern' then 'ri' else p_kind end, apply_kind = case when apply_kind = '其他' then cand_apply_kind(p_kind) else apply_kind end, updated_at = now() where id = c.id;
  perform hr_talent_action('approve_offline', c.id, jsonb_build_object('base_url', p_base_url), c.revision);
  select * into c from candidate where id = c.id;
  update hr_application set direction_code = d.code, direction = d.name, direction_by = app_uid() where id = c.application_id;
  tok := hr_talent_collection(c.id)->>'token';
  if not send then return jsonb_build_object('token', tok); end if;
  url := p_base_url || '/#/hr-form/' || tok;
  select x.* into tpl from hr_invitation_default y join hr_template x on x.id = y.template_id where y.kind = p_kind;
  insert into hr_invitation (application_id, template_id, template_revision, recipient, subject, body, created_by, attachment_ids)
  values (c.application_id, tpl.id, coalesce(tpl.revision, 0), c.email, s, replace(replace(b, '{{姓名}}', c.name), '{{时间收集链接}}', url) || case when position('{{时间收集链接}}' in b) = 0 then E'\n请选择未来十天的可用时间：' || url else '' end, app_uid(), coalesce(tpl.attachment_ids, '{}'));
  return jsonb_build_object('queued', true);
end $$;

-- 约面试时定了方向的，本人的链接里只选时间
select pg_temp.fn_sub('hr_public_form_before_intent(text)', '''timezone'',''Asia/Shanghai'',', '''timezone'',''Asia/Shanghai'',''direction'',case when a.direction_by is not null then jsonb_build_object(''code'',a.direction_code,''name'',a.direction) end,');
select pg_temp.fn_sub('hr_public_submit_before_talent(text,jsonb,text,text)', 'where code=p_direction;', 'where code=case when a.direction_by is not null then a.direction_code else p_direction end;');

-- ---------- 六、先放着；成批不再考虑 ----------
create or replace function candidate_hold(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_perm('recruit.manage');
  update candidate set held_at = now() where id = cand_ref(p_id) and status = 'new';
  if not found then raise exception '只有待处理的申请人能先放着'; end if;
end $$;

create or replace function candidates_drop(p_ids uuid[], p_note text) returns int language plpgsql security definer set search_path = public as $$
declare x uuid; c candidate; n int := 0; r text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app_role() is distinct from 'director' then raise exception '由中心负责人办理' using errcode = '42501'; end if;
  if r is null then raise exception '请写明原因'; end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then raise exception '请选 1 至 500 人'; end if;
  for x in select distinct u from unnest(p_ids) u order by u loop
    select * into c from candidate where id = x for update;
    if not found then raise exception '有一位申请人不存在，请刷新'; end if;
    if c.status <> 'new' then raise exception '「%」现在是「%」，请刷新后重新选', c.name, status_label('candidate', c.status); end if;
    -- 只改状态、记账；不发事件，所以不会给本人发结果信
    perform cand_move(c.id, 'reject', 'reject', '不再考虑：' || r);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- 七、留给读信程序的两个动作（默认关闭） ----------
create or replace function hr_mail_to_read(p_limit int default 10) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform need_perm('hr.manage');
  if hr_param('hr_mail_read', 'false'::jsonb) <> 'true'::jsonb then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'subject', m.subject, 'body', m.body,
      'attachments', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'filename', a.filename, 'mime', a.mime, 'bytes', a.bytes) order by a.created_at, a.id), '[]') from hr_attachment a where a.mail_id = m.id)) order by m.received_at), '[]')
    from (select x.* from hr_mail x join candidate c on c.id = x.related_talent_id where x.kind = 'apply' and x.read_at is null and c.status = 'new' order by x.received_at limit least(50, greatest(1, coalesce(p_limit, 10)))) m);
end $$;

-- p_result：{model, fields:{name|email|phone|origin|edu|direction|apply_kind:{value, quote}}, advice, reason, texts:[{id, text}]}
-- 每一项的依据须逐字出自这封信或它的附件（texts 是附件的文字），值须出现在依据里（学历和申请岗位只核对依据）；对不上的不收。
-- 只补空格，不改状态，不约面试，不拒绝。写回过的不再收
create or replace function hr_mail_read_save(p_id uuid, p_result jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare m hr_mail; src text; f jsonb := '{}'; x record; v text; qt text; bad text[] := '{}'; ev jsonb := '[]'; done text[]; adv text := p_result->>'advice';
begin
  perform need_perm('hr.manage');
  if hr_param('hr_mail_read', 'false'::jsonb) <> 'true'::jsonb then raise exception '读信没有开'; end if;
  if jsonb_typeof(p_result) is distinct from 'object' or jsonb_typeof(coalesce(p_result->'fields', '{}')) <> 'object' or jsonb_typeof(coalesce(p_result->'texts', '[]')) <> 'array' then raise exception '结果的格式不对'; end if;
  select * into m from hr_mail where id = p_id for update;
  if not found or m.kind is distinct from 'apply' or m.related_talent_id is null then raise exception '这封信不在待读的里面'; end if;
  if m.read_at is not null then return jsonb_build_object('saved', false, 'filled', '[]'::jsonb, 'dropped', '[]'::jsonb); end if;
  src := concat_ws(E'\n', m.subject, m.body, (select string_agg(e->>'text', E'\n') from jsonb_array_elements(coalesce(p_result->'texts', '[]')) e where exists (select 1 from hr_attachment a where a.mail_id = m.id and a.id::text = e->>'id')));
  for x in select key, value from jsonb_each(coalesce(p_result->'fields', '{}')) loop
    v := nullif(btrim(x.value->>'value'), ''); qt := nullif(btrim(x.value->>'quote'), '');
    if x.key not in ('name', 'email', 'phone', 'origin', 'edu', 'direction', 'apply_kind') or v is null or qt is null or position(qt in src) = 0
      or (x.key not in ('edu', 'apply_kind') and position(lower(v) in lower(qt)) = 0) or (x.key = 'edu' and v not in ('本科', '硕士', '博士')) or (x.key = 'apply_kind' and (not apply_kind_ok(v) or v = '其他'))
      or (x.key = 'email' and mail_addr(v) is distinct from lower(v)) or length(v) > (case x.key when 'name' then 40 when 'phone' then 40 when 'origin' then 120 else 300 end) then bad := bad || x.key; continue; end if;
    f := f || jsonb_build_object(x.key, case when x.key = 'email' then lower(v) else v end);
    if x.key = 'apply_kind' then f := f || jsonb_strip_nulls(jsonb_build_object('kind', case when v in ('博士', '直博') then 'phd' when v in ('学硕', '专硕', '预推免') then 'master' when v = '研究助理' then 'ra' when v = '研究实习' then 'ri' end)); end if;
    ev := ev || jsonb_build_object('field', x.key, 'quote', left(qt, 500));
  end loop;
  done := cand_fill_blank(m.related_talent_id, f);
  update candidate set recommendation = coalesce(recommendation, case when adv in ('interview', 'decline', 'uncertain') then adv end), reason = coalesce(reason, left(p_result->>'reason', 2000)),
    evidence = case when evidence = '[]' then ev else evidence end, model = coalesce(model, left(p_result->>'model', 200)) where id = m.related_talent_id and status = 'new';
  update hr_mail set read_at = now() where id = m.id;
  return jsonb_build_object('saved', true, 'filled', to_jsonb(done), 'dropped', to_jsonb(bad));
end $$;

-- ---------- 八、查询 ----------
create or replace view api.hr_mail as
select m.id, m.message_key, m.sender, m.subject, m.body, m.received_at, m.application_id, m.owner_id, m.analysis_state, m.analysis_note, m.extraction_error, m.extraction_attempts, m.thread_key, m.in_reply_to, m.references_header,
  coalesce(case when m.thread_key not like 'subject:%' then m.thread_key end, m.message_key) as conversation_key,
  exists (select 1 from candidate_intake t where t.mail_id = m.id) as has_talent, m.related_talent_id, m.kind, m.kind_by is not null as kind_fixed
from hr_mail m where has_perm('hr.manage');

select pg_temp.fn_sub('candidate_list(jsonb)', 'status), entered_on desc, seq desc) as ord', 'status), case when status = ''new'' then held_at end nulls first, case when status = ''new'' and recommendation = ''interview'' then 0 else 1 end, entered_on desc, seq desc) as ord');
select pg_temp.fn_sub('candidate_list(jsonb)', '''entered_on'', c.entered_on,', '''entered_on'', c.entered_on, ''held'', c.status = ''new'' and c.held_at is not null, ''letter'', case when sc = ''all'' and c.name = ''未填姓名'' then (select subject from hr_mail where id = c.mail_id) end,');
select pg_temp.fn_sub('candidate_list(jsonb)', '''closed'', count(*) filter (where status in (''reject'',''withdrawn'')))', '''closed'', count(*) filter (where status in (''reject'',''withdrawn'')), ''other_mails'', case when has_perm(''hr.manage'') then (select count(*) from hr_mail where kind = ''other'') end)');

select pg_temp.fn_sub('candidate_card(uuid)', 'null::text as state, x.id from hr_mail x', 'null::text as state, x.id, x.kind from hr_mail x');
select pg_temp.fn_sub('candidate_card(uuid)', 'i.state, i.id from hr_invitation i', 'i.state, i.id, null from hr_invitation i');
select pg_temp.fn_sub('candidate_card(uuid)', '''mails'', mails,', '''files'', case when hr then coalesce((select jsonb_agg(jsonb_build_object(''id'', a.id, ''mail_id'', a.mail_id, ''filename'', a.filename, ''mime'', a.mime, ''bytes'', a.bytes) order by (a.mime = ''application/pdf'') desc, a.created_at desc, a.id) from hr_attachment a
      where a.mail_id in (select x.id from hr_mail x where x.id = c.mail_id or x.related_talent_id = c.id) or a.id::text in (select jsonb_array_elements_text(case when jsonb_typeof(c.profile->''attachment_ids'') = ''array'' then c.profile->''attachment_ids'' else ''[]'' end))), ''[]'') else ''[]'' end,
    ''twins'', case when full_ and c.name <> ''未填姓名'' then coalesce((select jsonb_agg(jsonb_build_object(''id'', y.id, ''name'', y.name, ''label'', status_label(''candidate'', y.status), ''origin'', y.origin) order by y.seq desc) from candidate y where y.name = c.name and y.id <> c.id), ''[]'') else ''[]'' end,
    ''held'', c.held_at is not null, ''intake_kind'', case when full_ then c.intake_kind end, ''mails'', mails,');

-- 现在能办什么：去掉「开始筛选」，「发面试邀约」换成「约面试」
do $$
declare d text := pg_get_functiondef('people_actions(text,uuid)'::regprocedure); x text;
begin
  if position('candidate_invite' in d) > 0 then return; end if;
  x := regexp_replace(d, '\|\| people_act\(''hr_open_candidate_intake''.*?(\|\| people_act\(''submit_candidate'')', $r$|| people_act('candidate_invite', '约面试', hm, '需要人事的权限（hr.manage）', st = 'new' and c.name <> '未填姓名' and c.email is not null, case when st <> 'new' then lb else '先补上姓名和邮箱' end, jsonb_build_array(idp, people_arg('p_revision', 'integer', true, '版本：' || c.revision), people_arg('p_direction', 'text', true, '面试方向的代号；各方向和面试官用 interview_directions 查，不足两位的不能约'), people_arg('p_kind', 'text', true, '申请岗位：ra、ri、master、intern、phd'), people_arg('p_subject', 'text', false, '信的标题，发信时必填'), people_arg('p_body', 'text', false, '信的正文，先给使用者看过；{{姓名}}、{{时间收集链接}} 会换掉'), people_arg('p_base_url', 'text', true, '正则的网址，不带路径'), people_arg('p_send', 'boolean', false, '真是发信（默认），假是只要链接，自己转给本人')))
      || people_act('candidate_hold', '先放着', rm, '需要招聘的权限（recruit.manage）', st = 'new', lb, jsonb_build_array(idp))
      || people_act('candidates_drop', '不再考虑（不发信）', dr, '由中心负责人办理', st = 'new', lb, jsonb_build_array(people_arg('p_ids', 'uuid[]', true, '申请人的编号，可以几位一起'), people_arg('p_note', 'text', true, '原因')))
      \1$r$);
  if x = d then raise exception '0730：people_actions 找不到要改的地方'; end if;
  execute x;
end $$;

select expose('hr_mail_sort(uuid)', 'hr_mail_set_kind(uuid,text)', 'interview_directions()', 'candidate_invite(uuid,int,text,text,text,text,text,boolean)', 'candidate_hold(uuid)', 'candidates_drop(uuid[],text)', 'hr_mail_to_read(int)', 'hr_mail_read_save(uuid,jsonb)');
do $$ declare f text; begin
  foreach f in array array['mail_intake(uuid)', 'cand_fill_blank(uuid,jsonb)', 'mail_facts(hr_mail)', 'mail_notice(hr_mail)', 'mail_peers(hr_mail)', 'mail_ours(text)'] loop execute format('revoke all on function %s from public', f); end loop;
end $$;
insert into rbac_fn (fn, perm) values ('candidate_invite', 'hr.manage'), ('candidate_hold', 'recruit.manage'), ('hr_mail_set_kind', 'hr.manage') on conflict do nothing;
