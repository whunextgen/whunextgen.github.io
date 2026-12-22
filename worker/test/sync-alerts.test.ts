// Zoom 凭证归类、按会议实例读参会人和逐字稿、飞书应用凭证上报（0685，议题 #273、#274）。HTTP 和库都用假的，只用虚构数据
import { zoomToken, zoomFail, zoomUuidPath, zoomReader, feishuToken, healthCheck } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string, extra: unknown = '') => { n++; if (!c) { bad++; console.log('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)); } };
const res = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const cfg = { ZOOM_ACCOUNT_ID: 'demo', ZOOM_CLIENT_ID: 'demo', ZOOM_CLIENT_SECRET: 'demo' };
const net = (fn: () => Response) => (async () => fn()) as unknown as typeof fetch;

// ---------- 凭证 ----------
ok((await zoomToken({}) as any).kind === 'missing', '没配');
ok((await zoomToken(cfg, net(() => res({ reason: 'Invalid client_id or client_secret', error: 'invalid_client' }, 400))) as any).kind === 'expired', '无效');
ok((await zoomToken(cfg, net(() => res('busy', 503))) as any).kind === null && (await zoomToken(cfg, net(() => { throw new Error('x'); })) as any).kind === null, 'Zoom 出错、连不上：不算凭证问题');
ok((await zoomToken(cfg, net(() => res({ access_token: 'demo-token' }))) as any).token === 'demo-token', '取到');
ok(zoomFail(401, { code: 124, message: 'Invalid access token.' }).kind === 'expired', '124');
ok(zoomFail(400, { code: 4711, message: 'Invalid access token, does not contain scopes:[report:read].' }).kind === 'forbidden', '缺权限');
ok(zoomFail(400, { code: 200, message: 'You do not have permission to access report.' }).kind === 'forbidden', '付费版才有');
ok(zoomFail(404, { code: 3001, message: 'Meeting does not exist' }).kind === null && zoomFail(429, {}).kind === null && zoomFail(null, null).kind === null, '会议不存在、限流、断网不告警');
ok(zoomUuidPath('abc==') === 'abc%3D%3D' && zoomUuidPath('/a//b==') === encodeURIComponent(encodeURIComponent('/a//b==')), '编号里有斜杠的编码两次');

// ---------- 按实例读 ----------
const ev = { event_id: '11111111-1111-1111-1111-111111111111', zoom_id: '89971825322', from_ts: Date.parse('2026-12-10T10:00:00Z') / 1000, to_ts: Date.parse('2026-12-10T15:00:00Z') / 1000 };
const vtt = (s: string) => `WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n${s}\n`;
function world(over: Record<string, () => Response> = {}) {
  const urls: string[] = [], saved: any[][] = [], claims: any[] = [];
  const go = (async (u: any) => {
    const p = String(u).replace('https://api.zoom.us/v2', ''); urls.push(p);
    for (const [k, f] of Object.entries(over)) if (p.includes(k)) return f();
    if (p.endsWith('/instances')) return res({ meetings: [{ uuid: 'old==', start_time: '2026-12-03T12:00:00Z' }, { uuid: 'new1==', start_time: '2026-12-10T12:00:00Z' }, { uuid: 'new2==', start_time: '2026-12-10T12:40:00Z' }] });
    if (p.includes('new1') && p.includes('participants')) return res({ participants: [{ name: '虚构甲', user_email: 'a@example.test' }] });
    if (p.includes('new2') && p.includes('participants')) return res({ participants: [{ name: '虚构乙' }] });
    if (p.includes('new1') && p.includes('recordings')) return res({ share_url: 'https://zoom.example/rec1', recording_files: [{ file_type: 'TRANSCRIPT', download_url: 'https://zoom.example/t1' }] });
    if (p.includes('new2') && p.includes('recordings')) return res({ share_url: 'https://zoom.example/rec2', recording_files: [{ file_type: 'TRANSCRIPT', download_url: 'https://zoom.example/t2' }] });
    if (p.endsWith('/t1')) return res(vtt('虚构甲：上半场'));
    if (p.endsWith('/t2')) return res(vtt('虚构乙：下半场'));
    return res({ code: 3001, message: 'not found' }, 404);
  }) as unknown as typeof fetch;
  const run = async (_u: any, sql: string, p: unknown[]) => {
    if (sql.includes('zoom_instance_claim')) { const l = JSON.parse(String(p[1])); claims.push(l); return [{ uuids: l.length ? '{new1==,new2==}' : '{}' }]; }
    if (sql.includes('zoom_instance_save')) saved.push(p);
    return [{}];
  };
  return { urls, saved, claims, r: zoomReader('demo-token', run as any, go) };
}
{ const w = world(); const a = await w.r.attendance(ev, true);
  ok(a.names.join() === '虚构甲,虚构乙' && a.link === 'https://zoom.example/rec1' && !a.fail, '同一场开了两次的都算，录制取第一次', a);
  ok(!w.urls.some((u) => u.includes('old') || /\/report\/meetings\/89971825322\//.test(u)), '不读别场的，也不按会议号读', w.urls);
  ok(w.claims[0].length === 3 && w.saved.length === 2 && w.saved[0][1] === 'new1==', '按实例编号存', w.saved);
  const t = await w.r.transcript(ev);
  ok(t.body === '[0:01] 虚构甲：上半场\n[0:01] 虚构乙：下半场', '两次的逐字稿按先后接起来', t); }
// 半场还没转写好：先不交，下次再试
{ const w = world({ 'new2%3D%3D/recordings': () => res({ recording_files: [{ file_type: 'MP4', download_url: 'x' }] }) }); const t = await w.r.transcript(ev);
  ok(t.body === null && /还没有生成逐字稿/.test(t.note), '缺一半不交', t); }
// 没有列实例的权限：按会议号读，只认这场会时段以内的
{ const denied = () => res({ code: 4711, message: 'does not contain scopes' }, 400);
  const w = world({ '/instances': denied, '/report/meetings/89971825322/': () => res({ participants: [{ name: '虚构甲', join_time: '2026-12-10T12:00:00Z' }, { name: '虚构上周', join_time: '2026-12-03T12:00:00Z' }] }),
    '/meetings/89971825322/recordings': () => res({ start_time: '2026-12-17T12:00:00Z', share_url: 'https://zoom.example/next', recording_files: [{ file_type: 'TRANSCRIPT', download_url: 'https://zoom.example/t1' }] }) });
  const a = await w.r.attendance(ev, true);
  ok(a.names.join() === '虚构甲' && a.link === null && a.fail === null && /按会议号和时段/.test(a.note), '别的场次的人和录制不混进来', a);
  const t = await w.r.transcript(ev);
  ok(t.body === null && /不是这一场的/.test(t.note), '别场的逐字稿不要', t); }
{ const denied = () => res({ code: 4711, message: 'does not contain scopes' }, 400);
  const a = await world({ '/instances': denied, '/report/': denied }).r.attendance(ev, true);
  ok(a.fail?.kind === 'forbidden' && /权限/.test(a.note), '读不到参会报告的：报权限不够', a); }
{ const a = await world({ '/instances': () => res({ meetings: [] }) }).r.attendance(ev, true);
  ok(a.fail === null && !a.names.length && /还没有找到/.test(a.note), '还没有开会记录', a); }

// ---------- 飞书应用凭证 ----------
{ const calls: unknown[][] = []; let dbDown = false;
  const run = (async (_u: any, _s: string, p: unknown[]) => { if (dbDown) throw new Error('db'); calls.push(p); return [{}]; }) as any;
  const good = net(() => res({ code: 0, tenant_access_token: 'demo' })), no = net(() => res({ code: 10014, msg: 'app secret invalid' }));
  ok(await feishuToken({} as any, run, good) === 'demo' && calls.length === 1 && calls[0][0] === true, '第一次取到：报一次正常');
  await feishuToken({} as any, run, good); ok(calls.length === 1, '一直正常不重复报');
  ok(await feishuToken({} as any, run, no) === null && calls.length === 2 && calls[1][0] === false && String(calls[1][1]).includes('10014'), '取不到：报原因', calls);
  await feishuToken({} as any, run, no); ok(calls.length === 3, '每次取不到都报');
  await feishuToken({} as any, run, good); ok(calls.length === 4 && calls[3][0] === true, '恢复时报一次');
  dbDown = true; ok(await feishuToken({} as any, run, no) === null, '库写不进也不抛错'); }
{ const h = (feishu_down: string | null) => (async () => [{ role: 'app_api', me: 0, h: { cron_fresh: true, feishu_down } }]) as any;
  const [a, sa] = await healthCheck({} as any, h('2026-12-10T10:00:00Z')); const [b] = await healthCheck({} as any, h(null));
  ok(a.feishu === false && a.ok === true && sa === 200 && b.feishu === true, '/health 写明飞书凭证，不影响 ok', [a, b]); }
console.log(bad ? `${bad} failed` : `sync-alerts: all passed (${n})`); process.exit(bad ? 1 : 0);
