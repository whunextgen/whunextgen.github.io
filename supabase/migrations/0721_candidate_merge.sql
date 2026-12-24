-- 0721 申请人只有 candidate 一份（2026-12-23 定）
--   一、人才库 hr_talent、加入申请 admission 并进 candidate；面试 hr_application 留作明细，每一场都挂在一位申请人上。
--   二、旧表不删、停写、只读。原来读写 hr_talent 的函数改读写兼容视图 candidate_intake（列和原表一样，数据在 candidate）；读 admission 的改读 candidate_join。
--   三、并的办法写成 people_merge()：记过的不再并，跑第二遍什么都不改。对得上的并进同一位；对不上的各建一位，沿用原编号，旧链接照样打得开；
--       只有姓名相同、邮箱对上多位的不猜，列在 api.people_check（0724）。
--   四、候选人原来的「待定」归到待处理，变动记录里注明。改前的状态记在 people_merge_log，退回时用。
--   五、不发消息、不改人员档案的状态。
-- 指南：已同步（「招聘」一节）

create or replace function pg_temp.view_sub(p_view text, p_from text, p_to text) returns void language plpgsql as $$
declare d text := rtrim(pg_get_viewdef(p_view::regclass, true), E'; \n'); x text;
begin
  x := regexp_replace(d, p_from, p_to, 'g');
  if x = d then raise exception '0721：% 找不到要改的地方：%', p_view, left(p_from, 60); end if;
  execute format('create or replace view %s as %s', p_view, x);
end $$;

-- ---------- 一、candidate 加列 ----------
alter table candidate
  add column mail_id uuid references hr_mail(id), add column owner_id uuid references app_user(id),
  add column intake_at timestamptz,                                   -- 进入筛选的时间；空：只登记，没进筛选
  add column intake_kind text check (intake_kind in ('ra','ri','master','intern','phd')),
  add column intake_source text check (intake_source in ('manual','agent','import','api')),
  add column category text check (category in ('master_recommendation','ra','phd','ri','international','other')),
  add column profile jsonb not null default '{}', add column recommendation text check (recommendation in ('interview','decline','uncertain')),
  add column reason text, add column evidence jsonb not null default '[]', add column model text,
  add column screening_list text check (screening_list in ('passed','failed','review')),
  add column completed_at timestamptz, add column completed_by uuid references app_user(id),
  add column application_id uuid references hr_application(id),       -- 现在这一场面试
  add column revision int not null default 0,
  add column join_at timestamptz, add column join_seq int, add column join_year int,  -- 送中心负责人决定（原加入申请）
  add column join_kind text check (join_kind in ('phd','postdoc','ra','master','ri','visitor')),
  add column join_intro text check (length(btrim(join_intro)) between 1 and 2000), add column join_link text,
  add column recommender_id uuid references app_user(id), add column unit_id uuid references project(id), add column unit_task_id uuid references task(id) on delete set null,
  add column person_id uuid references person(id), add column person_checked boolean not null default false;
create unique index candidate_mail_uniq on candidate (mail_id);
create unique index candidate_application_uniq on candidate (application_id);
create unique index candidate_join_seq_uniq on candidate (join_seq);
create index candidate_person_idx on candidate (person_id);
create index candidate_status_idx on candidate (status, entered_on desc);
create index hr_application_candidate_idx on hr_application (candidate_id);
alter table candidate drop constraint candidate_email_check, add constraint candidate_email_check check (length(email) <= 320);
comment on table candidate is '申请人的唯一主档（录用前不进 person）。状态：待处理 new → 面试 interview → 待决定 deciding → 已录用 hired；未录用前可到不录用 reject、本人放弃 withdrawn';
comment on column candidate.admission_id is '旧：原加入申请的编号，只作对照，不再写';
comment on table hr_application is '面试明细，一场一行，挂在 candidate 上。state 只表示这一场办到哪一步，申请人的状态看 candidate.status';

