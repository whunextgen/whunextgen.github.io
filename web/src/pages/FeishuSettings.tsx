import { useState } from 'react';
import { rpc, useViews } from '../api';
import { ActionDialog, Badge, Loading, type Field } from '../ui';
import { t } from '../i18n';
import { MANUALS } from '../guide';

// 设置 · 飞书（0383）：全员群、协助群、录音稿整理的会议类别、使用手册的知识库节点。只有中心负责人能改
interface Chat { which: 'notice' | 'assist'; label: string; chat_id: string | null; chat_name: string | null; gone: boolean }
interface Act { label: string; title: string; hint?: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> }
// 能在私信卡片上直接办的几类（0500）
const ACTS: [string, string][] = [['unit_consent', t('研究单元申请：课题负责人同意')], ['req_confirm', t('支出申请：研究单元负责人确认')], ['req_approve', t('支出申请：中心负责人批准')],
  ['motion_vote', t('会外表决、研究单元立项表决：投票')], ['term_sign', t('学期考核意见：考核人签署')]];
const KINDS: [string, string][] = [['seminar', t('主题研讨会')], ['lecture', t('周日讲座')], ['council', t('联席会议')], ['finance', t('财务人事会议')], ['training', t('训练课程')]];

export function FeishuSettings() {
  const { data, error, reload } = useViews<{ chats: Chat[]; list: { id: string; name: string }[]; tr: { kinds: string[]; can_set: boolean }[]; ca: { kinds: string[]; can_set: boolean }[]; nodes: { key: string; node: string; can_set: boolean }[] }>(
    { chats: ['group_chat_setting'], list: ['feishu_chat'], tr: ['transcript_setting'], ca: ['card_act_setting'], nodes: ['manual_node'] });
  const [act, setAct] = useState<Act | null>(null);
  if (!data) return <Loading error={error} />;
  const opts: [string, string][] = [['', t('不选（用部署配置）')], ...[...data.list].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((c): [string, string] => [c.id, c.name || t('（未命名的群）')])];
  const kinds = data.tr[0]?.kinds ?? [];
  const acts = data.ca[0]?.kinds ?? [];
  const node = (k: string) => data.nodes.find((x) => x.key === k)?.node ?? '';
  const books: [string, string][] = [['home', t('知识库目录')], ...Object.entries(MANUALS).map(([k, [n]]): [string, string] => [k, n])];
  return (
    <>
      <section className="card">
        <h3>{t('飞书群')}</h3>
        <p className="hint">{t('全员群收系统通知、征稿、讲座预告；协助群收 GitHub 事件。列出的是正则所在的群，每小时更新一次；正则退出的群不再列出，在用的群退出时通知中心负责人。')}</p>
        <table><tbody>{data.chats.map((c) => <tr key={c.which}><td>{c.label}</td>
          <td>{c.chat_id ? <>{c.chat_name ?? c.chat_id}{c.gone && <> <Badge tone="bad">{t('正则已不在群里')}</Badge></>}</> : <span className="sub2">{t('未选，用部署配置')}</span>}</td>
          <td className="r"><button className="ghost sm" onClick={() => setAct({ title: t('选{0}', { 0: c.label }), label: t('保存'), hint: t('要选的群不在列表里的，先在群设置里把正则加进群。'),
            fields: [{ name: 'chat', label: c.label, options: opts, required: false, value: c.chat_id ?? '' }], run: (v) => rpc('set_group_chat', { which: c.which, chat: v.chat || null }) })}>{t('选群')}</button></td></tr>)}</tbody></table>
      </section>
      <section className="card">
        <h3>{t('录音稿整理')}</h3>
        <p className="hint">{t('散会后取飞书妙记或 Zoom 云录制的逐字稿、找出会上提的质疑的会议类别。现在：{0}。', { 0: kinds.map((k) => KINDS.find(([x]) => x === k)?.[1] ?? k).join(t('、')) || t('都不取') })}</p>
        {data.tr[0]?.can_set && <button className="ghost sm" onClick={() => setAct({ title: t('录音稿整理的会议类别'), label: t('保存'),
          fields: [{ name: 'kinds', label: t('会议类别'), type: 'multi', options: KINDS, required: false, value: kinds.join(',') }],
          run: (v) => rpc('set_transcript_kinds', { kinds: v.kinds.split(',').filter(Boolean) }) })}>{t('修改')}</button>}
      </section>
      <section className="card">
        <h3>{t('卡片上办理')}</h3>
        <p className="hint">{t('私信卡片上直接点按钮办的事项。点的人须是卡片的收件人，按他在正则里的权限照常核对；退回、不同意要写原因的仍到正则里办。现在：{0}。', { 0: acts.map((k) => ACTS.find(([x]) => x === k)?.[1] ?? k).join(t('；')) || t('都不在卡片上办') })}</p>
        {data.ca[0]?.can_set && <button className="ghost sm" onClick={() => setAct({ title: t('能在卡片上办的事项'), label: t('保存'),
          fields: [{ name: 'kinds', label: t('事项'), type: 'multi', options: ACTS, required: false, value: acts.join(',') }],
          run: (v) => rpc('set_card_act_kinds', { kinds: v.kinds.split(',').filter(Boolean) }) })}>{t('修改')}</button>}
      </section>
      <section className="card">
        <h3>{t('使用手册')}</h3>
        <p className="hint">{t('使用指南页「完整手册」各本的链接。节点编号是知识库链接 /wiki/ 后面那一串字母和数字；手册挪了位置的在这里改。')}</p>
        <table><tbody>{books.map(([k, n]) => <tr key={k}><td>{n}</td><td className="mono">{node(k) || '—'}</td>
          <td className="r">{data.nodes[0]?.can_set && <button className="ghost sm" onClick={() => setAct({ title: t('知识库节点：{0}', { 0: n }), label: t('保存'),
            fields: [{ name: 'node', label: t('节点编号'), required: false, value: node(k) }], run: (v) => rpc('set_manual_node', { key: k, node: v.node || null }) })}>{t('改')}</button>}</td></tr>)}</tbody></table>
      </section>
      {act && <ActionDialog title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={async (v) => { await act.run(v); reload(); }} onClose={() => setAct(null)} />}
    </>
  );
}
