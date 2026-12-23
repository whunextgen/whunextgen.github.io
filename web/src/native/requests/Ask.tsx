// 单据 › 咨询：左边搜索和支出类型、提问，右边是选中那一项的结论。地址 /requests/ask/<支出类型或提问>。按支出类型查能不能报，查不到向财务岗提问。
// 视图、rpc（ask_reimb、answer_reimb_ask、withdraw_reimb_ask）、别名与结论规则同 pages/Ask.tsx
import { useState } from 'react';
import { rpc, useViews, type Me, type ReimbAsk, type RuleLookup } from '../../api';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { Loading } from '../kit';
import { DataTable } from '../table';
import { Blank, Btn, Facts, SectionHead } from '../split';
import { Acts, ListGroup, ListRow, ObjTitle, PrimaryBtn, RunAct, SearchBox, Split, State, useFinBar, type Tone, type FinAct as Act } from '../finance/kit';

const ALIAS: [string[], string[]][] = [
  [['接口', '模型调用', '大模型', 'model', 'llm', 'token', 'openai', 'claude', 'gpt'], ['api']],
  [['出差', '机票', '火车', '住宿', '酒店', 'travel', 'flight', 'train', 'hotel'], ['差旅']],
  [['显卡', 'gpu', '算力', '服务器', 'server', 'compute'], ['服务器', 'gpu', '算力']],
  [['笔记本', '电脑', '台式机', 'laptop', 'computer', 'desktop'], ['电脑']],
  [['注册费', '会议', '参会', 'registration', 'conference'], ['会议注册']],
  [['订阅', '会员', 'subscription', 'membership'], ['会员订阅']],
];
const answer = (r: RuleLookup): [string, string, string] =>
  r.disputed ? [t('有争议'), 'warn', t('学校前后答复不一致，提交前请先咨询财务岗。')]
    : r.can_yes && r.has_no ? [t('可报销'), 'ok', t('并非各类经费均可报销，财务岗核对时安排至可报销的经费。')]
    : r.can_yes ? [t('可报销'), 'ok', t('按常规提交支出申请。')]
    : r.has_cond ? [t('有条件报销'), 'warn', t('满足下列条件方可报销。')]
    : r.has_no ? [t('不可报销'), 'bad', t('学校已答复不可报销，请勿先行垫付。')]
    : [t('尚未咨询'), '', t('学校尚未答复该类支出，提交前请先在下面向财务岗提问。')];
const VERDICT: Record<string, [string, string]> = { yes: [t('可报销'), 'ok'], no: [t('不可报销'), 'bad'], conditional: [t('有条件报销'), 'warn'] };