-- 旧编号对新编号；改前的状态
create table people_merge_map (old_kind text not null check (old_kind in ('talent','admission')), old_id uuid not null, candidate_id uuid not null references candidate(id), how text not null, at timestamptz not null default now(), primary key (old_kind, old_id));
create table people_merge_log (id bigint generated always as identity primary key, tab text not null, obj_id uuid not null, was text not null, now_ text not null, note text, at timestamptz not null default now());
alter table people_merge_map enable row level security;
alter table people_merge_log enable row level security;
comment on table people_merge_map is '人才库、加入申请并进 candidate 后，旧编号对应哪一位申请人';
comment on table people_merge_log is '0721、0723 改过的状态原来是什么，退回时用';

create function cand_ref(p_id uuid) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select id from candidate where id = p_id), (select candidate_id from people_merge_map where old_id = p_id order by old_kind limit 1)) $$;

create sequence if not exists candidate_join_seq;

-- 资料里的学校归一（原来挂在 hr_talent 上）
create trigger hr_normalize_talent before insert or update of profile on candidate for each row execute function hr_normalize_talent();

create function cand_apply_kind(p_kind text) returns text language sql immutable as $$
  select case p_kind when 'phd' then '博士' when 'master' then '专硕' when 'ra' then '研究助理' when 'ri' then '研究实习' when 'intern' then '研究实习' else '其他' end $$;

-- 邮箱唯一对得上的申请人；没有、不止一位、或姓名不同，都返回空，不猜
create function cand_by_email(p_email text, p_name text default null) returns uuid language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 and bool_and(nullif(btrim(coalesce(p_name, '')), '') is null or lower(regexp_replace(name, '\s', '', 'g')) = lower(regexp_replace(p_name, '\s', '', 'g'))) then (array_agg(id))[1] end from candidate where nullif(btrim(coalesce(p_email, '')), '') is not null and lower(btrim(email)) = lower(btrim(p_email)) $$;

create trigger ab_status_guard before update of status on candidate for each row execute function trg_status_guard('candidate');
create trigger ab_status_log after insert or update of status on candidate for each row execute function trg_status_log('candidate');

-- ---------- 二、并 ----------
alter table candidate drop constraint candidate_status_check;
alter table hr_application drop constraint hr_application_talent_id_fkey;
alter table hr_invitation drop constraint hr_invitation_talent_id_fkey;
alter table hr_mail drop constraint if exists hr_mail_related_talent_id_fkey;

