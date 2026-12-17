-- 研究单元命名规矩（中心负责人 2026-12-18 定）
--   一、名字要写研究的问题或贡献。只写体裁（综述、Review、毕业论文、Benchmark……）或只写在做的事（「知识库构建」「数据整理」）的不收；
--   二、名字里不写人名（如末尾的「(DaMing)」）；
--   三、中文或英文，一种语言，不写成「数量语义绑定 Benchmark」这样的中英混写；
--   四、毕业论文研究单元用论文题目命名，不写「毕业论文」这类字样；
--   五、现有不合规的名字，由负责人在登记日（12-21，参数 unit_name_due）前改；改名记入动态（object_event 'renamed'）和审计日志。
--
-- 这里只做机器能判断的部分，规则全部写在 unit_name_findings 里，词表在 unit_name_word（唯一来源，前端经接口调用同一个函数）：
--   empty    名字为空；
--   genre    去掉括号里的内容、版本号，再去掉体裁词、活动词、虚词（表 unit_name_word）以后什么都不剩；
--   activity 以活动词收尾（中文「构建、整理、收集……」，英文最后一个词是 construction、collection……）；
--   person   括号里或末尾分隔符（- — _ · | /）后、空格后的最后一段是人名：①拼音人名的样子（两到三段首字母大写的拼音，如 DaMing、Da Ming）；
--            ②与人员档案（person）里某人的中文名或英文名相同；③三个字以上的中文姓名出现在名字任何位置。人名只在运行时从表里取，代码里不写人名；
--   mixed    名字里有汉字时，英文词按下面三类看：缩写（全大写，如 LLM、VLA）、带数字（GPT-4）、中间有大写（LoRA、GraphRAG）、
--            后面跟版本号的专名（Qiuniu 1.0）都算术语，不算混写；体裁词、活动词（Benchmark、Survey、Dataset……）算混写，不收；
--            其余普通英文词有三个以上算整句混写，不收；一两个只提示（warning，不拦），因为「Agent」这类词中文名里常用，一律拦会误伤；
--   short    中文名不到 4 个字（汉字加英文词计数）；英文名去掉虚词后不到 2 个词（单个代号看不出问题，代号后面用冒号接一句说明）；
--   thesis   毕业论文研究单元的名字里有「毕业论文、学位论文、硕士论文、博士论文、毕设、毕业设计、thesis、dissertation」。
--   名字写得是不是真的说清了问题、贡献是否成立，机器判断不了，仍由课题负责人同意和联席会议表决时把关。
--
-- 拦在哪里：申请和修改申请（propose_unit）、改名（rename_project 对研究单元）；标记毕业论文研究单元（set_unit_thesis）只查第四条。
-- 改名：原来只有负责人能改（0086）；现在研究单元也可由所挂课题的负责人、中心负责人改，改名记 object_event('unit', id, 'renamed', 旧名, 新名)。
-- 只读视图 api.unit_name_check：申请中、进行中且名字不合规的研究单元，给中心负责人和该研究单元的负责人看；研究单元主页给负责人显示提示条。
-- 本迁移不改任何名字，不发任何消息。
-- 指南：已同步（web/src/guide.tsx「研究单元的名字」；docs/manual 的 unit-owner、topic-owner、member、intern、director）

