---
title: Three Papers Co-authored by CLAIN Members Accepted at ICLR 2027
date: '2026-12-17'
category: News
author: CLAIN
isPinned: false
isPublished: true
order: 0
summary: Three papers co-authored by members of CLAIN at Wuhan University have been accepted at ICLR 2027, covering test-time learning, clinical skill assessment, and 3D spatial reasoning.
---

**Three papers** co-authored by members of the Cognitive Language and Information Lab (CLAIN) at Wuhan University have been accepted at the 15th International Conference on Learning Representations (ICLR 2027). They study parallel and sequential updates in test-time learning, step-level assessment of clinical skills from video, and egocentric spatial reasoning in 3D vision-language models.

## Fast Weights in Fast Weights: Towards Bridging Parallel and Sequential Test-Time Learning

**Authors (in paper order)**

Peng Lu, Sicheng Lyu, Jerry Huang, Qianqian Xie, Yufei Cui

Test-time learning lets models update fast weights as they read a sequence, using the context they have just processed. Token-by-token updates preserve dependencies between earlier and later updates, while chunked parallel computation makes better use of hardware. Common chunked approximations evaluate gradients using the weights at the start of each chunk, which omits the effects of earlier updates within that chunk.

The paper analyzes this difference and introduces **FF-TTT**. It combines chunk-level updates in the first layer with token-level memory in the output layer, using feature transport to recover some of the effects of earlier updates. The study compares FF-TTT with a chunk-parallel baseline across language model scales and examines performance on long-context tasks.

[OpenReview paper page](https://openreview.net/forum?id=bZXUddyKmp)

## Learning Bidirectional Normative Latent Dynamics with Discrepancy Reasoning for Clinical Skill Assessment

**Authors (in paper order)**

Xiyang Huang, Yuanzhe Li, Yankai Chen, Jiaxin Huang, Renxiong Wei, Cheng zeng, Jiawei Lin, Keying Wu, Yihuai Xu, Jie Gong, Mengxi Xiao, Min Peng, Qianqian Xie, Sophia Ananiadou

Clinical skill assessment requires judging whether an observed procedure meets a scoring rubric. An assessor must recognize the actions in the video and determine how they change the states of the instruments and other objects involved.

The paper introduces **ATV (Anticipate-Then-Verify)**, a framework that learns bidirectional latent dynamics from correctly performed procedures. Forward prediction estimates the expected resulting state, and reverse reasoning checks whether that state is consistent with the preceding conditions. During assessment, differences between the observed and expected state changes within each step provide evidence for scoring. The study also introduces **ClinSkill-V**, a dataset of **15,775** video clips aligned to individual clinical skill assessment steps and annotated by experts using scoring rubrics.

[OpenReview paper page](https://openreview.net/forum?id=Qd5CJggfJb)

## EgoAudit: Auditing Egocentric Spatial Reasoning in 3D Vision-Language Models

**Authors (in paper order)**

Jiaxin Huang, Chengcheng Lin, Xiyang Huang, Yankai Chen, Min Peng, Qianqian Xie

In a 3D scene, a reference to a lamp on the speaker's left depends on where the speaker is standing and which direction they face. Answering such a question requires locating the observer and then reasoning about objects from that perspective. When an evaluation supplies an annotated viewpoint, the score may primarily reflect the model's ability to use that information.

**EgoAudit** examines the effects of removing, perturbing, or replacing viewpoint information while controlling other factors such as the scene and question. In the experiments, the audited model made good use of supplied viewpoints, but some of its performance advantage fell away when annotated viewpoints were withheld or replaced with estimates. The work offers a way to assess how much 3D spatial reasoning results depend on access to viewpoint annotations.

[OpenReview paper page](https://openreview.net/forum?id=WLLbuBYYvW)

Congratulations to all authors, and thank you to the lab members and collaborators who contributed to these projects.
