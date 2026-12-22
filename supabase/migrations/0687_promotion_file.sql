-- 0687 组内宣传的附件：写作材料和宣传材料（#359）
--   申请组内宣传时可以附文件，分两类：
--     写作材料（writing）：帮审批人写宣传稿的材料（论文、海报草稿、照片、说明文档等），只给申请人、审批人和中心负责人看，不发到群里；
--     宣传材料（publicity）：直接随通知发出去的图片、视频。审批通过并选了「发通知」的，正则在卡片后面把宣传材料逐个发到中心全员群。
--   谁能传、能删：申请人在待审批或被退回时；审批人在待审批时（删只删自己传的，审批人可删全部）。直接发的通知不走申请，没有附件。
--   类型与大小（飞书消息里的图片不超过 10MB、文件不超过 30MB）：
--     宣传材料：图片 JPG、JPEG、PNG、GIF、WEBP 不超过 10MB；视频只收 MP4，不超过 30MB；
--     写作材料：PDF、Word、PPT、Excel、TXT、MD、图片、MP4、MOV、ZIP，不超过 50MB。
--   一条宣传最多 20 个附件。文件存在正则的飞书云空间（「正则会议材料 / 组内宣传」），页面经本站的短时签名链接下载。
--   发到群里：promotion_enqueue 在卡片那一条后面，每份宣传材料另写一条队列（payload.promo_file），由发送端从云空间取出、传给飞书再发。
--   通过以后不能再传、再删；只选微信群、小红书的不入队，由审批人下载后人工发布。
-- 指南：已同步（「组内宣传与发通知」一节和《成员通用手册》同名一节写明两类附件、谁能传删、类型大小和发到群里的方式）

create table promotion_file (
  id           uuid primary key default gen_random_uuid(),
  ord          bigint generated always as identity,   -- 上传先后（同一时刻传的也分得出先后），发到群里按它排
  promotion_id uuid not null references promotion(id) on delete cascade,
  kind         text not null check (kind in ('writing', 'publicity')),
  file_token   text not null check (file_token ~ '^[A-Za-z0-9_-]{8,100}$'),
  name         text not null check (length(name) between 1 and 200),
  ext          text not null check (ext ~ '^[a-z0-9]{1,5}$'),
  size         bigint not null check (size > 0 and size <= 52428800),
  uploaded_by  uuid not null references app_user(id),
  uploaded_at  timestamptz not null default now(),
  outbox_id    bigint   -- 宣传材料随通知发到群里的那条队列
);
create index on promotion_file (promotion_id, ord);
select seal('promotion_file');
create trigger audit after insert or update or delete on promotion_file for each row execute function trg_audit();

-- ---------- 规则 ----------
-- 类别：认英文代号和中文名
create function promotion_file_kind(p text) returns text language sql immutable as $$
  select case lower(btrim(coalesce(p, '')))
    when 'writing' then 'writing' when '写作材料' then 'writing' when '写作' then 'writing'
    when 'publicity' then 'publicity' when '宣传材料' then 'publicity' when '宣传' then 'publicity' end
$$;

-- 这一类、这种文件最大多少字节；不收的返回空
create function promotion_file_limit(p_kind text, p_ext text) returns bigint language sql immutable as $$
  select case
    when p_kind = 'publicity' and p_ext in ('jpg', 'jpeg', 'png', 'gif', 'webp') then 10485760
    when p_kind = 'publicity' and p_ext = 'mp4' then 31457280
    when p_kind = 'writing' and p_ext in ('pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'md',
                                          'jpg', 'jpeg', 'png', 'gif', 'webp', 'mp4', 'mov', 'zip') then 52428800
  end
$$;

-- 谁能往这条宣传上传附件、删附件：申请人（待审批、被退回），审批人（待审批）；直接发的通知没有附件
create function promotion_file_can_add(p promotion) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_uid() is not null and not p.direct and (
    (p.user_id = app_uid() and p.status in ('pending', 'returned'))
    or (promotion_can_decide(app_uid()) and p.status = 'pending')), false)
$$;

-- 看得到这条宣传的（与 api.promotion 同一口径）
create function promotion_file_can_see(p promotion) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_uid() is not null and (p.user_id = app_uid() or promotion_can_decide(app_uid()) or app_role() = 'director'), false)
$$;

