// Use the real candidate and admission functions for fictional onboarding fixtures.
export async function admitInterview(query, applicationId, revision) {
 const [{id: candidate}] = await query('select hr_handoff_candidate($1,$2,null) id', [applicationId, revision]);
 const [{id: admission}] = await query("select offer_candidate($1,'ri','虚构加入推荐') id", [candidate]);
 // 录用由中心负责人决定；这里换成中心负责人的身份办，再换回经办人
 const [{uid}] = await query("select current_setting('app.uid',true) uid"), [dir] = [...await query("select id from api.users where role='director' limit 1"), ...(await query("select count(*)::int c from api.users where role='director'"))[0].c ? [] : await query("insert into app_user(name,role) values('虚构中心负责人','director') returning id")];
 const role = async (id) => query("select set_config('app.uid',$1,false),set_config('app.role_cache','',false)", [id]);
 await role(dir.id); await query('select decide_admission($1,true,null)', [admission]); await role(uid);
 const [{person_id}] = await query('select person_id from api.admission where id=$1', [admission]);
 return person_id;
}