create function people_merge() returns jsonb language plpgsql security definer set search_path = public as $$
declare t hr_talent; a admission; h hr_application; c candidate; cid uuid; st text; n_t int := 0; n_a int := 0; n_h int := 0; n_s int := 0; how_ text; why text;
begin
  perform status_ctx('merge', '人才库、加入申请并进申请人');

  -- 一、人才库
  for t in select * from hr_talent x where not exists (select 1 from people_merge_map m where m.old_kind = 'talent' and m.old_id = x.id) order by created_at, id loop
    cid := t.candidate_id; how_ := '原已关联';
    if cid is null then
      cid := cand_by_email(t.email, t.name); how_ := '邮箱唯一对上';
      if cid is not null and (exists (select 1 from people_merge_map m where m.old_kind = 'talent' and m.candidate_id = cid) or exists (select 1 from hr_talent y where y.candidate_id = cid)) then cid := null; end if;
    end if;
    st := case t.state when 'screening' then 'new' when 'declined' then 'reject' else 'interview' end;
    if cid is null then
      how_ := '新建'; cid := t.id;
      insert into candidate (id, name, email, origin, apply_kind, source, status, entered_on, created_by, created_at, updated_at)
      values (cid, left(coalesce(nullif(btrim(coalesce(t.name, '')), ''), '未填姓名'), 40), left(nullif(btrim(coalesce(t.email, '')), ''), 320), left(t.profile->>'school', 120), cand_apply_kind(t.kind),
        case when t.mail_id is not null then '招聘邮箱' else '人才库' end, st, (t.created_at at time zone 'Asia/Shanghai')::date, t.owner_id, t.created_at, t.updated_at);
    else
      -- 候选人已有结论的以候选人为准
      select * into c from candidate where id = cid;
      if c.status in ('new', 'hold') and st <> 'new' then
        insert into people_merge_log (tab, obj_id, was, now_, note) values ('candidate', cid, c.status, st, '人才库状态：' || t.state);
        update candidate set status = st where id = cid;
      end if;
    end if;
    update candidate set mail_id = t.mail_id, owner_id = t.owner_id, intake_at = t.created_at, intake_kind = t.kind, intake_source = t.source, category = t.category, profile = t.profile, recommendation = t.recommendation,
      reason = t.reason, evidence = t.evidence, model = t.model, screening_list = t.screening_list, completed_at = t.completed_at, completed_by = t.completed_by, application_id = t.application_id, revision = t.revision where id = cid;
    insert into people_merge_map (old_kind, old_id, candidate_id, how) values ('talent', t.id, cid, how_);
    n_t := n_t + 1;
  end loop;

  -- 二、加入申请
  for a in select * from admission x where not exists (select 1 from people_merge_map m where m.old_kind = 'admission' and m.old_id = x.id) order by seq loop
    select id into cid from candidate where admission_id = a.id order by seq limit 1;
    how_ := '候选人记着';
    -- 退回重推荐过的，候选人只记最近一次；别的加入申请已经并进去就另建
    if cid is not null and exists (select 1 from people_merge_map m where m.old_kind = 'admission' and m.candidate_id = cid) then cid := null; end if;
    st := case when a.status = 'admitted' and a.person_id is not null then 'hired' when a.status in ('pending','voting','recommended') then 'deciding' when a.status = 'declined' then 'reject'
               when a.status = 'withdrawn' and cid is null then 'withdrawn' else 'new' end;
    why := case when a.status = 'admitted' and a.person_id is null then '已接收但没有记着档案，待核对' when a.status = 'withdrawn' then '推荐人撤回了加入申请' end;
    if cid is null then
      how_ := '新建'; cid := a.id;
      perform status_ctx('merge', coalesce(why, '由加入申请并入'));
      insert into candidate (id, name, origin, direction, apply_kind, source, resume_link, status, decision_note, decided_by, decided_at, entered_on, created_by, created_at, updated_at, person_id)
      values (cid, a.name, a.school, a.direction, cand_apply_kind(a.kind), '成员推荐', a.link, st, a.decision_note, a.decided_by, a.decided_at, (a.created_at at time zone 'Asia/Shanghai')::date, a.recommender, a.created_at, now(), a.person_id);
    else
      select * into c from candidate where id = cid;
      -- 候选人停在「已推荐加入」的随加入申请；已经另有结论的，只有录用能盖过它
      if c.status in ('offer', 'new', 'hold', 'interview') or st = 'hired' then
        if c.status is distinct from st then
          insert into people_merge_log (tab, obj_id, was, now_, note) values ('candidate', cid, c.status, st, '加入申请状态：' || a.status);
          perform status_ctx('merge', coalesce(why, '随加入申请'));
          update candidate set status = st, person_id = a.person_id where id = cid;
        end if;
      end if;
      update candidate set person_id = coalesce(person_id, a.person_id), origin = coalesce(origin, a.school), direction = coalesce(direction, a.direction) where id = cid;
    end if;
    update candidate set join_at = a.created_at, join_seq = a.seq, join_year = a.year, join_kind = a.kind, join_intro = a.intro, join_link = a.link, recommender_id = a.recommender, unit_id = a.unit_id, unit_task_id = a.unit_task_id where id = cid;
    insert into people_merge_map (old_kind, old_id, candidate_id, how) values ('admission', a.id, cid, how_);
    update center_decision set ref_id = cid where kind = 'admission' and ref_id = a.id and cid <> a.id;
    if st = 'deciding' and not exists (select 1 from center_decision where kind = 'admission' and ref_id = cid and status = 'open') then
      insert into center_decision (kind, ref_id, ref_year, title, body, proposer_id, created_at)
      values ('admission', cid, a.year, left(format('推荐接收 %s 为%s', a.name, admission_kind_label(a.kind)), 120),
        format(E'推荐接收 %s 为%s\n学校：%s\n研究方向：%s\n推荐人：%s\n%s\n推荐理由：\n%s', a.name, admission_kind_label(a.kind), coalesce(a.school, '—'), coalesce(a.direction, '—'),
          coalesce((select name from app_user where id = a.recommender), '—'), coalesce('材料：' || a.link || E'\n', ''), a.intro), a.recommender, a.created_at);
    end if;
    if a.person_id is not null and st = 'hired' then update person set candidate_id = cid where id = a.person_id; end if;
    n_a := n_a + 1;
  end loop;
  perform setval('candidate_join_seq', greatest(1, coalesce((select max(join_seq) from candidate), 0) + 1), false);

  -- 三、旧取值
  perform status_ctx('merge', '「待定」归到待处理');
  for c in select * from candidate where status in ('hold', 'offer') order by seq loop
    if c.status = 'offer' then perform status_ctx('merge', '原来是已推荐加入，但找不到加入申请，待核对'); else perform status_ctx('merge', '原来是待定，归到待处理'); end if;
    insert into people_merge_log (tab, obj_id, was, now_, note) values ('candidate', c.id, c.status, 'new', case c.status when 'offer' then '找不到加入申请' end);
    update candidate set status = 'new' where id = c.id;
    n_s := n_s + 1;
  end loop;

  -- 四、旧编号改成申请人的编号
  update hr_application x set talent_id = m.candidate_id from people_merge_map m where m.old_kind = 'talent' and x.talent_id = m.old_id and m.candidate_id <> m.old_id;
  update hr_invitation x set talent_id = m.candidate_id from people_merge_map m where m.old_kind = 'talent' and x.talent_id = m.old_id and m.candidate_id <> m.old_id;
  update hr_mail x set related_talent_id = m.candidate_id from people_merge_map m where m.old_kind = 'talent' and x.related_talent_id = m.old_id and m.candidate_id <> m.old_id;
  update hr_work_item x set object_id = m.candidate_id from people_merge_map m where m.old_kind = 'talent' and x.object_kind = 'talent' and x.object_id = m.old_id and m.candidate_id <> m.old_id;
  update hr_event x set object_id = m.candidate_id from people_merge_map m where m.old_kind = 'talent' and x.object_kind = 'talent' and x.object_id = m.old_id and m.candidate_id <> m.old_id;

  -- 五、每一场面试都有申请人
  for h in select * from hr_application where candidate_id is null order by created_at, id loop
    cid := coalesce(h.talent_id, cand_by_email(h.email, h.candidate_name));
    if cid is null then
      st := case when h.person_id is not null then 'hired' when h.closed_at is not null or h.state = 'rejected' then 'reject' else 'interview' end;
      perform status_ctx('merge', '由面试并入', 'hr_application', h.id);
      insert into candidate (name, email, direction, apply_kind, source, status, person_id, entered_on, created_by, created_at)
      values (left(h.candidate_name, 40), left(nullif(btrim(coalesce(h.email, '')), ''), 320), left(h.direction, 300), cand_apply_kind(h.kind), '人事招录', st, h.person_id, (h.created_at at time zone 'Asia/Shanghai')::date, h.owner_id, h.created_at) returning id into cid;
    end if;
    update hr_application set candidate_id = cid where id = h.id;
    n_h := n_h + 1;
  end loop;
  -- 有一场还在办、申请人仍写着待处理的，改为面试；面试已建档的，记为已录用
  for h in select x.* from hr_application x join candidate c2 on c2.id = x.candidate_id where c2.status = 'new' and x.closed_at is null and x.state not in ('rejected', 'completed') loop
    perform status_ctx('merge', '有一场面试在办', 'hr_application', h.id);
    insert into people_merge_log (tab, obj_id, was, now_) select 'candidate', id, status, 'interview' from candidate where id = h.candidate_id and status = 'new';
    update candidate set status = 'interview' where id = h.candidate_id and status = 'new';
  end loop;
  for h in select x.* from hr_application x join candidate c2 on c2.id = x.candidate_id where c2.status <> 'hired' and x.person_id is not null and x.state = 'completed' loop
    perform status_ctx('merge', '面试通过并已建档', 'hr_application', h.id);
    insert into people_merge_log (tab, obj_id, was, now_) select 'candidate', id, status, 'hired' from candidate where id = h.candidate_id;
    update candidate set status = 'hired', person_id = h.person_id where id = h.candidate_id;
    update person set candidate_id = h.candidate_id where id = h.person_id and candidate_id is null;
  end loop;
  perform status_ctx(null);
  return jsonb_build_object('talent', n_t, 'admission', n_a, 'interview', n_h, 'relabel', n_s);
