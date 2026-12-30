import { useEffect, useState, type CSSProperties } from 'react';
import { rpc, useViews } from '../api';
import { Bar, Button, Card, Foot, Loading, Note, PageHeader, Status, notify } from '../native/kit';
import { Pane } from '../native/pane';
import { CURRENT, PALETTES, tryPalette, triedPalette, type Palette } from '../palettes';
import { t, tn, LOCALE } from '../i18n';

interface Opt { code: string; name: string; note: string; sort: number; votes: number; mine: boolean; closes_at: string; open: boolean; total_votes: number }

// 小样：用这套配色画一条侧栏（带红底「正」字标志）、一块「我的事项」卡片和几样常用控件，变量只作用在小样里
function Swatch({ p }: { p: Palette }) {
  const v = (k: string, d: string) => `var(${k}, ${d})`, edge = (k: string, d: string) => `1px solid ${v(k, d)}`;
  const chip = 'rounded-lg px-3 py-1 text-small';
  return (
    <div aria-hidden="true" className="flex overflow-hidden rounded-xl" style={{ ...(p.root as CSSProperties), ...(p.card as CSSProperties), background: v('--bg', '#f3f3f0'), color: v('--ink', '#16171a'), border: edge('--line', '#e6e6e2') }}>
      <div className="w-24 flex-none space-y-1 px-2 py-3 text-small" style={{ ...((p.side ?? {}) as CSSProperties), background: v('--paper', '#fff'), borderRight: edge('--line', '#e6e6e2') }}>
        <div className="mb-3 grid size-7 place-items-center rounded-lg font-bold" style={{ background: '#c8372d', color: '#fff' }}>{t('正')}</div>
        {[t('我的事项'), t('研究目录'), t('支出申请')].map((x, i) => <div key={x} className={i === 0 ? 'rounded-md px-2 py-1 font-semibold' : 'rounded-md px-2 py-1'} style={{ background: i === 0 ? v('--brand-soft', '#fbefeb') : 'transparent', color: i === 0 ? v('--brand', '#bc442b') : v('--nav-ink', '#3d4046') }}>{x}</div>)}
      </div>
      <div className="min-w-0 flex-1 space-y-3 p-3">
        <div className="px-3 py-3" style={{ background: v('--i-bg', '#f1ece2'), color: v('--i-ink', '#17130f'), border: edge('--i-line', '#17130f') }}>
          <div className="text-small" style={{ color: v('--i-mut', '#635b50') }}>{t('我的事项 · Researcher')}</div>
          <div className="text-large font-bold" style={{ fontFamily: v('--i-serif', '"Songti SC", serif') }}>{t('何静')}</div>
          <div className="mt-1 flex flex-wrap gap-2 text-small">
            {['Intern', 'Assistant', 'Researcher'].map((x, i) => <span key={x} className={i === 2 ? 'font-bold' : 'font-medium'} style={{ color: i === 2 ? v('--i-red', '#c2351b') : v('--i-mut', '#635b50') }}>{x}</span>)}
          </div>
        </div>
        <div className="space-y-3 rounded-xl p-3 text-sub" style={{ background: v('--paper', '#fff'), border: edge('--line', '#e6e6e2') }}>
          <div className="font-semibold">{t('本年度可用')} <span style={{ color: v('--brand', '#bc442b') }}>34,999.00</span></div>
          <div className="flex h-2 overflow-hidden rounded-full" style={{ background: v('--track', '#ebebe7') }}><i className="flex-3" style={{ background: v('--ink', '#16171a') }} /><i className="flex-2" style={{ background: v('--brand', '#bc442b') }} /><i className="flex-5" /></div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={chip} style={{ background: v('--btn', v('--ink', '#16171a')), color: '#fff' }}>{t('提交申请')}</span>
            <span className={chip} style={{ background: v('--paper', '#fff'), color: v('--ink', '#16171a'), border: edge('--line', '#e6e6e2') }}>{t('取消')}</span>
            <span className="rounded-full px-2 py-1 text-small" style={{ background: v('--brand-soft', '#fbefeb'), color: v('--brand', '#bc442b') }}>{t('待审核')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// 配色投票：几套候选配色，每人一票、截止前可改投，不显示谁投的；每套都可以先「试用」到整个中台看看效果。
// 投票已结束（第二轮整理第 5 步下线）：只读显示在设置「投票结果」一栏（readOnly），不出投票、撤回按钮，试用照旧
export function PalettePoll({ readOnly }: { readOnly?: boolean } = {}) {
  const { data, error, reload } = useViews<{ opts: Opt[] }>({ opts: ['palette_option'] });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [tried, setTried] = useState(() => triedPalette()?.code ?? CURRENT);
  useEffect(() => { const f = () => setTried(triedPalette()?.code ?? CURRENT); addEventListener('palette-try', f); return () => removeEventListener('palette-try', f); }, []);
  if (!data) return <Loading error={error} />;
  const opts = [...data.opts].sort((a, b) => a.sort - b.sort);
  const first = opts[0], open = !readOnly && !!first?.open, total = first?.total_votes ?? 0, top = Math.max(1, ...opts.map((o) => o.votes));
  const closes = first ? new Date(first.closes_at).toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const vote = async (code: string | null) => {
    setBusy(true); setMsg('');
    try { await rpc('vote_palette', { code }); reload(); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return (
    <section className="mb-8">
      <PageHeader title={t('配色投票')} />
      <p data-pane-lead="" className="mb-4 max-w-prose text-sub text-muted-foreground">{tn('中台换不换配色，由大家投票定。四套都以红色为主色，与「正」字标志一致，区别在底色、按钮、侧栏和字体；下面各画了一块小样，点「试用」可以把整个中台临时换成这套配色，到各页看看效果，只改你自己这台电脑的显示，随时可以恢复。每人一票，截止前可以改投；{0}。', { 0: open ? t('北京时间 {closes} 截止', { closes }) : t('投票已截止') })}</p>
      <Pane title={t('候选配色')} note={`${opts.length} ${t('套 · 已投 {total} 票 ·', { total })} ${open ? t('进行中') : t('已截止')}`}>
      <div className="space-y-4">
        {!open && <Note>{t('投票已截止：「朱红 · 冷白」得票最多，已设为全站配色。其他几套仍可试用对照。')}</Note>}
        <AdoptPoll kind="palette" open={!!first?.open} label={(v) => opts.find((o) => o.code === v)?.name ?? v ?? '—'} />
        {msg && <Note tone="bad">{msg}</Note>}
        <div className="grid gap-4 lg:grid-cols-2">
          {opts.map((o) => { const p = PALETTES.find((x) => x.code === o.code); return (
            <Card key={o.code} className="space-y-3">
              <div className="flex items-baseline justify-between gap-3"><b className="text-title font-semibold">{o.name}</b>{o.mine && <Status tone="done">{t('已投')}</Status>}</div>
              {o.note && <p className="text-sub text-muted-foreground">{o.note}</p>}
              {p && <Swatch p={p} />}
              <div className="flex items-center gap-3 text-sub"><Bar className="flex-1" label={o.name} value={o.votes} max={top} /><span className="min-w-10 text-right tabular-nums">{o.votes} {t('票')}</span></div>
              <div className="flex flex-wrap gap-2">
                {tried === o.code ? <Button onClick={() => tryPalette(null)}>{o.code === CURRENT ? t('正在用现行配色') : t('恢复现行配色')}</Button>
                  : <Button onClick={() => tryPalette(o.code)}>{o.code === CURRENT ? t('恢复现行配色') : t('试用到整个中台')}</Button>}
                {open && (o.mine ? <Button disabled={busy} onClick={() => vote(null)}>{t('撤回')}</Button>
                  : <Button kind="primary" disabled={busy} onClick={() => vote(o.code)}>{t('投这套')}</Button>)}
              </div>
            </Card>); })}
        </div>
      </div>
      <Foot>{t('匿名：页面上不显示票是谁投的。系统只为保证每人一票记下账号，不对外展示。')}</Foot>
      </Pane>
    </section>
  );
}

// 采用投票结果（0542）：中心负责人在投票截止后把结果写进全站设置（配色 site_palette、名称 site_name），页面按设置显示
export function AdoptPoll({ kind, open, label }: { kind: 'palette' | 'name'; open: boolean; label: (v: string | null) => string }) {
  const { data, reload } = useViews<{ s: { name: string | null; palette: string | null; can_adopt: boolean }[] }>({ s: ['site_setting'] });
  const [msg, setMsg] = useState('');
  const cur = data?.s[0];
  if (!cur) return null;
  const now = kind === 'palette' ? cur.palette : cur.name;
  return (
    <div className="flex flex-wrap items-center gap-3 text-sub text-muted-foreground"><span>{tn('全站现行：{0}。', { 0: <b className="text-foreground">{label(now)}</b> })}</span>
      {cur.can_adopt && !open && <Button onClick={async () => {
        setMsg('');
        try { const r = String(await rpc('adopt_poll', { kind, choice: null })); notify.ok(t('已采用：{v}', { v: label(r) })); reload(); if (kind === 'palette') location.reload(); }
        catch (e) { setMsg((e as Error).message); }
      }}>{t('采用得票最多的')}</Button>}
      {msg && <span role="alert" className="text-bad">{msg}</span>}
    </div>
  );
}

// 试用中的提示条：在每一页顶部提醒正在试用哪套配色，可以一键恢复
export function PaletteTrialBar() {
  const [p, setP] = useState(() => triedPalette());
  useEffect(() => { const f = () => setP(triedPalette()); addEventListener('palette-try', f); return () => removeEventListener('palette-try', f); }, []);
  if (!p) return null;
  return <div role="status" className="flex flex-wrap items-center gap-3 border-b border-sep bg-brand-soft px-4 py-2 text-sub md:px-8"><span>{tn('正在试用「{name}」配色，只改你自己的显示。', { name: p.name })}</span><a className="inline-flex items-center font-medium text-brand hover:underline max-md:min-h-11" href="#/admin/polls">{t('看各套配色')}</a><Button size="sm" onClick={() => tryPalette(null)}>{t('恢复现行配色')}</Button></div>;
}
