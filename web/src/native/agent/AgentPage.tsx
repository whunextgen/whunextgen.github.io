// 智能体（12-23 重做）：连接只有三步，令牌、记录、说明各一段。令牌和 Aldine 授权的办法与原来相同。
import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { Legacy } from '@/components/legacy';
import { Button } from '@/components/ui/button';
import { useToolbar } from '@/app/Toolbar';
import { aldineDisconnect, createToken, getResult, rpc, useViews, type Me } from '../../api';
import { can, day, type Field } from '../../ui';
import { t } from '../../i18n';
import { WHY, type Conn } from '../../aldine-connect';
import { AgentDoc } from '../../pages/Agent';
import { ActDialog, Loading, notify } from '../kit';
import { FormSheet } from '../controls';
import { Group, GroupHead, GroupNone, GroupRow, Note } from '../group';
import { DetailSheet, ListPage, NavRow, PageSegs, Primary, type SheetAct } from '../list';

interface ApiToken { scope?: string; id: string; user_id: string; user_name: string; name: string; tail: string; can_write: boolean; created_at: string; expires_at: string; last_used_at: string | null; calls: number; revoked_at: string | null; mine: boolean; live: boolean }
interface ApiCall { id: number; token_name: string; user_name: string; action: string; ok: boolean; error: string | null; at: string; mine: boolean }
interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }
type Seg = 'link' | 'token' | 'log' | 'doc';
const time = (v: string | null) => (v ? v.slice(0, 16).replace('T', ' ') : '—');
const copy = (v: string) => { navigator.clipboard?.writeText(v).then(() => notify.ok(t('已复制')), () => notify.err(new Error(t('没有复制成功，请手动选中复制。')))); };

