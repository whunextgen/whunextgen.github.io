// 极简卡片和大群的两道关（0790）：没有标题栏、图标、分栏字段、页脚；摘要是正文第一句；按钮一到两个；群里只有「查看详情」；办完原地改；大群不是置顶通知、宣传的不发；置顶失败写明原因
import { plainCard, bigRefused, putTopNotice } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const O = 'https://example.test', ID = '00000000-0000-0000-0000-0000000000a1';
const btns = (c: any) => c.body.elements.flatMap((e: any) => e.tag === 'button' ? [e] : e.tag === 'column_set' ? e.columns.map((x: any) => x.elements[0]) : []);
const texts = (c: any) => c.body.elements.filter((e: any) => e.tag === 'div').map((e: any) => e.text.content);
const act = { text: '待确认：虚构', say: '虚构甲申请买一台虚构节点，1,200 元。等你确认。', act: { kind: 'req_confirm', id: ID }, url: '#/requests' };

{ const c: any = plainCard(act, O, undefined, 'tok'), b = btns(c), j = JSON.stringify(c);
  ok(!('header' in c) && !/"img"|standard_icon|heading|notation|background_style/.test(j) && !j.includes('本卡片不接收回复'), '没有标题栏、图标、分栏底色、页脚', j);
  ok(c.config.summary.content === '虚构甲申请买一台虚构节点，1,200 元。', '摘要是正文第一句', c.config.summary.content);
  ok(texts(c).join() === act.say, '正文就是这两句');
  ok(b.length === 2 && b[0].text.content === '确认' && b[0].behaviors[0].value.t === 'tok' && b[0].confirm && b[1].text.content === '查看详情' && b[1].behaviors[0].default_url === `${O}/#/requests`, '直接办的按钮和「查看详情」', JSON.stringify(b));
  ok(btns(plainCard(act, O)).length === 1, '没有凭据的不放办理按钮'); ok(btns(plainCard({ ...act, group: true }, O, undefined, 'tok')).map((x: any) => x.text.content).join() === '查看详情', '群里只有「查看详情」'); }
{ const c: any = plainCard({ ...act, done: '你已确认 · 12-29 10:05' }, O, undefined, 'tok');
  ok(texts(c)[0] === '你已确认 · 12-29 10:05' && btns(c).length === 1 && !JSON.stringify(c).includes('callback') && c.config.summary.content.startsWith('你已确认'), '办完原地改成已办的说法，不能再点', JSON.stringify(c)); }
{ const c: any = plainCard({ text: 'x', say: '第一件办完了。\n第二件到账。', digest: 2, url: '#/' }, O);
  ok(texts(c).length === 2 && c.config.summary.content === '第一件办完了。' && btns(c).length === 1, '合并的一件一行'); }
{ ok(btns(plainCard({ text: '虚构', btn: '查看议题', url: 'https://example.test/x' }, O))[0].text.content === '查看议题', '私信按钮可以自己写字');
  ok(btns(plainCard({ text: '虚构', btn: '查看议题', group: true }, O))[0].text.content === '查看详情', '群里一律「查看详情」');
  const p: any = plainCard({ text: '虚构', say: '虚构讲座。周五下午。', btn: '报名', url: 'https://example.test/f', group: true, big: 'promo', all: true, card: { title: '虚构讲座', buttons: [{ text: '报名', url: 'https://example.test/f' }] } }, O);
  ok(btns(p)[0].text.content === '报名' && btns(p)[0].behaviors[0].default_url === 'https://example.test/f' && /at id=all/.test(JSON.stringify(p)), '宣传用审批过的按钮', JSON.stringify(p));
  const l = btns(plainCard({ text: '虚构讲座预告', group: true, big: 'lecture', btn: '加入会议', url: '#/meeting/x', card: { title: '预告', buttons: [{ text: '加入会议', url: 'https://example.test/vc' }] } }, O)); ok(l.length === 1 && l[0].text.content === '查看详情' && l[0].behaviors[0].default_url === `${O}/#/meeting/x`, '讲座的按钮只有「查看详情」', JSON.stringify(l));
  const s: any = plainCard({ text: '虚构征稿', group: true, card: { title: '征稿', buttons: [{ text: '提交', url: '#/iterate' }] } }, O); ok(btns(s)[0].behaviors[0].default_url === `${O}/#/iterate`, '只带会议按钮的用那个链接');
  ok(texts(plainCard({ text: '长'.repeat(300) }, O))[0].length === 120, '没有 say 的旧消息也不超 120 字');
  ok(!JSON.stringify(plainCard({ text: '<at id=all></at>**虚构**' }, O)).includes('markdown'), '业务文字不当标记解析'); }
