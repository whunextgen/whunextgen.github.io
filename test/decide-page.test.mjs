// 决定页的两件事：日期按北京时间；材料里不带「同意即……」一类说明，提交人写的一字不动。内容均为虚构
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bjDate } from '../web/src/bjdate.ts';
import { materialOf } from '../web/src/native/decide/material.ts';
let n = 0; const eq = (a, b, m) => { assert.equal(a, b, m); n++; };

// ---------- 一、北京时间 ----------
eq(bjDate('2026-12-23T22:49:00.000Z'), '2026-12-24', '北京早上 6 点 49 分，不差一天');
eq(bjDate('2026-12-23T15:59:59Z'), '2026-12-23'); eq(bjDate('2026-12-23T16:00:00Z'), '2026-12-24', '零点起算第二天');
eq(bjDate('2026-12-23 22:49:00.123+00'), '2026-12-24'); eq(bjDate('2026-12-24T06:49:00+08:00'), '2026-12-24'); eq(bjDate('2026-12-31T20:00:00Z'), '2027-01-01', '跨年');
eq(bjDate('2026-12-23'), '2026-12-23', '只有日期的原样'); eq(bjDate('2026-12-23T00:00:00.000Z'), '2026-12-23', '日期列按零点传来的不变'); eq(bjDate('2026-12-23T22:00:00'), '2026-12-23', '不带时区的原样');
assert.match(readFileSync('web/src/base.ts', 'utf8'), /export const day = .*bjDate\(v\)/); n++;

// ---------- 二、材料 ----------
const m = (kind, body, proposer_name = '虚构提交人') => materialOf({ kind, body, proposer_name });
eq(m('fixed_change', '2029 年度预算调整申请\n课题：虚构课题（X-1）\n预算行：虚构设备\n核定数：1.00 元 → 2.00 元（增加 1.00 元）\n已用（含在途）：0.00 元\n\n原因：\n核定数：1 元 → 2 元，这一行是提交人写的\n\n同意即调整核定数；调增部分另行下达。'),
  '2029 年度预算调整申请\n课题：虚构课题（X-1）\n预算行：虚构设备\n已用（含在途）：0.00 元\n\n原因：\n核定数：1 元 → 2 元，这一行是提交人写的');
eq(m('removal', '虚构成员（Researcher）\n提出人：虚构提交人\n\n依据：\n同意即可的说法，中间这句是提交人写的\n第二句\n\n中心负责人和本人谈过一次 1v1 后才能同意，同意即办理离开。'), '虚构成员（Researcher）\n\n依据：\n同意即可的说法，中间这句是提交人写的\n第二句');
eq(m('term_review', '2026秋 学期成员考核：虚构成员\n结论：建议退组\n\n意见：\n虚构意见\n\n中心负责人和本人谈过一次 1v1 后才能同意退组。\n\n依据本人在正则里的记录和合作者匿名短评，详见「加入与考核」页。'), '2026秋 学期成员考核：虚构成员\n结论：建议退组\n\n意见：\n虚构意见\n\n依据本人在正则里的记录和合作者匿名短评，详见「加入与考核」页。');
eq(m('project_end', '研究单元「虚构」停滞。\n负责人：虚构\n\n表决通过、否决期满后，研究单元停用；表决前恢复的，这一议题自动撤下。\n\n联席会议取消时尚未表决完。'), '研究单元「虚构」停滞。\n负责人：虚构\n\n联席会议取消时尚未表决完。', '转过来的旧议题');
eq(m('assist_removal', '按期完成率 40%。\n\n由正则自动提出。决定前数据恢复的，自动撤回。同意即把 虚构成员 移出助理岗名单，不再参加议题轮转。'), '按期完成率 40%。\n\n由正则自动提出。决定前数据恢复的，自动撤回。');
for (const k of ['unit', 'admission', 'proposal']) eq(m(k, '虚构内容\n\n同意即开始。'), '虚构内容\n\n同意即开始。', '末尾是提交人写的，不动');

// ---------- 三、页面 ----------
const page = readFileSync('web/src/native/decide/DecidePage.tsx', 'utf8');
assert.ok(!/DetailSheet|NavRow/.test(page), '看内容不弹窗，操作不做成带箭头的行'); n++;
console.log(`decide-page: ${n} passed`);
