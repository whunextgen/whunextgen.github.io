// 组内宣传的「发通知」（0282）：payload.card 带正文（body）、按钮、@所有人，画成与其他群通知相同的卡片；只用虚构内容
import { noticeCard, inFeishu } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const O = 'https://example.test', APP = 'cli_demo';
const flat = (x: any): any[] => (x && typeof x === 'object' ? [x, ...Object.values(x).flatMap(flat)] : []);
const texts = (c: any) => flat(c.body).filter((x) => x.tag === 'plain_text').map((x) => x.content);

const body = '【虚构通知】周五下午三点讲座，欢迎参加\n地点：虚构报告厅';
const card = noticeCard({ text: body, by: '虚构甲', at: '12-02 17:00', all: true, group: true,
  card: { title: '虚构讲座', tone: 'post', tag: '通知', body, buttons: [{ text: '报名', url: 'https://example.invalid/form', primary: true }] } }, O, APP).card;
const tx = texts(card);
ok(tx.includes('虚构讲座') && tx.includes('通知') && tx.includes('12-02 17:00 北京时间'), '顶栏：标题、标签、时间', JSON.stringify(tx.slice(0, 4)));
ok(tx.includes(body), '正文照常显示（纯文本）', JSON.stringify(tx));
const all = flat(card.body);
ok(all.some((x) => x.tag === 'markdown' && x.content === '<at id=all></at>'), '@所有人');
const btns = all.filter((x) => x.tag === 'button');
ok(btns.length === 1 && btns[0].text.content === '报名' && btns[0].behaviors[0].default_url === 'https://example.invalid/form', '按钮文字和链接', JSON.stringify(btns));
ok(tx.at(-1) === '正则 · 经办：虚构甲', '落款', String(tx.at(-1)));
ok(/虚构讲座；【虚构通知】周五下午三点讲座/.test(card.config.summary.content), '摘要带正文', card.config.summary.content);

// 不 @所有人、没有按钮、站内链接：不插 @；站内页面在飞书里直达
const quiet = noticeCard({ text: '虚构', card: { title: '虚构', tone: 'post', tag: '通知', body: '虚构正文' } }, O, APP).card;
ok(!flat(quiet.body).some((x) => x.tag === 'markdown' && /at id=all/.test(String(x.content))), '没选 @所有人不插 @');
const inner = flat(noticeCard({ text: '虚构', card: { title: '虚构', body: '虚构正文', buttons: [{ text: '去看看', url: '#/promotion' }] } }, O, APP).card.body).filter((x) => x.tag === 'button');
ok(inner[0]?.behaviors[0].default_url === inFeishu(`${O}/#/promotion`, O, APP), '站内页面在飞书里直达', JSON.stringify(inner));
// 不合规的链接不放
const evil = flat(noticeCard({ text: '虚构', card: { title: '虚构', body: '虚构正文', buttons: [{ text: '坏的', url: 'javascript:alert(1)' }] } }, O, APP).card.body).filter((x) => x.tag === 'button');
ok(evil.every((x) => x.text.content !== '坏的'), '不合规的按钮链接不放', JSON.stringify(evil));
// 空白正文不画；没有 body 的旧卡片（会议通知）不受影响
ok(!texts(noticeCard({ text: '虚构', card: { title: '虚构', body: '   ' } }, O, APP).card).includes('   '), '空白正文不放');
const old = noticeCard({ text: '研讨会征稿：…', card: { title: '虚构征稿', tone: 'post', tag: '征稿', fields: [['时长', '60 分钟']] } }, O, APP).card;
ok(!texts(old).includes('研讨会征稿：…'), '没有 body 的卡片仍不显示 text');

console.log(`promotion-card: ${n - bad}/${n} passed`);
process.exit(bad ? 1 : 0);
