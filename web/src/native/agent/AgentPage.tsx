// 智能体（12-23 铺开）：左边是连接、令牌、记录、说明，令牌一个一行，点一个右边就是它。地址 /agent/<link|log|doc>、/agent/token[/<令牌>]。令牌和 Aldine 授权的办法与原来相同。
import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { aldineDisconnect, createToken, getResult, rpc, useViews, type Me } from '../../api';
import { can, day, type Field } from '../../ui';
import { t } from '../../i18n';
import { WHY, type Conn } from '../../aldine-connect';
import { ActDialog, Loading, notify } from '../kit';
import { FormSheet } from '../controls';
import { Group, GroupRow, Note } from '../group';
import { Blank, Btn, Facts, PaneHead, SectionHead } from '../split';
import { DataTable } from '../table';
import { ActRow, DirPage, Main, Mini } from '../dir';
import { DocPane } from './DocPane';

interface ApiToken { scope?: string; id: string; user_id: string; user_name: string; name: string; tail: string; can_write: boolean; created_at: string; expires_at: string; last_used_at: string | null; calls: number; revoked_at: string | null; mine: boolean; live: boolean }
interface ApiCall { id: number; token_name: string; user_name: string; action: string; ok: boolean; error: string | null; at: string; mine: boolean }
interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
const time = (v: string | null) => (v ? v.slice(0, 16).replace('T', ' ') : '—');
const copy = (v: string) => { navigator.clipboard?.writeText(v).then(() => notify.ok(t('已复制')), () => notify.err(new Error(t('没有复制成功，请手动选中复制。')))); };

