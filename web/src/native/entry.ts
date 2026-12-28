// 勾选、排序：记在浏览器历史的这一步上，点进一条再返回时还在；从别处重新打开的从头来
import { useState } from 'react';
import { entryKey } from '../bridge';

const ENTRY = new Map<string, unknown>();
export function useEntry<T>(name: string, init: T): [T, (v: T) => void] {
  const [k] = useState(() => `${entryKey()}|${name}`);
  const [v, set] = useState<T>(() => (ENTRY.has(k) ? ENTRY.get(k) as T : init));
  return [v, (x) => { ENTRY.set(k, x); set(x); }];
}
