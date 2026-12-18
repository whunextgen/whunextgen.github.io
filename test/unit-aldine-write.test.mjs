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
const CJK = /[一-鿿]/;

const basics = read('web/src/unitBasics.tsx');
const guide = read('web/src/guide.tsx');
const member = read('docs/manual/member.md');
const owner = read('docs/manual/unit-owner.md');
const en = read('web/src/i18n-en.ts');

// ---------- 一、绑定对话框：项目从哪来 ----------
const bind = basics.slice(basics.indexOf('const bindAct'), basics.indexOf('const endAct'));
ok(bind.includes('CLAIN arXiv preprint'), '绑定对话框写明中心模板');
ok(bind.includes('href={`${ALDINE_BASE}/`}'), '绑定对话框里有打开 Aldine 的链接');
ok(bind.includes('/p/ 后面'), '绑定对话框写明编号在 /p/ 后面');
ok(/main 分支/.test(bind), '绑定对话框写明稿子放进 main 分支');
ok(bind.includes('研究单元成立时'), '绑定对话框写明正则已按模板建好项目并绑定');

// ---------- 二、基本项：「Aldine 项目」一行下面写清进哪里写稿 ----------
ok(basics.includes("aldineProjectPath(u.aldine_main)} target=\"_blank\""), '绑定的编号直接打开 Aldine 项目');
ok(basics.includes("t('在 Aldine 里打开写稿')"), '绑定的给出「在 Aldine 里打开写稿」');
ok(basics.includes("t('还没有绑定 Aldine 项目，稿子还没有地方写：')"), '没绑定的写明还没有地方写稿');
ok(basics.includes("t('怎么在 Aldine 里写稿、交阶段稿')") && basics.includes('href="#/guide/aldine"'), '两种情形都给到指南里的那一节');
ok(basics.includes("t('，把稿子放在 main 分支；交阶段稿时选「从 Aldine 选项目」，选这个项目。')"), '绑定的写明交阶段稿选这个项目');
ok(basics.includes('由负责人点「绑定 Aldine 项目」'), '没绑定的写明由负责人绑定');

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

// ---------- 四、新写的界面文字都有英文 ----------
// 只查这次新加的几条（这一块原有的「Aldine 项目（编号）」等字样本来就没有英文，不在这里管）
const NEW_TEXT = [
  '研究单元成立时，正则已按中心模板「CLAIN arXiv preprint」在 Aldine 里建好项目并绑定，页首显示的就是它的编号。还没有的，',
  '用正则登录，新建项目时模板选「CLAIN arXiv preprint」，把稿子放进 main 分支（已有稿件写进 main.tex，图片和参考文献放在同一个项目里），再把项目地址 /p/ 后面那一段填在这里。',
  '稿子写在 Aldine 的这个项目里：',
  '在 Aldine 里打开写稿',
  '，把稿子放在 main 分支；交阶段稿时选「从 Aldine 选项目」，选这个项目。',
  '还没有绑定 Aldine 项目，稿子还没有地方写：',
  '用正则登录，按「CLAIN arXiv preprint」模板新建项目，把稿子放进 main 分支；建好后由负责人点「绑定 Aldine 项目」填项目地址 /p/ 后面的编号。',
  '怎么在 Aldine 里写稿、交阶段稿',
];
for (const k of NEW_TEXT) {
  assert.ok(basics.includes(`t('${k}')`), `研究单元主页用了这句：${k.slice(0, 16)}…`); n++;
  const m = en.match(new RegExp(`^  ${JSON.stringify(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: "((?:[^"\\\\]|\\\\.)*)",$`, 'm'));
  assert.ok(m, `英文词典里有「${k.slice(0, 16)}…」`); n++;
  assert.ok(!CJK.test(m[1]), `「${k.slice(0, 16)}…」的英文里没有中文`); n++;
}
for (const k of [...g.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]).filter((k) => k.startsWith('项目：') || k.startsWith('把稿子放进 Aldine'))) {
  assert.ok(en.includes(`\n  ${JSON.stringify(k)}:`), `指南这一条有英文：${k.slice(0, 20)}…`); n++;
}

// ---------- 五、绑定规则本身没变 ----------
ok(basics.includes("rpc('set_unit_aldine'"), '仍然走 set_unit_aldine');
ok(basics.includes("name: 'repo_url'") && !basics.includes("name: 'aldine_main'"), '基本项对话框里不放 Aldine（走绑定对话框）');
ok(read('worker/src/index.ts').includes("set_unit_aldine: [['unit', 'uuid'], ['aldine', 'text']]"), '接口照旧只有负责人、中心负责人能调的这一条');

console.log(`unit-aldine-write：${n} 项断言全部通过`);
