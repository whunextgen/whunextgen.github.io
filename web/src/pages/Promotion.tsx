import { t } from '../i18n';

// 组内宣传（0268）：成员写下要宣传什么，说明有没有写好的通知——有就附原文，没有由审批人起草。
// 提交后正则私信审批人（默认曲保杰，中心负责人可改）。审批人通过时选渠道：
// 发通知（0282）：正则以卡片发到中心全员群（标题、正文、可选按钮、可选 @所有人），发出后可以在原卡片上修改；
// 审批人和中心负责人可以直接发，不用走申请。微信群和小红书没有对外接口，人工发好以后在本页登记。
// 网站（0283）：通过时填新闻标题、分类、一句话摘要，正则向网站仓库的 main 提 PR，合并后即发布；9 月 13 日以后通过的可以补提。
export type Status = 'pending' | 'returned' | 'approved' | 'rejected' | 'withdrawn';
type SiteState = 'queued' | 'pr_open' | 'merged' | 'closed' | 'failed' | 'manual';

interface Pub { at?: string; by?: string; url?: string; auto?: boolean }
export interface Row {
  id: string; seq: number; status: Status; content: string; has_notice: boolean; notice: string | null;
  want_channels: string[]; draft: string | null; final_text: string | null; channels: string[];
  published: Record<string, Pub>; manual_todo: string[]; note: string | null;
  feishu_state: string | null; feishu_error: string | null;
  created_at: string; updated_at: string; decided_at: string | null;
  user_name: string; decided_by_name: string | null; mine: boolean; can_decide: boolean;
  notice_title: string | null; btn_text: string | null; btn_url: string | null; at_all: boolean; direct: boolean;
  can_notice: boolean; edit_state: string | null; edit_error: string | null;
  site_title: string | null; site_category: string | null; site_summary: string | null; site_cover: string | null; site_slug: string | null;
  site_text: string | null; site_title_en: string | null; site_summary_en: string | null; site_text_en: string | null;
  site_state: SiteState | null; site_pr_url: string | null; site_pr_number: number | null; site_error: string | null; site_can_queue: boolean;
  // 0319：从成果发起时关联的成果；成果的题目、会议或期刊、年份、链接或 DOI、作者都由视图连成果表取，不复制
  achievement_id: string | null; achievement_project_id: string | null; achievement_title: string | null;
  achievement_venue: string | null; achievement_year: string | null; achievement_link: string | null; achievement_doi: string | null;
  achievement_code: string | null; achievement_unit: string | null; achievement_authors: string | null; achievement_can_post: boolean;
}
export interface Setting { approver_id: string | null; approver_name: string | null; approver_active: boolean; updated_by_name: string | null; updated_at: string }

// 视图回来的数组列可能是数组，也可能是 {a,b} 这样的字符串；读入时先按 unknown 收，还原成数组以后再当 Row 用
export type RawRow = Omit<Row, 'want_channels' | 'channels' | 'manual_todo' | 'published'> & {
  want_channels: unknown; channels: unknown; manual_todo: unknown; published: Record<string, Pub> | null;
};
// api.promotion_of_achievement：按成果查它名下已经关联的宣传（反向显示用）；可见范围与 api.promotion 相同
export interface PromoOfAch {
  id: string; seq: number; achievement_id: string; status: Status; status_label: string;
  notice_title: string | null; channels: unknown; channels_label: string; site_state: SiteState | null;
  created_at: string; decided_at: string | null; user_name: string;
}

export const ST: Record<Status, [string, string]> = {
  pending: [t('待审批'), 'warn'], returned: [t('已退回'), 'bad'], approved: [t('已通过'), 'ok'], rejected: [t('已拒绝'), ''], withdrawn: [t('已撤回'), ''],
};
export const CH: Record<string, string> = { feishu: t('发通知'), wechat: t('微信群'), xiaohongshu: t('小红书'), website: t('网站') };
export const CH_OPTIONS: [string, string][] = Object.entries(CH);
// 通知是否真发出去了，看队列行的状态：queued 只是排上队，不代表已经发到群里
export const feishuText = (state: string | null | undefined, err: string | null | undefined) =>
  state === 'sent' ? t('卡片已发到中心全员群')
  : state === 'failed' ? t('发送失败{0}', { 0: err ? t('：{err}', { err }) : '' })
  : state === 'queued' || state === 'sending' ? t('已进发送队列，等发送端发出')
  : t('已进发送队列，发送状态未知');
export const editText = (state: string | null | undefined, err: string | null | undefined) =>
  state === 'sent' ? t('卡片已修改')
  : state === 'failed' ? t('修改失败{0}', { 0: err ? t('：{err}', { err }) : '' })
  : state === 'queued' || state === 'sending' ? t('修改已排队，等发送端改卡片')
  : '';
