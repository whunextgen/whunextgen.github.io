// 报销咨询（原生 shadcn 版，在「支出」的报销咨询栏里）：按支出类型查能不能报，查不到向财务岗提问。
// 视图、rpc（ask_reimb、answer_reimb_ask、withdraw_reimb_ask）、别名与结论规则同 pages/Ask.tsx
import { useState } from 'react';
import { rpc, useViews, type Me, type ReimbAsk, type RuleLookup } from '../../api';
import { can, day } from '../../ui';
import { t } from '../../i18n';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, Loading, StatusBadge } from '../kit';
import { ActHost, Section, type Act } from './shared';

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
const sub = 'text-xs text-muted-foreground';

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
  const verdict = (a: ReimbAsk) => a.status === 'open' ? <StatusBadge tone="pri">{t('待答复')}</StatusBadge>
    : <><StatusBadge tone={VERDICT[a.verdict ?? '']?.[1] ?? ''}>{VERDICT[a.verdict ?? '']?.[0] ?? ''}</StatusBadge> {a.answer}
      <div className={sub}>{[a.type_name, a.card_no, a.answered_by_name, day(a.answered_at)].filter(Boolean).join(' · ')}</div></>;
  const askBtns = (a: ReimbAsk) => <>{a.can_answer && <Button size="sm" onClick={() => setAct(answerAct(a))}>{t('答复')}</Button>}
    {a.mine && a.status === 'open' && <Button size="sm" variant="outline" onClick={() => setAct(withdrawAct(a))}>{t('撤回')}</Button>}</>;
  return (
    <div className="pb-6">
      <div className="mb-3 flex flex-wrap items-start gap-3">
        <p className="max-w-[80ch] flex-1 text-[13px] text-muted-foreground">{t('支出前请先在此查询该类支出可否报销。结论来自学校财务的答复，由财务岗登记；未查到或有争议的，先咨询财务岗再支出。')}</p>
        {can(me, 'read.finance') && <Button variant="outline" asChild><a href="#/admin/rules">{t('采购与报销要求')}</a></Button>}
      </div>
      <Section title={t('按支出类型查询')} hint={null}>
        <Field className="max-w-80"><FieldLabel htmlFor="ask-kw">{t('支出类型')}</FieldLabel><Input id="ask-kw" type="search" value={kw} onChange={(e) => setKw(e.target.value)} placeholder={t('输入关键词，例如：差旅、接口')} /></Field>
        {rows.length === 0 ? <Empty>{data.rows.length === 0 ? t('暂无已登记的支出类型。') : t('未找到相符的支出类型，请更换关键词，或在下面向财务岗提问。')}</Empty> : <>
          <div className="hidden md:block"><Table>
            <TableHeader><TableRow><TableHead>{t('支出类型')}</TableHead><TableHead>{t('结论')}</TableHead><TableHead>{t('说明')}</TableHead><TableHead>{t('最近答复')}</TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((r) => { const [text, tone, tip] = answer(r); return (
              <TableRow key={r.expense_type_id} className="align-top">
                <TableCell className="font-medium">{r.name}{r.required_path && <div className={sub}>{t('采用{0}', { 0: t(r.required_path) })}</div>}</TableCell>
                <TableCell><StatusBadge tone={tone}>{text}</StatusBadge></TableCell>
                <TableCell className="whitespace-normal">{tip}{r.notes && <div className={sub}>{t('条件：')}{r.notes}</div>}</TableCell>
                <TableCell>{r.ruled_on ? day(r.ruled_on) : '—'}</TableCell></TableRow>); })}</TableBody>
          </Table></div>
          <ul className="space-y-2 md:hidden">{rows.map((r) => { const [text, tone, tip] = answer(r); return (
            <li key={r.expense_type_id}><Card size="sm"><CardContent className="space-y-1.5">
              <div className="flex items-start justify-between gap-2"><div className="font-medium">{r.name}{r.required_path && <div className={sub}>{t('采用{0}', { 0: t(r.required_path) })}</div>}</div><StatusBadge tone={tone}>{text}</StatusBadge></div>
              <div className="text-[13px]">{tip}{r.notes && <div className={sub}>{t('条件：')}{r.notes}</div>}</div>
              <div className={sub}>{t('最近答复')} {r.ruled_on ? day(r.ruled_on) : '—'}</div>
            </CardContent></Card></li>); })}</ul>
        </>}
        <p className="text-[13px] text-muted-foreground">{t('可报销的，在「支出申请」中从研究单元预算行提交。最终列支的经费类别由财务岗核对时安排，申请人无需选择。')}</p>
        <Button onClick={() => setAct(askAct())}>{t('查不到，向财务岗提问')}</Button>
      </Section>
      <Section title={t('提问与答复')}>
        {asks.length === 0 ? <Empty>{t('还没有提问。查不到或有争议的支出，点上面的「向财务岗提问」。')}</Empty> : <>
          <div className="hidden md:block"><Table>
            <TableHeader><TableRow><TableHead>{t('支出类型')}</TableHead><TableHead>{t('问题')}</TableHead><TableHead>{t('答复')}</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>{asks.map((a) => (
              <TableRow key={a.id} className="align-top">
                <TableCell className="font-medium">{a.topic}<div className={sub}>{a.mine ? t('本人') : a.asker_name ?? ''} {day(a.created_at)}</div></TableCell>
                <TableCell className="max-w-80 whitespace-normal">{a.question}</TableCell>
                <TableCell className="max-w-96 whitespace-normal">{verdict(a)}</TableCell>
                <TableCell><div className="flex justify-end gap-1.5">{askBtns(a)}</div></TableCell></TableRow>))}</TableBody>
          </Table></div>
          <ul className="space-y-2 md:hidden">{asks.map((a) => (
            <li key={a.id}><Card size="sm"><CardContent className="space-y-1.5">
              <div className="font-medium">{a.topic}<div className={sub}>{a.mine ? t('本人') : a.asker_name ?? ''} {day(a.created_at)}</div></div>
              <div className="text-[13px]">{a.question}</div>
              <div className="text-[13px]">{verdict(a)}</div>
              {(a.can_answer || (a.mine && a.status === 'open')) && <div className="flex gap-1.5 border-t pt-2">{askBtns(a)}</div>}
            </CardContent></Card></li>))}</ul>
        </>}
      </Section>
      <ActHost act={act} onClose={() => setAct(null)} onDone={reload} />
    </div>
  );
}