export function NativeAgent({ me, route }: { me: Me; route: string }) {
  const { data, error, reload } = useViews<{ tokens: ApiToken[]; calls: ApiCall[] }>({ tokens: ['api_token'], calls: ['api_call'] });
  const [, , seg = '', tap = ''] = route.split('?')[0].split('/');
  const [act, setAct] = useState<Act | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [all, setAll] = useState(false);   // 管账号的人可以切到全部成员，默认只看本人
  // 本人的 Aldine 连接：接口只带回代号，不认识的给通用提示
  const [conn, setConn] = useState<Conn | null>(null);
  const [connErr, setConnErr] = useState('');
  const [msg] = useState(() => { const m = new URLSearchParams(location.search).get('aldine'); if (m) history.replaceState(null, '', location.pathname + location.hash); return m; });
  const loadConn = () => getResult<Conn>('/api/aldine/connection').then((x) => { setConn(x); setConnErr(''); }, (e) => setConnErr(e.message));
  useEffect(() => { loadConn(); }, []);

  const own = data?.tokens.find((x) => x.mine && x.live);
  const createAct: Act = { title: t('新建令牌'), label: t('生成'), hint: t('智能体凭令牌以你的身份办事，权限不超过你本人。令牌只显示一次；每人最多同时持有 5 个。'),
    fields: [{ name: 'name', label: t('用途（例如：本人的 Claude）') },
      { name: 'write', label: t('权限'), options: [['false', t('只读：只能查数据')], ['true', t('可写：可以办理业务')]], value: 'false' },
      { name: 'days', label: t('有效期'), options: [['30', t('30 天')], ['90', t('90 天')], ['365', t('一年')]], value: '90' },
      { name: 'scope', label: t('访问范围'), options: [['full', t('本人现有权限')], ['mail_sync', t('后台同步：仅导入邮件和附件、推进同步进度')], ['mail_delivery', t('后台投递：仅发送人事已确认的邀约队列')]], value: 'full' }],
    run: async (v) => { setFresh(await createToken(v.name, v.write === 'true', Number(v.days), v.scope)); } };
  if (!data) return <Loading error={error} />;

  const admin = can(me, 'user.manage'), cmd = (k: string) => t('claude mcp add --transport http clain {url} --header "Authorization: Bearer 令牌"', { url: `${location.origin}/mcp` }).replace(/令牌|token(?="$)/, k);
  const tokens = data.tokens.filter((x) => all || x.mine).sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.live) - Number(a.live) || b.created_at.localeCompare(a.created_at));
  const calls = data.calls.filter((c) => all || c.mine).slice(0, 100);
  const state = (x: ApiToken) => (x.revoked_at ? t('已停用') : x.live ? t('有效') : t('已过期'));
  const one = tap ? data.tokens.find((x) => x.id === tap) : undefined, make = () => setAct(createAct);
  const wideSwitch = admin ? <Mini onClick={() => setAll(!all)}>{all ? t('只看本人') : t('看全部成员')}</Mini> : undefined;
  const linked = conn && conn.state !== 'none', connState = conn?.state === 'active' ? t('已连接') : conn?.state === 'error' ? t('须重新连接') : t('未连接');
  const scope = (x: ApiToken) => (!x.scope || x.scope === 'full' ? t('本人现有权限') : x.scope === 'mail_sync' ? t('邮件后台同步') : x.scope === 'mail_delivery' ? t('邮件后台投递') : t('邮件智能抽取'));
  const stop = (x: ApiToken) => setAct({ title: t('停用令牌：{name}', { name: x.name }), label: t('停用'), danger: true, fields: [], hint: t('停用后使用这个令牌的智能体立即不能再访问，不可恢复。'), run: () => rpc('revoke_api_token', { id: x.id }) });
  const callTable = (rows: ApiCall[], who: boolean) => (rows.length === 0 ? <Blank action={<Btn href="#/agent/link">{t('看怎样连接')}</Btn>}>{t('还没有操作记录。')}</Blank>
    : <DataTable label={t('操作记录')} rows={rows} id={(c) => String(c.id)} initial={['at', 'desc']} cols={[
      { key: 'act', label: t('操作'), main: true, cell: (c) => <><code className="text-sub">{c.action}</code>{!c.ok && c.error && <span className="block text-small text-muted-foreground">{c.error}</span>}</>, sort: (c) => c.action },
      ...(who ? [{ key: 'who', label: t('成员'), cell: (c: ApiCall) => c.user_name, sort: (c: ApiCall) => c.user_name }] : []), { key: 'tok', label: t('令牌'), wide: true, cell: (c) => c.token_name, sort: (c) => c.token_name },
      { key: 'ok', label: t('结果'), cell: (c) => (c.ok ? t('成功') : <span className="text-bad">{t('未办成')}</span>), sort: (c) => Number(c.ok) }, { key: 'at', label: t('时间'), right: true, cell: (c) => time(c.at), sort: (c) => c.at },
    ]} phone={(c) => ({ title: <code>{c.action}</code>, sub: [time(c.at), who && c.user_name, c.token_name, !c.ok && c.error].filter(Boolean).join(' · '), value: c.ok ? t('成功') : <span className="text-bad">{t('未办成')}</span> })} />);
  const live = data.tokens.filter((x) => x.mine && x.live).length;

  const link = <div id="aldine-mcp"><PaneHead title={t('连接')} />
    {msg && <Note title={msg === 'ok' ? t('已连接 Aldine。') : Object.hasOwn(WHY, msg) ? WHY[msg] : t('没有连接成功，请稍后再试。')} className="mb-4" />}
    <Group>
      <ActRow title={t('1. 建一个令牌')} sub={own ? t('最近使用 {0}', { 0: time(own.last_used_at) }) : t('智能体凭它以你的身份办事')} value={own && t('已有')}>{own ? <Btn href="#/agent/token">{t('看令牌')}</Btn> : <Mini onClick={make}>{t('新建令牌')}</Mini>}</ActRow>
      <GroupRow className="flex-wrap items-start gap-y-2 py-3"><div className="min-w-0 flex-1 basis-64"><div>{t('2. 在 Claude Code 里运行')}</div><code className="mt-1 block text-small break-all text-muted-foreground">{cmd(t('令牌'))}</code></div>
        <Button variant="secondary" size="sm" onClick={() => copy(cmd(t('令牌')))}><Copy />{t('复制')}</Button></GroupRow>
      <ActRow title={t('3. 连接 Aldine')} sub={[connErr || t('让智能体读写论文稿件'), linked && conn.connected_at && t('{0} 连接', { 0: day(conn.connected_at) }), linked && conn.expires_at && t('{0} 到期', { 0: day(conn.expires_at) })].filter(Boolean).join(' · ')} value={linked ? connState : undefined}>
        <Btn href="/auth/aldine/connect">{linked ? t('重新连接') : t('连接')}</Btn>
        {linked && <Btn onClick={() => setAct({ title: t('断开 Aldine'), label: t('断开'), danger: true, fields: [], hint: t('断开后，你的智能体不能再经正则读写 Aldine 稿件，正则也不再替你建项目、写批注。需要时可以重新连接。'), run: () => aldineDisconnect().then(loadConn) })}>{t('断开')}</Btn>}</ActRow>
    </Group></div>;
  const list = <div><PaneHead title={all ? t('全部成员的令牌') : t('我的令牌')} actions={wideSwitch} />
    {tokens.length === 0 ? <Blank action={<Btn onClick={make}>{t('新建令牌')}</Btn>}>{t('还没有令牌。')}</Blank>
      : <DataTable label={t('令牌')} rows={tokens} id={(x) => x.id} href={(x) => `#/agent/token/${x.id}`} cols={[
        { key: 'name', label: t('用途'), main: true, cell: (x) => x.name, sort: (x) => x.name }, ...(all ? [{ key: 'who', label: t('成员'), cell: (x: ApiToken) => x.user_name, sort: (x: ApiToken) => x.user_name }] : []),
        { key: 'w', label: t('权限'), cell: (x) => (x.can_write ? t('可写') : t('只读')), sort: (x) => Number(x.can_write) }, { key: 'st', label: t('状态'), cell: (x) => <span className="text-foreground">{state(x)}</span>, sort: state },
        { key: 'used', label: t('最近使用'), wide: true, right: true, cell: (x) => time(x.last_used_at), sort: (x) => x.last_used_at }, { key: 'n', label: t('次数'), wide: true, right: true, cell: (x) => x.calls, sort: (x) => x.calls }, { key: 'exp', label: t('到期'), right: true, cell: (x) => day(x.expires_at), sort: (x) => x.expires_at },
      ]} phone={(x) => ({ title: x.name, sub: [all && x.user_name, x.can_write ? t('可写') : t('只读'), t('{0} 到期', { 0: day(x.expires_at) })].filter(Boolean).join(' · '), value: state(x) })} />}</div>;
  const single = one ? <div key={one.id}><PaneHead title={one.name} sub={state(one)} back={{ label: t('令牌'), href: '#/agent/token' }} actions={one.live && <Btn onClick={() => stop(one)}>{t('停用')}</Btn>} />
    <Facts rows={[[t('持有人'), !one.mine && one.user_name], [t('权限'), one.can_write ? t('可写') : t('只读')], [t('范围'), scope(one)], [t('末四位'), one.tail], [t('建立'), day(one.created_at)], [t('到期'), day(one.expires_at)], [t('最近使用'), time(one.last_used_at)], [t('调用次数'), one.calls]]} />
    <SectionHead>{t('这个令牌的记录')}</SectionHead>{callTable(data.calls.filter((c) => c.token_name === one.name && c.user_name === one.user_name), false)}</div>
    : <Blank action={<Btn href="#/agent/token">{t('看我的令牌')}</Btn>}>{t('没有这个令牌。')}</Blank>;

  return <>
    <DirPage title={t('智能体')} home="#/agent" value={['link', 'token', 'log', 'doc'].includes(seg) ? seg : msg ? 'link' : null} first="link" at={tap} status={own ? t('已连接') : t('未连接')} deps={[data, all]} primary={<Main onClick={make}>{t('新建令牌')}</Main>}
      groups={[{ items: [{ key: 'link', label: t('连接'), value: own && conn?.state === 'active' ? t('已连接') : undefined, href: '#/agent/link' }, { key: 'token', label: t('令牌'), value: live || undefined, href: '#/agent/token' }, { key: 'log', label: t('记录'), href: '#/agent/log' }, { key: 'doc', label: t('说明'), href: '#/agent/doc' }] }]}>
      {(k) => (k === 'token' ? (tap ? single : list) : k === 'log' ? <div><PaneHead title={t('记录')} sub={t('最近 100 次操作')} actions={wideSwitch} />{callTable(calls, all)}</div> : k === 'doc' ? <DocPane /> : link)}
    </DirPage>
    {fresh && <FormSheet open onClose={() => setFresh(null)} title={t('新令牌')} description={t('只显示这一次。复制下面这行，在 Claude Code 里运行。')} onDone={() => { copy(cmd(fresh)); }} doneLabel={t('复制')}>
      <Group className="mt-1"><GroupRow><code className="text-small break-all select-all">{cmd(fresh)}</code></GroupRow></Group></FormSheet>}
    {act && <ActDialog key={act.title} title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
  </>;
}
