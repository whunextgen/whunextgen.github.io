import { useState } from 'react';
import { useViews, type Me } from '../../api';
import { can, Loading } from '../../ui';
import { type Row, date } from './shared';
import { PersonalForm } from './PersonalForm';
import { t } from '../../i18n';
import { ObjectEvents } from '../../objectEvents';
import { PersonPage } from '../../personPage';

// #/profile/self 是本人的信息收集；#/profile/<档案编号> 是个人页（#393）：登录的成员都看得到这个人在做什么，
// 资料表和变更记录只有本人和人事看得到（api.hr_people 也只给这两种人）
export function Profile({ me, id }: { me: Me; id: string }) {
  if (id === 'self') return <Collect me={me} find={(p) => p.user_id === me.id} />;
  return <PersonPage id={id}>{(p) => (p.mine || can(me, 'hr.manage')) && <Collect me={me} find={(x) => x.id === id} />}</PersonPage>;
}

function Collect({ me, find }: { me: Me; find: (p: Row) => boolean }) {
  const { data, error, reload } = useViews<{ people: Row[]; status: Row[] }>({ people: ['hr_people'], status: ['hr_personal_status'] });
  const [form, setForm] = useState(false);
  if (!data) return <Loading error={error} />;
  const p = data.people.find(find);
  if (!p) return <section className="card"><h2>{t('信息收集')}</h2><p>{t('尚未关联人员档案，请联系人事确认后再填写。')}</p></section>;
  const own = p.user_id === me.id, editable = own || can(me, 'hr.manage'), status = data.status.find((s) => s.person_id === p.id);
  return <div>
    <section className="card">
      <div className="top"><h2>{p.name} {t('· 信息收集')}</h2>{can(me, 'people.manage') && <a href="#/people">{t('人员档案')}</a>}</div>
      <p>{t('此表关联现有人员档案，不会新建重复人员。学校与研究方向会同步到档案，姓名如需更正请联系人事核对。')}</p>
      <p className="hint">{t('证件、手机、银行卡、合同等私密资料不会公开展示，加密保存。提交不会改变账号权限或人员身份。')}</p>
      <p>{status?.submitted_at ? t('最近提交：') + date(status.submitted_at) : t('尚未提交资料')}</p>
      {editable && <button onClick={() => setForm(!form)}>{form ? t('收起资料表') : t('填写 / 更新资料')}</button>}
      {own && <a className="btn ghost" href="#/">{t('我的事项')}</a>}
    </section>
    {form && editable && <PersonalForm person={p.id} onSaved={reload} />}
    <ObjectEvents kind="person" id={String(p.id)} />
  </div>;
}
