import { routeHash } from './bridge';
import { useEffect, useState } from 'react';
import { rpc, type Me } from './api';
import { ActionDialog } from './ui';
import { t, tn, LOCALE } from './i18n';
import { feedbackPage } from './nav';

// 反馈：写下问题或建议，自动记下提交人、时间和所在页面。反馈留在正则里处理（0786 起不再转成 GitHub 议题），有回复时私信本人。
// 改版（12-16）去掉右下角的浮动按钮「遇到问题？」，入口是工具栏上的反馈图标（每页都有）：调 openFeedback()，外壳里的 FeedbackHost 弹出同一个表单，
// 原来的功能都在：记下当时所在的页面和页名（并成一项的栏记原来的地址）、有到「反馈」页看本人反馈和回复的链接、提交后提示编号
const OPEN = 'zz-feedback';
export function openFeedback() { window.dispatchEvent(new Event(OPEN)); }
export function FeedbackHost({ me, title }: { me: Me; title: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const on = () => setOpen(true); window.addEventListener(OPEN, on); return () => window.removeEventListener(OPEN, on); }, []);
  const [done, setDone] = useState('');
  useEffect(() => { if (!done) return; const tv = setTimeout(() => setDone(''), 6000); return () => clearTimeout(tv); }, [done]);
  // 并成一项的页里的栏记原来那一页的地址，反馈照旧分给那一页的负责人（第 5 步，见 nav.ts feedbackPage）
  const page = feedbackPage(routeHash() || '#/');
  const now = new Date().toLocaleString(LOCALE, { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return <>
    {done && <div className="feedback-toast" role="status">{done}</div>}
    {open && <ActionDialog title={t('反馈问题或建议')} submitLabel={t('提交')}
      hint={<>{tn('自动记下：提交人 {name} · {now} · 页面「{title}」（{page}）。有回复时正则私信你。', { name: me.name, now, title, page })}
        {' '}<a href="#/feedback" onClick={() => setOpen(false)}>{t('看我的反馈与回复')}</a></>}
      fields={[{ name: 'body', label: t('遇到什么问题，或有什么建议（越具体越好：做了什么、看到什么、期望什么）'), type: 'area' }]}
      onSubmit={(v) => rpc('submit_feedback', { body: v.body, page, title }).then((seq) => setDone(t('已提交第 {seq} 号反馈，有回复时会通知你', { seq })))}
      onClose={() => setOpen(false)} />}
  </>;
}
