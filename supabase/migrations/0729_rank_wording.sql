-- 0729 用词：Intern 到 Director 一律叫「级别」，老师、博士、硕士等叫「学校身份」（2026-12-23 中心负责人定）
--   只改提示、报错、通知和参数说明里的字，不改判断、表名、字段名、函数名；已发的通知、记录和章程原文不动。能重跑。
-- 指南：已同步（全部章节）

do $$ declare f record; d text; x text; begin
  -- 这些函数里单写的「身份」都指六级
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('c_unit_ended','coin_salary_tick','dtask_late_take','finmeet_auto_more','finmeet_hr_more','person_card','promote','propose_project','propose_unit',
      's_council_on_rank','assist_github_tick','set_rank','set_token_param','set_unit_thesis','site_change_todo','undo_path_task') loop
    d := pg_get_functiondef(f.oid); x := regexp_replace(d, '(?<!学校)身份', '级别', 'g');
    x := replace(x, '级别不在六种之内', '级别不在六级之内'); x := replace(x, '交接没办完', '还没办结'); x := replace(x, '及以上级别申请', '及以上申请'); x := replace(x, '及以上级别提出和负责', '及以上提出和负责'); x := replace(x, '及以上级别负责', '及以上负责');
    if x <> d then execute x; end if;
  end loop;
  -- 这些函数里的「类别」「身份」指老师、博士、硕士等
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('hr_roster_preview','person_validate','save_person_record','set_user_kind') loop
    d := pg_get_functiondef(f.oid);
    x := replace(replace(replace(replace(d, '姓名、类别或状态无效', '姓名、学校身份或状态无效'), '''类别仅限', '''学校身份仅限'), '''身份仅限', '''学校身份仅限'), '再改类别', '再改学校身份');
    if x <> d then execute x; end if;
  end loop;
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'people_actions' loop
    d := pg_get_functiondef(f.oid); x := replace(d, '''类别：teacher、postdoc、phd、master、ra、ri、visitor、external''', '''学校身份：teacher、postdoc、phd、master；其余不填，确认后再登记''');
    x := replace(x, '加入类别：phd', '申请岗位：phd');
    -- 录用前填来了以后怎么参加（0728 的 candidate_fill），也列给智能体
    if position('candidate_fill' in x) = 0 then
      x := replace(x, $x$      || people_act('hr_open_candidate_intake', '开始筛选'$x$, $x$      || people_act('candidate_fill', '填来了以后怎么参加', rm or dr, '需要招聘的权限（recruit.manage）', st in ('new','interview','deciding'), lb, jsonb_build_array(idp, people_arg('p_fields', 'jsonb', true, '只传要填的：city 现在所在的城市；join_mode offline 线下、online 线上、both 两样都有；join_city 来了以后常驻的城市；join_load full 全职、part 兼职；join_roster on 编内、off 非编和 join_visiting true、false 只有中心负责人能填')))
      || people_act('hr_open_candidate_intake', '开始筛选'$x$);
      if position('candidate_fill' in x) = 0 then raise exception '0729：people_actions 里找不到开始筛选'; end if;
    end if;
    if x <> d then execute x; end if;
  end loop;
  for f in select c.oid, n.nspname, c.relname, c.reloptions from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'v' and c.relname in ('v_owned_by','hr_summary') loop
    d := pg_get_viewdef(f.oid); x := replace(replace(d, '身份考核', '级别考核'), '''身份变化 · ', '''级别变化 · ');
    if x <> d then execute format('create or replace view %I.%I %s as %s', f.nspname, f.relname, case when f.reloptions is not null then 'with (' || array_to_string(f.reloptions, ', ') || ')' else '' end, x); end if;
  end loop;
end $$;
update rbac_perm set name = '维护人员、学校身份、劳务安排和发放类型' where code = 'people.manage' and name = '维护人员、身份、劳务安排和发放类型';
update rule_param_def set note = replace(replace(replace(replace(note, '第二次身份下调', '第二次级别下调'), '不改身份', '不改级别'), '不下调身份', '不下调级别'), '人员档案类别（', '学校身份（') where note ~ '第二次身份下调|不改身份|不下调身份|人员档案类别（';
