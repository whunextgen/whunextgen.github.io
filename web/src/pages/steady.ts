import { useRef } from 'react';
// 表里改一格、重取之后，库里给的先后会变（刚改过的行跑到最后）。按第一次看到的先后排，改完行不挪位置；新加的排在最后
export function useSteady() {
  const at = useRef(new Map<string, number>());
  return <T extends { id: string }>(rows: T[]): T[] => { for (const r of rows) if (!at.current.has(r.id)) at.current.set(r.id, at.current.size); return [...rows].sort((a, b) => at.current.get(a.id)! - at.current.get(b.id)!); };
}
