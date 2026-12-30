// 财务一组和设置页的页面外框：栏放进工具栏、分栏、一条记录的页、整页的表单。部件（行、表、状态、大数……）一律用组件库（native/kit），这里不再另写
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRoute } from '@/app/Shell';
import { useToolbar } from '@/app/Toolbar';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { go, stepBack, strayBack } from '../../bridge';
import { t } from '../../i18n';
import { Acts, Button, Card, Facts, FieldInput, Note, Page, PageScope, PaneHead, Segmented, type Act, type Back, type Fact, type ObjAct, type PageInfo } from '../kit';

// ---------- 页里的东西放进工具栏 ----------
// 并成一项的页（单据、库、项目、工资）：栏由外层放进工具栏的分组按钮，栏里的页再补上状态行、旁边的按钮组和主操作。
// 外层只调一次 useToolbar：栏里的页经 useFinBar 交上来，外层合起来放。
// 栏里的内容页（一张单据、一个项目）经 PaneHead 报上自己的标题和上一层：手机上换成大标题和左上角返回，栏收起
export interface FinBar { status?: ReactNode; actions?: ReactNode; primary?: ReactNode }
const BarCtx = createContext<((b: FinBar) => void) | null>(null);
export function useFinBar(b: FinBar, deps: unknown[]) {
  const set = useContext(BarCtx);
  useEffect(() => { if (set) set(b); }, deps);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => set?.({}), [set]);
}

// 栏：桌面在工具栏的分组按钮里（一段一段的胶囊），手机在大标题下面用分段控件；进到一项里面时手机上收起
export function FinTabs<K extends string>({ tabs, value, onChange, label, children, status }: {
  tabs: [K, string][]; value: K | null; onChange: (k: K) => void; label: string; children: ReactNode; status?: ReactNode;
}) {
  const mobile = useIsMobile();
  const [bar, setBar] = useState<FinBar>({});
  const [ver, setVer] = useState(0);
  const [page, setPage] = useState<PageInfo | null>(null);
  const set = useMemo(() => (b: FinBar) => { setBar(b); setVer((v) => v + 1); }, []);
  const inner = mobile && !!page?.back;
  const seg = tabs.length > 1 && value != null && !inner && (
    <Segmented value={value} onChange={onChange} options={tabs} label={label} size="sm" className={mobile ? 'w-full' : 'bg-transparent'} />
  );
  const actions = bar.actions;
  useToolbar({
    status: bar.status ?? status,
    group: !mobile && (seg || actions) ? <>{seg}{seg && actions && <i aria-hidden className="mx-1 h-4 w-px bg-sep-2" />}{actions}</> : mobile && actions ? actions : undefined,
    primary: bar.primary,
    title: inner ? page!.title : undefined, back: inner ? page!.back : undefined,
  }, [ver, value, mobile, tabs.map(([k]) => k).join(), status, inner, page?.title, page?.back?.href]);
  return (
    <BarCtx.Provider value={set}><PageScope value={setPage}>
      <div className="pt-4 max-md:pt-2">
        {mobile && seg && <div className="mb-4">{seg}</div>}
        {children}
      </div>
    </PageScope></BarCtx.Provider>
  );
}

// ---------- 分栏 ----------
// 电脑：左边是可滚动的列表（约三分之一），选中的一行一直高亮，右边直接是内容；手机：先是列表，点一行进一页，左上角返回。
// 选中哪一项写在地址里，前进后退可用
// slim：左边只是几个名字（一页里的几节），窄一些，宽度留给右边的表
export function Split({ list, detail, open, slim }: { list: ReactNode; detail: ReactNode; open: boolean; slim?: boolean }) {
  const mobile = useIsMobile();
  if (mobile) return <div>{open ? detail : list}</div>;
  return (
    <div className={cn('mx-auto grid max-w-[1320px] items-start', slim ? 'grid-cols-[176px_minmax(0,1fr)] gap-6' : 'grid-cols-[minmax(250px,4fr)_minmax(0,9fr)] gap-6 xl:gap-8')}>
      <div data-list="" className="sticky top-16 -mx-1 max-h-[calc(100dvh-5rem)] min-w-0 overflow-y-auto px-1 pb-4">{list}</div>
      <div className="min-w-0">{detail}</div>
    </div>
  );
}

