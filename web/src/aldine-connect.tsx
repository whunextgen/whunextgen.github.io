import { t } from './i18n';

// 本人的 Aldine 连接（0710）：点一次，在 Aldine 的页面上点同意；正则加密保存授权，页面只看得到状态、何时连接、到期
export interface Conn { state: 'none' | 'active' | 'error'; connected_at: string | null; expires_at: string | null }

// 接口只带回代号；不认识的一律给通用提示，不把地址栏里的字显示出来
export const WHY: Record<string, string> = {
  state: t('授权已过期或对不上，请重新点「连接 Aldine」。'), used: t('这次授权已经用过。没有显示已连接的，请重新点「连接 Aldine」。'),
  user: t('发起授权的不是现在登录的人，请重新点「连接 Aldine」。'), issuer: t('授权不是中心的 Aldine 发来的，没有连接。'),
  denied: t('你在 Aldine 上没有同意，没有连接。'), other_account: t('Aldine 上登录的是另一个账号，没有连接。请在 Aldine 退出，用正则登录后再连接。'),
  closed: t('Aldine 没有开放应用登记，请联系中心负责人。'), not_ready: t('正则还没有接上 Aldine，请联系中心负责人。'),
};
