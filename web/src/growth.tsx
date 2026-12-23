// 属性、日常、晋升申请、德行的数据类型；页面在 native/path、native/mine（12-23）
export interface PersonAttr { user_id: string; user_name: string; a_li: string; a_ju: string; a_ti: string; a_yong: string; d_yuan: number; d_heng: number; d_li: string | number; d_zhen: string; streak: number; title?: string | null }
export interface DailyRow { period_start: string; period_end: string; current: boolean; lecture_ok: boolean | null; seminar_ok: boolean | null; change_ok: boolean; biweekly_ok: boolean | null;
  council_ok: boolean | null; done: boolean; streak: number | null; zhen: string | null }
export interface Assessment { id: string; person_id: string; person_name: string; user_id: string | null; mine: boolean; kind: Kind; kind_label: string; period_start: string;
  status: 'applied' | 'examining' | 'recommended' | 'passed' | 'failed' | 'withdrawn'; link: string | null; note: string | null; task_title: string | null; task_detail: string | null;
  task_due: string | null; council_on: string | null; council_note: string | null; mentor_name: string | null; decided_by_name: string | null; decided_at: string | null; decision_note: string | null;
  applied_at: string; examiners: { id: string; name: string; verdict: 'pass' | 'fail' | null; note: string | null }[]; examiner: boolean; can_join: boolean; can_vote: boolean; can_decide: boolean; by_outcome: boolean; papers: string | null;
  task_code: string | null; grant_type: 'national' | 'horizontal' | null; grant_wan: string | null; grant_role: 'lead' | 'joint' | null }
export interface PathAlert { kind: 'person' | 'unit'; person_id: string | null; subject: string; project_id: string | null; what: string }
export interface Merit { id: string; user_id: string; user_name: string; virtue: 'heng' | 'li'; what: string; done_on: string; confirmed_by_name: string | null }
type Kind = 'ra' | 'researcher' | 'rising_star' | 'pi';
