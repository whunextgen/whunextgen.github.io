import { useState } from 'react';
import { rpc, useViews, type Me, type ReimbAsk, type RuleLookup } from '../api';
import { ActionDialog, Badge, Empty, Loading, can, day, type Field } from '../ui';
import { t } from '../i18n';

// 支出类型的别名：左边是成员常说的词，右边是支出类型名称里会出现的词
const ALIAS: [string[], string[]][] = [
  [['接口', '模型调用', '大模型', 'model', 'llm', 'token', 'openai', 'claude', 'gpt'], ['api']],
  [['出差', '机票', '火车', '住宿', '酒店', 'travel', 'flight', 'train', 'hotel'], ['差旅']],
  [['显卡', 'gpu', '算力', '服务器', 'server', 'compute'], ['服务器', 'gpu', '算力']],
  [['笔记本', '电脑', '台式机', 'laptop', 'computer', 'desktop'], ['电脑']],
  [['注册费', '会议', '参会', 'registration', 'conference'], ['会议注册']],
  [['订阅', '会员', 'subscription', 'membership'], ['会员订阅']],
];

// 能不能报：提支出之前先查这一类支出能不能报。不带经费卡，所有人都能查；按卡的答复记录只有财务岗和中心负责人看。
const answer = (r: RuleLookup): [string, string, string] =>
  r.disputed ? [t('有争议'), 'warn', t('学校前后答复不一致，提交前请先咨询财务岗。')]
    : r.can_yes && r.has_no ? [t('可报销'), 'ok', t('并非各类经费均可报销，财务岗核对时安排至可报销的经费。')]
    : r.can_yes ? [t('可报销'), 'ok', t('按常规提交支出申请。')]
    : r.has_cond ? [t('有条件报销'), 'warn', t('满足下列条件方可报销。')]
    : r.has_no ? [t('不可报销'), 'bad', t('学校已答复不可报销，请勿先行垫付。')]
    : [t('尚未咨询'), '', t('学校尚未答复该类支出，提交前请先在下面向财务岗提问。')];

const VERDICT: Record<string, [string, string]> = { yes: [t('可报销'), 'ok'], no: [t('不可报销'), 'bad'], conditional: [t('有条件报销'), 'warn'] };
interface Dlg { title: string; hint?: string; fields: Field[]; submitLabel: string; danger?: boolean; run: (v: Record<string, string>) => Promise<unknown> }

