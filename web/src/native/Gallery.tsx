// 部件一览：只在开发时有（registry.tsx 里按 import.meta.env.DEV 判断，正式版的包里没有这一页）。地址 /ui-gallery。
// 改了部件先看这一页，再看用到它的页面。例子都是虚构的
import { useState, type ReactNode } from 'react';
import { Columns,
  Acts, ActHost, Back, Bar, Button, Card, CellButton, CheckCircle, CheckLine, Chip, ConfirmDialog, DataTable, DetailPanel, Empty, ErrorState, Face, Facts, Fold, Foot, FormSheet, Group, Input, Labeled, ListRow, Loading,
  MenuButton, Money, MoreRow, NavGroup, Note, notify, Option, OptionList, Page, PageHeader, PaneHead, Panel, PickBar, ProgressRing, Rows, SearchBox, SearchPick, SectionHead, Segmented, SelectBox, Stats, Status, StepStrip, SwipeRow, Table, TableBar, Tag, Textarea, Timeline, type Act,
} from './kit';
import * as icons from './icons';

const Show = ({ name, use, children }: { name: string; use: string; children: ReactNode }) => <section><SectionHead note={use}>{name}</SectionHead>{children}</section>;
const Row = ({ children }: { children: ReactNode }) => <Card><div className="flex flex-wrap items-center gap-3">{children}</div></Card>;
const ROWS = [{ id: 'a', name: '示例甲', n: 1200, state: 'wait' as const }, { id: 'b', name: '示例乙，名称比较长，看看怎么折行', n: 860, state: 'done' as const }, { id: 'c', name: '示例丙', n: -40, state: 'alert' as const }];
const TYPE: [string, string, string][] = [['text-large', '大标题 1,234', '页名、单独的大数'], ['text-title font-semibold', '标题', '内容标题、弹窗标题'], ['text-body', '正文、行的名称、输入', '正文'], ['text-sub', '按钮、右边的值、说明', '副文'], ['text-small text-muted-foreground', '表头、备注、时间', '小字']];

