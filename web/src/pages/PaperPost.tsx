import { routeHash } from '../bridge';
import { useEffect, useState } from 'react';
import { rpc, useViews, type Achievement, type Me } from '../api';
import { ActionDialog, Badge, Empty, Loading } from '../ui';
import { t, tn } from '../i18n';

// 新论文支持（0270）：成员登记自己论文的 Hugging Face 论文页（给 arXiv 链接也行，自动换成论文页）。
// 正则定时去 Hugging Face 查论文页：有页面就往中心全员群发一张「支持 · 论文题目」卡片；
// 还没有页面的先存着，私信作者去认领、提交到 Daily Papers，之后每小时复查，也可以点「重新检查」。
// 卡片两个按钮：「去支持」打开 Hugging Face 论文页；「我已支持」点一下即完成，记名义币（默认 2），
// 不用写内容；每人每篇一次，作者本人不计。截止后原卡片改成「已截止，共 N 人支持」。
// 0303 起论文支持挂在成果下：从研究单元主页的成果进来（#/paper-post/from/<成果>），登记时记下是哪项成果；这里的入口保留。
type Status = 'checking' | 'awaiting_page' | 'open' | 'closed' | 'withdrawn';

export interface Row {
  id: string; seq: number; hf_id: string; url: string; title: string | null; summary: string | null; brief: string | null;
  authors: string | null; status: Status; status_label: string; amount: number | string; days: number;
  deadline: string | null; opened_at: string | null; closed_at: string | null; closed_count: number | null; created_at: string;
  closed_unmatched: number | null; verified_at: string | null;
  user_name: string; mine: boolean; support_count: number; i_supported: boolean; can_support: boolean; can_edit: boolean;
  feishu_state: string | null; feishu_error: string | null; achievement_id: string | null;
}
export interface Support { id: string; paper_post_id: string; seq: number; title: string | null; hf_id: string; user_id: string; user_name: string; amount: number | string; created_at: string; verify_result: string | null }
export interface Setting { amount: number | string; days: number; updated_by_name: string | null; updated_at: string }
export interface Hf { user_id: string; hf_user: string }
export interface SupportRes { url?: string; amount?: number | string; already?: boolean }

