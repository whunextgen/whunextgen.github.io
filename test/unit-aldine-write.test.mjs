// 研究单元主页说清「稿子写在哪里」（#336、反馈 #92：绑定了 Aldine 项目，还是找不到怎么把稿子放到 Aldine 上）
//   一、绑定对话框不只说绑定的作用，还说项目从哪来：正则按模板建好并绑定，没有的打开 Aldine 用模板新建、把稿子放进 main 分支；
//   二、基本项里「Aldine 项目」一行下面写清进哪里写稿：绑定过的直接打开项目，没绑定的给出打开 Aldine、建项目、由负责人绑定的次序；
//   三、系统内指南（#/guide/aldine）和成员、负责人两本手册写同样的话；
//   四、新写的界面文字都有英文。
// 只用虚构的项目编号和名字。
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const read = (f) => readFileSync(f, 'utf8');

const basics = read('web/src/native/unit/parts.tsx');
const guide = read('web/src/guide.tsx');
const member = read('docs/manual/member.md');
const owner = read('docs/manual/unit-owner.md');
const en = read('web/src/i18n-en.ts');

// ---------- 一、绑定对话框 ----------
// 旧的研究单元页（pages/Unit.tsx、unitBasics.tsx 的基本项）没有地址能打开，已删；中心模板、main 分支这些写法只在指南和手册里
const bind = basics.slice(basics.indexOf('export const bindAct'), basics.indexOf('const editAct'));
ok(bind.includes('一个研究单元绑定一个 Aldine 项目') && bind.includes('/p/ 后面的编号'), '绑定对话框写明一个单元一个项目、编号在 /p/ 后面');
ok(bind.includes('留空即解除绑定'), '绑定对话框写明留空即解除');
ok(bind.includes("rpc('set_unit_aldine'"), '仍然走 set_unit_aldine');

// ---------- 二、基本信息的「Aldine 项目」一行 ----------
ok(basics.includes('aldineProjectPath(u.aldine_main)} target="_blank"'), '绑定的编号直接打开 Aldine 项目');
ok(basics.includes("u.aldine_main ? t('改绑定') : t('绑定 Aldine 项目')"), '负责人在这里绑定、改绑定');
ok(read('web/src/native/unit/UnitPage.tsx').includes("setAct(bindAct(r))}>{t('绑定 Aldine')}"), '没绑定的，页头给出「绑定 Aldine」');

// ---------- 三、指南和两本手册 ----------
const g = guide.slice(guide.indexOf("id: 'aldine'"), guide.indexOf("id: 'milestones'"));
ok(g.includes("t('把稿子放进 Aldine："), '指南有「把稿子放进 Aldine」一步');
ok(g.includes('CLAIN arXiv preprint'), '指南写明中心模板');
ok(g.includes('main.tex'), '指南写明主稿是 main.tex');
ok(g.includes('研究单元主页「研究单元基本项」的「Aldine 项目」一行'), '指南写明从研究单元主页哪一行进');
ok(member.includes('3. 把稿子放进 Aldine：'), '成员手册 3.1.1 有「把稿子放进 Aldine」一步');
ok(member.includes('交阶段稿不要求先上传 PDF'), '成员手册写明交阶段稿不用先上传 PDF');
ok(owner.includes('2. 把稿子放进 Aldine：'), '负责人手册「用 Aldine 写研究单元的稿件」有同一步');
{
  // 3.1.1 的步骤编号连得上，没有重号
  const sec = member.slice(member.indexOf('#### 3.1.1'), member.indexOf('#### 3.1.2'));
  const nums = [...sec.matchAll(/^(\d)\. /gm)].map((m) => Number(m[1]));
  assert.deepEqual(nums, [1, 2, 3, 4, 5, 6, 7, 8], `成员手册 3.1.1 的步骤编号：${nums.join('、')}`); n++;
}
{
  const sec = owner.slice(owner.indexOf('### 用 Aldine 写研究单元的稿件'), owner.indexOf('> 截图待补：会议现场议程上的「看稿」'));
  const nums = [...sec.matchAll(/^(\d)\. /gm)].map((m) => Number(m[1]));
  assert.deepEqual(nums, [1, 2, 3, 4, 5, 6, 7], `负责人手册的步骤编号：${nums.join('、')}`); n++;
}

// ---------- 四、指南这几条有英文 ----------
for (const k of [...g.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]).filter((k) => k.startsWith('项目：') || k.startsWith('把稿子放进 Aldine'))) {
  assert.ok(en.includes(`\n  ${JSON.stringify(k)}:`), `指南这一条有英文：${k.slice(0, 20)}…`); n++;
}

// ---------- 五、绑定规则本身没变 ----------
ok(basics.includes("name: 'repo_url'") && !basics.includes("name: 'aldine_main'"), '基本项对话框里不放 Aldine（走绑定对话框）');
ok(read('worker/src/index.ts').includes("set_unit_aldine: [['unit', 'uuid'], ['aldine', 'text']]"), '接口照旧只有负责人、中心负责人能调的这一条');

console.log(`unit-aldine-write：${n} 项断言全部通过`);
