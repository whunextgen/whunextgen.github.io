// 组内宣传发到网站（0283）：新闻文件的 front matter、文件名、没有英文稿时 en 用中文
import { newsSlug, stripContacts, yamlStr, newsMarkdown, newsFiles, newsPrBody, b64utf8 } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };

ok(newsSlug('Paper Accepted at ACL 2026!', 3) === 'paper-accepted-at-acl-2026', '英文标题转文件名', newsSlug('Paper Accepted at ACL 2026!', 3));
ok(newsSlug('示例论文获奖', 12) === 'promotion-12', '纯中文标题用编号');
ok(newsSlug('2026', 5) === 'promotion-5', '只有数字的用编号');
ok(newsSlug('a'.repeat(80), 1).length === 60, '文件名不超过 60');
ok(stripContacts('联系 someone@example.com 或 13812345678。') === '联系  或 。', '去掉联系方式', stripContacts('联系 someone@example.com 或 13812345678。'));
ok(stripContacts('编号 2026113012345678') === '编号 2026113012345678', '长数字串不当手机号');
ok(yamlStr("It's\nnew") === "'It''s new'", 'YAML 单引号', yamlStr("It's\nnew"));

const md = newsMarkdown({ title: '示例新闻', date: '2026-11-17', category: 'Award', summary: '一句话摘要', cover: '/news/demo.png', body: '正文第一段\r\n\r\n第二段' });
ok(md === "---\ntitle: '示例新闻'\ndate: '2026-11-17'\ncategory: Award\nauthor: CLAIN\nisPinned: false\nisPublished: true\norder: 0\nsummary: '一句话摘要'\ncoverImage: '/news/demo.png'\n---\n\n正文第一段\n\n第二段\n", 'front matter 顺序与格式', md);
ok(!newsMarkdown({ title: 't', date: '2026-11-17', category: 'News', summary: 's', body: 'b' }).includes('coverImage'), '没封面不写 coverImage');
let threw = false; try { newsMarkdown({ title: 't', date: '2026-11-17', category: 'Blog', summary: 's', body: 'b' }); } catch { threw = true; }
ok(threw, '不认识的分类报错');

const row = { seq: 9, decided_on: '2026-11-20', title: '示例活动', category: 'Event', summary: '示例摘要', cover: null, slug: null, body: '示例正文', title_en: null, summary_en: null, body_en: null };
const f = newsFiles(row);
ok(f.name === '2026-11-20-promotion-9.md' && f.enMissing, '没英文稿：编号文件名、标记 enMissing', JSON.stringify(f));
ok(f.files.map((x) => x.path).join() === 'content/news/zh/2026-11-20-promotion-9.md,content/news/en/2026-11-20-promotion-9.md', 'zh 与 en 都写');
ok(f.files[1].content.includes("title: '示例活动'") && f.files[1].content.includes('示例正文'), 'en 暂用中文');
ok(newsPrBody(row, f).includes('en 文件暂用中文内容'), 'PR 里注明 en 用中文');
const g = newsFiles({ ...row, slug: 'demo-event', title_en: 'Demo Event', summary_en: 'Demo summary', body_en: 'Demo body' });
ok(g.name === '2026-11-20-demo-event.md' && !g.enMissing, '给了文件名和英文稿');
ok(g.files[1].content.includes("title: 'Demo Event'") && g.files[1].content.includes('Demo body') && g.files[0].content.includes('示例正文'), 'en 用英文稿、zh 用中文');
ok(!newsPrBody({ ...row, title_en: 'Demo Event', summary_en: 'x', body_en: 'y' }, g).includes('暂用中文'), '有英文稿不提示');
ok(newsFiles({ ...row, title_en: 'Demo Award Night' }).name === '2026-11-20-demo-award-night.md', '有英文标题按英文取文件名');
ok(new TextDecoder().decode(Uint8Array.from(atob(b64utf8('中文 ok')), (c) => c.charCodeAt(0))) === '中文 ok', 'base64 按 UTF-8');
ok(!/请假|缺席|补看/.test(newsPrBody(row, f)), '文案不提请假');

console.log(bad ? `promotion-website: ${bad}/${n} failed` : `promotion-website: all passed (${n})`);
if (bad) process.exit(1);