-- ---------- 词表（唯一来源）----------
create table if not exists unit_name_word (
  word text primary key check (word = lower(btrim(word)) and word <> ''),
  kind text not null check (kind in ('genre', 'activity', 'filler'))
);
comment on table unit_name_word is '研究单元命名规矩的词表：genre 体裁词，activity 活动词，filler 虚词。英文词按整词匹配，中文按字面匹配';
insert into unit_name_word (word, kind) values
  -- 体裁（中文）
  ('综述','genre'),('文献综述','genre'),('毕业论文','genre'),('学位论文','genre'),('硕士论文','genre'),('博士论文','genre'),('毕设','genre'),('毕业设计','genre'),
  ('小论文','genre'),('大论文','genre'),('期刊论文','genre'),('会议论文','genre'),('论文','genre'),('文章','genre'),('稿件','genre'),('投稿','genre'),
  ('研究','genre'),('研究单元','genre'),('单元','genre'),('课题','genre'),('项目','genre'),('报告','genre'),('技术报告','genre'),('开题报告','genre'),('开题','genre'),
  ('白皮书','genre'),('专著','genre'),('书稿','genre'),('基准','genre'),('评测','genre'),('评测集','genre'),('数据集','genre'),('实验','genre'),('工作','genre'),('方向','genre'),('想法','genre'),
  -- 体裁（英文）
  ('review','genre'),('survey','genre'),('paper','genre'),('papers','genre'),('thesis','genre'),('dissertation','genre'),('benchmark','genre'),('dataset','genre'),
  ('report','genre'),('technical report','genre'),('tech report','genre'),('project','genre'),('study','genre'),('research','genre'),('position paper','genre'),
  ('workshop paper','genre'),('short paper','genre'),('long paper','genre'),('journal','genre'),('conference','genre'),('draft','genre'),('manuscript','genre'),
  ('overview','genre'),('tutorial','genre'),('whitepaper','genre'),('white paper','genre'),('proposal','genre'),('idea','genre'),('ideas','genre'),('work','genre'),
  ('unit','genre'),('topic','genre'),('literature review','genre'),('systematic review','genre'),('experiment','genre'),('experiments','genre'),
  ('acl','genre'),('emnlp','genre'),('naacl','genre'),('eacl','genre'),('coling','genre'),('iclr','genre'),('icml','genre'),('neurips','genre'),('nips','genre'),
  ('cvpr','genre'),('iccv','genre'),('eccv','genre'),('aaai','genre'),('ijcai','genre'),('kdd','genre'),('www','genre'),('sigir','genre'),('tacl','genre'),('tpami','genre'),('arxiv','genre'),
  -- 活动（中文）
  ('构建','activity'),('搭建','activity'),('整理','activity'),('收集','activity'),('采集','activity'),('标注','activity'),('清洗','activity'),('调研','activity'),
  ('复现','activity'),('开发','activity'),('梳理','activity'),('汇总','activity'),('准备','activity'),('撰写','activity'),('写作','activity'),('翻译','activity'),
  ('维护','activity'),('部署','activity'),('建设','activity'),
  -- 活动（英文）
  ('construction','activity'),('collection','activity'),('building','activity'),('build','activity'),('cleaning','activity'),('annotation','activity'),('labeling','activity'),
  ('labelling','activity'),('preparation','activity'),('curation','activity'),('development','activity'),('implementation','activity'),('reproduction','activity'),
  ('replication','activity'),('writing','activity'),('maintenance','activity'),('deployment','activity'),('setup','activity'),('organization','activity'),('collecting','activity'),
  -- 虚词
  ('的','filler'),('关于','filler'),('一篇','filler'),('一个','filler'),('我的','filler'),('本人','filler'),('新','filler'),('初稿','filler'),('终稿','filler'),
  ('本科','filler'),('硕士','filler'),('博士','filler'),('第一篇','filler'),('第二篇','filler'),
  ('a','filler'),('an','filler'),('the','filler'),('of','filler'),('on','filler'),('for','filler'),('and','filler'),('in','filler'),('to','filler'),('with','filler'),
  ('via','filler'),('by','filler'),('my','filler'),('our','filler'),('new','filler'),('final','filler'),('first','filler'),('second','filler'),('version','filler'),
  ('phd','filler'),('master','filler'),('masters','filler'),('bachelor','filler'),('undergraduate','filler'),('graduate','filler')
on conflict (word) do update set kind = excluded.kind;
revoke all on unit_name_word from public;

insert into path_param (key, value) values ('unit_name_due', '"2026-12-21"') on conflict (key) do nothing;
insert into rule_param_def (key, grp, label, kind, lo, hi, integer, dflt, note, sort) values
  ('unit_name_due', '起始日期', '研究单元名字改好的截止日', 'date', null, null, false, '"2026-12-21"',
   '名字不合命名规矩的研究单元，研究单元主页提示负责人在这一天以前改名', 60)
on conflict (key) do nothing;

