import { useState } from 'react';
import { useViews, type Me, type RuleLookup } from '../api';
import { Badge, Empty, Loading, can, day } from '../ui';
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
    : [t('尚未咨询'), '', t('学校尚未答复该类支出，提交前请先咨询财务岗。')];

export function Ask({ me }: { me: Me }) {
  const { data, error } = useViews<{ rows: RuleLookup[] }>({ rows: ['rule_lookup'] });
  const [kw, setKw] = useState('');
  if (!data) return <Loading error={error} />;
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
        {rows.length === 0 ? <Empty>{data.rows.length === 0 ? t('暂无已登记的支出类型。') : t('未找到相符的支出类型，请更换关键词，或直接咨询财务岗。')}</Empty> : (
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
      </section>
    </>
  );
}