const TONE: Record<Status, string> = { checking: '', awaiting_page: 'warn', open: 'ok', closed: '', withdrawn: '' };
// numeric 列可能以字符串回来，去掉多余的小数位
export const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '0';
};
// 库里是 UTC，按北京时间显示
export const when = (v: string | null | undefined) => {
  const tv = v ? Date.parse(v) : NaN;
  return Number.isNaN(tv) ? '—' : new Date(tv + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');
};
// 卡片是否真发出去了，看队列行的状态：queued 只是排上队
export const feishuText = (state: string | null, err: string | null) =>
  state === 'sent' ? t('卡片已发到中心全员群')
  : state === 'failed' ? t('卡片发送失败{0}', { 0: err ? t('：{err}', { err }) : '' })
  : state === 'queued' ? t('卡片已进发送队列，等发送端发出')
  : null;

export function PaperPostPage({ me, seq }: { me: Me; seq?: string }) {
  const director = me.role === 'director';
  // 从成果发起：#/paper-post/from/<成果编号>
  const fromId = routeHash().match(/\/paper-post\/from\/([0-9a-f-]{36})/)?.[1] ?? '';
  const { data, error, reload } = useViews<{ rows: Row[]; setting: Setting[]; supports: Support[]; hf: Hf[]; achs: Achievement[] }>({
    rows: ['paper_post'], setting: ['paper_post_setting'], supports: ['paper_support'], hf: ['hf_account'], achs: ['achievement'],
  });
  const [fromA, setFromA] = useState<Achievement | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState(false);
  const [terms, setTerms] = useState<Row | null>(null);
  const [setting, setSetting] = useState(false);
  const [opened, setOpened] = useState(false);
  const [hfOpen, setHfOpen] = useState(false);
  const [paperUrl, setPaperUrl] = useState('');
  const target = seq && /^\d+$/.test(seq) ? Number(seq) : null;
  // 卡片上的「我已支持」是 #/paper-post/<号>/support，路由只认前两段，这里看结尾自己判断
  const wantSupport = /\/support$/.test(routeHash());

  // 点「我已支持」：一下即完成，不用写内容。作者本人、重复、已截止都由后端报错
  const support = (r: Row) => {
    setErr(''); setMsg('');
    rpc('support_paper_post', { seq: r.seq }).then((res: unknown) => {
      const o = (res ?? {}) as SupportRes;
      if (o.url) setPaperUrl(o.url);
      if (o.already) { setMsg(t('第 {seq} 号你已支持过，不重复记币。', { seq: r.seq })); reload(); return; }
      const n = Number(o.amount ?? 0);
      setMsg(n > 0
        ? t('第 {seq} 号已记支持，记 {0} 名义币。', { seq: r.seq, 0: num(n) })
        : t('第 {seq} 号已记支持，记 0 名义币（本季度名额已满或你不在册）。', { seq: r.seq }));
      reload();
    }).catch((e: Error) => setErr(e.message));
  };

  // 从卡片「我已支持」进来（#/paper-post/<号>/support）：当场记支持，再把论文页入口摆在页面上
  useEffect(() => {
    if (!data || opened || target == null) return;
    setOpened(true);
    const r = data.rows.find((x) => x.seq === target);
    if (!r) { setErr(t('没有第 {target} 号新论文，可能已撤回', { target })); return; }
    window.setTimeout(() => document.getElementById(`paper-${r.seq}`)?.scrollIntoView({ block: 'start' }), 0);
    if (!wantSupport) return;
    setPaperUrl(r.url);
    support(r);
  }, [data, opened, target, wantSupport]);

  useEffect(() => {
    const a = fromId ? data?.achs.find((x) => x.id === fromId) : undefined;
    if (a && !fromA) { setFromA(a); setForm(true); }
  }, [data, fromId]);

  if (!data) return <Loading error={error} />;
  const rows = [...data.rows].sort((a, b) => (b.seq - a.seq));
  const achOf = (r: Row) => (r.achievement_id ? data.achs.find((a) => a.id === r.achievement_id) : undefined);
  const cfg = data.setting[0];
  const open = rows.filter((r) => r.status === 'open');
  const mine = rows.filter((r) => r.mine && r.status !== 'open');
  const others = rows.filter((r) => !r.mine && r.status !== 'open');
  const supportsOf = (r: Row) => data.supports.filter((x) => x.paper_post_id === r.id);
  const myHf = data.hf[0]?.hf_user ?? '';
  // 写操作成功后重新取数；出错交给弹窗显示，不关窗
  const ok = (p: Promise<unknown>) => p.then(() => { setErr(''); reload(); });
  const act = (fn: 'recheck_paper_post' | 'withdraw_paper_post', r: Row, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setErr(''); setMsg('');
    rpc(fn, { seq: r.seq }).then(() => {
      setMsg(fn === 'recheck_paper_post' ? t('第 {seq} 号已排队重新检查，几分钟内正则会去 Hugging Face 再查一次。', { seq: r.seq }) : t('第 {seq} 号已撤回。', { seq: r.seq }));
      reload();
    }).catch((e: Error) => setErr(e.message));
  };

  const item = (r: Row) => {
    const list = supportsOf(r);
    const fs = feishuText(r.feishu_state, r.feishu_error);
    return (
      <section className="card" id={`paper-${r.seq}`} key={r.seq}
        style={{ marginBottom: 12, outline: r.seq === target ? '2px solid var(--ink)' : undefined }}>
        <div className="actions" style={{ marginBottom: 6, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          <b>{tn('第 {seq} 号', { seq: r.seq })}</b>
          <Badge tone={TONE[r.status]}>{r.status_label}</Badge>
          <span className="sub2">{r.user_name} {t('登记 ·')} {when(r.created_at)}</span>
          <span className="sub2">{tn('支持记 {0} 名义币 · 期限 {days} 天', { 0: num(r.amount), days: r.days })}</span>
        </div>
        <p style={{ margin: '0 0 6px' }}>
          <a href={r.url} target="_blank" rel="noreferrer"><b>{t('支持 ·')} {r.title ?? `arXiv ${r.hf_id}`}</b></a>
        </p>
        {r.authors && <p className="sub2" style={{ margin: '0 0 6px' }}>{t('作者：')}{r.authors}</p>}
        {achOf(r) && <p className="sub2" style={{ margin: '0 0 6px' }}>{t('成果：')}<a href={`#/unit/${achOf(r)!.project_id}/outcome`}>{achOf(r)!.code}</a> {achOf(r)!.title}</p>}
        {(r.summary ?? r.brief) && <p style={{ whiteSpace: 'pre-wrap', margin: '0 0 6px' }}>{r.summary ?? r.brief}</p>}
        {r.status === 'awaiting_page' && (
          <p className="hint" style={{ margin: '6px 0 0' }}>
            {tn('Hugging Face 上还没有这篇的论文页，卡片先不发。请作者在 Hugging Face 上认领论文、提交到 {0}； 正则每小时复查（登记后 30 天内），提交好了也可以点「重新检查」。', { 0: <a href="https://huggingface.co/papers" target="_blank" rel="noreferrer">Daily Papers</a> })}
          </p>
        )}
        {r.status === 'checking' && <p className="sub2" style={{ margin: '6px 0 0' }}>{t('正则几分钟内会去 Hugging Face 查论文页。')}</p>}
        {r.status === 'open' && <p className="sub2" style={{ margin: '6px 0 0' }}>{tn('截止 {0} · 已有 {support_count} 人支持', { 0: when(r.deadline), support_count: r.support_count })}</p>}
        {r.status === 'closed' && <p className="sub2" style={{ margin: '6px 0 0' }}>{tn('已截止，共 {0} 人支持（{1}）', { 0: r.closed_count ?? r.support_count, 1: when(r.deadline) })}</p>}
        {r.status === 'closed' && (r.mine || director) && (
          <p className="sub2" style={{ margin: '6px 0 0' }}>
            {r.verified_at
              ? t('核对：{0} 按 Hugging Face 公开点赞名单核对一次，{1} 条未核对到{2}', { 0: when(r.verified_at), 1: r.closed_unmatched ?? 0, 2: r.closed_unmatched ? t('，已私信中心负责人处理（不扣币）') : '' })
              : t('核对：这次没读到 Hugging Face 的公开点赞名单，未核对。')}
          </p>
        )}
        {fs && (r.mine || director) && <p className={r.feishu_state === 'failed' ? 'msg bad' : 'sub2'} style={{ margin: '6px 0 0' }}>{fs}</p>}
        {r.i_supported && <p className="sub2" style={{ margin: '6px 0 0' }}>{t('你已支持过这篇。')}</p>}
        {list.length > 0 && (
          <details style={{ marginTop: 6 }}>
            <summary className="sub2">{r.mine || director ? t('支持记录（{length}）', { length: list.length }) : t('我的支持记录')}</summary>
            {list.map((x) => (
              <div key={x.id} style={{ marginTop: 6 }}>
                <span className="sub2">{x.user_name} {tn('· {0} · 记 {1} 名义币', { 0: when(x.created_at), 1: num(x.amount) })}</span>
                {x.verify_result === 'unmatched' && <> <Badge tone="warn">{t('未核对到')}</Badge></>}
              </div>
            ))}
          </details>
        )}
        <div className="actions" style={{ marginTop: 10, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          {r.status === 'open' && !r.mine &&
            <button className="sm" disabled={r.i_supported || !r.can_support} onClick={() => support(r)}>
              {r.i_supported ? t('已支持') : t('我已支持')}
            </button>}
          {(r.status === 'open' || r.status === 'closed') &&
            <a className="sm" href={r.url} target="_blank" rel="noreferrer">{t('去支持')}</a>}
          {(r.mine || director) && r.status === 'awaiting_page' && <button className="ghost sm" onClick={() => act('recheck_paper_post', r)}>{t('重新检查')}</button>}
          {(r.mine || director) && (r.status === 'checking' || r.status === 'awaiting_page') &&
            <button className="ghost sm" onClick={() => act('withdraw_paper_post', r, t('确定撤回第 {seq} 号登记吗？', { seq: r.seq }))}>{t('撤回')}</button>}
          {r.can_edit && (r.status === 'checking' || r.status === 'awaiting_page' || r.status === 'open') &&
            <button className="ghost sm" onClick={() => setTerms(r)}>{t('改币额 / 期限')}</button>}
        </div>
      </section>
    );
  };

  return (
    <div className="wb">
      <h2>{t('论文支持')}</h2>
      <p className="hint">
        {tn('有新论文上了 arXiv，在这里登记它的 Hugging Face 论文页（给 arXiv 链接也行）。正则查到论文页后，往中心全员群发一张「支持 · 论文题目」卡片； 卡片上两个按钮：「去支持」打开 Hugging Face 论文页，「我已支持」点一下即完成、记名义币，不用写内容；每人每篇一次、作者本人不计， 每篇默认 {0} 名义币、{1} 天内有效，截止后原卡片改成「已截止，共 N 人支持」。 Hugging Face 上还没有论文页的，登记先存着，正则会私信作者先去认领、提交到 Daily Papers。 截止时若你填了自己的 Hugging Face 用户名，正则会按论文页的公开点赞名单核对一次；对不上的标「未核对到」交中心负责人，不扣币。', { 0: num(cfg?.amount ?? 2), 1: cfg?.days ?? 7 })}
      </p>
      <p className="hint">{tn('论文支持挂在研究单元的成果下：录用、发表后，在研究单元主页「里程碑与成果」的成果上点「发起论文支持」，登记时记下是哪项成果。不属于哪个研究单元的论文，照旧在这里直接登记。全中心的成果在「{0}」。', { 0: <a href="#/outcome">{t('成果')}</a> })}</p>
      <p className="hint">
        {tn('我的 Hugging Face 用户名：{0} {1} 只用于截止核对；正则不收集 token、不替人点赞。', { 0: myHf ? <code>{myHf}</code> : t('未填（选填）'), 1: <button className="ghost sm" onClick={() => setHfOpen(true)}>{myHf ? t('更改') : t('填写')}</button> })}
      </p>
      {err && <p className="err">{err}</p>}
      {msg && <p className="msg ok">{msg}</p>}
      {paperUrl && <p className="hint"><a href={paperUrl} target="_blank" rel="noreferrer">{t('去 Hugging Face 论文页支持 →')}</a></p>}
      {director && (
        <p className="hint">
          {tn('默认：每篇支持记 {0} 名义币、期限 {1} 天', { 0: num(cfg?.amount), 1: cfg?.days ?? '—' })}
          {cfg?.updated_by_name && t(' · {updated_by_name} {0} 设定', { updated_by_name: cfg.updated_by_name, 0: when(cfg.updated_at) })}
          {' '}<button className="ghost sm" onClick={() => setSetting(true)}>{t('更改')}</button>
        </p>
      )}
      <div className="actions" style={{ margin: '0 0 16px', justifyContent: 'flex-start' }}>
        <button onClick={() => setForm(true)}>{t('登记新论文')}</button>
      </div>

      <h3>{tn('进行中（{length}）', { length: open.length })}</h3>
      {open.length === 0 ? <Empty>{t('现在没有进行中的新论文。')}</Empty> : open.map(item)}

      <h3>{t('我登记的')}</h3>
      {mine.length === 0 ? <Empty>{rows.some((r) => r.mine) ? t('你登记的论文都在进行中。') : t('还没有登记过论文。')}</Empty> : mine.map(item)}

      {others.length > 0 && <>
        <h3>{tn('其他（{length}）', { length: others.length })}</h3>
        {others.map(item)}
      </>}

      {form && <ActionDialog
        title={t('登记新论文')}
        submitLabel={t('登记')}
        hint={fromA ? t('挂在成果：{0}「{1}」。填 Hugging Face 论文页或 arXiv 链接，正则查到论文页后发「支持」卡片到中心全员群。', { 0: fromA.code, 1: fromA.title })
          : t('填 Hugging Face 论文页（huggingface.co/papers/<arXiv 编号>）或 arXiv 链接。正则查到论文页后发「支持」卡片到中心全员群；还没有论文页的会私信你。')}
        fields={director ? [
          { name: 'url', label: t('论文页或 arXiv 链接'), value: fromA?.link && /arxiv\.org|huggingface\.co/.test(fromA.link) ? fromA.link : '' },
          { name: 'brief', label: t('一句话摘要（可不填，不填取论文摘要第一句）'), type: 'area', required: false },
          { name: 'amount', label: t('每人支持记多少名义币（留空用默认 {0}）', { 0: num(cfg?.amount ?? 2) }), type: 'number', required: false },
          { name: 'days', label: t('期限天数（留空用默认 {0}）', { 0: cfg?.days ?? 7 }), type: 'number', required: false },
        ] : [
          { name: 'url', label: t('论文页或 arXiv 链接'), value: fromA?.link && /arxiv\.org|huggingface\.co/.test(fromA.link) ? fromA.link : '' },
          { name: 'brief', label: t('一句话摘要（可不填，不填取论文摘要第一句）'), type: 'area', required: false },
        ]}
        onSubmit={(v) => rpc('register_paper_post', {
          url: v.url, brief: v.brief || null,
          amount: director && v.amount ? Number(v.amount) : null,
          days: director && v.days ? Number(v.days) : null,
          achievement: fromA?.id ?? null,
        }).then((n: unknown) => {
          setErr('');
          setMsg(t('已登记{0}，正则几分钟内去 Hugging Face 查论文页。', { 0: typeof n === 'number' ? t('（第 {n} 号）', { n }) : '' }));
          reload();
        })}
        onClose={() => { setForm(false); if (fromA) { setFromA(null); history.replaceState(history.state, '', '#/paper-post'); } }} />}

      {terms && <ActionDialog
        title={t('第 {seq} 号的币额和期限', { seq: terms.seq })}
        submitLabel={t('保存')}
        hint={terms.status === 'open' ? t('进行中的，截止时间从发卡片时起算，群里原卡片跟着改。已支持的按当时的币额计。') : t('论文页出现、发卡片时按这里的期限算截止时间。')}
        fields={[
          { name: 'amount', label: t('每人支持记多少名义币'), type: 'number', value: num(terms.amount) },
          { name: 'days', label: t('期限天数（1–60）'), type: 'number', value: String(terms.days) },
        ]}
        onSubmit={(v) => ok(rpc('set_paper_post_terms', { seq: terms.seq, amount: v.amount ? Number(v.amount) : null, days: v.days ? Number(v.days) : null }))}
        onClose={() => setTerms(null)} />}

      {hfOpen && <ActionDialog
        title={t('我的 Hugging Face 用户名')}
        submitLabel={t('保存')}
        hint={t('选填。截止时按论文页的公开点赞名单核对一次，只提示中心负责人，不影响已记的币；正则不收集 token、不替人点赞。留空即清除。')}
        fields={[{ name: 'hf_user', label: t('Hugging Face 用户名（留空清除）'), required: false, value: myHf }]}
        onSubmit={(v) => ok(rpc('set_hf_account', { hf_user: v.hf_user || '' }))}
        onClose={() => setHfOpen(false)} />}

      {setting && <ActionDialog
        title={t('新论文的默认币额和期限')}
        submitLabel={t('保存')}
        hint={t('只影响之后登记的论文；已登记的单篇在列表里改。点「我已支持」一下即完成，每人每篇一次，作者本人不计。')}
        fields={[
          { name: 'amount', label: t('每人支持记多少名义币'), type: 'number', value: num(cfg?.amount ?? 2) },
          { name: 'days', label: t('期限天数（1–60）'), type: 'number', value: String(cfg?.days ?? 7) },
        ]}
        onSubmit={(v) => ok(rpc('set_paper_post_setting', { amount: Number(v.amount), days: Number(v.days) }))}
        onClose={() => setSetting(false)} />}
    </div>
  );
}
