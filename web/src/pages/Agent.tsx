import { useEffect, useState } from 'react';
import { apiMeta, createToken, rpc, useViews, type ApiMeta, type Me } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, type Field } from '../ui';
import { t, tn } from '../i18n';

interface ApiToken { scope?: string; id: string; user_id: string; user_name: string; name: string; tail: string; can_write: boolean; created_at: string; expires_at: string; last_used_at: string | null; calls: number; revoked_at: string | null; mine: boolean; live: boolean }
interface ApiCall { id: number; token_name: string; user_name: string; action: string; ok: boolean; error: string | null; at: string; mine: boolean }
interface Act { title: string; hint?: string; label: string; fields: Field[]; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

// 智能体接入：后台的全部视图和操作经 MCP 接口开放。成员给自己的智能体建访问令牌，智能体以本人的身份查数据、办业务。
// 令牌的权限就是本人的权限；默认只读，要办理业务须建可写的令牌。明文只在创建时显示一次。
export function Agent({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ tokens: ApiToken[]; calls: ApiCall[] }>({ tokens: ['api_token'], calls: ['api_call'] });
  const [act, setAct] = useState<Act | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [meta, setMeta] = useState<ApiMeta | null>(null);
  const [kw, setKw] = useState('');
  useEffect(() => { apiMeta().then(setMeta).catch(() => setMeta(null)); }, []);
  if (!data) return <Loading error={error} />;
  const admin = can(me, 'user.manage'), url = `${location.origin}/mcp`;
  const tokens = [...data.tokens].sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.live) - Number(a.live) || b.created_at.localeCompare(a.created_at));
  const time = (v: string | null) => (v ? v.slice(0, 16).replace('T', ' ') : '—');
  const createAct: Act = {
    title: t('新建访问令牌'), label: t('生成'),
    hint: t('令牌交给本人的智能体使用，智能体凭它以本人的身份访问中台，权限不超过本人；选择邮件专用范围可限制智能体的操作。只读的令牌只能查数据；可写的令牌可以提交申请、登记等，会改动数据，请只交给可信的智能体。令牌只在生成后显示一次，请当场保存；丢了就停用重建。每人最多同时持有 5 个有效令牌。'),
    fields: [{name:'scope',label:t('访问范围'),options:[['full',t('本人现有权限')],['mail_sync',t('后台同步：仅导入邮件和附件、推进同步进度')],['mail_delivery',t('后台投递：仅发送人事已确认的邀约队列')],...(can(me,'hr.manage')?[['mail_recovery',t('招聘邮件补抽：仅办理抽取失败的邮件')] as [string,string]]:[])],value:'full'}, { name: 'name', label: t('用途（例如：本人的 Claude）') },
      { name: 'write', label: t('权限'), options: [['false', t('只读：只能查数据')], ['true', t('可写：可以办理业务')]], value: 'false' },
      { name: 'days', label: t('有效期'), options: [['30', t('30 天')], ['90', t('90 天')], ['365', t('一年')]], value: '90' }],
    run: async (v) => { setFresh(await createToken(v.name, v.write === 'true', Number(v.days),v.scope)); } };
  return (
    <>
      <div className="top"><h2>{t('智能体接入')}</h2><div className="acts"><a className="btn ghost" href="#/agent" onClick={(e) => { e.preventDefault(); document.getElementById('api-doc')?.scrollIntoView({ behavior: 'smooth' }); }}>{t('接口文档')}</a><button onClick={() => setAct(createAct)}>{t('新建访问令牌')}</button></div></div>
      <p className="lede">{t('中台后台的全部视图和操作经 MCP 接口开放。给本人的智能体建一个访问令牌，它就能以本人的身份查数据、办业务；各项权限和业务检查照常生效，经令牌做的每一次操作都留记录。')}</p>

      {fresh && (
        <section className="card">
          <h3>{t('新令牌')} <span className="h3sub">{t('只显示这一次，请当场保存')}</span></h3>
          <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', userSelect: 'all' }}>{fresh}</pre>
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            <button className="sm" onClick={() => navigator.clipboard?.writeText(fresh)}>{t('复制')}</button>
            <button className="sm ghost" onClick={() => setFresh(null)}>{t('已保存，关闭')}</button></div>
        </section>
      )}

      <section className="card">
        <h3>{t('接入方法')}</h3>
        <p className="hint">{tn('接口地址：{0}。协议为 MCP（Streamable HTTP），请求头带 {1}。', { 0: <code>{url}</code>, 1: <code>{t('Authorization: Bearer 令牌')}</code> })}</p>
        {can(me,'hr.manage')&&<details>
          <summary>{t('招聘操作与备用接口')}</summary>
          <p className="hint">{t('给自己的智能体接入上面的 MCP 地址。补抽、收信和投递可各用专用令牌。')}</p>
          <ul>
            <li>{t('招聘邮件补抽')} · <code>hr_claim_failed_mail</code> → <code>hr_submit_mail_recovery</code> / <code>hr_return_mail_recovery</code></li>
            <li>{t('邮件同步')} · <code>hr_gmail_checkpoint</code> → <code>hr_ingest_gmail_page</code></li>
            <li>{t('已确认邀约投递')} · <code>hr_take_invitation</code> → <code>hr_finish_invitation</code></li>
            <li>{t('经办人本人权限')} · <code>hr_register_candidate_from_mail</code>、<code>hr_repair_mail_body</code>、<code>hr_queue_mail_job</code></li>
          </ul>
          <button className="ghost sm" onClick={()=>setAct({
            ...createAct,
            fields:createAct.fields.map(field=>field.name==='scope'?{...field,value:'mail_recovery'}:field.name==='write'?{...field,value:'true'}:field)
          })}>{t('新建招聘补抽令牌')}</button>
        </details>}
        <p className="hint">{t('在 Claude Code 中接入：')}</p>
        <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{t('claude mcp add --transport http clain {url} --header "Authorization: Bearer 令牌"', { url })}</pre>
        <p className="hint">{meta ? t('接口提供 {n} 个工具：{0}。各工具的用途见下面的接口文档。其它密钥的保存和所有密钥的取用、访问令牌的管理不经此接口开放。', { n: meta.tools.length, 0: meta.tools.map((x) => x.name).join(t('、')) }) : t('工具清单读取中。')}</p>
        <p className="hint">{t('从 Aldine 交阶段稿：先用 aldine_projects 选项目，再调 aldine_snapshot。正则以令牌持有人的身份登录 Aldine，编译 main 分支、把编出的 PDF 存进正则、记下版本号，与网页上「从 Aldine 选项目」一样；用完即退出 Aldine。编译一次最多等约 50 秒，没编完的返回 status=compiling 和 since，过半分钟带上 since 再调一次。')}</p>
        <p className="hint">{tn('大文件（超过 10MB）和能跑命令的智能体：同一个令牌也可以直接调文件接口，{0}（表单，字段同网页）、{1}、{2}；下载用 file_link 给的链接。只读令牌只能下载。', { 0: <code>POST /api/snapshot-aldine</code>, 1: <code>POST /api/snapshot-upload?project=…&name=….pdf</code>, 2: <code>POST /api/material/…?name=…</code> })}</p>
      </section>

      <section className="card">
        <h3>{t('访问令牌')} <span className="h3sub">{admin ? t('全部成员的令牌') : t('本人的令牌')}</span></h3>
        {tokens.length === 0 ? <Empty>{t('尚未建立访问令牌。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('用途')}</th>{admin && <th>{t('持有人')}</th>}<th>{t('权限')}</th><th>{t('末四位')}</th><th>{t('建立')}</th><th>{t('到期')}</th><th>{t('最近使用')}</th><th className="r">{t('调用次数')}</th><th>{t('状态')}</th><th /></tr></thead>
            <tbody>{tokens.map((tv) => (
              <tr key={tv.id} style={tv.live ? undefined : { opacity: .55 }}><td className="wrap">{tv.name}</td>{admin && <td>{tv.user_name}{tv.mine && <span className="sub2">{t('本人')}</span>}</td>}
                <td>{tv.scope&&tv.scope!=='full'&&<span className="sub2">{tv.scope==='mail_sync'?t('邮件后台同步'):tv.scope==='mail_delivery'?t('邮件后台投递'):tv.scope==='mail_recovery'?t('招聘邮件补抽'):t('邮件智能抽取')}</span>}{tv.can_write ? <Badge tone="warn">{t('可写')}</Badge> : <Badge>{t('只读')}</Badge>}</td><td><code>…{tv.tail}</code></td><td>{day(tv.created_at)}</td><td>{day(tv.expires_at)}</td><td>{time(tv.last_used_at)}</td><td className="r">{tv.calls}</td>
                <td>{tv.revoked_at ? <Badge tone="bad">{t('已停用')}</Badge> : tv.live ? <Badge tone="ok">{t('有效')}</Badge> : <Badge>{t('已过期')}</Badge>}</td>
                <td className="r">{tv.live && <button className="sm ghost danger" onClick={() => setAct({ title: t('停用令牌：{name}', { name: tv.name }), label: t('停用'), danger: true, fields: [], hint: t('停用后使用这个令牌的智能体立即不能再访问，不可恢复。'), run: () => rpc('revoke_api_token', { id: tv.id }) })}>{t('停用')}</button>}</td></tr>))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h3>{t('操作记录')} <span className="h3sub">{t('经令牌办理的业务，成功和失败都记；查数据同一操作 10 分钟内记一条')}</span></h3>
        {data.calls.length === 0 ? <Empty>{t('暂无记录。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('时间')}</th>{admin && <th>{t('持有人')}</th>}<th>{t('令牌')}</th><th>{t('操作')}</th><th>{t('结果')}</th></tr></thead>
            <tbody>{data.calls.slice(0, 100).map((c) => (
              <tr key={c.id}><td>{time(c.at)}</td>{admin && <td>{c.user_name}</td>}<td>{c.token_name}</td><td><code>{c.action}</code></td>
                <td className="wrap">{c.ok ? <Badge tone="ok">{t('成功')}</Badge> : <><Badge tone="bad">{t('未办成')}</Badge>{c.error && <div className="sub2" style={{ marginLeft: 0 }}>{c.error}</div>}</>}</td></tr>))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card" id="api-doc">
        <h3>{t('接口文档')} <span className="h3sub">{meta ? t('{n} 个工具 · ', { n: meta.tools.length }) : ''}{meta ? t('{length} 个视图 · {0} 个操作', { length: meta.views.length, 0: meta.actions.length }) : t('读取中')}</span></h3>
        <p className="hint">{t('智能体接入后先调 whoami 确认身份；查数据用 list_views 找到视图，再用 read_view 读；办业务用 list_actions 找到操作和参数，再用 call_action 调。视图只能读到本人有权看到的行；操作以本人的身份执行，办不成时返回原因。同一份说明也放在飞书知识库「CLAIN 知识库 › 首页 › 中台 MCP 接口说明」。')}</p>
        <div className="scroll"><table>
          <thead><tr><th style={{ width: '16%' }}>{t('工具')}</th><th>{t('用途')}</th><th style={{ width: '34%' }}>{t('参数')}</th></tr></thead>
          <tbody>
            {(meta?.tools ?? []).map((tv) => <tr key={tv.name}><td><code>{tv.name}</code></td><td className="wrap">{tv.description}</td>
              <td className="wrap"><code>{({ whoami: t('无'), list_views: t('keyword（可省略）'), read_view: t('view，filters（可省略），limit（可省略）'), list_actions: t('keyword（可省略）'), call_action: t('action，args'), set_unit_key: t('project，key，hint（可省略）'), aldine_projects: t('无'), aldine_snapshot: t('project，aldine，kind、title、note、authors、session、since（可省略）'), aldine_changes: t('aldine，from，to，unit（可省略）'), upload_snapshot_pdf: t('project，name，content_base64，title（可省略）'), upload_pitch_material: t('pitch，name，content_base64'), file_link: t('kind，id'), research_units: t('status、recruiting、mine、missing、topic（均可省略）') } as Record<string, string>)[tv.name] ?? ''}</code></td></tr>)}
          </tbody>
        </table></div>
        <p className="hint">{tn('示例：读本人能看到的课题，{0}；登记本期时间去向，{1}。', { 0: <code>{'read_view {"view": "project", "filters": {"active": "true"}, "limit": 50}'}</code>, 1: <code>{'call_action {"action": "save_time_log", "args": {"period": "2026-11-23", "items": [{"project_id": "…", "percent": 60}]}}'}</code> })}</p>
        <p className="hint">{t('参数类型：uuid 填对象的 id，date 填 2026-11-23 这样的日期，numeric 和 int 填数，boolean 填 true 或 false，jsonb 填对象或数组，text 填文字。不需要的参数可以不传。')}</p>
        {meta && <>
          <div className="actions" style={{ justifyContent: 'flex-start' }}><input placeholder={t('按名称筛选视图和操作')} value={kw} onChange={(e) => setKw(e.target.value.trim().toLowerCase())} style={{ maxWidth: 280 }} /></div>
          <details open={!!kw}><summary>{tn('视图 {length} 个（只读）', { length: meta.views.filter((v) => v.view.includes(kw)).length })}</summary>
            <div className="scroll"><table><thead><tr><th style={{ width: '22%' }}>{t('视图')}</th><th>{t('列:类型')}</th></tr></thead>
              <tbody>{meta.views.filter((v) => v.view.includes(kw)).map((v) => <tr key={v.view}><td><code>{v.view}</code></td><td className="wrap"><span className="sub2" style={{ marginLeft: 0 }}>{v.columns.join(t('，'))}</span></td></tr>)}</tbody></table></div></details>
          <details open={!!kw}><summary>{tn('操作 {length} 个（会改动数据，需要可写的令牌）', { length: meta.actions.filter((x) => x.action.includes(kw)).length })}</summary>
            <div className="scroll"><table><thead><tr><th style={{ width: '28%' }}>{t('操作')}</th><th>{t('参数:类型')}</th></tr></thead>
              <tbody>{meta.actions.filter((x) => x.action.includes(kw)).map((x) => <tr key={x.action}><td><code>{x.action}</code></td><td className="wrap"><span className="sub2" style={{ marginLeft: 0 }}>{x.params.join(t('，')) || t('无')}</span></td></tr>)}</tbody></table></div></details>
        </>}
      </section>

      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} danger={act.danger} submitLabel={act.label}
        onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </>
  );
}