-- 上传前核对（接口层先调一次，存进云空间以后保存时再核一次）：返回这条宣传、类别和扩展名
create function promotion_file_check(p_seq int, p_kind text, p_name text, p_size bigint)
returns table (promotion_id uuid, seq int, kind text, ext text) language plpgsql security definer set search_path = public as $$
declare p promotion; k text := promotion_file_kind(p_kind); nm text := btrim(coalesce(p_name, ''));
        x text := lower(substring(btrim(coalesce(p_name, '')) from '\.([A-Za-z0-9]{1,5})$')); lim bigint;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from promotion where promotion.seq = p_seq;
  if not found or not promotion_file_can_see(p) then raise exception '没有这个宣传申请'; end if;
  if not promotion_file_can_add(p) then
    raise exception '附件由申请人（待审批或被退回时）或审批人（待审批时）上传；现在是%', promotion_status_label(p.status) using errcode = '42501';
  end if;
  if k is null then raise exception '附件分写作材料（writing）和宣传材料（publicity），请选一类'; end if;
  if nm = '' then raise exception '文件没有名字'; end if;
  lim := promotion_file_limit(k, x);
  if lim is null then
    raise exception '%', case k when 'publicity' then '宣传材料只收图片（JPG、PNG、GIF、WEBP）和 MP4 视频'
      else '写作材料只收 PDF、Word、PPT、Excel、TXT、MD、图片、MP4、MOV 和 ZIP' end;
  end if;
  if p_size is null or p_size <= 0 then raise exception '文件是空的'; end if;
  if p_size > lim then
    raise exception '%', case when k = 'writing' then '写作材料每个不超过 50MB'
      when x = 'mp4' then '宣传材料的视频每个不超过 30MB' else '宣传材料的图片每张不超过 10MB' end;
  end if;
  if (select count(*) from promotion_file f where f.promotion_id = p.id) >= 20 then raise exception '一条宣传最多 20 个附件'; end if;
  return query select p.id, p.seq, k, x;
end $$;