export function NativeAsk({ me, arg = '' }: { me: Me; arg?: string }) {
  const mobile = useIsMobile();
  const { data, error, reload } = useViews<{ rows: RuleLookup[]; asks: ReimbAsk[]; types: { id: string; name: string }[]; cards: { id: string; card_no: string; name: string; status: string }[] }>({
    rows: ['rule_lookup'], asks: ['reimb_ask'], types: ['expense_type'], cards: ['card_pick'] });
  const [kw, setKw] = useState('');
  const [act, setAct] = useState<Act | null>(null);
  const known = data?.rows.find((r) => r.expense_type_id === arg)?.name;
  const askAct = (): Act => ({ title: t('向财务岗提问'), label: t('提交'),
    hint: t('财务岗答复后会私信你，答复同时记入报销要求，以后在这一页能查到。'),
    fields: [{ name: 'topic', label: t('支出类型（例如：会议注册费、云服务器）'), value: known ?? kw.trim() }, { name: 'question', label: t('具体情况：买什么、多少钱、用在哪个研究单元'), type: 'area' }],
    run: (v) => rpc('ask_reimb', { topic: v.topic, question: v.question }) });
  useFinBar({ status: t('支出前先查能不能报'), primary: <PrimaryBtn onClick={() => setAct(askAct())}>{t('提问')}</PrimaryBtn> }, [known, kw]);
  if (!data) return <Loading error={error} />;
  const answerAct = (a: ReimbAsk): Act => ({ title: t('答复：{0}', { 0: a.topic }), label: t('答复'), hint: a.question,
    fields: [
      { name: 'verdict', label: t('结论'), options: [['yes', t('可报销')], ['conditional', t('有条件报销')], ['no', t('不可报销')]], value: 'yes' },
      { name: 'answer', label: t('答复（条件、要准备的材料）'), type: 'area' },
      { name: 'expense_type_id', label: t('记入哪一类支出'), options: (data.types ?? []).map((x): [string, string] => [x.id, x.name]) },
      { name: 'card_id', label: t('依据哪张经费卡的答复'), options: (data.cards ?? []).filter((c) => c.status === 'active').map((c): [string, string] => [c.id, `${c.card_no} ${c.name}`]) },
      { name: 'ruled_by', label: t('答复来源（学校财务或职能部门）'), value: t('学校财务') },
    ],
    run: (v) => rpc('answer_reimb_ask', { id: a.id, verdict: v.verdict, answer: v.answer, card_id: v.card_id, expense_type_id: v.expense_type_id, ruled_by: v.ruled_by }) });
  const withdrawAct = (a: ReimbAsk): Act => ({ title: t('撤回提问：{0}', { 0: a.topic }), label: t('撤回'), danger: true, fields: [],
    run: () => rpc('withdraw_reimb_ask', { id: a.id }) });
  const asks = (data.asks ?? []).filter((a) => a.status !== 'withdrawn').sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.created_at.localeCompare(a.created_at));
  const q = kw.trim().toLowerCase();
  const alias = (ALIAS.find(([words]) => words.some((w) => q && (w.includes(q) || q.includes(w))))?.[1] ?? []);
  const rows = data.rows.filter((r) => { const n = r.name.toLowerCase(); return n.includes(q) || alias.some((a) => n.includes(a)); }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const VT: Record<string, Tone> = { ok: 'done', bad: 'off', warn: 'alert' };
  const conclusion = (r: RuleLookup) => <State tone={VT[answer(r)[1]] ?? 'wait'}>{answer(r)[0]}</State>;
  const href = (id: string) => `#/requests/ask/${id}`;
  const type = data.rows.find((r) => r.expense_type_id === arg), one = asks.find((a) => a.id === arg);
  const cur = type ?? one ?? (mobile ? undefined : asks.find((a) => a.can_answer && a.status === 'open') ?? rows[0]);
  const isAsk = (x: RuleLookup | ReimbAsk): x is ReimbAsk => 'question' in x;
  const state = (a: ReimbAsk) => (a.status === 'open' ? t('待答复') : VERDICT[a.verdict ?? '']?.[0] ?? '');
  const list = <>
    <SearchBox label={t('支出类型')} value={kw} onChange={setKw} placeholder={t('差旅、接口、注册费')} />
    <ListGroup title={t('支出类型')}>{rows.map((r) => <ListRow key={r.expense_type_id} title={r.name} value={conclusion(r)} selected={cur === r} href={href(r.expense_type_id)} />)}
      {rows.length === 0 && <p className="px-2.5 py-3 text-sub text-muted-foreground">{data.rows.length === 0 ? t('暂无已登记的支出类型。') : t('没有相符的支出类型，点「提问」问财务岗。')}</p>}</ListGroup>
    {asks.length > 0 && !q && <ListGroup title={t('提问 {0}', { 0: asks.length })}>{asks.map((a) => <ListRow key={a.id} title={a.topic} sub={`${a.mine ? t('本人') : a.asker_name ?? ''} · ${day(a.created_at)}`} value={<span className="text-muted-foreground">{state(a)}</span>} selected={cur === a} href={href(a.id)} />)}</ListGroup>}
  </>;
  const back = { label: t('咨询'), href: '#/requests/ask' };
  const detail = !cur ? <Blank action={<Btn onClick={() => setAct(askAct())}>{t('提问')}</Btn>}>{t('还没有登记过的支出类型。')}</Blank> : isAsk(cur) ? <>
    <ObjTitle title={cur.topic} back={back} sub={`${cur.mine ? t('本人') : cur.asker_name ?? ''} · ${day(cur.created_at)} · ${state(cur)}`} actions={<Acts items={[cur.can_answer && { label: t('答复'), onClick: () => setAct(answerAct(cur)) }, cur.mine && cur.status === 'open' && { label: t('撤回'), onClick: () => setAct(withdrawAct(cur)) }]} />} />
    <Facts rows={[[t('问题'), cur.question], [t('结论'), cur.status !== 'open' && state(cur)], [t('答复'), cur.answer], [t('支出类型'), cur.type_name], [t('依据'), cur.card_no], [t('答复人'), cur.answered_by_name && `${cur.answered_by_name} · ${day(cur.answered_at)}`]]} />
  </> : (() => { const [text, , tip] = answer(cur), about = asks.filter((a) => a.type_name === cur.name); return <>
    <ObjTitle title={cur.name} back={back} sub={text} actions={can(me, 'read.finance') ? <Btn href="#/admin/rules">{t('采购与报销要求')}</Btn> : undefined} />
    <Facts rows={[[t('说明'), tip], [t('条件'), cur.notes], [t('采购路径'), cur.required_path && t(cur.required_path)]]} />
    {about.length > 0 && <><SectionHead note={about.length}>{t('提问与答复')}</SectionHead><DataTable label={t('提问与答复')} rows={about} id={(a) => a.id} href={(a) => href(a.id)} initial={['at', 'desc']} cols={[
      { key: 'q', label: t('问题'), main: true, cell: (a) => a.question }, { key: 'state', label: t('结论'), cell: state, sort: state }, { key: 'at', label: t('日期'), right: true, cell: (a) => day(a.created_at), sort: (a) => a.created_at },
    ]} phone={(a) => ({ title: a.question, sub: day(a.created_at), value: state(a) })} /></>}
  </>; })();
  return <div className="pb-8"><Split list={list} detail={detail} open={!!(type ?? one)} /><RunAct act={act} onClose={() => setAct(null)} onDone={reload} /></div>;
}
