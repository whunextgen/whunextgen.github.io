// 智能体 › 说明（12-23 铺开）：接入说明一张表，接口文档三张表（工具、视图、操作）可按名称找。文字与 pages/Agent.tsx 的 AgentDoc 相同，手机上不横向拖。
import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { apiMeta, type ApiMeta } from '../../api';
import { t, tn } from '../../i18n';
import { Segmented } from '../controls';
import { ActRow } from '../dir';
import { Group } from '../group';
import { Blank, Btn, Facts, PaneHead, SectionHead, type Fact } from '../split';
import { DataTable } from '../table';

type Kind = 'tool' | 'view' | 'action';
interface Line { name: string; note?: string; args: string }

export function DocPane() {
  const [meta, setMeta] = useState<ApiMeta | null>(null);
  const [kw, setKw] = useState('');
  const [kind, setKind] = useState<Kind>('tool');
  const url = `${location.origin}/mcp`;
  useEffect(() => { apiMeta().then(setMeta).catch(() => setMeta(null)); }, []);
  const facts: Fact[] = [
    [t('接口地址'), <>{tn('接口地址：{0}。协议为 MCP（Streamable HTTP），请求头带 {1}。', { 0: <code className="break-all">{url}</code>, 1: <code className="break-all">{t('Authorization: Bearer 令牌')}</code> })}</>],
    [t('工具'), <>{meta ? t('接口提供 {n} 个工具：{0}。各工具的用途见下面的接口文档。其它密钥的保存和所有密钥的取用、访问令牌的管理不经此接口开放。', { n: meta.tools.length, 0: meta.tools.map((x) => x.name).join(t('、')) }) : t('工具清单读取中。')}</>],
    [t('交阶段稿'), <>{t('从 Aldine 交阶段稿：先用 aldine_projects 选项目，再调 aldine_snapshot。正则以令牌持有人的身份登录 Aldine，编译 main 分支、把编出的 PDF 存进正则、记下版本号，与网页上「从 Aldine 选项目」一样；用完即退出 Aldine。编译一次最多等约 50 秒，没编完的返回 status=compiling 和 since，过半分钟带上 since 再调一次。')}</>],
    [t('大文件'), <>{tn('大文件（超过 10MB）和能跑命令的智能体：同一个令牌也可以直接调文件接口，{0}（表单，字段同网页）、{1}、{2}；下载用 file_link 给的链接。只读令牌只能下载。', { 0: <code className="break-all">POST /api/snapshot-aldine</code>, 1: <code className="break-all">POST /api/snapshot-upload?project=…&name=….pdf</code>, 2: <code className="break-all">POST /api/material/…?name=…</code> })}</>],
    [t('读写稿件'), <>{t('智能体只接正则这一个 MCP，就能在 Aldine 里读写论文文件、提交、编译、查引用和标签、加参考文献、看和处理评论。工具名是 aldine_ 加原名，如 aldine_read_file、aldine_edit_file、aldine_compile；列项目用 aldine_projects。Aldine 的授权不能限定只读，所以删除项目和删除评论没有并入正则，要删请到 Aldine 网页上办。')}</>],
    [t('接入步骤'), <>{t('接入步骤：先按上面的「接入方法」把智能体接到正则，再在本页点一次「连接 Aldine」，在 Aldine 的同意页点同意，就可以用了。不用自己建 Aldine 令牌，也不用加请求头。授权会自动续；30 天没有用过的，要在本页点「重新连接」。还没连接时调用这些工具，会提示去哪里连接。')}</>],
    [t('开放范围'), <>{t('在 Aldine 的同意页上可以选只开放哪些项目。这个选择只约束读写稿件的工具；交阶段稿、列项目、看提交记录走正则登录，不受它限制。')}</>],
    [t('授权'), <>{t('正则加密保存这份授权，只用来以本人身份办 Aldine 的事。本人随时可以断开；离开中心时，授权作废。')}</>],
    [t('权限'), <>{t('一律以本人的身份办，本人在 Aldine 看不到的项目这里也看不到。正则的只读令牌只能读，写和编译须用可写令牌。编译较久时先返回「还在编译」，智能体稍后再查。')}</>],
    [t('署名'), <>{t('署名：智能体代写的提交算在授权的本人头上，写稿奖励和研究单元推进照常计入。前提是 Aldine 里的显示名与正则里的姓名一致；不一致的，在研究单元主页页首的「本期推进」里点自己署名旁的「这是我」认领。')}</>],
    [t('自动建项目'), <>{t('研究单元负责人连接后，正则能自动建 Aldine 项目，并把研讨会质疑写成项目上的批注；还没连接的，这两件事先排队，正则提示一次，连接后接着办。项目的共享名单仍要在 Aldine 里手动加。')}{t('负责人连接后，研究单元收到的研讨会质疑会以他的身份写成 Aldine 批注，包括别人记入的。')}</>],
    [t('限定'), <>{t('正则只连中心的 Aldine（https://clain-finance.pages.dev/nas/aldine/ ）。在别处的 Aldine 写稿，正则读不到，不计研究单元推进和写稿奖励。')}</>],
    [t('另接 Aldine'), <>{t('已经另接 Aldine MCP 的可以继续用，不必改；两边都接了会有两套同类工具，留一套即可。Aldine 出故障时，正则的其他工具照常。')}</>],
    [t('记忆文件'), <>{t('项目记忆文件：每个 Aldine 项目可以有四个，FINDINGS.md 记已确立的发现，DECISIONS.md 记人作的决定和理由，TASKS.md 记未完成的事和负责人，RESULTS.md 记图表和数字由哪个脚本得出。智能体开工前先读，只追加，不改别人写的；项目里没有的，除非使用者要求，不要新建。')}</>],
    [t('用法'), <>{t('智能体接入后先调 whoami 确认身份；查数据用 list_views 找到视图，再用 read_view 读；办业务用 list_actions 找到操作和参数，再用 call_action 调。视图只能读到本人有权看到的行；操作以本人的身份执行，办不成时返回原因。同一份说明也放在飞书知识库「CLAIN 知识库 › 首页 › 中台 MCP 接口说明」。')}</>],
    [t('示例'), <>{tn('示例：读本人能看到的课题，{0}；登记本期时间去向，{1}。', { 0: <code className="break-all">{'read_view {"view": "project", "filters": {"active": "true"}, "limit": 50}'}</code>, 1: <code className="break-all">{'call_action {"action": "save_time_log", "args": {"period": "2026-11-23", "items": [{"project_id": "…", "percent": 60}]}}'}</code> })}</>],
    [t('参数类型'), <>{t('参数类型：uuid 填对象的 id，date 填 2026-11-23 这样的日期，numeric 和 int 填数，boolean 填 true 或 false，jsonb 填对象或数组，text 填文字。不需要的参数可以不传。')}</>],
  ];
  const all: Line[] = !meta ? [] : kind === 'tool' ? meta.tools.map((x) => ({ name: x.name, note: x.description, args: x.params.map((p) => (p.required ? p.name : t('{0}（可省略）', { 0: p.name }))).join(t('，')) || t('无') }))
    : kind === 'view' ? meta.views.map((x) => ({ name: x.view, args: x.columns.join(t('，')) })) : meta.actions.map((x) => ({ name: x.action, args: x.params.join(t('，')) || t('无') }));
  const lines = all.filter((x) => x.name.toLowerCase().includes(kw)), code = (v: string) => <code className="text-small break-all">{v}</code>;
  return <div>
    <PaneHead title={t('说明')} />
    <Facts rows={facts} />
    <SectionHead id="api-doc" note={meta ? t('{length} 个视图 · {0} 个操作', { length: meta.views.length, 0: meta.actions.length }) : t('读取中')}>{t('接口文档')}</SectionHead>
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <Segmented value={kind} onChange={setKind} options={[['tool', t('工具')], ['view', t('视图')], ['action', t('操作')]]} label={t('接口文档的分类')} />
      <Input type="search" value={kw} onChange={(e) => setKw(e.target.value.trim().toLowerCase())} placeholder={t('按名称找')} aria-label={t('按名称找')} className="w-56 max-w-full" />
    </div>
    {meta && (lines.length === 0 ? <Blank action={<Btn onClick={() => setKw('')}>{t('看全部')}</Btn>}>{t('没有这个名称。')}</Blank>
      : kind === 'tool' ? <DataTable label={t('工具')} rows={lines} id={(x) => x.name} cols={[{ key: 'n', label: t('工具'), cell: (x) => code(x.name), sort: (x) => x.name }, { key: 'd', label: t('用途'), main: true, cell: (x) => <span className="text-sub">{x.note}</span> }, { key: 'a', label: t('参数'), wrap: true, cell: (x) => code(x.args) }]}
          phoneRow={(x) => <ActRow className="border-0" title={code(x.name)} sub={<>{x.note}<span className="mt-1 block">{t('参数：{0}', { 0: x.args })}</span></>} />} />
        : <Group>{lines.map((x) => <ActRow key={x.name} title={code(x.name)} sub={<span className="break-all">{x.args}</span>} />)}</Group>)}
  </div>;
}