-- 存进云空间以后记下；返回附件编号
create function promotion_file_save(p_seq int, p_kind text, p_name text, p_size bigint, p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c record; fid uuid;
begin
  -- 先锁住这条宣传再核对：同时在审批、或几个文件一起传的，状态和个数都以锁住以后的为准
  perform 1 from promotion where promotion.seq = p_seq for update;
  select * into c from promotion_file_check(p_seq, p_kind, p_name, p_size);
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件不对'; end if;
  insert into promotion_file (promotion_id, kind, file_token, name, ext, size, uploaded_by)
  values (c.promotion_id, c.kind, p_token, left(btrim(p_name), 200), c.ext, p_size, app_uid())
  returning id into fid;
  return fid;
end $$;

-- 下载：看得到这条宣传的人
create function promotion_file_get(p_id uuid) returns table (file_token text, name text, ext text)
language plpgsql security definer set search_path = public as $$
declare f promotion_file; p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from promotion_file where id = p_id;
  if found then select * into p from promotion where id = f.promotion_id; end if;
  if f.id is null or not promotion_file_can_see(p) then raise exception '没有这个附件'; end if;
  return query select f.file_token, f.name, f.ext;
end $$;

-- 删附件：能传的时候能删；申请人只删自己传的，审批人都能删。返回云空间里的文件（接口层挪到「已替换」）
create function promotion_file_remove(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare f promotion_file; p promotion;
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into f from promotion_file where id = p_id for update;
  if found then select * into p from promotion where id = f.promotion_id; end if;
  if f.id is null or not promotion_file_can_see(p) then raise exception '没有这个附件'; end if;
  if not promotion_file_can_add(p) or not (f.uploaded_by = app_uid() or promotion_can_decide(app_uid())) then
    raise exception '附件只能在待审批（申请人被退回时也可以）时由上传的人或审批人删除' using errcode = '42501';
  end if;
  delete from promotion_file where id = f.id;
  return f.file_token;
end $$;

-- ---------- 发通知时带上宣传材料 ----------
-- 与 0282 相同先发卡片；之后每份宣传材料另写一条队列，按上传先后发
create or replace function promotion_enqueue(p promotion) returns bigint language plpgsql security definer set search_path = public as $$
declare oid bigint; fid bigint; f promotion_file;
begin
  insert into feishu_outbox (target, payload) values ('group', promotion_payload(p)) returning id into oid;
  update promotion set published = published || jsonb_build_object('feishu', jsonb_build_object('at', now(), 'by', app_uid(), 'auto', true, 'outbox_id', oid))
  where id = p.id;
  for f in select * from promotion_file where promotion_id = p.id and kind = 'publicity' order by ord loop
    insert into feishu_outbox (target, payload)
    values ('group', jsonb_build_object('text', format('宣传材料：%s（第 %s 号组内宣传）', f.name, p.seq),
      'promo_file', jsonb_build_object('token', f.file_token, 'ext', f.ext, 'name', f.name),
      'by', coalesce((select name from app_user where id = p.user_id), '正则'),
      'at', to_char(now() at time zone 'Asia/Shanghai', 'MM-DD HH24:MI')))
    returning id into fid;
    update promotion_file set outbox_id = fid where id = f.id;
  end loop;
  return oid;
end $$;

-- ---------- 读 ----------
create view api.promotion_file as
  select f.id, f.promotion_id, p.seq, f.kind, f.name, f.ext, f.size, u.name as uploaded_by_name, f.uploaded_at,
         o.status as send_state, o.last_error as send_error,
         (promotion_file_can_add(p) and (f.uploaded_by = app_uid() or promotion_can_decide(app_uid()))) as can_remove
  from promotion_file f join promotion p on p.id = f.promotion_id
  left join app_user u on u.id = f.uploaded_by
  left join feishu_outbox o on o.id = f.outbox_id
  where promotion_file_can_see(p);

-- api.promotion 末尾加「能不能传附件」（原有列不动，同 0319）
create or replace view api.promotion as
  select p.id, p.seq, p.status, p.content, p.has_notice, p.notice, p.want_channels, p.draft, p.final_text, p.channels, p.published,
         o.status as feishu_state, o.last_error as feishu_error,
         (select coalesce(array_agg(c), '{}') from unnest(p.channels) c
          where c <> 'feishu' and not p.published ? c and (c <> 'website' or p.site_state in ('manual', 'failed', 'closed'))) as manual_todo,
         p.note, p.created_at, p.updated_at, p.decided_at,
         u.name as user_name, d.name as decided_by_name,
         (p.user_id = app_uid()) as mine, promotion_can_decide(app_uid()) as can_decide,
         p.notice_title, p.btn_text, p.btn_url, p.at_all, p.direct,
         promotion_can_notice(app_uid()) as can_notice,
         e.status as edit_state, e.last_error as edit_error,
         p.site_title, p.site_category, p.site_summary, p.site_cover, p.site_slug, p.site_text,
         p.site_title_en, p.site_summary_en, p.site_text_en,
         p.site_state, p.site_pr_url, p.site_pr_number, p.site_error,
         (promotion_can_decide(app_uid()) and p.status = 'approved' and not p.published ? 'website'
          and case when 'website' = any(p.channels) then coalesce(p.site_state in ('manual', 'failed', 'closed'), true)
                   else p.decided_at >= promotion_site_since() end) as site_can_queue,
         p.achievement_id,
         a.project_id as achievement_project_id, a.title as achievement_title, a.venue as achievement_venue,
         a.year as achievement_year, a.link as achievement_link, a.doi as achievement_doi,
         pj.code as achievement_code, pj.name as achievement_unit,
         (select string_agg(xu.name, '、' order by x.ord) from achievement_author x
          join app_user xu on xu.id = x.user_id where x.achievement_id = a.id) as achievement_authors,
         (p.achievement_id is not null and (can_mark_milestone(a.project_id)
           or exists (select 1 from achievement_author x where x.achievement_id = a.id and x.user_id = app_uid()))) as achievement_can_post,
         promotion_file_can_add(p) as file_can_add
  from promotion p join app_user u on u.id = p.user_id left join app_user d on d.id = p.decided_by
  left join feishu_outbox o on o.id = (p.published #>> '{feishu,outbox_id}')::bigint
  left join achievement a on a.id = p.achievement_id
  left join project pj on pj.id = a.project_id
  left join lateral (select x.status, x.last_error from feishu_outbox x
                     where o.id is not null and x.payload ? 'edit_of' and x.payload->>'edit_of' = o.id::text order by x.id desc limit 1) e on true
  where app_uid() is not null and (p.user_id = app_uid() or promotion_can_decide(app_uid()) or app_role() = 'director');

grant select on api.promotion, api.promotion_file to app_api;

-- ---------- 云空间的文件夹：加「组内宣传」（drive_promotion） ----------
-- apply：研究单元申请的附件（0679）；folder:accepted：录用稿存档，原来的名单漏了它，存不进去
create or replace function drive_folder_claim(p_key text, p_token text) returns text language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  if p_key !~ '^drive_(root|apply|replaced|check|promotion|folder:(accepted|\d{4}-\d{2}-\d{2}))$' or p_token !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception '文件夹不对'; end if;
  insert into path_param (key, value) values (p_key, jsonb_build_object('token', p_token, 'at', now())) on conflict (key) do nothing;
  return (select value ->> 'token' from path_param where key = p_key);
end $$;

select expose('promotion_file_check(int, text, text, bigint)', 'promotion_file_save(int, text, text, bigint, text)',
              'promotion_file_get(uuid)', 'promotion_file_remove(uuid)');
-- 视图里要调，显式给 app_api 执行权限
grant execute on function promotion_file_can_add(promotion), promotion_file_can_see(promotion) to app_api;
