// Office Hour 与中心负责人的飞书日历（0775）：读忙闲、写日程、对回来。一律用中心负责人授权的身份，写在他本人的主日历上。
// 忙闲只存起止时刻；只改、只删正则自己建的日程（库里记着编号的）。数据库和飞书的调用由外面给，测试里换成假的
type Run = (uid: string | null, text: string, params: unknown[]) => Promise<any[]>;
export interface OfficeDeps {
  run: Run;
  auth: () => Promise<{ authorization: string } | null>;            // 中心负责人的凭据；没有授权的返回空
  feishu: (path: string, init: RequestInit) => Promise<any>;
  origin: string;                                                    // 对外地址，写进日程说明
}
export interface OfficeJob { meet_id: string; ver: number; act: 'upsert' | 'delete'; event_id: string | null; guest_name: string; guest_open_id: string | null /* on_ 开头的是 union_id（0811） */; unit: string | null; topic: string; draft_url: string | null; start_ts: number | string; end_ts: number | string }

const NO_AUTH = '没有中心负责人的飞书日历授权，或授权已失效';
const TIMEOUT_MS = 8000;   // 页面在等着，飞书慢的不一直等
const said = (r: any) => `飞书返回 ${r?.code ?? '无'}：${String(r?.msg ?? '').slice(0, 160)}`;
// 日程不在了：193001 没有这条，193003 已删除。只认编号，不按文字猜，免得把别的错当成取消
const gone = (r: any) => r?.code === 193001 || r?.code === 193003 || (r?.code === 0 && r?.data?.event?.status === 'cancelled');
const asker = (d: OfficeDeps, auth: { authorization: string }) => (path: string, method: string, body?: unknown) =>
  d.feishu(path, { method, headers: { ...auth, 'content-type': 'application/json; charset=utf-8' }, signal: AbortSignal.timeout(TIMEOUT_MS), ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    .catch((e) => ({ code: -1, msg: e?.name === 'TimeoutError' ? '等了太久没有回应' : String(e) }));
const rfc = (d: Date | string) => new Date(d).toISOString().replace(/\.\d+Z$/, 'Z');

// 忙碌时段：拒绝了的、已移除的不算。读不懂的一条都不放过（宁可报读不到，也不当成空闲）
export function officeBusy(r: any): { s: string; e: string }[] | null {
  if (r?.code !== 0) return null;
  const list = r.data?.freebusy_list ?? [];
  if (!Array.isArray(list)) return null;
  const out: { s: string; e: string }[] = [];
  for (const x of list) {
    if (x?.rsvp_status === 'decline' || x?.rsvp_status === 'removed') continue;
    const s = new Date(x?.start_time), e = new Date(x?.end_time);
    if (Number.isNaN(+s) || Number.isNaN(+e)) return null;
    if (+e > +s) out.push({ s: s.toISOString(), e: e.toISOString() });
  }
  return out;
}

// 读一次忙闲。maxAgeS 秒内刚读成过的不再读（页面反复打开时）
export async function officeRead(d: OfficeDeps, maxAgeS = 0): Promise<void> {
  const [t] = await d.run(null, 'select * from public.office_cal_target()', []);
  if (!t || (maxAgeS > 0 && Number(t.age_s) < maxAgeS)) return;
  const save = (busy: unknown, err: string | null) => d.run(null, 'select public.office_cal_save($1::text::uuid, $2::text::jsonb, $3::text)', [t.host_id, JSON.stringify(busy), err]);
  const auth = await d.auth().catch(() => null);
  if (!auth) { await save(null, NO_AUTH); return; }
  const ask = asker(d, auth);
  const me = await ask('/authen/v1/user_info', 'GET');
  if (me?.code !== 0 || !me.data?.open_id) { await save(null, said(me)); return; }
  const r = await ask('/calendar/v4/freebusy/list?user_id_type=open_id', 'POST',
    { time_min: rfc(t.from_at), time_max: rfc(t.to_at), user_id: String(me.data.open_id), include_external_calendar: true, only_busy: true, need_rsvp_status: true });
  const busy = officeBusy(r);
  await save(busy, busy ? null : r?.code === 0 ? '忙闲的格式不对' : said(r));
}

export function officeEventBody(t: OfficeJob, origin: string, create: boolean) {
  const at = (s: number | string) => ({ timestamp: String(s), timezone: 'Asia/Shanghai' });
  const body: Record<string, unknown> = {
    summary: `Office Hour · ${t.guest_name}`,
    description: [t.unit && `研究单元：${t.unit}`, `讨论：${t.topic}`, t.draft_url && `稿子：${t.draft_url}`, `${origin}/#/tasks/meet`].filter(Boolean).join('\n'),
    start_time: at(t.start_ts), end_time: at(t.end_ts), need_notification: false, visibility: 'private', reminders: [{ minutes: 15 }],
  };
  // 两个人谈稿子，不自动录制
  if (create) body.vchat = { vc_type: 'vc', meeting_settings: { auto_record: false } };
  return body;
}

async function eventsBase(ask: ReturnType<typeof asker>): Promise<{ base?: string; err?: string }> {
  const p = await ask('/calendar/v4/calendars/primary', 'POST', {});
  const id = p?.code === 0 ? p.data?.calendars?.[0]?.calendar?.calendar_id : null;
  return id ? { base: `/calendar/v4/calendars/${encodeURIComponent(String(id))}/events` } : { err: p?.code === 0 ? '没有找到中心负责人的主日历' : said(p) };
}

// 要写的逐条写：约了新建，改了修改，取消删除。没写成的由库里排下一次
export async function officeWrite(d: OfficeDeps): Promise<void> {
  const todo = (await d.run(null, 'select * from public.office_cal_todo()', [])) as OfficeJob[];
  if (!todo.length) return;
  const done = (t: OfficeJob, err: string | null, evId: string | null = null, url: string | null = null) =>
    d.run(null, 'select public.office_cal_done($1::text::uuid, $2::text::int, $3::text, $4::text::boolean, $5::text, $6::text, $7::text, $8::text::bigint, $9::text::bigint)',
      [t.meet_id, String(t.ver), t.act, String(!err), err, evId, url, String(t.start_ts), String(t.end_ts)]);
  const auth = await d.auth().catch(() => null);
  if (!auth) { for (const t of todo) await done(t, NO_AUTH); return; }
  const ask = asker(d, auth);
  const { base, err } = await eventsBase(ask);
  if (!base) { for (const t of todo) await done(t, err!); return; }
  for (const t of todo) {
    let evId = t.event_id, r: any, url: string | null = null;
    if (t.act === 'delete') {
      if (!evId) {
        // 新建的那一次没有回音，日程可能已经在了：用同一个去重键取回来再删
        r = await ask(`${base}?user_id_type=open_id&idempotency_key=${t.meet_id}`, 'POST', officeEventBody(t, d.origin, true));
        evId = r?.code === 0 ? String(r.data?.event?.event_id ?? '') || null : null;
        if (!evId) { await done(t, said(r)); continue; }
      }
      r = await ask(`${base}/${encodeURIComponent(evId)}?need_notification=false`, 'DELETE');
      await done(t, r?.code === 0 || gone(r) ? null : said(r), evId);
      continue;
    }
    let again = '';
    if (evId) {
      r = await ask(`${base}/${encodeURIComponent(evId)}`, 'PATCH', officeEventBody(t, d.origin, false));
      if (gone(r)) { evId = null; again = `-${t.ver}`; }   // 已经不在了：换一个去重键重建
    }
    if (!evId) {
      r = await ask(`${base}?user_id_type=open_id&idempotency_key=${t.meet_id}${again}`, 'POST', officeEventBody(t, d.origin, true));
      const ev = r?.code === 0 ? r.data?.event : null;
      evId = ev?.event_id ? String(ev.event_id) : null;
      if (!evId) { await done(t, r?.code === 0 ? '飞书没有给日程编号' : said(r)); continue; }
      url = typeof ev.vchat?.meeting_url === 'string' ? ev.vchat.meeting_url : null;
      // 去重取回的是早先那一条，时间可能是改之前的
      if (ev.start_time?.timestamp && String(ev.start_time.timestamp) !== String(t.start_ts)) r = await ask(`${base}/${encodeURIComponent(evId)}`, 'PATCH', officeEventBody(t, d.origin, false));
    }
    if (r?.code !== 0) { await done(t, said(r), evId, url); continue; }
    if (!t.guest_open_id) { await done(t, '日程已写入；成员没有飞书编号，没能加为参会人', evId, url); continue; }
    const a = await ask(`${base}/${encodeURIComponent(evId)}/attendees?user_id_type=${t.guest_open_id.startsWith('on_') ? 'union_id' : 'open_id'}`, 'POST', { attendees: [{ type: 'user', user_id: t.guest_open_id, is_optional: false }], need_notification: false });
    await done(t, a?.code === 0 ? null : `日程已写入，成员没有加为参会人：${said(a)}`, evId, url);
  }
}

// 对回来：在飞书上删掉的，预约跟着取消；改了时间的，跟着改
export async function officeWatch(d: OfficeDeps): Promise<void> {
  const list = await d.run(null, 'select * from public.office_cal_watch()', []);
  if (!list.length) return;
  const auth = await d.auth().catch(() => null);
  if (!auth) return;
  const ask = asker(d, auth);
  const { base } = await eventsBase(ask);
  if (!base) return;
  for (const w of list) {
    const r = await ask(`${base}/${encodeURIComponent(w.event_id)}`, 'GET');
    const ev = r?.data?.event, s = ev?.start_time?.timestamp, e = ev?.end_time?.timestamp;
    if (!gone(r) && (r?.code !== 0 || !/^\d+$/.test(String(s)) || !/^\d+$/.test(String(e)))) continue;   // 没读成、改成了全天的，不动
    await d.run(null, 'select public.office_cal_seen($1::text::uuid, $2::text, $3::text::boolean, $4::text::bigint, $5::text::bigint)', [w.meet_id, w.event_id, String(gone(r)), gone(r) ? null : String(s), gone(r) ? null : String(e)]);
  }
}

// 办理前后要碰日历的几个操作：读页面和约之前先读一次忙闲，约了、改了、取消了当场写进去（没写成的由定时同步再试）
export const OFFICE_FN = new Set(['office_refresh', 'office_book', 'office_move', 'office_cancel', 'dmeet_close']);
export async function officeAround<T>(d: OfficeDeps, uid: string, fn: string, call: () => Promise<T>): Promise<T> {
  const live = async (age: number) => { await officeRead(d, age).catch((e) => console.error('读 Office Hour 忙闲', e)); };
  if (fn === 'office_refresh') { const r = await call(); await live(60); return r; }
  if (fn === 'office_book' || fn === 'office_move') { await d.run(uid, 'select public.office_refresh()', []); await live(0); }
  const r = await call();
  await officeWrite(d).catch((e) => console.error('写 Office Hour 日程', e));
  return r;
}