-- ---------- 人名：拼音人名的样子 ----------
-- 一段拼音：首个音节可以没有声母，其后的音节都要有声母（拼音里零声母音节在词中要加隔音符号）。声母韵母不核对能否相拼，是近似判断：Deep、Bench 不算，Tuning、Fine 算
create or replace function unit_name_pinyin(p text) returns boolean language sql immutable as $$
  select p ~* ('^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])?(iang|iong|uang|ang|eng|ing|ong|uai|uan|ian|iao|ai|ei|ao|ou|an|en|er|in|un|ui|ia|ie|iu|ua|uo|ue|ve|a|o|e|i|u|v)'
               || '((zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])(iang|iong|uang|ang|eng|ing|ong|uai|uan|ian|iao|ai|ei|ao|ou|an|en|er|in|un|ui|ia|ie|iu|ua|uo|ue|ve|a|o|e|i|u|v)){0,2}$')
$$;

-- 一段文字是不是人名：两到三段首字母大写的拼音（DaMing、Da Ming），或与人员档案里某人的中文名、英文名相同
create or replace function unit_name_is_person(p_seg text) returns boolean language plpgsql stable security definer set search_path = public as $$
declare x text := btrim(coalesce(p_seg, '')); parts text[]; letters text;
begin
  if x = '' then return false; end if;
  if x ~ '^[A-Z][a-z]+( ?[A-Z][a-z]+){1,2}$' then
    parts := array(select m[1] from regexp_matches(x, '([A-Z][a-z]+)', 'g') m);
    if (select bool_and(unit_name_pinyin(pt)) from unnest(parts) pt) then return true; end if;
  end if;
  letters := lower(regexp_replace(x, '[^A-Za-z]', '', 'g'));
  return exists (select 1 from person pr where btrim(pr.name) = x and x ~ '^[一-鿿·]{2,}$')
      or (x ~ '^[A-Za-z][A-Za-z .-]*$' and length(letters) >= 4
          and exists (select 1 from person pr where pr.name_en is not null and (
                lower(regexp_replace(pr.name_en, '[^A-Za-z]', '', 'g')) = letters
             or lower(regexp_replace(regexp_replace(btrim(pr.name_en), '^(\S+)\s+(\S+)$', '\2\1'), '[^A-Za-z]', '', 'g')) = letters)));
end $$;

-- ---------- 规则 ----------
-- 一行一条：block 为真的不收，为假的只提示
create or replace function unit_name_findings(p_name text, p_thesis boolean default false)
returns table (block boolean, code text, reason text) language plpgsql stable security definer set search_path = public as $$
declare
  s text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  han int; outer_ text; core text; w record; seg text; segs text[]; m text[]; tok text; low text;
  plain text[] := '{}'; bad text[] := '{}'; words int := 0; latin int := 0; person_hit boolean := false; last_word text;