// 级别怎么看出来：急事标「紧急」、红色标题栏和按钮；要办的实心按钮；知会的文字链接
{ const say = { text: '虚构', say: '虚构的一句话。', url: '#/' }, look = (x: object, tok?: string) => { const c: any = plainCard({ ...say, ...x }, O, undefined, tok);
    return [c.header ? `${c.header.template}:${c.header.title.content}` : '', c.config.summary.content.startsWith('【紧急】') ? '摘要' : '', ...btns(c).map((b: any) => `${b.type}:${b.text.content}`)].join(); };
  ok(look({ level: 'urgent' }) === 'red:紧急,摘要,danger_filled:查看详情', '急事标出来，锁屏上也看得到', look({ level: 'urgent' })); ok(look({ level: 'action' }) === ',,primary_filled:处理', '要办的：实心按钮', look({ level: 'action' }));
  ok(look({ level: 'info' }) === ',,primary_text:查看详情' && look({ digest: 2 }) === ',,primary_text:查看详情', '知会的：文字链接'); ok(look({}) === ',,default:查看详情' && look({ level: 'urgent', big: 'pin' }) === ',,default:查看详情' && look({ level: 'urgent', done: '已办' }) === ',,default:查看详情', '没有级别、置顶通知、办完的照普通样式');
  ok(look({ level: 'action', btn: '去处理报告申请' }) === ',,primary_filled:处理报告申请', '旧的「去处理…」也改过来');
  ok(look({ ...act, level: 'action' }, 'tok') === ',,primary_filled:确认,default:查看详情', '能直接办的：办理按钮实心', look({ ...act, level: 'action' }, 'tok')); }
{ ok(bigRefused({ text: 'x' }, 'oc_big', 'oc_big') && !bigRefused({ big: 'pin' }, 'oc_big', 'oc_big') && !bigRefused({ big: 'promo' }, 'oc_big', 'oc_big') && !bigRefused({ big: 'lecture' }, 'oc_big', 'oc_big') && !bigRefused({ text: 'x' }, 'oc_other', 'oc_big') && !bigRefused({ edit_of: 1 }, 'oc_big', 'oc_big') && !bigRefused({ recall_of: 1 }, 'oc_big', 'oc_big'), '大群只放行置顶通知、宣传，以及改和撤旧消息'); }
{ let got: any; const r = await putTopNotice(async (path, init) => { got = { path, ...init }; return { code: 0 }; }, 'oc_big', 'om_1');
  ok(r === null && got.path === '/im/v1/chats/oc_big/top_notice/put_top_notice' && got.method === 'POST' && got.body === '{"chat_top_notice":[{"action_type":"1","message_id":"om_1"}]}', '置顶按官方接口调', JSON.stringify(got));
  ok(/没能置顶.*232014/.test(String(await putTopNotice(async () => ({ code: 232014, msg: 'no permission' }), 'oc_big', 'om_1'))) && /网络/.test(String(await putTopNotice(async () => { throw new Error('网络'); }, 'oc_big', 'om_1'))), '置顶没成写明原因'); }
console.log(`notice-level: ${n - bad}/${n} passed`); if (bad) process.exit(1);
