import { useEffect, useState, type CSSProperties } from 'react';
import { rpc, useViews } from '../api';
import { Badge, Loading } from '../ui';
import { CURRENT, PALETTES, tryPalette, triedPalette, type Palette } from '../palettes';
import { t, tn, LOCALE } from '../i18n';

interface Opt { code: string; name: string; note: string; sort: number; votes: number; mine: boolean; closes_at: string; open: boolean; total_votes: number }

// 小样：用这套配色画一条侧栏（带红底「正」字标志）、一块「我的事项」卡片和几样常用控件，变量只作用在小样里
function Swatch({ p }: { p: Palette }) {
  const v = (k: string, d: string) => `var(${k}, ${d})`;
  const box: CSSProperties = { ...(p.root as CSSProperties), ...(p.card as CSSProperties), display: 'flex', background: v('--bg', '#f3f3f0'), color: v('--ink', '#16171a'), borderRadius: 12, overflow: 'hidden', border: `1px solid ${v('--line', '#e6e6e2')}` };
  const side: CSSProperties = { ...((p.side ?? {}) as CSSProperties), width: 74, flex: 'none', background: v('--paper', '#fff'), borderRight: `1px solid ${v('--line', '#e6e6e2')}`, padding: '12px 8px', fontSize: 11 };
  return (
    <div style={box} aria-hidden="true">
      <div style={side}>
        <div style={{ width: 26, height: 26, borderRadius: 7, background: '#c8372d', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700, marginBottom: 12 }}>{t('正')}</div>
        {[t('我的事项'), t('研究目录'), t('支出申请')].map((x, i) => <div key={x} style={{ padding: '4px 5px', borderRadius: 5, marginBottom: 3, background: i === 0 ? v('--brand-soft', '#fbefeb') : 'transparent', color: i === 0 ? v('--brand', '#bc442b') : v('--nav-ink', '#3d4046'), fontWeight: i === 0 ? 600 : 400 }}>{x}</div>)}
      </div>
      <div style={{ flex: 1, minWidth: 0, padding: 12 }}>
        <div style={{ background: v('--i-bg', '#f1ece2'), color: v('--i-ink', '#17130f'), border: `1px solid ${v('--i-line', '#17130f')}`, padding: '10px 12px', marginBottom: 10 }}>
          <div style={{ fontSize: 11, color: v('--i-mut', '#635b50') }}>{t('我的事项 · Researcher')}</div>
          <div style={{ font: `700 26px/1.2 ${v('--i-serif', '"Songti SC", serif')}` }}>{t('何静')}</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 4, fontSize: 11 }}>
            {['Intern', 'Assistant', 'Researcher'].map((x, i) => <span key={x} style={{ color: i === 2 ? v('--i-red', '#c2351b') : v('--i-mut', '#635b50'), fontWeight: i === 2 ? 700 : 500 }}>{x}</span>)}
          </div>
        </div>
        <div style={{ background: v('--paper', '#fff'), border: `1px solid ${v('--line', '#e6e6e2')}`, borderRadius: 10, padding: 10 }}>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>{t('本年度可用')} <span style={{ color: v('--brand', '#bc442b') }}>34,999.00</span></div>
          <div style={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', background: v('--track', '#ebebe7'), marginBottom: 10 }}>
            <i style={{ flex: 3, background: v('--ink', '#16171a') }} /><i style={{ flex: 2, background: v('--brand', '#bc442b') }} /><i style={{ flex: 5 }} />
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ background: v('--btn', v('--ink', '#16171a')), color: '#fff', borderRadius: 8, padding: '4px 11px', fontSize: 12.5 }}>{t('提交申请')}</span>
            <span style={{ background: v('--paper', '#fff'), color: v('--ink', '#16171a'), border: `1px solid ${v('--line', '#e6e6e2')}`, borderRadius: 8, padding: '4px 11px', fontSize: 12.5 }}>{t('取消')}</span>
            <span style={{ background: v('--brand-soft', '#fbefeb'), color: v('--brand', '#bc442b'), borderRadius: 999, padding: '2px 8px', fontSize: 12 }}>{t('待审核')}</span>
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
    <>
      <div className="top"><h2>{t('配色投票')}</h2></div>
      <p className="lede">{tn('中台换不换配色，由大家投票定。四套都以红色为主色，与「正」字标志一致，区别在底色、按钮、侧栏和字体；下面各画了一块小样，点「试用」可以把整个中台临时换成这套配色，到各页看看效果，只改你自己这台电脑的显示，随时可以恢复。每人一票，截止前可以改投；{0}。', { 0: open ? t('北京时间 {closes} 截止', { closes }) : t('投票已截止') })}</p>
      <section className="card">
        <h3>{t('候选配色')} <span className="h3sub">{opts.length} {tn('套 · 已投 {total} 票 ·', { total })} {open ? <Badge tone="pri">{t('进行中')}</Badge> : <Badge>{t('已截止')}</Badge>}</span></h3>
        {!open && <p className="hint"><b>{t('投票已截止：「朱红 · 冷白」得票最多，已设为全站配色。其他几套仍可试用对照。')}</b></p>}
        <AdoptPoll kind="palette" open={!!first?.open} label={(v) => opts.find((o) => o.code === v)?.name ?? v ?? '—'} />
        <p className="hint">{t('匿名：页面上不显示票是谁投的。系统只为保证每人一票记下账号，不对外展示。')}</p>
        <div className="palette-grid">
          {opts.map((o) => { const p = PALETTES.find((x) => x.code === o.code); return (
            <div key={o.code} className="palette-opt">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}><b style={{ fontSize: 16 }}>{o.name}</b>{o.mine && <Badge tone="ok">{t('已投')}</Badge>}</div>
              <p className="hint" style={{ margin: '4px 0 10px' }}>{o.note}</p>
              {p && <Swatch p={p} />}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0' }}>
                <div style={{ flex: 1, height: 8, background: 'var(--line)', borderRadius: 4 }}><div style={{ width: `${(o.votes / top) * 100}%`, height: 8, background: 'var(--brand)', borderRadius: 4 }} /></div>
                <span style={{ minWidth: 40, textAlign: 'right' }}>{o.votes} {t('票')}</span></div>
              <div className="acts" style={{ justifyContent: 'flex-start' }}>
                {tried === o.code ? <button className="sm ghost" onClick={() => tryPalette(null)}>{o.code === CURRENT ? t('正在用现行配色') : t('恢复现行配色')}</button>
                  : <button className="sm ghost" onClick={() => tryPalette(o.code)}>{o.code === CURRENT ? t('恢复现行配色') : t('试用到整个中台')}</button>}
                {open && (o.mine ? <button className="sm ghost" disabled={busy} onClick={() => vote(null)}>{t('撤回')}</button>
                  : <button className="sm" disabled={busy} onClick={() => vote(o.code)}>{t('投这套')}</button>)}
              </div>
            </div>); })}
        </div>
        {msg && <p className="hint" style={{ marginTop: 10 }}>{msg}</p>}
      </section>
    </>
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
    <p className="hint">{tn('全站现行：{0}。', { 0: <b>{label(now)}</b> })}
      {cur.can_adopt && !open && <button className="sm" style={{ marginLeft: 8 }} onClick={async () => {
        setMsg('');
        try { const r = String(await rpc('adopt_poll', { kind, choice: null })); setMsg(t('已采用：{v}', { v: label(r) })); reload(); if (kind === 'palette') location.reload(); }
        catch (e) { setMsg((e as Error).message); }
      }}>{t('采用得票最多的')}</button>}
      {msg && <span style={{ marginLeft: 8 }}>{msg}</span>}
    </p>
  );
}

// 试用中的提示条：在每一页顶部提醒正在试用哪套配色，可以一键恢复
export function PaletteTrialBar() {
  const [p, setP] = useState(() => triedPalette());
  useEffect(() => { const f = () => setP(triedPalette()); addEventListener('palette-try', f); return () => removeEventListener('palette-try', f); }, []);
  if (!p) return null;
  return <div className="palette-bar" role="status">{tn('正在试用「{name}」配色，只改你自己的显示。', { name: p.name })}<a href="#/admin/polls">{t('看各套配色')}</a><button className="sm ghost" onClick={() => tryPalette(null)}>{t('恢复现行配色')}</button></div>;
}