begin
  if s = '' then
    block := true; code := 'empty'; reason := '请填写名称'; return next; return;
  end if;
  han := length(regexp_replace(s, '[^一-鿿]', '', 'g'));
  outer_ := btrim(regexp_replace(s, '[（(\[【〔][^）)\]】〕]*[）)\]】〕]', ' ', 'g'));

  -- 人名
  segs := array(select x[1] from regexp_matches(s, '[（(\[【〔]([^）)\]】〕]*)[）)\]】〕]', 'g') x);
  seg := substring(outer_ from '[-—–_·|/｜]\s*([^-—–_·|/｜]+)$');
  if seg is not null then segs := segs || seg; end if;
  seg := substring(outer_ from '\s(\S+)$');
  if seg is not null then segs := segs || seg; end if;
  foreach seg in array segs loop
    if unit_name_is_person(seg) then person_hit := true; exit; end if;
  end loop;
  if not person_hit then
    person_hit := exists (select 1 from person pr where pr.name ~ '^[一-鿿]{3,}$' and strpos(s, pr.name) > 0);
  end if;
  if person_hit then
    block := true; code := 'person'; reason := '名字里有人名（括号里或末尾的拼音名、成员姓名），研究单元的名字不写人名'; return next;
  end if;

  -- 只有体裁或活动：去掉括号、版本号、词表里的词，看还剩什么
  core := ' ' || lower(outer_) || ' ';
  -- 版本号和编号：前面不是英文字母的数字都去掉（「毕业论文1」里的 1 紧贴汉字，没有词边界）
  core := regexp_replace(core, '(^|[^a-z])v?[0-9]+(\.[0-9]+)*', '\1 ', 'g');
  for w in select word from unit_name_word order by length(word) desc, word loop
    if w.word ~ '^[a-z][a-z ]*$' then core := regexp_replace(core, '\m' || w.word || '\M', ' ', 'g');
    else core := replace(core, w.word, ' '); end if;
  end loop;
  core := regexp_replace(core, '[^a-z0-9一-鿿]', '', 'g');
  if core = '' then
    block := true; code := 'genre'; reason := '只写了体裁或在做的事（如 综述、Review、毕业论文、数据整理），没写研究的问题或贡献'; return next;
  end if;

  -- 以活动词收尾
  core := regexp_replace(lower(outer_), '[^a-z0-9一-鿿]+$', '');
  if han > 0 then
    select word into low from unit_name_word where kind = 'activity' and word !~ '^[a-z]' and core like '%' || word order by length(word) desc limit 1;
  else
    last_word := substring(core from '([a-z]+)$');
    select word into low from unit_name_word where kind = 'activity' and word = last_word;
  end if;
  if low is not null then
    block := true; code := 'activity'; reason := format('名字以「%s」收尾，写的是在做的事；请写要回答的问题或贡献', low); return next;
  end if;

  -- 英文词：术语（缩写、带数字、中间大写、后跟版本号）不算；体裁词、活动词算混写；其余普通词计数
  for m in select x from regexp_matches(s, '([A-Za-z][A-Za-z0-9''’.+-]*)(\s*[vV]?[0-9])?', 'g') x loop
    tok := regexp_replace(m[1], '[''’.+-]+$', '');
    low := lower(tok);
    latin := latin + 1;
    if exists (select 1 from unit_name_word where word = low and kind = 'filler') then continue; end if;
    words := words + 1;
    if tok ~ '[0-9]' or tok ~ '^[A-Z][A-Z-]+$' or tok ~ '^[A-Za-z]+[A-Z]' or m[2] is not null then continue; end if;
    if exists (select 1 from unit_name_word where word = low and kind in ('genre', 'activity')) then bad := bad || tok;
    else plain := plain || tok; end if;
  end loop;
  if han > 0 then
    if cardinality(bad) > 0 then
      block := true; code := 'mixed'; reason := format('中文名字里夹了英文词「%s」，请统一成中文，或整句写成英文', array_to_string(bad, '、')); return next;
    elsif cardinality(plain) >= 3 then
      block := true; code := 'mixed'; reason := format('中文和英文混写（%s），请统一成一种语言', array_to_string(plain, '、')); return next;
    elsif cardinality(plain) > 0 then
      block := false; code := 'mixed_word'; reason := format('中文名字里有英文词「%s」，能用中文就用中文（缩写和专名不在此列）', array_to_string(plain, '、')); return next;
    end if;
    if han + latin < 4 then
      block := true; code := 'short'; reason := '名字太短（不到 4 个字），看不出研究的问题'; return next;
    end if;
  elsif words - cardinality(bad) < 2 then
    -- 英文名字：体裁词、活动词不算数（「Trans survey」去掉 survey 只剩一个词）
    block := true; code := 'short'; reason := '除去体裁词只剩一个词，看不出研究的问题；代号后面用冒号接一句说明'; return next;
  end if;

  -- 毕业论文研究单元
  if coalesce(p_thesis, false) and s ~* '(毕业论文|学位论文|硕士论文|博士论文|毕设|毕业设计|thesis|dissertation)' then
    block := true; code := 'thesis'; reason := '毕业论文研究单元用论文题目命名，名字里不写「毕业论文」这类字样'; return next;
  end if;
end $$;
revoke all on function unit_name_pinyin(text), unit_name_is_person(text), unit_name_findings(text, boolean) from public;

-- 不收的理由（空数组即合规）
create or replace function unit_name_problems(p_name text, p_thesis boolean default false) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(reason order by code), '{}') from unit_name_findings(p_name, p_thesis) where block
$$;
create or replace function unit_name_warnings(p_name text) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(reason order by code), '{}') from unit_name_findings(p_name, false) where not block
$$;
revoke all on function unit_name_problems(text, boolean), unit_name_warnings(text) from public;
-- 接口视图里调用，查询者须能执行（只读；理由里不带人名）
grant execute on function unit_name_problems(text, boolean), unit_name_warnings(text) to app_api;

-- 办事函数里用：不合规即报错
create or replace function unit_name_assert(p_name text, p_thesis boolean default false) returns void
language plpgsql stable security definer set search_path = public as $$
declare pr text[] := unit_name_problems(p_name, p_thesis);
begin
  if cardinality(pr) > 0 then raise exception '研究单元名称不符合命名规矩：%', array_to_string(pr, '；'); end if;
