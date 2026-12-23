// 课程（12-23 重做）：本人身份的课排在前面，一门一行。有人员权限的点开一门登记出勤、排课。
import { useState } from 'react';
import { Legacy } from '@/components/legacy';
import { useToolbar } from '@/app/Toolbar';
import { rpc, useViews, type Me, type PeoplePick } from '../../api';
import { day, today, type Field } from '../../ui';
import { t } from '../../i18n';
import { courseAudience } from '../../lens';
import type { Course } from '../../objects';
import { SessionList } from '../../schedule';
import { ActDialog, Loading } from '../kit';
import { Group, GroupHead, GroupNone } from '../group';
import { DetailSheet, ListPage, NavRow, PageSegs } from '../list';

interface Act { title: string; hint: string; label: string; fields: Field[]; run: (v: Record<string, string>) => Promise<unknown> }
type Seg = 'intern' | 'assistant' | 'researcher' | 'plan';

export function NativeCourses({ me }: { me: Me }) {
  const { data, error, reload } = useViews<{ courses: Course[]; people: PeoplePick[] }>({ courses: ['course'], people: ['people_pick'] });
  const [seg, setSeg] = useState<Seg>((courseAudience(me) as Seg | null) ?? 'intern');
  const [tap, setTap] = useState('');
  const [act, setAct] = useState<Act | null>(null);
  const done = (data?.courses ?? []).filter((c) => c.mine_done).length;
  useToolbar({ status: data ? t('已完成 {n} 门', { n: done }) : undefined }, [!!data, done]);
  if (!data) return <Loading error={error} />;
  const hr = me.perms?.includes('people.manage') || me.role === 'director';
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p): [string, string] => [p.id, p.name]);
  const rows = data.courses.filter((c) => c.audience === seg).sort((a, b) => a.seq - b.seq), one = data.courses.find((c) => c.code === tap);
  const attend = (c: Course): Act => ({ title: t('登记出勤：{code} {name}', { code: c.code, name: c.name }), label: t('登记'), hint: t('课没在正则开、事后补登的用这里。授课币记给讲者。'),
    fields: [{ name: 'on', label: t('日期'), type: 'date', value: today() }, { name: 'speaker', label: t('讲者'), options: people, required: false, value: '' }, { name: 'present', label: t('签到了的人'), type: 'multi', options: people, value: '' }],
    run: (v) => rpc('record_training', { course: c.code, on: v.on, present: v.present.split(',').filter(Boolean), leave: null, speaker: v.speaker || null }) });
  const plan = (c: Course): Act => ({ title: t('排课：{code} {name}', { code: c.code, name: c.name }), label: t('排期'), hint: t('排期后写到中心日历上；到点正则自动开课、发签到通知，签到即记课程出勤。'),
    fields: [{ name: 'on', label: t('日期（北京时间）'), type: 'date', value: '' }, { name: 'time', label: t('开始时间（北京时间）'), type: 'time', value: '' }, { name: 'minutes', label: t('时长（分钟）'), type: 'number', value: '120' },
      { name: 'theme', label: t('本次内容（选填，空着即课程名）'), required: false, value: '' }, { name: 'speaker', label: t('讲者（选填）'), options: people, required: false, value: '' }, { name: 'note', label: t('说明（选填）'), type: 'area', required: false, value: '' }],
    run: async (v) => { const id = await rpc('schedule_session', { kind: 'training', seminar: c.code, on: v.on, time: v.time, minutes: v.minutes, cfp_on: null, cfp_time: null, theme: v.theme || null, note: v.note || null });
      if (v.speaker && typeof id === 'string') await rpc('set_session_speaker', { session: id, user: v.speaker, name: null }); } });
  return (
    <ListPage>
      <PageSegs value={seg} onChange={setSeg} options={[['intern', 'Intern'], ['assistant', 'Assistant'], ['researcher', 'Researcher'], ['plan', t('排期')]]} label={t('课程的分段')} />
      {seg === 'plan' ? <Legacy><SessionList kind="training" canSchedule={false} title={t('课程排期')} /></Legacy> : <>
        <GroupHead right={t('{n} 门', { n: rows.length })}>{t('课程')}</GroupHead>
        <Group>{rows.length === 0 ? <GroupNone>{t('还没有课程。')}</GroupNone> : rows.map((c) => <NavRow key={c.code} title={c.name} sub={[c.code, c.intro && t('入门训练'), c.last_on ? t('最近一次 {0}', { 0: day(c.last_on) }) : t('还没有开过')].filter(Boolean).join(' · ')}
          value={c.mine_done ? t('已完成') : ''} onClick={hr ? () => setTap(c.code) : undefined} />)}</Group>
      </>}
      {one && <DetailSheet title={one.name} onClose={() => setTap('')} facts={[[t('编号'), one.code], [t('已开'), t('{n} 次', { n: one.sessions })], [t('最近一次'), one.last_on && day(one.last_on)]]}
        acts={[{ label: t('排课'), onClick: () => setAct(plan(one)) }, { label: t('登记出勤'), onClick: () => setAct(attend(one)) }]} />}
      {act && <ActDialog key={act.title} title={act.title} hint={act.hint} fields={act.fields} submitLabel={act.label} onSubmit={(v) => act.run(v).then(reload)} onClose={() => setAct(null)} />}
    </ListPage>
  );
}
