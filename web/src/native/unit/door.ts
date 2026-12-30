// 「打开 Aldine」跳到 Aldine 网站，按 Aldine 自己的权限进：进不去的人不给这个按钮，稿子在研究单元页里直接看（UnitPaper.tsx）。
// 本单元的人一直有；别的人先问一次 Aldine，本人确实打得开才有
import { useEffect, useState } from 'react';
import { ALDINE_BASE, ALDINE_PROJECT_RE, aldineProjectOfLink } from '../../aldine-core';

export const canEnter = async (project: string, get: typeof fetch = fetch): Promise<boolean> =>
  ALDINE_PROJECT_RE.test(project) && get(`${ALDINE_BASE}/api/projects/${project}`, { credentials: 'same-origin', redirect: 'manual' }).then((r) => r.ok, () => false);
// 阶段稿的原稿链接指向 Aldine 的，同一条规则
export const canFollow = (link: string | null | undefined, door: boolean) => !!link && (door || !aldineProjectOfLink(link));
export function useAldineDoor(project: string | null | undefined, onRoster: boolean): boolean {
  const [ok, setOk] = useState('');
  useEffect(() => {
    if (!project || onRoster) return;
    let off = false;
    void canEnter(project).then((x) => { if (!off && x) setOk(project); });
    return () => { off = true; };
  }, [project, onRoster]);
  return !!project && (onRoster || ok === project);
}
