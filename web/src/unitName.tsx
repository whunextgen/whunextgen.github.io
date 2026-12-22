import { useEffect, useState, type ReactNode } from 'react';
import { rpcRead } from './api';
import { t } from './i18n';

// 研究单元命名规矩（0654）：填写名字时，停顿半秒后到服务端查一次（规则只在数据库里，见 unit_name_findings），把不收的理由和提示列在输入项下面。
// 不收的理由提交时服务端同样会拦；提示（如中文名里夹了一个普通英文词）不拦。
type Result = { problems: string[]; warnings: string[] };
export function UnitNameHint({ name, thesis = false }: { name: string; thesis?: boolean }) {
  const [r, setR] = useState<Result | null>(null);
  const v = name.trim();
  useEffect(() => {
    if (!v) { setR(null); return; }
    let live = true;
    const h = setTimeout(() => { rpcRead('unit_name_check', { name: v, thesis }).then((x) => { if (live) setR(x as Result); }).catch(() => { if (live) setR(null); }); }, 500);
    return () => { live = false; clearTimeout(h); };
  }, [v, thesis]);
  if (!v || !r || (r.problems.length === 0 && r.warnings.length === 0)) return null;
  return (
    <div className="mt-3 space-y-1 text-small" role="status" aria-live="polite">
      {r.problems.map((p) => <p key={p} className="text-foreground">{t('名字不符合命名规矩：{0}', { 0: p })}</p>)}
      {r.warnings.map((p) => <p key={p} className="text-muted-foreground">{t('提示：{0}', { 0: p })}</p>)}
    </div>
  );
}

// 研究单元主页上给负责人的提示条
export function UnitNameBanner({ problems, due, action }: { problems: string[]; due: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-[var(--zz-fill)] px-4 py-3 text-small text-foreground" role="note">
      <span className="min-w-0 flex-1">{t('名字不符合命名规矩：{0}，请在 {1} 前改', { 0: problems.join(t('；')), 1: due.slice(5, 10) })}</span>
      {action}
    </div>
  );
}
