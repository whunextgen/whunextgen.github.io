import { go as navTo } from './bridge';
import { useEffect, useRef, useState } from 'react';
import { rpc, useViews, type Me, type PeoplePick } from './api';
import { usePoll } from './poll';
import { ActionDialog } from './ui';
import { day } from './base';
import { ActHost, Button, Card, Empty, Input, Loading, SectionHead, type Act as KitAct } from './native/kit';
import { FileIcon } from './native/icons';
import { PastCouncil } from './motion';
import { t, tn, LOCALE } from './i18n';
import { Legacy } from '@/components/legacy';

// 会议现场（旧地址 #/live/<会议>）：研讨会、财务人事会换到 #/meeting/<排期>（native/meet）；讲座、自建会议在这一页签到、写纪要。
export interface Meeting { id: string; kind: 'lecture' | 'seminar' | 'council' | 'training' | 'other' | 'finance'; seminar: string | null; seminar_name: string | null; held_on: string; title: string | null;
  host_name: string | null; started_at: string | null; ended_at: string | null; open: boolean; code: string | null; code_until: string | null; minutes_link: string | null; can_run: boolean;
  present: number; leave: number; absent: number; my_status: 'present' | 'leave' | 'absent' | null; my_made_up: boolean | null; roll: { name: string; status: string; made_up: boolean }[] | null }
type Act = KitAct & { label: string };
const KIND: Record<Meeting['kind'], string> = { lecture: t('周日讲座'), seminar: t('主题研讨会'), council: t('联席会议'), training: t('训练课程'), other: t('自建会议'), finance: t('财务人事会议') };
type Sync = { id: string; feishu_no: string | null; zoom_id: string | null; sync_note: string | null; synced_at: string | null; sync_unmatched: string[] | null };
export const meetingName = (m: Meeting) => m.kind === 'seminar' ? t('{0}主题研讨会', { 0: m.seminar_name ?? '' }) : m.title ?? KIND[m.kind];

