// 成长主线的数据类型；页面在 native/path/PathPage.tsx（12-23 改为「平时」「晋升」两段）
export interface PathPerson { person_id: string; person_name: string; no: string | null; kind: string | null; user_id: string | null; mine: boolean;
  rank: Rank; rank_label: string; tasks: number; done: number; rank_since: string | null; can_set_rank: boolean }
export interface PathTask { person_id: string; person_name: string; mine: boolean; rank: Rank; rank_label: string; code: string; seq: number; title: string; detail: string | null;
  verify: string; verify_label: string; edition: number; status: 'done' | 'open' | 'waiting'; progress: string | null; done_on: string | null; note: string | null;
  confirmed_by_name: string | null; can_confirm: boolean }
export interface RankChange { id: string; person_id: string; person_name: string; from_label: string; to_label: string; basis: string; decided_by_name: string | null; decided_at: string }
type Rank = 'intern' | 'assistant' | 'researcher' | 'rising_star' | 'pi' | 'director' | 'admin_10' | 'admin_9' | 'admin_8' | 'admin_7' | 'admin_6';
