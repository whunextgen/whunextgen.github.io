import { useEffect, useState } from 'react';
import { rpc, useViews, view, type Me } from '../api';
import { ActionDialog, Badge, Empty, Loading } from '../ui';
import { t, tn } from '../i18n';

// 组内宣传（0268）：成员写下要宣传什么，说明有没有写好的通知——有就附原文，没有由审批人起草。
// 提交后正则私信审批人（默认曲保杰，中心负责人可改）。审批人通过时选渠道：
// 飞书群由正则直接发到中心全员群；微信群和小红书没有对外接口，人工发好以后在本页登记。
type Status = 'pending' | 'returned' | 'approved' | 'rejected' | 'withdrawn';
type Act = 'approve' | 'return' | 'reject' | 'draft' | 'publish';

interface Pub { at?: string; by?: string; url?: string; auto?: boolean }
interface Row {
  id: string; seq: number; status: Status; content: string; has_notice: boolean; notice: string | null;
  want_channels: string[]; draft: string | null; final_text: string | null; channels: string[];
  published: Record<string, Pub>; manual_todo: string[]; note: string | null;
  feishu_state: string | null; feishu_error: string | null;
  created_at: string; updated_at: string; decided_at: string | null;
  user_name: string; decided_by_name: string | null; mine: boolean; can_decide: boolean;
}
interface Setting { approver_id: string | null; approver_name: string | null; approver_active: boolean; updated_by_name: string | null; updated_at: string }

// 视图回来的数组列可能是数组，也可能是 {a,b} 这样的字符串；读入时先按 unknown 收，还原成数组以后再当 Row 用
type RawRow = Omit<Row, 'want_channels' | 'channels' | 'manual_todo' | 'published'> & {
  want_channels: unknown; channels: unknown; manual_todo: unknown; published: Record<string, Pub> | null;
};

const ST: Record<Status, [string, string]> = {
  pending: [t('待审批'), 'warn'], returned: [t('已退回'), 'bad'], approved: [t('已通过'), 'ok'], rejected: [t('已拒绝'), ''], withdrawn: [t('已撤回'), ''],
};
const CH: Record<string, string> = { feishu: t('飞书群'), wechat: t('微信群'), xiaohongshu: t('小红书') };
const CH_OPTIONS: [string, string][] = Object.entries(CH);
// 飞书群是否真发出去了，看队列行的状态：queued 只是排上队，不代表已经发到群里
const feishuText = (state: string | null | undefined, err: string | null | undefined) =>
  state === 'sent' ? t('已发到飞书群')
  : state === 'failed' ? t('发送失败{0}', { 0: err ? t('：{err}', { err }) : '' })
  : state === 'queued' ? t('已进发送队列，等发送端发出')
  : t('已进发送队列，发送状态未知');

// 数组列万一回来是 {a,b} 这样的字符串，也还原成数组
const arr = (v: unknown): string[] => Array.isArray(v) ? (v as string[])
  : typeof v === 'string' && v.length > 2 && v.startsWith('{') ? v.slice(1, -1).split(',').filter(Boolean) : [];
