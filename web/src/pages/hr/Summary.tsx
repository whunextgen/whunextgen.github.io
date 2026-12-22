import { useEffect, useState } from 'react';
import { useViews, type Me } from '../../api';
import { can, Empty, Loading } from '../../ui';
import { date, time, type Row } from './shared';
import { t, tn } from '../../i18n';
import { personHref } from '../../nav';

const RANK_OPTIONS: [string, string][] = [
  ['', t('全部身份')],
  ['intern', t('Intern（RI）')],
  ['assistant', t('Assistant（RA）')],
  ['researcher', 'Researcher'],
  ['rising_star', 'Rising Star'],
  ['pi', t('Principal Investigator（PI）')],
  ['director', 'Director'],
];

const STATUS_LABEL: Record<string, string> = {
  active: t('在岗'),
  offroll: t('非编'),
  pending: t('待确认'),
  left: t('已离开'),
};

const CAT_LABEL: Record<string, string> = {
  recruit: t('招录面试'),
  admission: t('加入表决'),
  onboarding: t('入职办理'),
  dual: t('双选试做'),
  assessment: t('学期考核'),
  rank_change: t('身份变化'),
  record: t('人事记录'),
  exit: t('离职交接'),
};

export function HrSummary({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ rows: Row[] }>({ rows: ['hr_summary'] });
  const [tab, setTab] = useState<'roster' | 'timeline' | 'pending'>('roster');
  const [rankFilter, setRankFilter] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const [pendingFilter, setPendingFilter] = useState<'' | 'open' | 'none'>('');
  const [keyword, setKeyword] = useState('');
  const [selectedPersonId, setSelectedPersonId] = useState('');

  const rows = data?.rows ?? [];

  useEffect(() => {
    if (!rows.length) return;
    if (!selectedPersonId || !rows.some((r) => r.person_id === selectedPersonId)) {
      const own = rows.find((r) => r.user_id === me.id);
      setSelectedPersonId((own ?? rows[0]).person_id);
    }
  }, [rows, me.id, selectedPersonId]);

  if (!data) return <Loading error={error} />;

  const seesAll = can(me, 'hr.manage') || me.role === 'director';
  const unitOptions = [...new Set(rows.flatMap((r) => (r.units ?? []).map((u: Row) => String(u.name))))].sort();

  const filteredRoster = rows.filter((r) => {
    if (rankFilter && r.rank !== rankFilter) return false;
    if (unitFilter && !(r.units ?? []).some((u: Row) => u.name === unitFilter)) return false;
    if (pendingFilter === 'open' && Number(r.pending_count || 0) === 0) return false;
    if (pendingFilter === 'none' && Number(r.pending_count || 0) > 0) return false;
    const kw = keyword.trim().toLowerCase();
    if (kw) {
      const hay = `${r.name ?? ''} ${r.unit_names ?? ''} ${r.mentor_name ?? ''} ${r.current_item ?? ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  const allPending = rows
    .flatMap((r) =>
      (r.pending_items ?? []).map((item: Row) => ({
        ...item,
        person_id: r.person_id,
        person_name: r.name,
        rank_label: r.rank_label,
      }))
    )
    .sort((a, b) => Number(b.stalled_days || 0) - Number(a.stalled_days || 0));

  const selectedPerson = rows.find((r) => r.person_id === selectedPersonId) ?? rows[0];
  const timelineEvents: Row[] = selectedPerson?.timeline ?? [];

  const activeCount = rows.filter((r) => ['active', 'offroll'].includes(r.status)).length;
  const maxStalled = allPending.length ? Number(allPending[0].stalled_days || 0) : 0;

  return (
    <>
      <div className="top">
        <div>
          <h2>{t('人事汇总')}</h2>
          <p className="hint">
            {seesAll
              ? t('汇聚人员档案、课题与研究单元归属、成长身份、个人完整时间线与当前在途事项（以人员档案和现有成员名单为准）。')
              : t('展示本人档案归属、当前在办人事事项与完整个人时间线。')}
          </p>
        </div>
        <div className="acts">
          <button className="ghost sm" onClick={reload}>{t('刷新')}</button>
          {seesAll && <a className="btn sm" href="#/people">{t('人员档案')}</a>}
        </div>
      </div>

      <section className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 12 }}>
        <div><div className="hint">{t('在册人员')}</div><b>{activeCount} {t('人')}</b></div>
        <div><div className="hint">{t('当前汇总人数')}</div><b>{rows.length} {t('人')}</b></div>
        <div><div className="hint">{t('在途人事事项')}</div><b>{allPending.length} {t('项')}</b></div>
        <div><div className="hint">{t('最长停留天数')}</div><b>{maxStalled} {t('天')}</b></div>
      </section>

      <div className="tabs">
        <button className={tab === 'roster' ? 'on' : ''} onClick={() => setTab('roster')}>{tn('名册 ({length})', { length: filteredRoster.length })}</button>
        <button className={tab === 'timeline' ? 'on' : ''} onClick={() => setTab('timeline')}>{t('个人时间线')}</button>
        <button className={tab === 'pending' ? 'on' : ''} onClick={() => setTab('pending')}>{tn('在途事项 ({length})', { length: allPending.length })}</button>
      </div>

      {tab === 'roster' && (
        <section className="card">
          {seesAll && (
            <div className="top" style={{ flexWrap: 'wrap', gap: 8 }}>
              <select value={rankFilter} onChange={(e) => setRankFilter(e.target.value)} aria-label={t('按身份筛选')}>
                {RANK_OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
              <select value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} aria-label={t('按研究单元或课题筛选')}>
                <option value="">{t('全部课题/研究单元')}</option>
                {unitOptions.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
              <select value={pendingFilter} onChange={(e) => setPendingFilter(e.target.value as '' | 'open' | 'none')} aria-label={t('按在办状态筛选')}>
                <option value="">{t('全部在办状态')}</option>
                <option value="open">{t('有在办事项')}</option>
                <option value="none">{t('当前无在办')}</option>
              </select>
              <input
                type="search"
                placeholder={t('搜姓名、课题、PI 或在办事项')}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
          )}

          {filteredRoster.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('姓名')}</th>
                    <th>{t('身份')}</th>
                    <th>{t('所属研究单元 / 课题')}</th>
                    <th>{t('带教 PI')}</th>
                    <th>{t('加入日期')}</th>
                    <th>{t('当前在办事项')}</th>
                    <th>{t('经办人')}</th>
                    <th>{t('已停留')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {filteredRoster.map((r) => (
                    <tr key={r.person_id}>
                      <td>
                        <b><a href={personHref(r.person_id)}>{r.name}</a></b>
                        <div className="sub2">{STATUS_LABEL[r.status] ?? r.status}</div>
                      </td>
                      <td>{r.rank_label ?? r.rank}</td>
                      <td>{r.unit_names || t('未加入')}</td>
                      <td>{r.mentor_name || '—'}</td>
                      <td>{date(r.joined_on)}</td>
                      <td>{r.current_item || '—'}</td>
                      <td>{r.current_assignee || '—'}</td>
                      <td>{Number(r.pending_count || 0) > 0 ? t('{0} 天', { 0: r.stalled_days ?? 0 }) : '—'}</td>
                      <td>
                        <button
                          className="ghost sm"
                          onClick={() => {
                            setSelectedPersonId(r.person_id);
                            setTab('timeline');
                          }}
                        >
                          {t('时间线')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>{t('当前筛选条件下没有人员记录。')}</Empty>
          )}
        </section>
      )}

      {tab === 'timeline' && (
        <section className="card">
          <div className="top">
            <label>
              {t('查看人员：')}
              <select
                value={selectedPerson?.person_id ?? ''}
                onChange={(e) => setSelectedPersonId(e.target.value)}
              >
                {rows.map((r) => (
                  <option key={r.person_id} value={r.person_id}>
                    {r.name} · {r.rank_label ?? r.rank}
                  </option>
                ))}
              </select>
            </label>
            {selectedPerson && (
              <span className="hint">
                {tn('所属：{0} ｜ 带教 PI：{1} ｜ 加入日期：', { 0: selectedPerson.unit_names || t('未加入'), 1: selectedPerson.mentor_name || '—' })}{date(selectedPerson.joined_on)}
              </span>
            )}
          </div>

          {timelineEvents.length ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {timelineEvents.map((ev, idx) => (
                <article key={idx} className="card" style={{ margin: 0 }}>
                  <div className="top">
                    <span>
                      <span className="badge">{CAT_LABEL[ev.category] ?? ev.category}</span>{' '}
                      <b>{ev.title}</b>
                    </span>
                    <span className="sub2">{time(ev.at)}</span>
                  </div>
                  {ev.detail && <p style={{ margin: '6px 0 4px', whiteSpace: 'pre-wrap' }}>{ev.detail}</p>}
                  <div className="hint">{t('经办 / 认定：')}{ev.actor || t('系统')}</div>
                </article>
              ))}
            </div>
          ) : (
            <Empty>{t('该成员暂无已记录的人事时间线事件。')}</Empty>
          )}
        </section>
      )}

      {tab === 'pending' && (
        <section className="card">
          {allPending.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('人员')}</th>
                    <th>{t('身份')}</th>
                    <th>{t('在途事项')}</th>
                    <th>{t('当前经办人')}</th>
                    <th>{t('已停留天数')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {allPending.map((item, idx) => (
                    <tr key={idx}>
                      <td>
                        <button
                          className="ghost sm"
                          onClick={() => {
                            setSelectedPersonId(item.person_id);
                            setTab('timeline');
                          }}
                        >
                          {item.person_name}
                        </button>
                      </td>
                      <td>{item.rank_label}</td>
                      <td>{item.label}</td>
                      <td>{item.assignee_name || '—'}</td>
                      <td><b>{item.stalled_days ?? 0} {t('天')}</b></td>
                      <td>
                        {item.route && <a className="btn sm" href={`#${item.route}`}>{t('前往办理')}</a>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>{t('当前没有未办结的人事在途事项。')}</Empty>
          )}
        </section>
      )}
    </>
  );
}
