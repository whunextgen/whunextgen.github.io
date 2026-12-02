-- 反馈回复私信：摘要去掉 Markdown 记号（**、`、行首 #、- 等），卡片里不再原样显示星号
create or replace function feedback_answer_text(p_seq int, p_body text, p_reply text, p_reason text) returns text language sql immutable as $$
  select format('你提的反馈 #%s（%s）', p_seq,
           case when length(t) > 30 then left(t, 30) || '…' else t end)
      || case when p_reason is not null and p_reply is not null then case when p_reason = 'not_planned' then '不予处理' else '已处理' end || '，回复：' || r
              when p_reply is not null then '有新回复：' || r
              else case when p_reason = 'not_planned' then '不予处理' else '已处理' end end
  from (select btrim(split_part(btrim(replace(coalesce(p_body, ''), E'\r', '')), E'\n', 1)) t,
               case when length(x) > 120 then left(x, 120) || '……' else x end r
        from (select btrim(regexp_replace(
                       regexp_replace(
                         regexp_replace(coalesce(p_reply, ''), '(\*\*|__|`)', '', 'g'),
                         '(^|\n)\s*(#{1,6}|[-*>])\s+', '\1', 'g'),
                       '\s+', ' ', 'g')) x) y) z
$$;
