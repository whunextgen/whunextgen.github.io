---
title: 喜报｜CLAIN 参与的三篇论文获 ICLR 2027 录用
date: '2026-12-17'
category: News
author: CLAIN
isPinned: false
isPublished: true
order: 0
summary: 武汉大学认知语言与信息实验室参与的三篇合作论文获 ICLR 2027 录用，研究方向涵盖测试时学习、临床技能评估和三维空间推理。
---

武汉大学认知语言与信息实验室（CLAIN）参与的**三篇合作论文**获第十五届国际学习表征会议（International Conference on Learning Representations，ICLR 2027）录用。三项工作分别研究测试时学习中的并行与顺序更新、临床技能视频的步骤级评估，以及三维视觉语言模型的自我中心空间推理。

## Fast Weights in Fast Weights: Towards Bridging Parallel and Sequential Test-Time Learning

**作者（按论文署名顺序）**

Peng Lu、Sicheng Lyu、Jerry Huang、Qianqian Xie、Yufei Cui

测试时学习允许模型在读取序列时更新快速权重，以利用刚读到的上下文。逐词元更新能够保留前后更新的依赖关系，分块并行则更适合硬件执行。常见的分块近似使用同一组块起始权重计算块内梯度，因而会漏掉较早更新对后续梯度的影响。

论文分析了这两种更新方式之间的差异，并提出 **FF-TTT**。该方法将第一层的按块更新与输出层的词元级记忆结合，通过特征传输补偿块内较早更新带来的部分影响。论文在不同规模的语言模型上比较了这一方法与分块并行基线，并考察了长上下文任务中的表现。

[OpenReview 论文页](https://openreview.net/forum?id=bZXUddyKmp)

## Learning Bidirectional Normative Latent Dynamics with Discrepancy Reasoning for Clinical Skill Assessment

**作者（按论文署名顺序）**

Xiyang Huang、Yuanzhe Li、Yankai Chen、Jiaxin Huang、Renxiong Wei、Cheng zeng、Jiawei Lin、Keying Wu、Yihuai Xu、Jie Gong、Mengxi Xiao、Min Peng、Qianqian Xie、Sophia Ananiadou

临床技能评估需要判断操作过程是否符合评分标准。即使模型识别出了视频中的动作，仍需进一步判断该动作对器械和操作对象的状态产生了怎样的影响。

论文提出 **ATV（Anticipate-Then-Verify）** 框架，从规范操作中学习双向潜在状态动态。正向预测估计操作后应出现的状态，反向推断检查结果与此前应具备的状态是否相符。评估时，框架将步骤内观察到的状态变化与规范参考之间的偏差转化为评分依据。研究还构建了 **ClinSkill-V** 数据集，包含 **15,775 段**与评分步骤对齐的临床技能视频片段，并提供专家依据评分标准给出的等级标注。

[OpenReview 论文页](https://openreview.net/forum?id=Qd5CJggfJb)

## EgoAudit: Auditing Egocentric Spatial Reasoning in 3D Vision-Language Models

**作者（按论文署名顺序）**

Jiaxin Huang、Chengcheng Lin、Xiyang Huang、Yankai Chen、Min Peng、Qianqian Xie

在三维场景中，“我左边的灯”取决于说话者的位置和朝向。模型既需要判断观察者站在哪里、面向哪里，也需要据此理解物体之间的空间关系。如果评测直接提供标注视角，模型的得分就可能更多反映它使用已知视角的能力。

论文提出 **EgoAudit**，在控制场景、问题等条件的情况下，比较移除、扰动或替换视角信息对模型表现的影响。实验显示，被审计模型能较好地利用给定视角，但移除标注视角，或以模型估计的视角替代时，部分性能优势随之减弱。研究为三维视觉语言模型的空间推理评估提供了更细致的分析方法。

[OpenReview 论文页](https://openreview.net/forum?id=WLLbuBYYvW)

祝贺三篇论文的全体作者，感谢参与研究的团队成员及合作伙伴。
