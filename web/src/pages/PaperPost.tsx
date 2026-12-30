import { t } from '../i18n';

// 新论文支持（0270）：成员登记自己论文的 Hugging Face 论文页（给 arXiv 链接也行，自动换成论文页）。
// 正则定时去 Hugging Face 查论文页：有页面就往中心全员群发一张「支持 · 论文题目」卡片；
// 还没有页面的先存着，私信作者去认领、提交到 Daily Papers，之后每小时复查，也可以点「重新检查」。
// 卡片两个按钮：「去支持」打开 Hugging Face 论文页；「我已支持」点一下即完成，记名义币（默认 2），
// 不用写内容；每人每篇一次，作者本人不计。截止后原卡片改成「已截止，共 N 人支持」。
// 0303 起论文支持挂在成果下：从研究单元主页的成果进来（#/paper-post/from/<成果>），登记时记下是哪项成果；这里的入口保留。
type Status = 'checking' | 'awaiting_page' | 'open' | 'closed' | 'withdrawn';

export interface Row {
  id: string; seq: number; hf_id: string; url: string; title: string | null; summary: string | null; brief: string | null;
  authors: string | null; status: Status; status_label: string; amount: number | string; days: number;
  deadline: string | null; opened_at: string | null; closed_at: string | null; closed_count: number | null; created_at: string;
  closed_unmatched: number | null; verified_at: string | null;
  user_name: string; mine: boolean; support_count: number; i_supported: boolean; can_support: boolean; can_edit: boolean;
  feishu_state: string | null; feishu_error: string | null; achievement_id: string | null;
}
export interface Support { id: string; paper_post_id: string; seq: number; title: string | null; hf_id: string; user_id: string; user_name: string; amount: number | string; created_at: string; verify_result: string | null }
export interface Setting { amount: number | string; days: number; updated_by_name: string | null; updated_at: string }
export interface Hf { user_id: string; hf_user: string }
export interface SupportRes { url?: string; amount?: number | string; already?: boolean }

// numeric 列可能以字符串回来，去掉多余的小数位
export const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '0';
};
// 库里是 UTC，按北京时间显示
export const when = (v: string | null | undefined) => {
  const tv = v ? Date.parse(v) : NaN;
  return Number.isNaN(tv) ? '—' : new Date(tv + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');
};
// 卡片是否真发出去了，看队列行的状态：queued 只是排上队
export const feishuText = (state: string | null, err: string | null) =>
  state === 'sent' ? t('卡片已发到中心全员群')
  : state === 'failed' ? t('卡片发送失败{0}', { 0: err ? t('：{err}', { err }) : '' })
  : state === 'queued' ? t('卡片已进发送队列，等发送端发出')
  : null;

