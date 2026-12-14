// n 线（0500–0502）：私信卡片上办确认、审批、表决、签署；双周表飞书任务回读；「已替换」到期清理。飞书都用假的
import { noticeCard, CARD_ACTS, biweeklyTaskCheck, driveReplacedCleanup, type Run } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra = '') => { n++; if (!c) { bad++; console.log('FAIL', name, extra); } };
const O = 'https://example.test', ID = '00000000-0000-0000-0000-0000000000a1';
const main = (b: any, tok?: string) => (noticeCard(b, O, undefined, { red: 'img_r', white: 'img_w' }, tok).card.body.elements as any[])[1].columns[0].elements as any[];
const btnRow = (els: any[]) => els.find((x) => x.tag === 'column_set' && x.columns.some((c: any) => c.elements[0]?.behaviors?.[0]?.type === 'callback'));

// 一、几类卡片的按钮
{ const body = { text: '待确认：「虚构节点」1,200.00 元（虚构单元）', act: { kind: 'req_confirm', id: ID } };
  const v = noticeCard(body, O).view;
  ok(v.kind === 'todo' && v.act === 'req_confirm', '待确认的支出：归为待办、带动作', JSON.stringify(v));
  const r = btnRow(main(body, 'tok-1'));
  const cols = r?.columns.map((c: any) => c.elements[0]);
  ok(cols?.[0].text.content === '确认' && cols[0].behaviors[0].value.c === 'yes' && cols[0].behaviors[0].value.t === 'tok-1' && cols[0].confirm?.title.content === '确认这笔支出申请？', '确认按钮是回调、带选项、要二次确认', JSON.stringify(cols).slice(0, 300));
  ok(cols?.[1].text.content === '不同意' && cols[1].behaviors[0].type === 'open_url', '不同意要写原因，去页面', JSON.stringify(cols?.[1]));
  ok(!JSON.stringify(main(body)).includes('callback'), '没有凭据时不放回调按钮');
  ok(!JSON.stringify(main({ ...body, act: { kind: 'req_confirm', id: 'not-a-uuid' } }, 'tok-1')).includes('callback'), '对象编号不对的不放');
  ok(!JSON.stringify(main({ ...body, group: true }, 'tok-1')).includes('callback'), '群里的不放'); }
{ const body = { text: '联席会议会外表决：第 3 号议题「虚构议题」，12-12 10:00 前在正则上投票；需要当面讨论的，可以要求转到下次会议', act: { kind: 'motion_vote', id: ID } };
  const v = noticeCard(body, O).view;
  ok(v.kind === 'todo', '表决通知原本归为知会，带动作的改为待办', v.kind);
  const cols = btnRow(main(body, 'tok-2'))?.columns.map((c: any) => c.elements[0]) ?? [];
  ok(cols.map((c: any) => c.text.content).join('/') === '同意/反对/弃权/前往查看', '表决卡片：同意、反对、弃权三个回调，另有去页面', cols.map((c: any) => c.text.content).join('/'));
  ok(cols.slice(0, 3).map((c: any) => c.behaviors[0].value.c).join('/') === 'yes/no/abstain', '三个选项各带自己的值');
  const d = noticeCard({ ...body, done: '你已投票：反对 · 12-10 10:00', done_tag: '已办' }, O);
  ok(d.view.tag === '已办' && !JSON.stringify(d.card).includes('callback') && JSON.stringify(d.card).includes('你已投票：反对'), '投完的卡片标已办、写明投了什么、不能再点', JSON.stringify(d.view)); }
{ const body = { text: '学期考核待签署：甲 起草了对 乙 的意见（正常），请在「加入与考核」页签署或修改', act: { kind: 'term_sign', id: ID } };
  const cols = btnRow(main(body, 'tok-3'))?.columns.map((c: any) => c.elements[0]) ?? [];
  ok(cols[0]?.text.content === '签署' && cols[1]?.text.content === '修改', '签署卡片：签署回调、修改去页面');
  const b2 = { text: '超出预算，待审批：「虚构」900.00 元（虚构单元）', act: { kind: 'req_approve', id: ID } };
  ok(btnRow(main(b2, 'tok-4'))?.columns[0].elements[0].text.content === '批准', '待审批卡片：批准');
  const b3 = { text: '研究单元申请待同意：甲 申请在课题「课题一」之下成立「单元一」', act: { kind: 'unit_consent', unit: ID } };
  ok(noticeCard(b3, O).view.btn.url.includes(`/research/apply/${ID}`), '研究单元申请照旧直达那一笔');
  ok(Object.keys(CARD_ACTS).sort().join(',') === 'motion_vote,req_approve,req_confirm,term_sign,unit_consent', '五类与数据库一致'); }