// 通知卡片的四个字段：标题、按钮文字、按钮链接、@所有人。按钮文字和链接要么都填，要么都不填
export const noticeFields = (r?: Partial<Row>, withAll = true) => [
  { name: 'title', label: t('通知标题（卡片顶上，40 字以内；不填为「组内通知」）'), required: false, value: r?.notice_title ?? '' },
  { name: 'btn_text', label: t('按钮文字（可不填，12 字以内）'), required: false, value: r?.btn_text ?? '' },
  { name: 'btn_url', label: t('按钮链接（https:// 开头，或站内 #/ 路径）'), required: false, value: r?.btn_url ?? '' },
  ...(withAll ? [{ name: 'at_all', label: t('@所有人'), type: 'check' as const, value: r?.at_all ? 'true' : 'false' }] : []),
];
export const btnCheck = (v: Record<string, string>) => {
  if (!!v.btn_text?.trim() !== !!v.btn_url?.trim()) return t('按钮文字和按钮链接要么都填，要么都不填');
  return '';
};
export const noticeArgs = (v: Record<string, string>) => ({
  title: v.title?.trim() || null, btn_text: v.btn_text?.trim() || null, btn_url: v.btn_url?.trim() || null,
});
// 网站新闻（0283）：分类与网站 news 的 category 一致
const CATS: [string, string][] = [
  ['News', t('新闻（News）')], ['Award', t('获奖（Award）')], ['Event', t('活动（Event）')],
  ['Talk', t('报告（Talk）')], ['Paper', t('论文（Paper）')], ['Recruitment', t('招生招聘（Recruitment）')],
];
// req：单独提交网站新闻时标题、分类、摘要必填；在「通过」弹窗里只有选了网站才填
export const siteFields = (r?: Partial<Row>, req = false) => {
  const p = req ? '' : t('网站：');
  return [
    { name: 'site_title', label: p + t('新闻标题（80 字以内）'), required: req, value: r?.site_title ?? '' },
    { name: 'site_category', label: p + t('新闻分类'), options: CATS, required: req, value: r?.site_category ?? '' },
    { name: 'site_summary', label: p + t('一句话摘要（300 字以内）'), required: req, value: r?.site_summary ?? '' },
    { name: 'site_cover', label: p + t('封面图（可不填；网站里 / 开头的图片路径，或 https:// 地址）'), required: false, value: r?.site_cover ?? '' },
    { name: 'site_slug', label: p + t('文件名（可不填；小写英文、数字、短横线，不填按英文标题或编号生成；同一天同名会自动加 -2、-3）'), required: false, value: r?.site_slug ?? '' },
    { name: 'site_text', label: p + t('网站正文（可不填，不填用定稿；不写手机号、邮箱）'), type: 'area' as const, required: false, value: r?.site_text ?? '' },
    { name: 'site_title_en', label: p + t('英文标题（可不填）'), required: false, value: r?.site_title_en ?? '' },
    { name: 'site_summary_en', label: p + t('英文摘要（可不填）'), required: false, value: r?.site_summary_en ?? '' },
    { name: 'site_text_en', label: p + t('英文正文（可不填；没有英文稿时英文页暂用中文）'), type: 'area' as const, required: false, value: r?.site_text_en ?? '' },
  ];
};
export const siteArgs = (v: Record<string, string>) => ({
  title: v.site_title?.trim() || null, category: v.site_category || null, summary: v.site_summary?.trim() || null,
  cover: v.site_cover?.trim() || null, slug: v.site_slug?.trim() || null, text: v.site_text?.trim() || null,
  title_en: v.site_title_en?.trim() || null, summary_en: v.site_summary_en?.trim() || null, text_en: v.site_text_en?.trim() || null,
});
export const SITE: Record<SiteState, string> = {
  queued: t('排队等正则向网站提交 PR'), pr_open: t('已向网站提交 PR，等审核合并'), merged: t('已合并到网站'),
  closed: t('网站 PR 没有合并就关闭了'), failed: t('提交网站 PR 失败'), manual: t('转为人工发布'),
};

// 数组列万一回来是 {a,b} 这样的字符串，也还原成数组
export const arr = (v: unknown): string[] => Array.isArray(v) ? (v as string[])
  : typeof v === 'string' && v.length > 2 && v.startsWith('{') ? v.slice(1, -1).split(',').filter(Boolean) : [];
export const labels = (v: unknown) => arr(v).map((c) => CH[c] ?? c).join(t('、'));
// 库里是 UTC，按北京时间显示
export const when = (v: string | null | undefined) => {
  const tv = v ? Date.parse(v) : NaN;
  return Number.isNaN(tv) ? '—' : new Date(tv + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');
};