end $$;
comment on function people_merge() is '内部：人才库、加入申请、面试并进 candidate；记过的不再并，可以重复执行';

alter table hr_application disable trigger user;
alter table hr_work_item disable trigger user;
select people_merge();
alter table hr_work_item enable trigger user;
alter table hr_application enable trigger user;

alter table candidate add constraint candidate_status_check check (status in ('new','interview','deciding','hired','reject','withdrawn'));
alter table candidate add constraint candidate_hired_person check (status <> 'hired' or person_id is not null);
alter table hr_application alter column candidate_id set not null;
alter table hr_application add constraint hr_application_talent_id_fkey foreign key (talent_id) references candidate(id);
alter table hr_invitation add constraint hr_invitation_talent_id_fkey foreign key (talent_id) references candidate(id);
alter table hr_mail add constraint hr_mail_related_talent_id_fkey foreign key (related_talent_id) references candidate(id);

-- 旧表只读
create function trg_merged_readonly() returns trigger language plpgsql as $$ begin
  if tg_op = 'UPDATE' and coalesce(current_setting('app.account_merge', true), '') = 'on' then return null; end if;   -- 合并账号
  raise exception '% 已并入 %，只读，请写新表', tg_table_name, tg_argv[0]; end $$;
create trigger aa_merged_readonly before insert or update or delete on hr_talent for each statement execute function trg_merged_readonly('candidate');
create trigger aa_merged_readonly before insert or update or delete on admission for each statement execute function trg_merged_readonly('candidate');
comment on table hr_talent is '旧表，只读：2026-12-23 起并入 candidate（对照见 people_merge_map）';
comment on table admission is '旧表，只读：2026-12-23 起并入 candidate（对照见 people_merge_map）';