// set：财务人事会的会议设置（纪要、飞书和 Zoom 会议、撤销开会、认领名字）；不带的换到幻灯页
export function LivePage({ id, set }: { id: string; me: Me; set?: boolean }) {
  const { data, error, reload } = useViews<{ m: Meeting[]; people: PeoplePick[]; sync: Sync[] }>({ m: ['meeting', { id }], people: ['people_pick'], sync: ['meeting_sync', { id }] }, id);
  const [act, setAct] = useState<Act | null>(null);
  // 现场每 15 秒刷新一次，签到人数跟着更新
  // 页面在后台不刷新，回到页面立即刷新；选人名单不随现场变化，不在轮询里重取（12-14）
  usePoll(() => reload(['m', 'sync']), 15000);
  // 告诉外层这是哪类会，侧栏按类别高亮（#78）
  const liveKind = data?.m[0]?.kind;
  useEffect(() => { if (liveKind) window.dispatchEvent(new CustomEvent('live-kind', { detail: liveKind })); }, [liveKind]);
  if (!data) return <Loading error={error} />;
  const m = data.m[0];
  if (!m) return <Empty>{t('会议不存在。')}</Empty>;
  if (m.kind === 'seminar' || (m.kind === 'finance' && !set)) return <ToMeeting event={id} />;
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  return (
    <div className="space-y-6 py-4">
      <LiveSignBar m={m} reload={reload} show={!m.can_run} />
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-4 p-6">
          <div className="text-sub text-muted-foreground">{KIND[m.kind]} · {day(m.held_on)}{m.host_name ? t(' · 开会 {host_name}', { host_name: m.host_name }) : ''}</div>
          <h1 className="text-stage font-bold tracking-tight break-words">{meetingName(m)}</h1>
        </Card>
        <section className="flex flex-col gap-3 rounded-xl bg-brand p-6 text-white">
          <div className="flex flex-wrap justify-between gap-2 text-sub"><span>{m.open ? t('签到码') : t('已散会')}</span><span>{m.open && m.code_until ? t('{0} 前有效', { 0: new Date(m.code_until).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' }) }) : m.ended_at ? new Date(m.ended_at).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', hour12: false }) : ''}</span></div>
          <div className="mt-auto text-code font-bold tabular-nums">{m.open ? (m.code ?? '····') : '—'}</div>
          <div className="flex items-baseline justify-between gap-2 border-t border-white/50 pt-3"><span className="text-sub">{t('已签到')}</span><b className="text-title font-semibold tabular-nums">{m.present} {t('人')}</b></div>
          <p className="text-small">{t('在正则「任务面板」点「签到」输入签到码，线上线下同等计入。')}</p>
        </section>
      </div>

      {m.kind === 'council' && <Legacy><div className="ir"><div className="ir-bento"><PastCouncil meetingId={m.id} /></div></div></Legacy>}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <section>
          <SectionHead note={<>{m.present} {t('人')}</>}>{t('签到名单')}</SectionHead>
          {!m.roll ? <Empty>{t('名单由开会的人查看。')}{t('本人：{0}', { 0: m.my_status === 'present' ? t('已签到') : t('未签到') })}</Empty>
            : m.roll.length === 0 ? <Empty>{t('还没有人签到。')}</Empty>
            : <Card className="flex flex-wrap gap-x-4 gap-y-2 text-body">{m.roll.filter((r) => r.status === 'present').map((r, i) => <span key={i}>{r.name}</span>)}</Card>}
        </section>
        <section>
          <SectionHead note={m.open ? t('开会中') : t('已散会')}>{t('纪要')}</SectionHead>
          <Card className="space-y-4">
          <MinutesBody eventId={m.id} link={m.minutes_link} canRun={m.can_run} setAct={setAct} />
          {m.can_run && (data.sync[0]?.sync_unmatched ?? []).length > 0 && <div className="text-sub text-muted-foreground">{t('Zoom 参会名单里对不上中台账号的：')}<div className="mt-2 flex flex-wrap gap-2">{(data.sync[0]?.sync_unmatched ?? []).map((n) => <Button key={n} size="sm" onClick={() => setAct({ title: t('认领：{n}', { n }), label: t('认领'),
            hint: t('选出这个名字对应的成员，即为其签到；以后 Zoom 上用这个名字的自动对上。'), fields: [{ name: 'user', label: t('成员'), options: people.map((p): [string, string] => [p.id, p.name]) }], run: (v) => rpc('claim_name', { event: m.id, name: n, user: v.user }) })}>{n}</Button>)}</div></div>}
          {m.can_run && (() => { const sy = data.sync[0]; return <p className="text-small text-muted-foreground">
            {sy?.zoom_id ? t('Zoom 会议：{zoom_id}。散会后中台读 Zoom 的参会报告，按邮箱、姓名对上的自动签到，对不上的在下面认领。', { zoom_id: sy.zoom_id }) : <>{tn('飞书会议：{0}。中台每 5 分钟读一次飞书会议的参会名单，线上参会的自动签到。', { 0: sy?.feishu_no ? `${sy.feishu_no.slice(0, 3)} ${sy.feishu_no.slice(3, 6)} ${sy.feishu_no.slice(6)}` : t('未填（加在中心日历上的飞书会议会自动找到）') })}</>}{t('会后读到录制即挂上链接。')}
            {sy?.synced_at && <><br />{tn('上次同步 {0}：', { 0: new Date(sy.synced_at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' }) })}{sy.sync_note}</>}</p>; })()}
          {m.can_run && <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setAct({ title: t('填飞书会议'), label: t('保存'), hint: t('粘贴飞书会议链接或 9 位会议号。会议请开录制。'), fields: [{ name: 'link', label: t('飞书会议链接或会议号'), required: false, value: data.sync[0]?.feishu_no ?? '' }], run: (v) => rpc('set_feishu_meeting', { event: m.id, link: v.link || null }) })}>{data.sync[0]?.feishu_no ? t('改飞书会议') : t('填飞书会议')}</Button>
            <Button size="sm" onClick={() => setAct({ title: t('填 Zoom 会议'), label: t('保存'), hint: t('粘贴 Zoom 会议链接或会议号。会议请开云录制。'), fields: [{ name: 'link', label: t('Zoom 会议链接或会议号'), required: false, value: data.sync[0]?.zoom_id ?? '' }], run: (v) => rpc('set_zoom_meeting', { event: m.id, link: v.link || null }) })}>{data.sync[0]?.zoom_id ? t('改 Zoom 会议') : t('填 Zoom 会议')}</Button>
            {m.open && !m.present && !(m.roll ?? []).length && !m.minutes_link && <Button size="sm" onClick={() => setAct({ title: t('撤销开会：{0}', { 0: meetingName(m) }), label: t('撤销开会'),
              hint: t('开会以后还没有人签到、没有纪要、没有记入质疑的，可以撤销，回到开会前：排期的那一场回到已排期，到点重新开会；误点补建的临时场次一并删掉。已经签到、写了纪要、记入质疑或已到开会时间的不能撤销。'),
              fields: [], run: () => rpc('undo_meeting_open', { event: m.id }) })}>{t('撤销开会')}</Button>}
            {m.open && m.kind !== 'finance' && <Button size="sm" kind="danger" onClick={() => setAct({ title: t('散会：{0}', { 0: meetingName(m) }), label: t('散会'), danger: true,
              hint: t('签到码随即作废。'), fields: [], run: () => rpc('end_meeting', { event: m.id }) })}>{t('散会')}</Button>}
          </div>}
          </Card>
        </section>
      </div>
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// 旧地址 #/rehearse/<排期>：换到新页的彩排
export function RehearsalPage({ id }: { id: string }) {
  useEffect(() => { navTo(`#/meeting/${id}?rehearse=1`, true); }, [id]);
  return <Loading />;
}
// 旧地址 #/live/<会议> 是研讨会、财务人事会的：换到这一场的新页（签到卡片、日历里的链接照旧能用）
function ToMeeting({ event }: { event: string }) {
  const { data, error } = useViews<{ m: { id: string }[] }>({ m: ['meeting_page', { event_id: event }] }, event);
  const to = data?.m[0]?.id;
  useEffect(() => { if (to) navTo(`#/meeting/${to}`, true); }, [to]);
  return data && !to ? <Empty>{t('会议不存在。')}</Empty> : <Loading error={error} />;
}

// 在会场自动签到（0271）：页面可见时每 30 秒报一次，隐藏、离开时报一次；累计满规定分钟数由服务端签到。时长只按服务端时间算
type Presence = { open: boolean; seconds: number; need: number; signed: boolean; just?: boolean; at: number };
function beat(id: string, visible: boolean, keepalive = false) {
  return fetch(`/api/rpc/live_heartbeat`, { method: 'POST', credentials: 'same-origin', keepalive, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: id, visible }) })
    .then((r) => r.json()).then((b) => b?.result as Omit<Presence, 'at'> | undefined).catch(() => undefined);
}
export function usePresence(id: string, active: boolean, onSigned: () => void) {
  const [p, setP] = useState<Presence | null>(null);
  const signed = useRef(onSigned); signed.current = onSigned;
  useEffect(() => {
    if (!active) return;
    let off = false;
    const send = async (visible: boolean) => { const r = await beat(id, visible); if (off || !r) return; setP({ ...r, seconds: Number(r.seconds), at: Date.now() }); if (r.just) signed.current(); };
    const tick = () => { if (document.visibilityState === 'visible') send(true); };
    const vis = () => send(document.visibilityState === 'visible');
    tick();
    const tv = setInterval(tick, 30000);
    document.addEventListener('visibilitychange', vis);
    const leave = () => { beat(id, false, true); };
    window.addEventListener('pagehide', leave);
    return () => { off = true; clearInterval(tv); document.removeEventListener('visibilitychange', vis); window.removeEventListener('pagehide', leave); beat(id, false, true); };
  }, [id, active]);
  return p;
}
// 每一页顶上的签到条：还没签到时显示倒计时和签到码输入；签到后显示「已签到」一会儿再收起（#203）
export function LiveSignBar({ m, reload, show }: { m: Meeting; reload: () => void; show: boolean }) {
  const mine = m.my_status === 'present';
  const [justSigned, setJust] = useState(false);
  const p = usePresence(m.id, m.open && !mine, () => { setJust(true); reload(); setTimeout(() => setJust(false), 4000); });
  const [code, setCode] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const [, setNow] = useState(0);
  useEffect(() => { const tv = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(tv); }, []);
  if (!show || !m.open) return null;
  if (mine || justSigned) return justSigned ? <div className="rounded-xl bg-fill px-4 py-3 text-body font-semibold" role="status">{t('已签到')}</div> : null;
  const left = p?.open ? Math.max(0, p.need - p.seconds - (document.visibilityState === 'visible' ? Math.min(30, (Date.now() - p.at) / 1000) : 0)) : null;
  const go = async () => {
    if (!/^\d{4}$/.test(code.trim())) { setMsg(t('请输入四位签到码')); return; }
    setBusy(true); setMsg('');
    try { await rpc('check_in', { code: code.trim() }); setJust(true); reload(); setTimeout(() => setJust(false), 4000); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return <div className="flex flex-wrap items-center gap-3 rounded-xl bg-fill px-4 py-3 text-body" role="region" aria-label={t('签到')}>
    <b className="min-w-0 flex-1 basis-64 font-semibold">{left != null ? t('已在会场，再 {0} 分钟自动签到；也可以输入签到码（在共享屏幕第一页）', { 0: Math.max(1, Math.ceil(left / 60)) }) : t('还没签到：签到码在共享屏幕第一页')}</b>
    <Input className="w-32" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown={(e) => e.key === 'Enter' && go()} inputMode="numeric" maxLength={4} placeholder={t('四位签到码')} aria-label={t('四位签到码')} />
    <Button disabled={busy} onClick={go}>{t('签到')}</Button>{msg && <span role="alert" className="w-full text-sub text-bad">{msg}</span>}
  </div>;
}

// 签到、自建会议：放在「任务面板」。出勤只记签到（0253）
export function SignIn({ onDone }: { onDone?: () => void }) {
  const { data, reload } = useViews<{ ms: Meeting[] }>({ ms: ['meeting'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return null;
  const open = data.ms.filter((m) => m.open);
  return (
    <div className="ir-acts" style={{ alignItems: 'center' }}>
      {/* 有会正在开、本人还没签到的：签到按钮放大、写上会名（#203） */}
      {(() => { const todo = open.filter((m) => m.my_status !== 'present' && !m.can_run);
        const dialog = () => setAct({ title: todo.length ? t('签到：{0}', { 0: todo.map(meetingName).join(t('、')) }) : t('签到'), label: t('签到'),
          hint: open.length ? t('签到码在会上共享屏幕的第一页（开会的人共享的正则会议现场页）。正在开的会：{0}。', { 0: open.map(meetingName).join(t('、')) }) : t('现在没有正在开的会。'), fields: [{ name: 'code', label: t('四位签到码') }],
          run: (v) => rpc('check_in', { code: v.code }) });
        return todo.length ? <button className="signin-hot" onClick={dialog}>{t('签到 ·')} {todo.map(meetingName).join(t('、'))}</button> : <button className="sm" onClick={dialog}>{t('签到')}</button>; })()}
      <button className="sm ghost" onClick={() => setAct({ title: t('自建会议'), label: t('开会'), hint: t('自己组织的会也可以在正则上开：有签到码，可以挂飞书或 Zoom 会议自动签到，散会后挂纪要。自建会议只作记录，不计入日常任务。'),
        fields: [{ name: 'title', label: t('题目') }], run: async (v) => { const id = await rpc('open_meeting', { kind: 'other', seminar: null, title: v.title }); navTo(`#/live/${id}`); } })}>{t('自建会议')}</button>
      {open.map((m) => <a key={m.id} className="sm" href={`#/live/${m.id}`}>{tn('正在开：{0} →', { 0: meetingName(m) })}</a>)}
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(() => { reload(); onDone?.(); })} onClose={() => setAct(null)} />}
    </div>
  );
}

// 开会：放在「阶段稿与质疑」页的研讨会和出勤一节
export function OpenMeeting({ kind, seminar, label }: { kind: 'lecture' | 'seminar' | 'finance'; seminar?: string; label: string }) {
  const [err, setErr] = useState('');
  return <><Button size="sm" onClick={async () => { setErr(''); try { const id = await rpc('open_meeting', { kind, seminar: seminar ?? null, title: null }); navTo(`#/live/${id}`); } catch (e) { setErr((e as Error).message); } }}>{label}</Button>{err && <span role="alert" className="ml-2 text-small text-bad">{err}</span>}</>;
}

// 纪要（0382）：链接加正文。开会的人写
interface Minutes { id: string; link: string | null; body: string | null; updated_by_name: string | null; updated_at: string; can_edit: boolean }
function MinutesBody({ eventId, link, canRun, setAct }: { eventId: string; link: string | null; canRun: boolean; setAct: (a: Act) => void }) {
  const { data } = useViews<{ mm: Minutes[] }>({ mm: ['meeting_minutes', { id: eventId }] }, `mm-${eventId}`);
  const mm = data?.mm[0];
  const href = mm?.link ?? link;
  return <>
    {href ? <Button size="sm" href={href}><FileIcon aria-hidden />{t('飞书妙记或录屏')}</Button> : !mm?.body && <p className="text-sub text-muted-foreground">{t('会后写纪要：挂上飞书妙记或录屏的链接，写下要点和决定。')}</p>}
    {mm?.body && <div className="text-body break-words whitespace-pre-wrap">{mm.body}<span className="mt-1 block text-small text-muted-foreground">{t('{0} 写于 {1}', { 0: mm.updated_by_name ?? '—', 1: day(mm.updated_at) })}</span></div>}
    {canRun && <div><Button size="sm" onClick={() => setAct({ title: t('写纪要'), label: t('保存'),
      hint: t('看得到这场会的人都看得到纪要。'),
      fields: [{ name: 'link', label: t('飞书妙记或录屏的链接（选填）'), required: false, value: href ?? '' }, { name: 'body', label: t('纪要正文（选填）'), type: 'area', required: false, value: mm?.body ?? '' }],
      run: (v) => rpc('set_meeting_minutes', { event: eventId, link: v.link || null, body: v.body || null }) })}>{mm?.body || href ? t('改纪要') : t('写纪要')}</Button></div>}
  </>;
}
