import type { BiweeklyReport, BwStage } from '../api';
import { Empty, day } from '../ui';
import { t, tn } from '../i18n';

// 双周表已取消（0783），不再登记。历次登记照旧能看：研究单元页「稿子」里一期一行。这里只留写作进度的叫法和历次登记
export const BW_STAGE: [BwStage, string][] = [['idea', t('想法')], ['abstract', t('摘要')], ['first_figure', t('首图')], ['results_table', t('核心结果表')], ['full_draft', t('完整初稿')], ['submitted', t('投稿版')]];
export const bwStage = (s: string | null | undefined) => BW_STAGE.find(([k]) => k === s)?.[1] ?? '—';

export function BiweeklyHistory({ rows }: { rows: BiweeklyReport[] }) {
  if (rows.length === 0) return <Empty>{t('尚无登记。')}</Empty>;
  return (
    <div className="scroll"><table className="recon">
      <thead><tr><th style={{ width: 110 }}>{t('期次')}</th><th style={{ width: 90 }}>{t('写作进度')}</th><th>{t('本轮问题与结果')}</th><th>{t('本轮改变的判断')}</th><th>{t('问题、分工与下一轮')}</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}><td>{day(r.period_start)}<span className="sub2 blk">{t('至')} {day(r.period_end)}</span><span className="sub2 blk">{r.updated_by_name ?? r.submitted_by_name}</span></td>
          <td>{bwStage(r.stage)}</td>
          <td className="wrap" style={{ whiteSpace: 'pre-wrap' }}><b>{r.question}</b>{'\n'}{r.done}</td>
          <td className="wrap" style={{ whiteSpace: 'pre-wrap' }}>{r.changed_judgment}</td>
          <td className="wrap" style={{ whiteSpace: 'pre-wrap' }}>{r.issues && <>{t('问题：')}{r.issues}{'\n'}</>}{tn('分工：{division}\n下一轮：', { division: r.division })}{r.next_plan}</td></tr>))}</tbody>
    </table></div>
  );
}