-- ---------- 三、兼容视图 ----------
create view candidate_intake as
select c.id, c.mail_id, nullif(c.name, '未填姓名') as name, c.email, c.intake_kind as kind, c.intake_source as source, c.profile, c.recommendation, c.reason, c.evidence, c.model,
  case when c.status = 'new' then 'screening' when c.status in ('reject', 'withdrawn') then 'declined' when c.status in ('deciding', 'hired') then 'recruiting'
    else coalesce((select case when exists (select 1 from hr_invitation i where i.application_id = h.id and i.purpose = 'invite' and i.state in ('queued', 'sending', 'failed')) and h.state in ('new', 'collecting') then 'invitation_queued'
                              when h.state in ('new', 'collecting') then 'awaiting_slots' else 'recruiting' end from hr_application h where h.id = c.application_id), 'recruiting') end as state,
  c.owner_id, c.application_id, c.revision, c.intake_at as created_at, c.updated_at, c.category, c.completed_at, c.completed_by, c.screening_list, c.id as candidate_id
from candidate c where c.intake_at is not null;
comment on view candidate_intake is '兼容：原人才库 hr_talent 的列，数据在 candidate；状态由申请人的状态和面试进度算出';

create view candidate_join as
select c.id, c.join_seq as seq, c.join_year as year, c.name, c.join_kind as kind, c.origin as school, c.direction, c.join_intro as intro, coalesce(c.join_link, c.resume_link) as link, c.recommender_id as recommender,
  case c.status when 'deciding' then 'voting' when 'hired' then 'admitted' when 'reject' then 'declined' else 'withdrawn' end as status,
  c.person_id, c.decided_by, c.decided_at, c.decision_note, c.join_at as created_at, c.unit_id, c.unit_task_id
from candidate c where c.join_at is not null;
comment on view candidate_join is '兼容：原加入申请 admission 的列，数据在 candidate，只读';

