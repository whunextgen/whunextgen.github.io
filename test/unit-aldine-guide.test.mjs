// 研究单元把稿子放进 Aldine（议题 #336）：主干 #338 已在研究单元主页写清进哪里写稿（见 unit-aldine-write 测试），
// 这里只核对本 PR 补的几句，只读源文件，不含任何人员数据：
//   一、使用指南 unit-basics 一条指向「Aldine 项目」一行下面的写稿说明，并写明还没绑定就交阶段稿的会自动绑上（0370）；
//   二、研究单元负责人手册：编号在 /p/ 后面、留空解除绑定、交稿自动绑上、一个 Aldine 项目只绑一个没结束的研究单元；
//       双周表「上一期 Aldine 改动」读绑定的项目（没绑定的才取最近一份阶段稿的项目），不再写「不另设绑定」；
//   三、成员通用手册写明交稿自动绑上。
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const read = (f) => readFileSync(f, 'utf8');

// ---------- 一、使用指南 ----------
const guide = read('web/src/guide.tsx');
ok(/\{ id: 'aldine',/.test(guide), '指南里 aldine 一条的编号不变，#/guide/aldine 打得开');
const basics = guide.slice(guide.indexOf("{ id: 'unit-basics'"), guide.indexOf('{ id: ', guide.indexOf("{ id: 'unit-basics'") + 1));
ok(basics.includes('「Aldine 项目」一行下面写着进哪里写稿'), 'unit-basics 一条指向写稿说明所在');
ok(basics.includes('「怎么在 Aldine 里写稿、交阶段稿」'), 'unit-basics 一条用的链接文字与页面一致');
ok(basics.includes('还没绑定就交阶段稿的，选的那个项目会自动绑上'), 'unit-basics 一条写明没绑定也可以先交');
const page = read('web/src/unitBasics.tsx');
ok(page.includes("t('怎么在 Aldine 里写稿、交阶段稿')"), '页面上确有这个链接文字');

// 交稿自动绑上确有依据：0370 交阶段稿时没绑定的写回绑定
const m0370 = read('supabase/migrations/0370_unit_aldine_bind.sql');
ok(/没绑定的交稿时写回绑定/.test(m0370), '0370 写明没绑定的交稿时写回绑定');

// ---------- 二、研究单元负责人手册 ----------
const owner = read('docs/manual/unit-owner.md');
const sec = owner.slice(owner.indexOf('### 用 Aldine 写研究单元的稿件'));
ok(sec.includes('`/p/` 后面那一段就是编号') && sec.includes('留空即解除绑定'), '负责人手册：编号从哪来、留空解除绑定');
ok(sec.includes('还没绑定就交阶段稿的，交的时候选的那个项目会自动绑上'), '负责人手册：没绑定可以先交');
ok(sec.includes('同一个 Aldine 项目只能绑一个没结束的研究单元'), '负责人手册：一个项目只绑一个没结束的研究单元');
ok(!owner.includes('不另设绑定'), '负责人手册双周表一节不再写「不另设绑定」');
ok(owner.includes('Aldine 项目取研究单元绑定的那个项目（还没绑定的，取最近一份从 Aldine 交的阶段稿所记的项目）'), '负责人手册：双周表读绑定的项目');
const bw = read('web/src/pages/Biweekly.tsx');
ok(/const project = bound \|\| mine\.find/.test(bw), '双周表确实先取绑定的项目');

// ---------- 三、成员通用手册 ----------
const member = read('docs/manual/member.md');
ok(member.includes('还没绑定就交阶段稿的，交的时候选的那个项目会自动绑上'), '成员手册：没绑定可以先交');

console.log(`unit-aldine-guide：${n} 项断言全部通过`);