export function Ask({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ rows: RuleLookup[]; asks: ReimbAsk[]; types: { id: string; name: string }[]; cards: { id: string; card_no: string; name: string; status: string }[] }>({
    rows: ['rule_lookup'], asks: ['reimb_ask'], types: ['expense_type'], cards: ['card_pick'] });
  const [kw, setKw] = useState('');
  const [dlg, setDlg] = useState<Dlg | null>(null);
  if (!data) return <Loading error={error} />;
  // 查不到时提问（v 线 0582）：财务岗答复时选经费卡和支出类型，答复记入报销要求
  const askAct = (): Dlg => ({ title: t('向财务岗提问'), submitLabel: t('提交'),
    hint: t('财务岗答复后会私信你，答复同时记入报销要求，以后在这一页能查到。'),
    fields: [{ name: 'topic', label: t('支出类型（例如：会议注册费、云服务器）'), value: kw.trim() }, { name: 'question', label: t('具体情况：买什么、多少钱、用在哪个研究单元'), type: 'area' }],
    run: (v) => rpc('ask_reimb', { topic: v.topic, question: v.question }).then(reload) });
  const answerAct = (a: ReimbAsk): Dlg => ({ title: t('答复：{0}', { 0: a.topic }), submitLabel: t('答复'), hint: a.question,
    fields: [
      { name: 'verdict', label: t('结论'), options: [['yes', t('可报销')], ['conditional', t('有条件报销')], ['no', t('不可报销')]], value: 'yes' },
      { name: 'answer', label: t('答复（条件、要准备的材料）'), type: 'area' },
      { name: 'expense_type_id', label: t('记入哪一类支出'), options: (data.types ?? []).map((x): [string, string] => [x.id, x.name]) },
      { name: 'card_id', label: t('依据哪张经费卡的答复'), options: (data.cards ?? []).filter((c) => c.status === 'active').map((c): [string, string] => [c.id, `${c.card_no} ${c.name}`]) },
      { name: 'ruled_by', label: t('答复来源（学校财务或职能部门）'), value: t('学校财务') },
    ],
    run: (v) => rpc('answer_reimb_ask', { id: a.id, verdict: v.verdict, answer: v.answer, card_id: v.card_id, expense_type_id: v.expense_type_id, ruled_by: v.ruled_by }).then(reload) });
  const withdrawAct = (a: ReimbAsk): Dlg => ({ title: t('撤回提问：{0}', { 0: a.topic }), submitLabel: t('撤回'), danger: true, fields: [],
    run: () => rpc('withdraw_reimb_ask', { id: a.id }).then(reload) });
  const asks = (data.asks ?? []).filter((a) => a.status !== 'withdrawn').sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.created_at.localeCompare(a.created_at));
  // 常用的叫法也能搜到（#120）：输入「接口」能找到「API 充值」，不分大小写
  const q = kw.trim().toLowerCase();
  const alias = (ALIAS.find(([words]) => words.some((w) => q && (w.includes(q) || q.includes(w))))?.[1] ?? []);
  const rows = data.rows.filter((r) => { const n = r.name.toLowerCase(); return n.includes(q) || alias.some((a) => n.includes(a)); }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  return (
    <>
      <div className="top"><h2>{t('报销咨询')}</h2>{can(me, 'read.finance') && <a className="btn ghost" href="#/admin/rules">{t('采购与报销要求')}</a>}</div>
      <p className="lede">{t('支出前请先在此查询该类支出可否报销。结论来自学校财务的答复，由财务岗登记；未查到或有争议的，先咨询财务岗再支出。')}</p>
      <section className="card">
        <h3>{t('按支出类型查询')}</h3>
        <label className="field" style={{ maxWidth: 320 }}><span>{t('支出类型')}</span><input value={kw} onChange={(e) => setKw(e.target.value)} placeholder={t('输入关键词，例如：差旅、接口')} /></label>
        {rows.length === 0 ? <Empty>{data.rows.length === 0 ? t('暂无已登记的支出类型。') : t('未找到相符的支出类型，请更换关键词，或在下面向财务岗提问。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('支出类型')}</th><th>{t('结论')}</th><th>{t('说明')}</th><th>{t('最近答复')}</th></tr></thead>
            <tbody>{rows.map((r) => { const [text, tone, tip] = answer(r); return (
              <tr key={r.expense_type_id}><td>{r.name}{r.required_path && <span className="sub2">{t('采用{0}', { 0: t(r.required_path) })}</span>}</td>
                <td><Badge tone={tone}>{text}</Badge></td>
                <td className="wrap">{tip}{r.notes && <div className="sub2" style={{ marginLeft: 0 }}>{t('条件：')}{r.notes}</div>}</td>
                <td>{r.ruled_on ? day(r.ruled_on) : '—'}</td></tr>); })}</tbody>
          </table></div>
        )}
        <p className="hint">{t('可报销的，在「支出申请」中从研究单元预算行提交。最终列支的经费类别由财务岗核对时安排，申请人无需选择。')}</p>
        <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="sm" onClick={() => setDlg(askAct())}>{t('查不到，向财务岗提问')}</button></div>
      </section>
      <section className="card">
        <h3>{t('提问与答复')}</h3>
        {asks.length === 0 ? <Empty>{t('还没有提问。查不到或有争议的支出，点上面的「向财务岗提问」。')}</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>{t('支出类型')}</th><th>{t('问题')}</th><th>{t('答复')}</th><th /></tr></thead>
            <tbody>{asks.map((a) => (
              <tr key={a.id}><td>{a.topic}<span className="sub2">{a.mine ? t('本人') : a.asker_name ?? ''} {day(a.created_at)}</span></td>
                <td className="wrap">{a.question}</td>
                <td className="wrap">{a.status === 'open' ? <Badge tone="pri">{t('待答复')}</Badge>
                  : <><Badge tone={VERDICT[a.verdict ?? '']?.[1] ?? ''}>{VERDICT[a.verdict ?? '']?.[0] ?? ''}</Badge> {a.answer}
                    <span className="sub2">{[a.type_name, a.card_no, a.answered_by_name, day(a.answered_at)].filter(Boolean).join(' · ')}</span></>}</td>
                <td><div className="acts">{a.can_answer && <button className="sm" onClick={() => setDlg(answerAct(a))}>{t('答复')}</button>}
                  {a.mine && a.status === 'open' && <button className="sm ghost" onClick={() => setDlg(withdrawAct(a))}>{t('撤回')}</button>}</div></td></tr>))}</tbody>
          </table></div>
        )}
      </section>
      {dlg && <ActionDialog title={dlg.title} hint={dlg.hint} fields={dlg.fields} submitLabel={dlg.submitLabel} danger={dlg.danger} onSubmit={dlg.run} onClose={() => setDlg(null)} />}
    </>
  );
}