-- 改申请人状态的唯一入口（内部）
create function cand_move(p_id uuid, p_to text, p_act text, p_reason text default null, p_ref_kind text default null, p_ref uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare c candidate; r text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
begin
  select * into c from candidate where id = p_id for update;
  if not found then raise exception '没有这位申请人'; end if;
  if c.status = p_to then return; end if;
  perform status_ctx(p_act, r, p_ref_kind, p_ref);
  update candidate set status = p_to, updated_at = now(),
    application_id = case when p_to = 'new' then null else application_id end,
    decision_note = case when p_to in ('reject', 'withdrawn', 'hired') then coalesce(r, decision_note) else decision_note end,
    decided_by = case when p_to in ('reject', 'withdrawn', 'hired') then coalesce(app_uid(), decided_by) else decided_by end,
    decided_at = case when p_to in ('reject', 'withdrawn', 'hired') then now() else decided_at end where id = p_id;
  perform status_ctx(null);
  if p_to in ('reject', 'withdrawn') then update hr_work_item set state = 'done' where object_kind = 'talent' and object_id = p_id and state = 'open'; end if;
end $$;
comment on function cand_move(uuid, text, text, text, text, uuid) is '内部：改申请人的状态并记账，不对外；权限由调用它的动作判断';

create function trg_candidate_intake() returns trigger language plpgsql security definer set search_path = public as $$
declare cid uuid; c candidate; to_ text;
begin
  if tg_op = 'DELETE' then raise exception '申请人不删除，请改为不录用或本人放弃'; end if;
  if tg_op = 'INSERT' then
    -- 同一邮箱只有一位、还没进筛选、也没结论的，就是他；否则新建一位
    cid := coalesce(new.candidate_id, cand_by_email(new.email, new.name));
    if cid is not null then
      select * into c from candidate where id = cid for update;
      if not found or c.intake_at is not null or (new.candidate_id is null and c.status <> 'new') then cid := null; end if;
    end if;
    if cid is null then
      insert into candidate (id, name, email, origin, apply_kind, source, created_by, status) values (coalesce(new.id, gen_random_uuid()), left(coalesce(new.name, '未填姓名'), 40), left(new.email, 320), left(new.profile->>'school', 120), cand_apply_kind(new.kind),
        case when new.mail_id is not null then '招聘邮箱' else '人事招录' end, coalesce(app_uid(), new.owner_id), 'new') returning id into cid;
    end if;
    update candidate set mail_id = new.mail_id, owner_id = new.owner_id, intake_at = coalesce(new.created_at, now()), intake_kind = new.kind, intake_source = coalesce(new.source, 'manual'), category = coalesce(new.category, 'other'),
      profile = coalesce(new.profile, '{}'), recommendation = new.recommendation, reason = new.reason, evidence = coalesce(new.evidence, '[]'), model = new.model, screening_list = new.screening_list,
      application_id = new.application_id, revision = coalesce(new.revision, 0), completed_at = new.completed_at, completed_by = new.completed_by where id = cid returning * into c;
    if c.origin is null and c.profile->>'school' is not null then update candidate set origin = left(c.profile->>'school', 120) where id = cid; end if;
    if new.state in ('declined', 'invitation_queued', 'awaiting_slots', 'recruiting') then perform cand_move(cid, case new.state when 'declined' then 'reject' else 'interview' end, 'intake'); end if;
    new.id := cid; new.candidate_id := cid; new.state := coalesce(new.state, 'screening'); new.revision := coalesce(new.revision, 0);
    return new;
  end if;
  update candidate set mail_id = new.mail_id, owner_id = new.owner_id, email = left(new.email, 320), intake_kind = new.kind, intake_source = new.source, category = new.category, profile = new.profile, recommendation = new.recommendation,
    name = case when new.name is distinct from old.name then left(coalesce(new.name, '未填姓名'), 40) else name end,
    reason = new.reason, evidence = new.evidence, model = new.model, screening_list = new.screening_list, completed_at = new.completed_at, completed_by = new.completed_by,
    application_id = new.application_id, revision = new.revision, updated_at = new.updated_at where id = old.id;
  if new.state is distinct from old.state then
    to_ := case new.state when 'screening' then 'new' when 'declined' then 'reject' else 'interview' end;
    select * into c from candidate where id = old.id;
    if c.status is distinct from to_ and not (to_ = 'interview' and c.status in ('deciding', 'hired')) then
      perform cand_move(old.id, to_, case to_ when 'reject' then 'reject' when 'new' then 'cancel_invite' else 'interview' end);
    end if;
  end if;
  return new;
end $$;
create trigger candidate_intake_write instead of insert or update or delete on candidate_intake for each row execute function trg_candidate_intake();

-- 建一场面试：找不到申请人的先建一位；申请人随之进入面试
create function trg_hr_application_candidate() returns trigger language plpgsql security definer set search_path = public as $$
declare cid uuid := coalesce(new.candidate_id, new.talent_id, nullif(current_setting('app.cand', true), '')::uuid, cand_by_email(new.email, new.candidate_name)); c candidate;
begin
  if cid is not null and new.candidate_id is null then
    select * into c from candidate where id = cid;
    if c.status in ('deciding', 'hired', 'reject', 'withdrawn') and new.talent_id is null then cid := null; end if;
  end if;
  if cid is null then
    insert into candidate (name, email, direction, apply_kind, source, created_by, status) values (left(new.candidate_name, 40), left(nullif(btrim(coalesce(new.email, '')), ''), 320), left(new.direction, 300), cand_apply_kind(new.kind), '人事招录', new.owner_id, 'new') returning id into cid;
  end if;
  new.candidate_id := cid;
  return new;
end $$;
create trigger aa_candidate before insert on hr_application for each row execute function trg_hr_application_candidate();
create function trg_hr_application_started() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.closed_at is null and new.state not in ('rejected', 'completed') and exists (select 1 from candidate where id = new.candidate_id and status = 'new') then
    perform cand_move(new.candidate_id, 'interview', 'interview', null, 'hr_application', new.id);
  end if;
  update candidate set application_id = new.id where id = new.candidate_id and application_id is null and new.closed_at is null and new.state not in ('rejected', 'completed');
  return null;
end $$;
create trigger ab_candidate_started after insert on hr_application for each row execute function trg_hr_application_started();

-- ---------- 四、旧函数改读写新表 ----------
do $$
declare f record; d text; x text; n int := 0;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.prokind = 'f' and p.proname not in ('people_merge', 'trg_candidate_intake') and p.prosrc ~ '(^|[^''\w.])hr_talent(?![\w''])' loop
    d := pg_get_functiondef(f.oid);
    x := regexp_replace(d, '(^|[^''\w.])hr_talent(?![\w''])', '\1candidate_intake', 'g');
    execute x; n := n + 1;
  end loop;
  if n < 15 then raise exception '0721：改读 candidate_intake 的函数只有 % 个，少了', n; end if;
end $$;
do $$
declare f text; d text; x text;
begin
  foreach f in array array['b_on_onboarding_completed(object_event)','dtask_item_done(uuid)','finmeet_auto_more(date)','finmeet_hr_more(timestamptz,timestamptz)','h_on_admission_withdrawn(object_event)','hr_action_before_intent(text,uuid,text,jsonb,integer)'] loop
    d := pg_get_functiondef(f::regprocedure);
    x := regexp_replace(regexp_replace(d, '(from|join) admission\M', '\1 candidate_join', 'g'), '\ma admission;', 'a candidate_join;', 'g');
    if x = d then raise exception '0721：% 没有读 admission', f; end if;
    execute x;
  end loop;
end $$;
select pg_temp.view_sub('api.hr_application', '\mhr_talent\M', 'candidate_intake');
select pg_temp.view_sub('api.hr_mail', '\mhr_talent\M', 'candidate_intake');
select pg_temp.view_sub('api.hr_talent', '\mhr_talent\M', 'candidate_intake');
select pg_temp.view_sub('api.arrange_person', '\madmission a\M', 'candidate_join a');
select pg_temp.view_sub('api.hr_summary', '\madmission adm\M', 'candidate_join adm');