end $$;
revoke all on function unit_name_assert(text, boolean) from public;

-- 页面在提交前调：{problems: [...], warnings: [...]}。只读，登录即可
create or replace function unit_name_check(p_name text, p_thesis boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  return jsonb_build_object('problems', to_jsonb(unit_name_problems(p_name, p_thesis)), 'warnings', to_jsonb(unit_name_warnings(p_name)));
end $$;
select expose('unit_name_check(text, boolean)');

-- ---------- 申请：0645 的 propose_unit，提交前查名字（其余不变）----------
create or replace function public.propose_unit(p_id uuid, p_parent uuid, p_name text, p_meeting_on date, p_minutes_on date, p_note text, p_members text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n text := btrim(coalesce(p_name, '')); r text := nullif(btrim(coalesce(p_note, '')), ''); par project; old project; c text; i int; uid uuid; ids uuid[] := '{}';
begin
  if app_role() is distinct from 'director' and exists (select 1 from person where user_id = app_uid() and status in ('active','offroll')) then
    if p_id is null and not user_rank_at_least(app_uid(), coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')) then raise exception '研究单元由 % 及以上身份提出和负责', initcap(coalesce(c_param('unit_apply_min_rank', '"assistant"') #>> '{}', 'assistant')); end if;
    if p_id is null and user_rank(app_uid()) in ('intern', 'assistant') and (select count(*) from project where owner_id = app_uid() and layer = 'paper' and active) >= 2 then raise exception '% 同时负责的研究单元不超过两个', rank_label(user_rank(app_uid())); end if;
  end if;
  if app_role() is null then raise exception '请先登录' using errcode = '42501'; end if;
  if n = '' then raise exception '请填写研究单元名称'; end if;
  if length(n) > 60 then raise exception '研究单元名称不得超过 60 个字'; end if;
  if r is null then raise exception '请填写说明：研究内容，以及拟使用的经费和资源'; end if;
  if length(r) > 1000 then raise exception '说明不得超过 1000 个字'; end if;
  if (p_meeting_on is null) <> (p_minutes_on is null) then raise exception '联席会议通过的日期和纪要发出的日期须一起填写；都不填的，提交后由正则列入联席会议议程'; end if;

  if p_minutes_on < p_meeting_on then raise exception '纪要发出日期不得早于会议日期'; end if;
  select * into par from project where id = p_parent;
  if not found or par.layer <> 'big' then raise exception '所挂课题不存在'; end if;
  if par.kind = 'public' then raise exception '中心公共开支之下不设研究单元'; end if;
  if not par.active or par.proposed then raise exception '所挂课题尚未立项或已停用，研究单元须挂在已立项的课题之下'; end if;
  if nullif(btrim(coalesce(p_members, '')), '') is not null then
    begin
      ids := string_to_array(replace(p_members, ' ', ''), ',')::uuid[];
    exception when others then raise exception '成员名单格式有误';
    end;
  end if;
  if exists (select 1 from unnest(ids) x where not exists (select 1 from app_user u where u.id = x and u.active)) then raise exception '拟加入的成员中有人不存在或已停用'; end if;
  if exists (select 1 from project where parent_id = p_parent and name = n and active and id is distinct from p_id) then raise exception '该课题下已有同名研究单元「%」', n; end if;
  if p_meeting_on is not null and not council_held_on(p_meeting_on)
     and not (p_meeting_on < council_live_from() and exists (select 1 from project x where x.id = p_id and x.created_at < council_live_from() and x.meeting_on = p_meeting_on)) then
    raise exception '% 没有在正则开过联席会议。已在会上表决通过的，填那次会议的日期；还没上会的，会议和纪要日期都不填，提交后由正则列入联席会议议程', p_meeting_on;
  end if;
  if p_id is null then
    perform unit_name_assert(n, false);   -- 命名规矩（0654）
    perform pg_advisory_xact_lock(hashtext('project_code:' || par.code));
    select coalesce(max(substring(code from '-(\d+)$')::int), 0) + 1 into i from project where parent_id = p_parent and code ~ ('^' || regexp_replace(par.code, '([^A-Za-z0-9])', '\\\1', 'g') || '-\d+$');
    loop
      c := par.code || '-' || lpad(i::text, 2, '0');
      exit when not exists (select 1 from project where code = c);
      i := i + 1;
    end loop;
    insert into project (code, name, kind, owner_id, active, layer, parent_id, proposed, apply_note, meeting_on, minutes_on, applied_at)
    values (c, n, par.kind, app_uid(), true, 'paper', p_parent, true, r, p_meeting_on, p_minutes_on, now()) returning id into uid;
  else
    select * into old from project where id = p_id for update;
    if not found or old.layer <> 'paper' or not old.proposed or old.applied_at is null then raise exception '该研究单元不是待核对的申请'; end if;
    if old.owner_id is distinct from app_uid() then raise exception '仅申请人可修改申请' using errcode = '42501'; end if;
    if old.parent_id <> p_parent then raise exception '所挂课题不得修改，请撤回后重新申请'; end if;
    perform unit_name_assert(n, old.thesis);   -- 命名规矩（0654）：按该申请是否已标记毕业论文研究单元来查
    update project set name = n, apply_note = r, meeting_on = p_meeting_on, minutes_on = p_minutes_on, applied_at = now(), return_note = null, checked_by = null, checked_at = null, parent_ok_by = null, parent_ok_at = null where id = p_id;
    delete from project_member where project_id = p_id;
    uid := p_id;
  end if;
  insert into project_member (project_id, user_id, joined_on, added_by)
  select uid, s.x, app_today(), app_uid() from (select distinct x from unnest(ids) x) s where s.x <> app_uid();
  if has_perm('budget.project', p_parent) then
    update project set parent_ok_by = app_uid(), parent_ok_at = now() where id = uid;
    perform notify_user(u.id, format('研究单元申请待核对：%s 申请成立「%s」，挂在课题「%s」之下，联席会议 %s 通过', (select name from app_user where id = app_uid()), n, par.name, case when p_meeting_on is null then '待联席会议表决' else '联席会议 ' || p_meeting_on || ' 通过' end))
  from app_user u where u.active and u.id <> app_uid() and user_perm(u.id, 'budget.evaluate');
  else
    perform notify_user_act(jsonb_build_object('kind', 'unit_consent', 'unit', uid), par.owner_id, format('研究单元申请待同意：%s 申请在课题「%s」之下成立「%s」，使用该课题的预算。请在研究目录「研究单元申请」一栏同意或退回', (select name from app_user where id = app_uid()), par.name, n));
  end if;
  perform emit_event('unit', uid, case when p_id is null then 'applied' else 'reapplied' end, null, 'applying', jsonb_build_object('topic', p_parent));
  perform unit_motion_sync(uid);
  return uid;
end $function$
;

-- ---------- 改名：0086 的 rename_project ----------
-- 研究单元：负责人、所挂课题的负责人、中心负责人都能改，新名字要合命名规矩；课题照旧由负责人改。
-- 研究单元改名记入动态（renamed，旧名 → 新名）；通知：负责人改的通知课题负责人（原样），课题负责人或中心负责人改的通知研究单元负责人（和课题负责人）
create or replace function rename_project(p_id uuid, p_name text) returns void language plpgsql security definer set search_path = public as $$
declare r project; n text := btrim(coalesce(p_name, '')); par project; who text; d record; me uuid := app_uid();
begin
  if me is null then raise exception '当前角色不能执行此操作' using errcode = '42501'; end if;
  select * into r from project where id = p_id for update;
  if not found then raise exception '课题或研究单元不存在'; end if;
  if r.layer = 'paper' then select * into par from project where id = r.parent_id; end if;
  if r.owner_id is distinct from me
     and not (r.layer = 'paper' and (par.owner_id = me or app_role() = 'director')) then
    raise exception '名称由负责人修改（研究单元也可由所挂课题的负责人、中心负责人修改）' using errcode = '42501';
  end if;
  if r.kind = 'public' then raise exception '中心公共开支的名称不在此修改'; end if;
  if r.proposed then raise exception '尚未成立，请在申请上修改名称'; end if;
  if not r.active then raise exception '已停用，不能改名'; end if;
  if n = '' then raise exception '请填写名称'; end if;
  if length(n) > 60 then raise exception '名称不得超过 60 个字'; end if;
  if n = r.name then return; end if;
  if r.layer = 'paper' then perform unit_name_assert(n, r.thesis); end if;
  update project set name = n where id = p_id;
  who := (select name from app_user where id = me);
  if r.layer = 'paper' then
    perform emit_event('unit', r.id, 'renamed', r.name, n, jsonb_build_object('by', case when r.owner_id = me then 'owner' when par.owner_id = me then 'topic_owner' else 'director' end));
    if par.owner_id is distinct from me then
      perform notify_user(par.owner_id, format('研究单元改名：%s 把课题「%s」之下的研究单元 %s 由「%s」改为「%s」', who, par.name, r.code, r.name, n));
    end if;
    if r.owner_id is distinct from me then
      perform notify_user(r.owner_id, format('研究单元改名：%s 把你负责的研究单元 %s 由「%s」改为「%s」', who, r.code, r.name, n));
    end if;
  else
    for d in select id from app_user where role = 'director' and active loop
      perform notify_user(d.id, format('课题改名：%s 把课题 %s 由「%s」改为「%s」', who, r.code, r.name, n));
    end loop;
  end if;
end $$;
select expose('rename_project(uuid, text)');

-- ---------- 标记毕业论文研究单元：0614 的 set_unit_thesis，名字里有「毕业论文」这类字样的先改名（其余不变）----------
create or replace function set_unit_thesis(p_unit uuid, p_on boolean) returns text language plpgsql security definer set search_path = public as $$
declare p project; other project; added text; msg text := '';
begin
  if app_uid() is null then raise exception '请先登录' using errcode = '42501'; end if;
  select * into p from project where id = p_unit for update;
  if not found or p.layer <> 'paper' or p.parent_id is null then raise exception '研究单元不存在'; end if;
  if p.owner_id is distinct from app_uid() then raise exception '毕业论文研究单元由负责人本人标记' using errcode = '42501'; end if;
  if coalesce(p_on, true) then
    if not p.active then raise exception '研究单元已结束，不能标记为毕业论文研究单元'; end if;
    if not p.thesis then
      if exists (select 1 from unit_name_findings(p.name, true) f where f.code = 'thesis') then
        raise exception '毕业论文研究单元用论文题目命名：请先把「%」改成论文题目，再标记', p.name;
      end if;
      select * into other from project where owner_id = app_uid() and thesis and active and layer = 'paper' and id <> p.id;
      if found then raise exception '本人已将「%」标记为毕业论文研究单元，每人只标记一个；请先取消那一个的标记', other.name; end if;
      update project set thesis = true, thesis_at = app_now() where id = p.id;
    end if;
    added := thesis_add_senior(p.id);
    if added is not null then msg := format('已将所挂课题的负责人%s加入名单，作为默认合作者。', added); end if;
    if thesis_need_senior(p.id) then
      msg := msg || '按章程第二十九条，硕士研究生负责的研究单元，名单中须有一位博士研究生或博士后，请在「名单与招募」中加入。';
    end if;
    return coalesce(nullif(msg, ''), '已标记为本人的毕业论文研究单元。');
  end if;
  update project set thesis = false, thesis_at = null where id = p.id;
  return '已取消毕业论文研究单元的标记。';
end $$;
select expose('set_unit_thesis(uuid, boolean)');

-- ---------- 名字不合规的研究单元（申请中、进行中）----------
-- 线上直接查：select code, name, problems from unit_name_check order by code;
create or replace view unit_name_check as
  select x.id as unit_id, x.code, x.name, x.unit_status, x.thesis, x.owner_id, o.name as owner_name, x.parent_id as topic_id, t.name as topic_name,
         x.problems, unit_name_warnings(x.name) as warnings,
         (c_param('unit_name_due', '"2026-12-21"') #>> '{}')::date as due,
         (select max(e.at) from object_event e where e.obj_kind = 'unit' and e.obj_id = x.id and e.event = 'renamed') as renamed_at
  from (select p.*, unit_name_problems(p.name, p.thesis) as problems from project p
        where p.layer = 'paper' and p.active and p.kind <> 'public') x
  left join app_user o on o.id = x.owner_id
  left join project t on t.id = x.parent_id
  where cardinality(x.problems) > 0;
revoke all on unit_name_check from public;

create or replace view api.unit_name_check as
  select c.* from public.unit_name_check c
  where app_uid() is not null and (app_role() = 'director' or c.owner_id = app_uid());
grant select on api.unit_name_check to app_api;