// 二、双周表飞书任务回读
{ const calls: [string, unknown[]][] = [];
  const list = [{ project_id: 'p1', period_start: '2026-12-07', task_guid: 'guid-done-0001' }, { project_id: 'p2', period_start: '2026-12-07', task_guid: 'guid-open-0002' },
    { project_id: 'p3', period_start: '2026-12-07', task_guid: 'guid-fail-0003' }, { project_id: 'p4', period_start: '2026-12-07', task_guid: '../bad' }];
  const run: Run = async (uid, text, params) => { calls.push([text, params]); ok(uid === null, '以定时任务身份'); return /check_list/.test(text) ? list : []; };
  const asked: string[] = [];
  const get = async (g: string) => { asked.push(g); return g.startsWith('guid-done') ? { code: 0, data: { task: { completed_at: '1765330000000', status: 'done' } } }
    : g.startsWith('guid-open') ? { code: 0, data: { task: { completed_at: '0', status: 'todo' } } } : { code: 1470403, msg: 'no permission' }; };
  const ticked = await biweeklyTaskCheck(run, get);
  ok(ticked === 1, '只有勾了完成的那条算', String(ticked));
  ok(asked.join(',') === 'guid-done-0001,guid-open-0002,guid-fail-0003', '编号不像编号的不读', asked.join(','));
  const marks = calls.filter(([t]) => /biweekly_task_checked/.test(t)).map(([, p]) => p.join('|'));
  ok(marks.join(';') === 'p1|2026-12-07|true;p2|2026-12-07|false;p3|2026-12-07|false', '读到的记完成与否，读不到的按没完成记一次', marks.join(';')); }

// 三、「已替换」到期清理
{ const calls: [string, unknown[]][] = [], api: string[] = [];
  const pages: Record<string, any> = {
    '': { code: 0, data: { files: [{ token: 'fileAAAA0001', type: 'file' }, { token: 'fldBBBB0002', type: 'folder' }], has_more: true, next_page_token: 'pg2' } },
    pg2: { code: 0, data: { files: [{ token: 'fileCCCC0003', type: 'file' }], has_more: false } } };
  const fake = async (path: string, init?: RequestInit) => {
    api.push(`${init?.method ?? 'GET'} ${path}`);
    if (path.startsWith('/drive/v1/files?')) return pages[new URL('https://x' + path).searchParams.get('page_token') ?? ''];
    return path.includes('fileCCCC0003') ? { code: 1061004, msg: 'forbidden' } : { code: 0 };
  };
  const run: Run = async (_u, text, params) => { calls.push([text, params]); return /drive_retired_take/.test(text) ? [{ file_token: 'fileAAAA0001' }, { file_token: 'fileCCCC0003' }, { file_token: 'fileGONE0004' }] : []; };
  const r = await driveReplacedCleanup(run, fake, 'fldReplaced01');
  ok(r.seen === 2 && r.deleted === 1 && r.failed === 1, '记下两份文件，删掉一份，一份删不掉', JSON.stringify(r));
  // 数组按 JSON 传（0615 修：不取类型的连接会把 JS 数组拼成「a,b」）
  ok(JSON.stringify(calls[0][1]) === JSON.stringify([JSON.stringify(['fileAAAA0001', 'fileCCCC0003'])]) && /jsonb_array_elements_text/.test(String(calls[0][0])), '只记文件，不记文件夹', JSON.stringify(calls[0]));
  ok(api.filter((x) => x.startsWith('DELETE')).join(';') === 'DELETE /drive/v1/files/fileAAAA0001?type=file;DELETE /drive/v1/files/fileCCCC0003?type=file', '只删到期且仍在「已替换」里的', api.join(';'));
  const done = calls.filter(([t]) => /drive_retired_done/.test(t)).map(([t, p]) => `${p[0]}:${/true/.test(t) ? 'ok' : 'fail'}`);
  ok(done.join(',') === 'fileAAAA0001:ok,fileCCCC0003:fail,fileGONE0004:ok', '不在文件夹里的不删、不再管；删不掉的记原因', done.join(','));
  // 列不全的不删
  const calls2: string[] = [];
  const r2 = await driveReplacedCleanup(async (_u, t) => { calls2.push(t); return []; }, async () => ({ code: 99991663, msg: 'token invalid' }), 'fldReplaced01');
  ok(r2.deleted === 0 && calls2.length === 0, '列不出文件夹的这一轮什么都不做');
  ok((await driveReplacedCleanup(run, fake, null)).seen === 0, '还没有「已替换」文件夹的不做'); }

console.log(bad ? `${bad} failed` : `card-act: all passed (${n})`); process.exit(bad ? 1 : 0);
