-- Reusable interview templates based on WorkBuddy's November 12 versions.
insert into hr_template(name,kind,body)
select v.name,v.kind,v.body from (values
 ('博士 / 直博 · 论文研读 · 30 分钟 · 中文','phd',$mail${{姓名}}同学，您好：

感谢您对我们课题组的关注，现诚挚邀请您参加博士面试。

面试总时长约 30 分钟，分为两个环节：
1. 研读汇报（15 分钟）：讲解您对论文的理解、改进意见与最小实验设计；
2. 提问与讨论（15 分钟）：针对汇报内容进行提问和交流。

面试前，请您从下列四篇论文中选择一篇感兴趣的深入研读，并完成以下准备：
1. 精读所选论文；
2. 借助 AI Agent 完成自主调研，识别该工作的不足，提出您认为值得改进的方向，并说明判断依据；
3. 针对其中一条改进意见，设计一个最小实验，验证您的想法。

四篇论文（任选一篇）：
1. 认知与心理健康：Mindora（MentraSuite: Post-Training Large Language Models for Mental Health Reasoning and Assessment）
   https://arxiv.org/abs/2512.09636
2. 医疗与临床技能：SiMing-Bench（Evaluating Procedural Correctness from Continuous Interactions in Clinical Skill Videos）
   https://arxiv.org/abs/2604.09037
3. 人文与文学翻译：DITING（Evaluating Sentence-Level Cultural Meaning in Web Novel Translation）
   https://arxiv.org/abs/2510.09116
4. 金融：PIXIU（A Comprehensive Benchmark, Instruction Dataset and Large Language Model for Finance）
   https://arxiv.org/abs/2306.05443

请使用下方链接填写未来十天的可用时段。请同时回复告知您选择的论文题目。
{{时间收集链接}}

期待您的回复。

祝好！
CLAIN 实验室招聘组$mail$),
 ('博士 / 直博 · 论文研读 · 30 分钟 · EN','phd',$mail$Dear {{姓名}},

Thank you for your interest in our research group. We are pleased to invite you to a PhD interview.

The interview will last about 30 minutes and consists of two parts:
1. Paper study report (15 minutes): present your understanding of the paper, your improvement proposals, and the minimal experiment design;
2. Q&A and discussion (15 minutes): questions and exchange focused on your report.

Before the interview, please choose one of the four papers listed below and complete the following preparation:
1. Read the chosen paper closely;
2. Use AI Agents to survey the related work, identify the limitations of this work, and propose directions you believe are worth improving, with clear justification;
3. For one of your proposals, design a minimal experiment to validate your idea.

Four papers (choose one):
1. Cognition and mental health: Mindora (MentraSuite: Post-Training Large Language Models for Mental Health Reasoning and Assessment)
   https://arxiv.org/abs/2512.09636
2. Healthcare and clinical skills: SiMing-Bench (Evaluating Procedural Correctness from Continuous Interactions in Clinical Skill Videos)
   https://arxiv.org/abs/2604.09037
3. Humanities and literary translation: DITING (Evaluating Sentence-Level Cultural Meaning in Web Novel Translation)
   https://arxiv.org/abs/2510.09116
4. Finance: PIXIU (A Comprehensive Benchmark, Instruction Dataset and Large Language Model for Finance)
   https://arxiv.org/abs/2306.05443

Please confirm your availability using the link below. Please also reply with the title of the paper you chose.
{{时间收集链接}}

Looking forward to your reply.

Best regards,
CLAIN Recruitment$mail$),
 ('RA · 自主研究 · 30 分钟 · 中文','ra',$mail${{姓名}}同学，您好：

感谢您对我们课题组的关注，现诚挚邀请您参加面试。

面试前，请您用 5 天时间完成一次自主研究准备。请您基于我们实验室现有的研究工作，选择一个您感兴趣的方向，自主拟定一个研究 idea，并在此基础上完成实验与一篇短论文的撰写。整个过程请全程使用 AI Agent 完成，不要求您手动编写代码。

面试总时长约 30 分钟，分为两个环节：
1. 自我介绍与工作汇报（15 分钟）：介绍您自己，并汇报这 5 天完成的工作；
2. 提问与讨论（15 分钟）：针对您的汇报进行提问和交流。

请使用下方链接填写未来十天的可用时段。
{{时间收集链接}}

期待您的回复。

祝好！
CLAIN 实验室招聘组$mail$),
 ('RA · 自主研究 · 30 分钟 · EN','ra',$mail$Dear {{姓名}},

Thank you for your interest in our research group. We are pleased to invite you to an interview.

Before the interview, please spend about five days on a self-directed research preparation. Based on the work of our lab, choose a direction that interests you, formulate your own research idea, and then carry out the experiments and write a short paper around it. You are expected to complete this entire process using AI Agents; you are not required to hand-write code.

The interview will last about 30 minutes and consists of two parts:
1. Self-introduction and work report (15 minutes): introduce yourself and present the work completed over the five days;
2. Q&A and discussion (15 minutes): questions and exchange focused on your report.

Please confirm your availability using the link below.
{{时间收集链接}}

Looking forward to your reply.

Best regards,
CLAIN Recruitment$mail$),
 ('专硕 · 简版 · 20 分钟 · 中文','master',$mail${{姓名}}同学，您好：

感谢您对我们课题组的关注，现诚挚邀请您参加面试。

面试总时长约 20 分钟，分为两个环节：
1. 自我介绍（10 分钟）：介绍您的基本情况、研究兴趣与未来规划；
2. 提问与交流（10 分钟）：针对您的介绍进行提问和交流。

请使用下方链接填写未来十天的可用时段。
{{时间收集链接}}

期待您的回复。

祝好！
CLAIN 实验室招聘组$mail$),
 ('专硕 · 简版 · 20 分钟 · EN','master',$mail$Dear {{姓名}},

Thank you for your interest in our research group. We are pleased to invite you to an interview.

The interview will last about 20 minutes and consists of two parts:
1. Self-introduction (10 minutes): introduce yourself, your research interests, and your future plans;
2. Q&A and discussion (10 minutes): questions and exchange focused on your introduction.

Please confirm your availability using the link below.
{{时间收集链接}}

Looking forward to your reply.

Best regards,
CLAIN Recruitment$mail$),
 ('RI · 简版 · 20 分钟 · 中文','ri',$mail${{姓名}}同学，您好：

感谢您对我们课题组的关注，现诚挚邀请您参加面试。

面试总时长约 20 分钟，分为两个环节：
1. 自我介绍（10 分钟）：介绍您的基本情况、研究兴趣与未来规划；
2. 提问与交流（10 分钟）：针对您的介绍进行提问和交流。

请使用下方链接填写未来十天的可用时段。
{{时间收集链接}}

期待您的回复。

祝好！
CLAIN 实验室招聘组$mail$),
 ('RI · 简版 · 20 分钟 · EN','ri',$mail$Dear {{姓名}},

Thank you for your interest in our research group. We are pleased to invite you to an interview.

The interview will last about 20 minutes and consists of two parts:
1. Self-introduction (10 minutes): introduce yourself, your research interests, and your future plans;
2. Q&A and discussion (10 minutes): questions and exchange focused on your introduction.

Please confirm your availability using the link below.
{{时间收集链接}}

Looking forward to your reply.

Best regards,
CLAIN Recruitment$mail$),
 ('本科科研实习 · 简版 · 20 分钟 · 中文','intern',$mail${{姓名}}同学，您好：

感谢您对我们课题组的关注，现诚挚邀请您参加面试。

面试总时长约 20 分钟，分为两个环节：
1. 自我介绍（10 分钟）：介绍您的基本情况、研究兴趣与未来规划；
2. 提问与交流（10 分钟）：针对您的介绍进行提问和交流。

请使用下方链接填写未来十天的可用时段。
{{时间收集链接}}

期待您的回复。

祝好！
CLAIN 实验室招聘组$mail$),
 ('本科科研实习 · 简版 · 20 分钟 · EN','intern',$mail$Dear {{姓名}},

Thank you for your interest in our research group. We are pleased to invite you to an interview.

The interview will last about 20 minutes and consists of two parts:
1. Self-introduction (10 minutes): introduce yourself, your research interests, and your future plans;
2. Q&A and discussion (10 minutes): questions and exchange focused on your introduction.

Please confirm your availability using the link below.
{{时间收集链接}}

Looking forward to your reply.

Best regards,
CLAIN Recruitment$mail$)
) as v(name,kind,body)
where not exists(select 1 from hr_template t where t.name=v.name and t.kind=v.kind);

-- Apply role duration at the point a new talent-linked interview is created.
create function hr_apply_talent_interview_duration() returns trigger language plpgsql set search_path=public as $$
begin
 if old.talent_id is null and new.talent_id is not null then
  new.duration:=case when new.kind in ('ri','intern','master') then 20 else 30 end;
 end if;
 return new;
end $$;
create trigger hr_apply_talent_interview_duration before update of talent_id on hr_application
for each row execute function hr_apply_talent_interview_duration();
