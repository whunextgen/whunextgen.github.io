// 人员两页读数据的写法：页面、预取（app/preload.ts）、首屏提前取（vite.config.ts 写进 index.html 的那一段）用同一份键和参数
import { queryOptions } from '@tanstack/react-query';
import { queryClient, rpcRead, viewQuery } from '../../api';

export const ALL_PEOPLE = { filter: { status: 'all', limit: 500 } };
// 键放在 view 下面：别处办完事清缓存时，这里一起标为过期
export const readQuery = <T,>(fn: string, args: Record<string, unknown>) =>
  queryOptions<T, Error>({ queryKey: ['view', fn, args], queryFn: () => rpcRead(fn, args) as Promise<T>, staleTime: 15_000 });

export function warmPerson(path: string) {
  const id = path.match(/^\/people\/([0-9a-f-]{36})(?:[/?]|$)/)?.[1];
  if (!id) return;
  void queryClient.prefetchQuery(readQuery('person_card', { id }));
  void queryClient.prefetchQuery(readQuery('people_actions', { kind: 'person', id }));
  void queryClient.prefetchQuery(viewQuery('person_span', { person_id: id }));
}