const labels = (v: unknown) => arr(v).map((c) => CH[c] ?? c).join(t('、'));
// 库里是 UTC，按北京时间显示
const when = (v: string | null | undefined) => {
  const tv = v ? Date.parse(v) : NaN;
  return Number.isNaN(tv) ? '—' : new Date(tv + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');
};

export function PromotionPage({ me }: { me: Me }) {
  const director = me.role === 'director';
  const { data, error, reload } = useViews<{ rows: RawRow[]; setting: Setting[] }>({ rows: ['promotion'], setting: ['promotion_setting'] });
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [err, setErr] = useState('');
  const [form, setForm] = useState<'' | 'new' | number>('');
  const [act, setAct] = useState<{ kind: Act; row: Row } | null>(null);
  const [approver, setApprover] = useState(false);
  // 人员名单只有中心负责人会用到；别的角色请求会因权限不足失败，不放进同一批，免得整页报错
  useEffect(() => {
    if (!director) return;
    view<{ id: string; name: string; active: boolean }>('users')
      .then((u) => setPeople(u.filter((x) => x.active).sort((a, b) => a.name.localeCompare(b.name, 'zh'))))
      .catch(() => setPeople([]));
  }, [director]);
  if (!data) return <Loading error={error} />;
  const rows = data.rows.map((r): Row => ({
    ...r, want_channels: arr(r.want_channels), channels: arr(r.channels), manual_todo: arr(r.manual_todo), published: r.published ?? {},
  })).sort((a, b) => b.seq - a.seq);
  const setting = data.setting[0];
  const todo = rows.filter((r) => r.can_decide && (r.status === 'pending' || (r.status === 'approved' && r.manual_todo.length > 0)));
  const mine = rows.filter((r) => r.mine && !todo.includes(r));
  const others = rows.filter((r) => !r.mine && !todo.includes(r));
  const editing = typeof form === 'number' ? rows.find((r) => r.seq === form) : undefined;
  // 写操作成功后重新取数；出错交给弹窗显示，不关窗
  const ok = (p: Promise<unknown>) => p.then(() => { setErr(''); reload(); });
  const withdraw = (r: Row) => {
    if (!window.confirm(t('确定撤回第 {seq} 号宣传申请吗？撤回后审批人那边就不用处理了。', { seq: r.seq }))) return;
    setErr('');
    rpc('withdraw_promotion', { seq: r.seq }).then(reload).catch((e: Error) => setErr(e.message));
  };

  const item = (r: Row) => {
    const text = r.final_text ?? r.draft ?? (r.has_notice ? r.notice : null);
    const textLabel = r.final_text ? t('定稿') : r.draft ? t('草稿') : t('申请人附的通知');
    return (
      <section className="card" key={r.seq} style={{ marginBottom: 12 }}>
        <div className="actions" style={{ marginBottom: 6, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          <b>{tn('第 {seq} 号', { seq: r.seq })}</b>
          <Badge tone={ST[r.status][1]}>{ST[r.status][0]}</Badge>
          <span className="sub2">{r.user_name} · {when(r.created_at)}</span>
          <span className="sub2">{r.has_notice ? t('已有写好的通知') : t('没有写好的通知')}</span>
          <span className="sub2">{t('期望渠道：')}{labels(r.want_channels) || t('未指定')}</span>
          {r.status === 'approved' && <span className="sub2">{t('发布渠道：')}{labels(r.channels) || t('未指定')}</span>}
        </div>
        <p style={{ whiteSpace: 'pre-wrap', margin: '0 0 8px' }}>{r.content}</p>
        {text && (
          <details>
            <summary className="sub2">{textLabel}</summary>
            <p style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{text}</p>
          </details>
        )}
        {Object.entries(r.published).map(([c, p]) => (
          <p key={c} className="sub2" style={{ margin: '6px 0 0' }}>
            {CH[c] ?? c}{tn('：{0} ·', { 0: p.auto ? feishuText(r.feishu_state, r.feishu_error) : t('已人工发布') })} {when(p.at)}
            {p.url && <> · <a href={p.url} target="_blank" rel="noreferrer">{t('链接')}</a></>}
          </p>
        ))}
        {r.manual_todo.length > 0 && <p className="hint" style={{ margin: '6px 0 0' }}>{t('待人工发布：')}{labels(r.manual_todo)}</p>}
        {r.note && (
          <p className={r.status === 'returned' || r.status === 'rejected' ? 'msg bad' : 'sub2'} style={{ margin: '6px 0 0' }}>
            {r.status === 'returned' ? t('退回意见：') : r.status === 'rejected' ? t('原因：') : t('备注：')}{r.note}
          </p>
        )}
        {r.decided_at && <p className="sub2" style={{ margin: '6px 0 0' }}>{r.decided_by_name ?? '—'} {tn('于 {0} 处理', { 0: when(r.decided_at) })}</p>}
        <div className="actions" style={{ marginTop: 10, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          {r.can_decide && r.status === 'pending' && <>
            {!r.has_notice && <button className="ghost sm" onClick={() => setAct({ kind: 'draft', row: r })}>{r.draft ? t('改稿') : t('写稿')}</button>}
            <button className="sm" onClick={() => setAct({ kind: 'approve', row: r })}>{t('通过')}</button>
            <button className="ghost sm" onClick={() => setAct({ kind: 'return', row: r })}>{t('退回修改')}</button>
            <button className="ghost sm" onClick={() => setAct({ kind: 'reject', row: r })}>{t('拒绝')}</button>
          </>}
          {r.can_decide && r.status === 'approved' && r.manual_todo.length > 0 &&
            <button className="sm" onClick={() => setAct({ kind: 'publish', row: r })}>{t('登记发布')}</button>}
          {r.mine && r.status === 'returned' && <button className="sm" onClick={() => setForm(r.seq)}>{t('修改后重新提交')}</button>}
          {r.mine && (r.status === 'pending' || r.status === 'returned') &&
            <button className="ghost sm" onClick={() => withdraw(r)}>{t('撤回')}</button>}
        </div>
      </section>
    );
  };

  return (
    <div className="wb">
      <h2>{t('组内宣传')}</h2>
      <p className="hint">
        {tn('写下要宣传的内容，说明通知是不是已经写好了：写好了附上原文，没写由审批人起草。提交后正则私信审批人{0}。 通过时要选渠道：{1}；微信群和小红书没有对外接口，审批人人工发布后在本页登记。', { 0: setting?.approver_active ? t('（{approver_name}）', { approver_name: setting.approver_name }) : t('（现在没有在用的审批人，由中心负责人处理）'), 1: <b>{t('飞书群由正则直接发到中心全员群')}</b> })}
      </p>
      {err && <p className="err">{err}</p>}
      {director && (
        <p className="hint">
          {t('审批人：')}{setting?.approver_name
            ? `${setting.approver_name}${setting.approver_active ? '' : t('（账号已停用，改由中心负责人审批）')}`
            : t('未设置，由中心负责人审批')}
          {setting?.updated_by_name && t(' · {updated_by_name} {0} 设定', { updated_by_name: setting.updated_by_name, 0: when(setting.updated_at) })}
          {' '}<button className="ghost sm" onClick={() => setApprover(true)}>{t('更改')}</button>
        </p>
      )}
      <div className="actions" style={{ margin: '0 0 16px', justifyContent: 'flex-start' }}>
        <button onClick={() => setForm('new')}>{t('申请组内宣传')}</button>
      </div>

      {todo.length > 0 && <>
        <h3>{tn('待我处理（{length}）', { length: todo.length })}</h3>
        {todo.map(item)}
      </>}

      <h3>{t('我的申请')}</h3>
      {!rows.some((r) => r.mine) ? <Empty>{t('还没有提交过宣传申请。')}</Empty> : mine.map(item)}

      {others.length > 0 && <>
        <h3>{tn('其他人提交的（{length}）', { length: others.length })}</h3>
        {others.map(item)}
      </>}

      {form !== '' && <ActionDialog
        title={form === 'new' ? t('申请组内宣传') : t('修改后重新提交（第 {form} 号）', { form })}
        submitLabel={t('提交')}
        hint={editing?.note
          ? t('上次退回的意见：{note}', { note: editing.note })
          : t('内容连同通知原文一起送给审批人；没有现成通知的，审批人起草后给你看。')}
        fields={[
          { name: 'content', label: t('要宣传的内容（做什么、面向谁、希望达到什么效果）'), type: 'area', value: editing?.content ?? '' },
          { name: 'has_notice', label: t('通知已经写好了'), type: 'check', value: editing?.has_notice ? 'true' : 'false' },
          { name: 'notice', label: t('通知原文（写好了才填）'), type: 'area', required: false, value: editing?.notice ?? '' },
          { name: 'channels', label: t('期望的发布渠道（可不选，由审批人定）'), type: 'multi', options: CH_OPTIONS, required: false, value: arr(editing?.want_channels).join(',') },
        ]}
        onSubmit={(v) => {
          const has = v.has_notice === 'true';
          if (has && !v.notice.trim()) return Promise.reject(new Error(t('勾了「通知已经写好了」，请附上通知原文')));
          const args = { content: v.content, has_notice: has, notice: has ? v.notice : null, channels: v.channels || null };
          return form === 'new' ? ok(rpc('submit_promotion', args)) : ok(rpc('resubmit_promotion', { seq: form, ...args }));
        }}
        onClose={() => setForm('')} />}

      {act?.kind === 'draft' && <ActionDialog
        title={t('给第 {seq} 号写稿', { seq: act.row.seq })}
        submitLabel={t('保存稿子')}
        hint={t('申请人在自己的申请里看得到这份稿子。通过时也可以直接改定稿。')}
        fields={[{ name: 'draft', label: t('通知稿'), type: 'area', value: act.row.draft ?? (act.row.has_notice ? act.row.notice ?? '' : '') }]}
        onSubmit={(v) => ok(rpc('save_promotion_draft', { seq: act.row.seq, draft: v.draft }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'approve' && <ActionDialog
        title={t('通过第 {seq} 号', { seq: act.row.seq })}
        submitLabel={t('通过并发布')}
        hint={<>{tn('选发布渠道，可多选。{0}；微信群和小红书人工发布后回本页登记。', { 0: <b>{t('飞书群由正则直接发到中心全员群')}</b> })}</>}
        fields={[
          { name: 'channels', label: t('发布渠道'), type: 'multi', options: CH_OPTIONS, value: (act.row.want_channels.length ? act.row.want_channels : ['feishu']).join(',') },
          { name: 'text', label: t('定稿（可改；留空就用现有通知或草稿）'), type: 'area', required: false, value: act.row.final_text ?? (act.row.has_notice ? act.row.notice ?? '' : act.row.draft ?? '') },
          { name: 'note', label: t('给申请人的备注（可不填）'), type: 'area', required: false },
        ]}
        onSubmit={(v) => ok(rpc('decide_promotion', { seq: act.row.seq, decision: 'approve', channels: v.channels, text: v.text, note: v.note || null }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'return' && <ActionDialog
        title={t('退回第 {seq} 号', { seq: act.row.seq })}
        submitLabel={t('退回修改')}
        danger
        hint={t('申请人看得到这段话，改好可以重新提交。')}
        fields={[{ name: 'note', label: t('要修改的地方'), type: 'area' }]}
        onSubmit={(v) => ok(rpc('decide_promotion', { seq: act.row.seq, decision: 'return', note: v.note }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'reject' && <ActionDialog
        title={t('拒绝第 {seq} 号', { seq: act.row.seq })}
        submitLabel={t('拒绝')}
        danger
        fields={[{ name: 'note', label: t('原因（可不填）'), type: 'area', required: false }]}
        onSubmit={(v) => ok(rpc('decide_promotion', { seq: act.row.seq, decision: 'reject', note: v.note || null }))}
        onClose={() => setAct(null)} />}

      {act?.kind === 'publish' && <ActionDialog
        title={t('登记第 {seq} 号的发布', { seq: act.row.seq })}
        submitLabel={t('登记已发布')}
        hint={t('微信群、小红书没有对外接口，先在对应平台发好，再回来登记；可以附上链接。')}
        fields={[
          { name: 'channel', label: t('渠道'), options: act.row.manual_todo.filter((c) => c !== 'feishu').map((c): [string, string] => [c, CH[c] ?? c]) },
          { name: 'url', label: t('链接（可不填）'), required: false },
        ]}
        onSubmit={(v) => ok(rpc('mark_promotion_published', { seq: act.row.seq, channel: v.channel, url: v.url || null }))}
        onClose={() => setAct(null)} />}

      {approver && <ActionDialog
        title={t('组内宣传的审批人')}
        submitLabel={t('保存')}
        hint={t('申请人提交后，正则私信这位审批人。不设或审批人已停用时，由中心负责人审批。改成自己就是本人审批。')}
        fields={[{ name: 'user', label: t('审批人'), options: people.map((u): [string, string] => [u.id, u.name]), value: setting?.approver_id ?? '', required: false }]}
        onSubmit={(v) => ok(rpc('set_promotion_approver', { user: v.user || null }))}
        onClose={() => setApprover(false)} />}
    </div>
  );
}