// 对象页的页头：名字就是标题，下面一行灰字，右边是能办的事；value 是这一项最要紧的一个数。
// 手机上名字进工具栏的大标题，左上角返回到 back
export function ObjTitle({ title, sub, value, actions, back, desk }: { title: string; sub?: ReactNode; value?: ReactNode; actions?: ReactNode; back: Back; desk?: boolean }) {
  const mobile = useIsMobile(), stray = !mobile && !desk ? strayBack(back) : undefined;
  useEffect(() => { if (mobile || desk) window.scrollTo(0, 0); }, [title]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <><PaneHead title={title} sub={sub} actions={actions} back={mobile || desk ? back : stray} />
    {value != null && <div className="-mt-2 mb-4 text-large font-semibold tracking-tight tabular-nums">{value}</div>}</>;
}

// 库里的时刻是 UTC，写成北京时间的「月-日 时:分」
export const bjT = (v: string | null | undefined) => { const x = v ? Date.parse(v) : NaN; return Number.isNaN(x) ? '—' : new Date(x + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' '); };
export const md = (v: string | null | undefined) => (v ? v.slice(5, 10) : '—');

// ---------- 项目多的表单开整页，不塞弹窗 ----------
// 要填的超过六项时，这一页换成表单：地址多一个 form=1，后退就回到原来那一页。用法：const page = useFormPage(act, setAct, reload, 上一层)；page 有值就只画它，没有的照旧用 ActHost
export function useFormPage(act: Act | null, setAct: (a: null) => void, onDone: () => void, back: Back): ReactNode | null {
  const route = useRoute(), on = new URLSearchParams(route.split('?')[1] ?? '').has('form'), big = !!act && act.fields.length > 6;
  const [was, setWas] = useState(false);
  useEffect(() => { if (big && !on && !was) go(`#${route}${route.includes('?') ? '&' : '?'}form=1`); if (!big && on && !was) go(`#${route.replace(/[?&]form=1/, '')}`, true); }, [big]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (on) setWas(true); else if (was) { setWas(false); setAct(null); } }, [on]);   // eslint-disable-line react-hooks/exhaustive-deps
  const leave = () => { if (new URLSearchParams(location.search).has('form')) stepBack(); else setAct(null); };
  return big ? <FormPage act={act!} back={back} onDone={() => { onDone(); leave(); }} onCancel={leave} /> : null;
}
function FormPage({ act, back, onDone, onCancel }: { act: Act; back: Back; onDone: () => void; onCancel: () => void }) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(act.fields.map((f) => [f.name, f.value ?? ''])));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async () => {
    const miss = act.fields.find((f) => (f.required ?? true) && f.type !== 'check' && f.type !== 'multi' && f.options && !v[f.name]);
    if (miss) { setError(t('请选择{0}', { 0: miss.label })); return; }
    setBusy(true); setError('');
    try { await act.run(v); onDone(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <form className="mx-auto max-w-[880px] pb-8" onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <ObjTitle desk title={act.title} back={back} />
      {act.hint && <p className="-mt-2 mb-4 max-w-prose text-sub text-muted-foreground">{act.hint}</p>}
      <Card className="md:p-6">
        <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
          {act.fields.map((f) => <div key={f.name} className={cn('min-w-0', (f.type === 'multi' || f.type === 'area' || f.type === 'check') && 'md:col-span-2')}><FieldInput f={f.required === false ? { ...f, label: f.label.replace(/（选填）$/, '') } : f} value={v[f.name] ?? ''} set={(x) => setV((o) => ({ ...o, [f.name]: x }))} /></div>)}
        </div>
        {error && <Note tone="bad" className="mt-4">{error}</Note>}
        <div className="mt-6 flex justify-end gap-2"><Button onClick={onCancel} disabled={busy}>{t('取消')}</Button><Button type="submit" main disabled={busy}>{act.submitLabel ?? act.label}</Button></div>
      </Card>
    </form>
  );
}

// ---------- 一个人、一条记录的页（设置、财会共用） ----------
// 标题是名字，能办的事是标题右边的按钮，多于三个的另起一行，标题不被挤窄；下面是各项
export function ObjPage({ title, sub, facts, acts, back, children, split }: { title: string; sub?: ReactNode; facts: Fact[]; acts: ObjAct[]; back: Back; children?: ReactNode; split?: boolean }) {
  const many = acts.length > 3;
  const body = <><ObjTitle desk={!split} title={title} sub={sub} back={back} actions={acts.length && !many ? <Acts items={acts} /> : undefined} />{many && <div className="mb-4 flex flex-wrap gap-2"><Acts items={acts} /></div>}<Facts rows={facts} />{children}</>;
  return split ? body : <Page inner>{body}</Page>;
}

// 搜索词、筛选、页码：点进一条再后退时还在；换到别的页再来也还在，刷新页面后清空
const KEEP = new Map<string, unknown>();
export function useKeep<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => (KEEP.has(key) ? KEEP.get(key) as T : init));
  return [v, (x) => { KEEP.set(key, x); set(x); }];
}
