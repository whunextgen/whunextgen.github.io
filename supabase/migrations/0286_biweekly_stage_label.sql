-- 双周表写作进度的最后一档原称「投稿稿」，读来像笔误（反馈 #61），改称「投稿版」，指准备投出的那一版稿件。
--   存储值仍为 submitted，已有登记不动；只改登记时的报错文字，其余判断不动。
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.save_biweekly_report(uuid, date, text, text, text, text, text, text, text)'::regprocedure);
  n := replace(d, '写作进度仅限想法、摘要、首图、核心结果表、完整初稿、投稿稿', '写作进度仅限想法、摘要、首图、核心结果表、完整初稿、投稿版');
  if n = d then raise exception 'save_biweekly_report：没有找到写作进度的报错文字'; end if;
  execute n;
end $$;
