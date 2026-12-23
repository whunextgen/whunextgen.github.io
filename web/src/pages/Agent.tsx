import { useEffect, useState } from 'react';
import { apiMeta, type ApiMeta } from '../api';
import { t, tn } from '../i18n';

// 智能体页「说明」一段：接入说明（指南和手册都引到这里）和接口文档。连接、令牌、记录在 native/agent。
export function AgentDoc() {
  const [meta, setMeta] = useState<ApiMeta | null>(null);
  const [kw, setKw] = useState('');
  const url = `${location.origin}/mcp`;
  useEffect(() => { apiMeta().then(setMeta).catch(() => setMeta(null)); }, []);
  return (
    <>
      <section className="card"><h3>{t('接入说明')}</h3>
          <p className="hint">{tn('接口地址：{0}。协议为 MCP（Streamable HTTP），请求头带 {1}。', { 0: <code>{url}</code>, 1: <code>{t('Authorization: Bearer 令牌')}</code> })}</p>
          <p className="hint">{meta ? t('接口提供 {n} 个工具：{0}。各工具的用途见下面的接口文档。其它密钥的保存和所有密钥的取用、访问令牌的管理不经此接口开放。', { n: meta.tools.length, 0: meta.tools.map((x) => x.name).join(t('、')) }) : t('工具清单读取中。')}</p>
          <p className="hint">{t('从 Aldine 交阶段稿：先用 aldine_projects 选项目，再调 aldine_snapshot。正则以令牌持有人的身份登录 Aldine，编译 main 分支、把编出的 PDF 存进正则、记下版本号，与网页上「从 Aldine 选项目」一样；用完即退出 Aldine。编译一次最多等约 50 秒，没编完的返回 status=compiling 和 since，过半分钟带上 since 再调一次。')}</p>
          <p className="hint">{tn('大文件（超过 10MB）和能跑命令的智能体：同一个令牌也可以直接调文件接口，{0}（表单，字段同网页）、{1}、{2}；下载用 file_link 给的链接。只读令牌只能下载。', { 0: <code>POST /api/snapshot-aldine</code>, 1: <code>POST /api/snapshot-upload?project=…&name=….pdf</code>, 2: <code>POST /api/material/…?name=…</code> })}</p>
          <p className="hint">{t('智能体只接正则这一个 MCP，就能在 Aldine 里读写论文文件、提交、编译、查引用和标签、加参考文献、看和处理评论。工具名是 aldine_ 加原名，如 aldine_read_file、aldine_edit_file、aldine_compile；列项目用 aldine_projects。Aldine 的授权不能限定只读，所以删除项目和删除评论没有并入正则，要删请到 Aldine 网页上办。')}</p>
          {/* 接入步骤只写在这里，指南和手册都引到本节；做法变了整段替换 */}
          <p className="hint">{t('接入步骤：先按上面的「接入方法」把智能体接到正则，再在本页点一次「连接 Aldine」，在 Aldine 的同意页点同意，就可以用了。不用自己建 Aldine 令牌，也不用加请求头。授权会自动续；30 天没有用过的，要在本页点「重新连接」。还没连接时调用这些工具，会提示去哪里连接。')}</p>
          <p className="hint">{t('在 Aldine 的同意页上可以选只开放哪些项目。这个选择只约束读写稿件的工具；交阶段稿、列项目、看提交记录走正则登录，不受它限制。')}</p>
          <p className="hint">{t('正则加密保存这份授权，只用来以本人身份办 Aldine 的事。本人随时可以断开；离开中心时，授权作废。')}</p>
          <p className="hint">{t('一律以本人的身份办，本人在 Aldine 看不到的项目这里也看不到。正则的只读令牌只能读，写和编译须用可写令牌。编译较久时先返回「还在编译」，智能体稍后再查。')}</p>
          <p className="hint">{t('署名：智能体代写的提交算在授权的本人头上，写稿奖励和研究单元推进照常计入。前提是 Aldine 里的显示名与正则里的姓名一致；不一致的，在研究单元主页页首的「本期推进」里点自己署名旁的「这是我」认领。')}</p>
          <p className="hint">{t('研究单元负责人连接后，正则能自动建 Aldine 项目，并把研讨会质疑写成项目上的批注；还没连接的，这两件事先排队，正则提示一次，连接后接着办。项目的共享名单仍要在 Aldine 里手动加。')}{t('负责人连接后，研究单元收到的研讨会质疑会以他的身份写成 Aldine 批注，包括别人记入的。')}</p>
          <p className="hint">{t('正则只连中心的 Aldine（https://clain-finance.pages.dev/nas/aldine/ ）。在别处的 Aldine 写稿，正则读不到，不计研究单元推进和写稿奖励。')}</p>
          <p className="hint">{t('已经另接 Aldine MCP 的可以继续用，不必改；两边都接了会有两套同类工具，留一套即可。Aldine 出故障时，正则的其他工具照常。')}</p>
          <p className="hint">{t('项目记忆文件：每个 Aldine 项目可以有四个，FINDINGS.md 记已确立的发现，DECISIONS.md 记人作的决定和理由，TASKS.md 记未完成的事和负责人，RESULTS.md 记图表和数字由哪个脚本得出。智能体开工前先读，只追加，不改别人写的；项目里没有的，除非使用者要求，不要新建。')}</p>
      </section>
      <section className="card" id="api-doc">
        <h3>{t('接口文档')} <span className="h3sub">{meta ? t('{n} 个工具 · ', { n: meta.tools.length }) : ''}{meta ? t('{length} 个视图 · {0} 个操作', { length: meta.views.length, 0: meta.actions.length }) : t('读取中')}</span></h3>
        <p className="hint">{t('智能体接入后先调 whoami 确认身份；查数据用 list_views 找到视图，再用 read_view 读；办业务用 list_actions 找到操作和参数，再用 call_action 调。视图只能读到本人有权看到的行；操作以本人的身份执行，办不成时返回原因。同一份说明也放在飞书知识库「CLAIN 知识库 › 首页 › 中台 MCP 接口说明」。')}</p>
        <div className="scroll"><table>
          <thead><tr><th style={{ width: '16%' }}>{t('工具')}</th><th>{t('用途')}</th><th style={{ width: '34%' }}>{t('参数')}</th></tr></thead>
          <tbody>
            {(meta?.tools ?? []).map((tv) => <tr key={tv.name}><td><code>{tv.name}</code></td><td className="wrap">{tv.description}</td>
              <td className="wrap"><code>{tv.params.map((p) => p.required ? p.name : t('{0}（可省略）', { 0: p.name })).join(t('，')) || t('无')}</code></td></tr>)}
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
    </>
  );
}
