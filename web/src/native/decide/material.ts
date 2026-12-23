// 决定事项的材料：库里写的正文，去掉正则加的「同意即……」一类说明和要点里已经有的行。说明放进同意的确认框（见 effectOf）。
// 研究单元立项、加入推荐和其他提议的正文末尾是提交人自己写的，不去掉任何说明
const OWN = new Set(['unit', 'admission', 'proposal']);
const RULE = /^(同意即|中心负责人和本人谈过一次 1v1 后才能同意|表决通过、否决期满后)/;
const KEEP = /^(\s*|依据本人在正则里的记录和合作者匿名短评.*|联席会议取消时尚未表决完。)$/;
export function materialOf(d: { kind: string; body: string; proposer_name?: string | null }): string {
  let lines = d.body.split('\n');
  if (!OWN.has(d.kind)) {
    // 说明都在正文末尾：从后往前找，去掉一行；碰到提交人写的就停
    for (let i = lines.length - 1; i >= 0; i--) {
      if (RULE.test(lines[i])) { lines.splice(i, 1); break; }
      if (!KEEP.test(lines[i])) break;
    }
    if (d.kind === 'assist_removal' || d.kind === 'post_removal') lines = lines.map((x) => (x.includes('由正则自动提出') ? x.replace(/同意即[^。]*。/g, '') : x));
    // 金额、提交人在要点里；只看理由前面的几行
    const end = lines.findIndex((x) => /^(原因|依据|理由)：/.test(x));
    lines = lines.filter((x, i) => !((end < 0 || i < end) && ((d.kind === 'fixed_change' && /^核定数：.* → /.test(x)) || (!!d.proposer_name && x === `提出人：${d.proposer_name}`))));
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