export function NativeAgent({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ tokens: ApiToken[]; calls: ApiCall[] }>({ tokens: ['api_token'], calls: ['api_call'] });
  const [seg, setSeg] = useState<Seg>('link');
  const [act, setAct] = useState<Act | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [tap, setTap] = useState('');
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
  useToolbar({ status: data ? (own ? t('已连接') : t('未连接')) : undefined, primary: <Primary onClick={() => setAct(createAct)}>{t('新建令牌')}</Primary> }, [!!data, own?.id]);
  if (!data) return <Loading error={error} />;

  const admin = can(me, 'user.manage'), cmd = (k: string) => t('claude mcp add --transport http clain {url} --header "Authorization: Bearer 令牌"', { url: `${location.origin}/mcp` }).replace(/令牌|token(?="$)/, k);
  const tokens = data.tokens.filter((x) => all || x.mine).sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.live) - Number(a.live) || b.created_at.localeCompare(a.created_at));
  const calls = data.calls.filter((c) => all || c.mine).slice(0, 100);
  const state = (x: ApiToken) => (x.revoked_at ? t('已停用') : x.live ? t('有效') : t('已过期'));
  const one = tokens.find((x) => x.id === tap);
  const wideSwitch = admin ? <Button variant="ghost" size="xs" className="h-6 text-sub text-brand" onClick={() => setAll(!all)}>{all ? t('只看本人') : t('看全部成员')}</Button> : undefined;
  const connActs: SheetAct[] = [{ label: conn?.state === 'none' ? t('连接 Aldine') : t('重新连接'), href: '/auth/aldine/connect' }];
  if (conn && conn.state !== 'none') connActs.push({ label: t('断开'), onClick: () => setAct({ title: t('断开 Aldine'), label: t('断开'), danger: true, fields: [], hint: t('断开后，你的智能体不能再经正则读写 Aldine 稿件，正则也不再替你建项目、写批注。需要时可以重新连接。'), run: () => aldineDisconnect().then(loadConn) }) });

  return (
    <ListPage>
      <PageSegs value={seg} onChange={setSeg} options={[['link', t('连接')], ['token', t('令牌')], ['log', t('记录')], ['doc', t('说明')]]} label={t('智能体的分段')} />
      {msg && <Note title={msg === 'ok' ? t('已连接 Aldine。') : Object.hasOwn(WHY, msg) ? WHY[msg] : t('没有连接成功，请稍后再试。')} className="mt-4" />}

      {seg === 'link' && <div id="aldine-mcp">
        <GroupHead>{t('第一步')}</GroupHead>
        <Group><NavRow title={t('建一个令牌')} sub={own ? t('最近使用 {0}', { 0: time(own.last_used_at) }) : t('智能体凭它以你的身份办事')} value={own ? t('已有') : t('还没有')} onClick={own ? () => setSeg('token') : () => setAct(createAct)} /></Group>
        <GroupHead>{t('第二步')}</GroupHead>
        <Group><GroupRow className="items-start py-3"><div className="min-w-0 flex-1"><div>{t('在 Claude Code 里运行')}</div><code className="mt-1 block text-small break-all text-muted-foreground">{cmd(t('令牌'))}</code></div>
          <Button variant="secondary" size="sm" onClick={() => copy(cmd(t('令牌')))}><Copy />{t('复制')}</Button></GroupRow></Group>
        <GroupHead>{t('第三步')}</GroupHead>
        <Group><NavRow title={t('连接 Aldine')} sub={connErr || t('让智能体读写论文稿件')} value={conn?.state === 'active' ? t('已连接') : conn?.state === 'error' ? t('须重新连接') : t('未连接')}
          href={!conn || conn.state === 'none' ? '/auth/aldine/connect' : undefined} onClick={conn && conn.state !== 'none' ? () => setTap('aldine') : undefined} /></Group>
      </div>}

      {seg === 'token' && <><GroupHead right={wideSwitch}>{all ? t('全部成员的令牌') : t('我的令牌')}</GroupHead>
        <Group>{tokens.length === 0 ? <GroupNone>{t('尚未建立访问令牌。')}</GroupNone>
          : tokens.map((x) => <NavRow key={x.id} title={x.name} sub={[all && x.user_name, x.can_write ? t('可写') : t('只读'), `…${x.tail}`, t('{0} 到期', { 0: day(x.expires_at) })].filter(Boolean).join(' · ')} value={state(x)} onClick={() => setTap(x.id)} />)}</Group></>}

      {seg === 'log' && <><GroupHead right={wideSwitch}>{t('最近 100 次操作')}</GroupHead>
        <Group>{calls.length === 0 ? <GroupNone>{t('暂无记录。')}</GroupNone>
          : calls.map((c) => <NavRow key={c.id} title={<code>{c.action}</code>} sub={[time(c.at), all && c.user_name, c.token_name, !c.ok && c.error].filter(Boolean).join(' · ')} value={c.ok ? t('成功') : <span className="text-bad">{t('未办成')}</span>} />)}</Group></>}

      {seg === 'doc' && <Legacy><AgentDoc /></Legacy>}

      {one && <DetailSheet title={one.name} onClose={() => setTap('')} facts={[[t('状态'), state(one)], [t('持有人'), all && one.user_name], [t('权限'), one.can_write ? t('可写') : t('只读')],
        [t('范围'), one.scope && one.scope !== 'full' && (one.scope === 'mail_sync' ? t('邮件后台同步') : one.scope === 'mail_delivery' ? t('邮件后台投递') : t('邮件智能抽取'))], [t('末四位'), one.tail], [t('建立'), day(one.created_at)], [t('到期'), day(one.expires_at)], [t('最近使用'), time(one.last_used_at)], [t('调用次数'), one.calls]]}
        acts={one.live ? [{ label: t('停用'), onClick: () => setAct({ title: t('停用令牌：{name}', { name: one.name }), label: t('停用'), danger: true, fields: [], hint: t('停用后使用这个令牌的智能体立即不能再访问，不可恢复。'), run: () => rpc('revoke_api_token', { id: one.id }) }) }] : []} />}
      {tap === 'aldine' && conn && <DetailSheet title="Aldine" onClose={() => setTap('')} acts={connActs} facts={[[t('状态'), conn.state === 'active' ? t('已连接') : t('须重新连接')], [t('连接'), conn.connected_at && day(conn.connected_at)], [t('到期'), conn.expires_at && day(conn.expires_at)]]} />}
      {fresh && <FormSheet open onClose={() => setFresh(null)} title={t('新令牌')} description={t('只显示这一次。复制下面这行，在 Claude Code 里运行。')} onDone={() => { copy(cmd(fresh)); }} doneLabel={t('复制')}>
        <Group className="mt-1"><GroupRow><code className="text-small break-all select-all">{cmd(fresh)}</code></GroupRow></Group></FormSheet>}
      {act && <ActDialog key={act.title} title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} danger={act.danger} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </ListPage>
  );
}