export function Gallery() {
  const [seg, setSeg] = useState('a'), [q, setQ] = useState(''), [sel, setSel] = useState(''), [pick, setPick] = useState(''), [on, setOn] = useState(true), [fold, setFold] = useState(true), [chips, setChips] = useState(['甲']);
  const [rows, setRows] = useState(new Set<string>()), [open, setOpen] = useState(''), [act, setAct] = useState<Act | null>(null), shut = () => setOpen('');
  const back: Back = { label: '部件', href: '#/ui-gallery' };
  return <Page>
    <PageHeader crumb="开发用" title="部件一览" description="每个用途一个部件，都从 native/kit 取。" actions={<Button>页头的按钮</Button>} />
    <Show name="字号" use="五档，投屏另有两档"><Group>{TYPE.map(([c, s, u]) => <ListRow key={c} title={<span className={c}>{s}</span>} value={u} />)}</Group><Card className="mt-4 text-center"><p className="text-stage font-semibold">0000</p><p className="text-small text-muted-foreground">text-stage，只用于投屏</p><p className="indent-[.1em] text-code font-semibold tracking-widest tabular-nums">0000</p><p className="text-small text-muted-foreground">text-code，只用于投屏的签到码</p></Card></Show>
    <Show name="按钮" use="一屏一个主操作"><Row><Button kind="primary">主操作</Button><Button>一般</Button><Button kind="danger">删除</Button><Button kind="quiet">安静</Button><Button size="icon" aria-label="更多"><icons.MoreIcon aria-hidden /></Button><Button kind="link">文字按钮</Button><Button size="sm">行内</Button></Row>
      <div className="mt-3"><Row><Button kind="primary" disabled>主操作</Button><Button disabled>一般</Button><Button><icons.AddIcon aria-hidden />带图标</Button><Button main>工具栏主操作</Button><MenuButton label="菜单" acts={[{ label: '第一件', onClick: () => notify.ok('办好了') }, { label: '第二件', sub: '带一句说明', onClick: () => notify.err('没办成') }]} /></Row></div>
      <div className="mt-3"><Row><Acts items={['修改', '换课题', '停用', '删除'].map((label) => ({ label, onClick: () => {} }))} /></Row></div></Show>
    <Show name="行和分组" use="一行一件事"><Group><ListRow title="能点开的一行" sub="一行说明" value="12" href="#/ui-gallery" /><ListRow title="只看的一行" value="右边的值" valueSub="小字" /><ListRow title="带按钮的一行" sub="按钮在右边"><Button size="sm">办理</Button></ListRow><ListRow title="不再用的" dim value="已停用" /><ListRow title="带进度" foot={<Bar className="mt-2" value={3} max={5} label="进度" />} value="3 / 5" /><Fold title="点开在下面展开" sub="再点收起" lead="来信" open={fold} onToggle={() => setFold(!fold)}><p className="px-4 pb-4 text-sub text-muted-foreground">展开的内容。</p></Fold><MoreRow onClick={() => {}}>展开其余 6 项</MoreRow></Group><Foot>分组下面的一行说明。</Foot></Show>
    <Show name="左滑" use="手机上左滑，电脑上悬停"><Group><SwipeRow actions={[{ label: '退回', onClick: () => {} }, { label: '通过', primary: true, onClick: () => {} }]}><ListRow className="border-b-0" title="等你办的一件" sub="今天截止" href="#/ui-gallery" /></SwipeRow></Group></Show>
    <Show name="目录" use="分栏左边"><NavGroup title="目录" note="2 项"><ListRow nav selected title="选中的一项" sub="说明" href="#/ui-gallery" /><ListRow nav title="另一项" href="#/ui-gallery" /></NavGroup></Show>
    <Show name="要点" use="名称和值"><Facts rows={[['负责人', '示例甲'], ['说明', '比较长的一段说明，看看折行以后左右两栏对得齐不齐，第二行仍然从值这一栏开始。'], ['没有值的不列', '']]} /></Show>
    <Show name="大数" use="一排几个数"><Stats items={[{ label: '可用', value: '12,300.00', sub: '3 张经费卡', href: '#/ui-gallery' }, { label: '已用', value: '45%', bar: [45, 100] }, { label: '人数', value: 18 }]} /></Show>
    <Show name="状态、标签、头像、金额" use="形状加文字"><Row><Status tone="wait">等你确认</Status><Status tone="doing">在办</Status><Status tone="done">已办完</Status><Status tone="alert">已超出</Status><Status tone="off">已停用</Status><Tag>公共</Tag><Face who={{ name: '示例甲' }} className="size-8" /><Money v={-120} unit /></Row></Show>
    <Show name="说明条" use="灰底，不用红黄"><div className="space-y-3"><Note>一句说明。</Note><Note title="标题">下面接一句。</Note><Note tone="bad" title="没有存上">网络断了，再试一次。</Note></div></Show>
    <Show name="空状态、加载、出错" use="一句话，加一个能做的"><div className="space-y-3"><Empty action={<Button>去新建</Button>}>还没有记录。</Empty><ErrorState error={new Error('读不到数据')} /><Loading rows={1} /></div></Show>
    <Show name="分段" use="同一页换内容"><Segmented label="分段" value={seg} onChange={setSeg} options={[['a', '全部'], ['b', '等你办'], ['c', '已办完']]} /></Show>
    <Show name="输入" use="电脑 36，手机 44"><Card><div className="grid gap-x-6 gap-y-4 md:grid-cols-2"><Labeled label="名称" id="g1"><Input id="g1" placeholder="输入" /></Labeled><Labeled label="金额" id="g2" optional error="请填数字"><Input id="g2" aria-invalid defaultValue="abc" /></Labeled>
      <Labeled label="下拉" id="g3"><SelectBox id="g3" value={sel} onChange={setSel} options={[['1', '第一项'], ['2', '第二项']]} /></Labeled><Labeled label="可搜索的下拉" id="g4"><SearchPick id="g4" label="可搜索的下拉" value={pick} onChange={setPick} options={[['1', '示例甲'], ['2', '示例乙']]} /></Labeled>
      <Labeled label="一段话" id="g5" hint="说明写在下面" className="md:col-span-2"><Textarea id="g5" rows={3} /></Labeled><CheckLine checked={on} onChange={setOn}>勾选的一句话</CheckLine><SearchBox label="搜索" value={q} onChange={setQ} /></div>
      <div className="mt-4 flex flex-wrap gap-2">{['甲', '乙', '丙'].map((x) => <Chip key={x} on={chips.includes(x)} onClick={() => setChips((o) => (o.includes(x) ? o.filter((y) => y !== x) : [...o, x]))}>{x}</Chip>)}<Chip removable>已选的条件</Chip></div>
      <OptionList className="mt-4"><Option on sub="第二行说明">选中的一项</Option><Option sub="第二行说明">另一项</Option></OptionList></Card></Show>
    <Show name="表" use="能排序、能选、能点开"><TableBar seg={<Segmented label="范围" value={seg} onChange={setSeg} options={[['a', '全部'], ['b', '在办']]} />} search={{ value: q, onChange: setQ, label: '搜索' }}><Button>筛选</Button></TableBar>
      <DataTable label="表" rows={ROWS} id={(r) => r.id} href={() => '#/ui-gallery'} pick={{ on: rows, set: setRows }} cols={[{ key: 'n', label: '名称', main: true, cell: (r) => r.name, sort: (r) => r.name }, { key: 's', label: '状态', cell: (r) => <Status tone={r.state}>状态</Status> }, { key: 'm', label: '金额', right: true, cell: (r) => <Money v={r.n} />, sort: (r) => r.n }]} phone={(r) => ({ title: r.name, value: r.n })} />
      <div className="mt-4"><PickBar n={2} onClear={() => {}}><Button kind="primary">一起办</Button></PickBar></div>
      <Table className="mt-4" label="简单的表" align={['l', 'r', 'r']} head={['事项', '预算', '已用']} rows={[['第一行', '100.00', <CellButton key="c" right>50.00</CellButton>], ['第二行', '80.00', '20.00']]} foot={['合计', '180.00', '70.00']} /></Show>
    <Show name="竖条图" use="只在后台总览；当期朱红，其余灰"><Columns label="每月" items={[{ key: '10', label: '10 月', value: 4 }, { key: '11', label: '11 月', value: 9 }, { key: '12', label: '12 月', value: 6, now: true }]} /></Show>
    <Show name="横条图" use="几项各走到哪"><Rows label="各课题" items={[{ key: 'a', label: '课题一', value: 5, max: 7 }, { key: 'b', label: '课题二', value: 2, max: 4 }]} /></Show>
    <Show name="步骤和进度" use="朱红只给进度"><StepStrip label="步骤" steps={[{ no: '01', name: '启动', state: 'done' }, { no: '02', name: '申报', state: 'now', sub: '还差 2 个' }, { no: '03', name: '评定', state: 'todo' }]} />
      <div className="mt-4"><Row><ProgressRing value={2 / 3} size={48} stroke={5} label="进度">2/3</ProgressRing><CheckCircle checked label="完成" /><CheckCircle checked={false} label="没完成" onChange={() => {}} /><Timeline items={[{ label: '提交', at: '12-01', state: 'done' }, { label: '核对', state: 'now' }, { label: '入账', state: 'todo' }]} /></Row></div></Show>
    <Show name="内容标题" use="分栏右边"><Card><PaneHead title="一个对象的名字" sub="一行说明" back={back} actions={<Button>修改</Button>} /></Card></Show>
    <Show name="弹出的" use="表单、确认、右侧详情"><Row><Button onClick={() => setAct({ title: '登记一笔', label: '登记', fields: [{ name: 'a', label: '事项' }, { name: 'b', label: '金额', type: 'number' }, { name: 'c', label: '说明', type: 'area', required: false }], run: async () => {} })}>办一件事</Button><Button onClick={() => setAct({ title: '撤回这笔申请', label: '撤回', danger: true, hint: '撤回后要重新提交。', fields: [], run: async () => {} })}>撤回</Button>
      <Button onClick={() => setOpen('form')}>表单框</Button><Button onClick={() => setOpen('ask')}>确认框</Button><Button onClick={() => setOpen('panel')}>右侧面板</Button><Button onClick={() => setOpen('detail')}>右侧详情</Button></Row></Show>
    <Show name="图标" use="行内 16，单独放 20"><Card><div className="grid grid-cols-3 gap-4 md:grid-cols-6">{Object.entries(icons).map(([k, I]) => <span key={k} className="flex flex-col items-center gap-2 text-center text-small text-muted-foreground"><I aria-hidden className="size-5 text-foreground" />{k.replace(/Icon$/, '')}</span>)}</div></Card></Show>
    <ActHost act={act} onClose={() => setAct(null)} onDone={() => notify.ok('已办')} />
    <FormSheet open={open === 'form'} onClose={shut} title="表单框" description="一句说明" onDone={shut}><Labeled label="名称" id="g9"><Input id="g9" /></Labeled></FormSheet>
    <ConfirmDialog open={open === 'ask'} title="删掉这一条？" body="删掉后找不回来。" action="删掉" onConfirm={shut} onClose={shut} />
    <Panel open={open === 'panel'} onClose={shut} title="右侧面板" description="一句说明"><p className="text-body">比较长的内容放这里。</p></Panel>
    {open === 'detail' && <DetailPanel title="一份合同" facts={[['类型', '示例'], ['起止', '2026-01-01 至 2026-12-31']]} acts={[{ label: '下载文件', onClick: () => {} }, { label: '修改', onClick: () => {} }]} onClose={shut} />}
  </Page>;
}
