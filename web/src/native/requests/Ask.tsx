// 报销咨询（原生 shadcn 版，在「支出」的报销咨询栏里）：按支出类型查能不能报，查不到向财务岗提问。
// 视图、rpc（ask_reimb、answer_reimb_ask、withdraw_reimb_ask）、别名与结论规则同 pages/Ask.tsx
import { useState } from 'react';
import { rpc, useViews, type Me, type ReimbAsk, type RuleLookup } from '../../api';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { go } from '../../bridge';
import { Search } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loading } from '../kit';
import { Group, GroupHead, GroupNone, GroupRow } from '../group';
import { MoreMenu, PrimaryBtn, useFinBar } from '../finance/kit';
import { ActHost, type Act } from './shared';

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

export function NativeAsk({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ rows: RuleLookup[]; asks: ReimbAsk[]; types: { id: string; name: string }[]; cards: { id: string; card_no: string; name: string; status: string }[] }>({
    rows: ['rule_lookup'], asks: ['reimb_ask'], types: ['expense_type'], cards: ['card_pick'] });
  const [kw, setKw] = useState('');
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const askAct = (): Act => ({ title: t('向财务岗提问'), label: t('提交'),
    hint: t('财务岗答复后会私信你，答复同时记入报销要求，以后在这一页能查到。'),
    fields: [{ name: 'topic', label: t('支出类型（例如：会议注册费、云服务器）'), value: kw.trim() }, { name: 'question', label: t('具体情况：买什么、多少钱、用在哪个研究单元'), type: 'area' }],
    run: (v) => rpc('ask_reimb', { topic: v.topic, question: v.question }) });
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
  const askBtns = (a: ReimbAsk) => <>{a.can_answer && <Button size="sm" onClick={() => setAct(answerAct(a))}>{t('答复')}</Button>}
    {a.mine && a.status === 'open' && <Button size="sm" variant="secondary" onClick={() => setAct(withdrawAct(a))}>{t('撤回')}</Button>}</>;
  // 改版第三块（12-16）：一个搜索框、一组支出类型，结论一律是行尾灰字，只有「不可报销」加粗，提醒别先垫付（C7）；没有彩色描边标签。主操作「提问」在工具栏
  const conclusion = (r: RuleLookup) => { const [text, tone] = answer(r); return <span className={cn('text-sub', tone === 'bad' ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{text}</span>; };
  return (
    <div className="pb-6">
      <AskBar onAsk={() => setAct(askAct())} rules={can(me, 'read.finance')} />
      <div className="relative mb-1">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input id="ask-kw" type="search" aria-label={t('支出类型')} value={kw} onChange={(e) => setKw(e.target.value)} placeholder={t('差旅、接口、注册费')} className="h-10 rounded-xl border-0 bg-[var(--zz-fill)] pl-9" />
      </div>
      <GroupHead>{t('支出类型')}</GroupHead>
      <Group>
        {rows.length === 0 ? <GroupNone>{data.rows.length === 0 ? t('暂无已登记的支出类型。') : t('未找到相符的支出类型，请更换关键词，或点「提问」问财务岗。')}</GroupNone>
          : rows.map((r) => { const [, , tip] = answer(r); return (
            <GroupRow key={r.expense_type_id}>
              <span className="min-w-0 flex-1"><span className="block">{r.name}</span>
                <span className="block text-small text-muted-foreground">{r.required_path ? t('采用{0}', { 0: t(r.required_path) }) + t('，') : ''}{tip}{r.notes ? ` ${t('条件：')}${r.notes}` : ''}</span></span>
              {conclusion(r)}
            </GroupRow>); })}
      </Group>
      <p className="mt-1.5 px-1 text-small text-muted-foreground">{t('结论来自学校财务的答复，由财务岗登记。可报销的，在「申请」栏从研究单元预算行提交；最终列支的经费由财务岗核对时安排。')}</p>
      <GroupHead right={asks.length || undefined}>{t('提问与答复')}</GroupHead>
      <Group>
        {asks.length === 0 ? <GroupNone>{t('还没有提问。查不到或有争议的支出，点「提问」。')}</GroupNone> : asks.map((a) => (
          <GroupRow key={a.id} className="flex-wrap items-start py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{a.topic}<span className="ml-2 text-small font-normal text-muted-foreground">{a.mine ? t('本人') : a.asker_name ?? ''} {day(a.created_at)}</span></span>
              <span className="block text-sub">{a.question}</span>
              {a.status === 'open' ? <span className="block text-small text-muted-foreground">{t('待答复')}</span>
                : <span className="mt-0.5 block text-sub"><span className={cn(a.verdict === 'no' ? 'font-semibold' : 'text-muted-foreground')}>{VERDICT[a.verdict ?? '']?.[0] ?? ''}</span> {a.answer}
                  <span className="block text-small text-muted-foreground">{[a.type_name, a.card_no, a.answered_by_name, day(a.answered_at)].filter(Boolean).join(' · ')}</span></span>}
            </span>
            {(a.can_answer || (a.mine && a.status === 'open')) && <span className="flex shrink-0 gap-1.5">{askBtns(a)}</span>}
          </GroupRow>))}
      </Group>
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}

// 工具栏：主操作「提问」；财务岗的「采购与报销要求」放进「…」
function AskBar({ onAsk, rules }: { onAsk: () => void; rules: boolean }) {
  useFinBar({ status: t('支出前先查能不能报'), actions: rules ? <MoreMenu items={[{ label: t('采购与报销要求'), onClick: () => go('/admin/rules') }]} /> : undefined,
    primary: <PrimaryBtn onClick={onAsk}>{t('提问')}</PrimaryBtn> }, [rules]);
  return null;
}
