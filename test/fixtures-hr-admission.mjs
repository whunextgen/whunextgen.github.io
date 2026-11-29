// Use the real candidate and admission functions for fictional onboarding fixtures.
export async function admitInterview(query, applicationId, revision) {
 const [{id: candidate}] = await query('select hr_handoff_candidate($1,$2,null) id', [applicationId, revision]);
 const [{id: admission}] = await query("select offer_candidate($1,'ri','虚构加入推荐') id", [candidate]);
 await query('select confirm_admission($1,true,null)', [admission]);
 const [{person_id}] = await query('select person_id from api.admission where id=$1', [admission]);
 return person_id;
}
