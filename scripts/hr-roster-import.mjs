// Local DB only. No remote connection, account creation, Feishu IDs or notifications.
import {readFile,writeFile} from 'node:fs/promises';import{resolve}from'node:path';import{openLocal,root}from'./hr-local-db.mjs';
const file=resolve(process.argv[2]||'');if(!file.startsWith(resolve(root,'data')+'/'))throw Error('Input must be in ignored data/');
const payload=JSON.parse(await readFile(file,'utf8'));const local=await openLocal();let counts={people:0,groups:0,profiles:0,attendance:0,skipped:0};
try{await local.db.transaction(async tx=>{
 await tx.exec('create table if not exists _hr_local_roster(person_id uuid primary key references person,source text,raw jsonb,imported_at timestamptz default now())');
 await tx.exec('create table if not exists _hr_local_attendance_key(person_id uuid,source_date date,record_id uuid references hr_record,primary key(person_id,source_date))');
 for(const p of payload.people){
  const found=(await tx.query('select id,user_id from person where name=$1',[p.name])).rows;
  if(found.length>1||found[0]?.user_id){counts.skipped++;continue;}
  let id=found[0]?.id;
  if(!id)id=(await tx.query('insert into person(name,kind,status,joined_on,left_on,school,edu,direction) values($1,$2,$3,$4,$5,$6,$7,$8) returning id',[p.name,p.kind,p.status,p.joined_on,p.left_on,p.school,p.edu,p.direction])).rows[0].id;
  else await tx.query('update person set kind=$2,status=$3,joined_on=$4,left_on=$5,school=$6,edu=$7,direction=$8 where id=$1',[id,p.kind,p.status,p.joined_on,p.left_on,p.school,p.edu,p.direction]);
  await tx.query('insert into _hr_local_roster(person_id,source,raw) values($1,$2,$3::jsonb) on conflict(person_id) do update set source=excluded.source,raw=excluded.raw,imported_at=now()',[id,p.source,JSON.stringify(p.raw)]);counts.people++;
  await tx.query('insert into hr_roster_source(person_id,source,data,review_notes) values($1,$2,$3::jsonb,$4::jsonb) on conflict(person_id) do update set source=excluded.source,data=excluded.data,review_notes=excluded.review_notes,imported_at=now()',[id,p.source,JSON.stringify(p.raw),JSON.stringify(payload.issues.filter(x=>x.name===p.name))]);
  await tx.query('insert into hr_profile(person_id,birthday_month_day,research_interests) values($1,$2,$3) on conflict(person_id) do update set birthday_month_day=coalesce(hr_profile.birthday_month_day,excluded.birthday_month_day),research_interests=coalesce(hr_profile.research_interests,excluded.research_interests)',[id,p.birthday_month_day,p.research_interests]);counts.profiles++;
  for(const [key,value]of Object.entries(p.raw)){
   const m=key.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})$/);if(!m||!value.trim())continue;
   const day=`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
   const exists=(await tx.query('select 1 from _hr_local_attendance_key where person_id=$1 and source_date=$2',[id,day])).rows.length;if(exists)continue;
   const data={meeting:'源考核表参会记录',date:day,status:({'出席':'present','参加':'present','请假':'leave','缺席':'absent'}[value]||'unknown'),note:`原始标记：${value}；来源：${p.source}。未识别标记保留待核对。`};
   const rid=(await tx.query("insert into hr_record(person_id,kind,data) values($1,'attendance',$2::jsonb) returning id",[id,JSON.stringify(data)])).rows[0].id;
   await tx.query('insert into _hr_local_attendance_key values($1,$2,$3)',[id,day,rid]);counts.attendance++;
  }
 }
 for(const g of payload.groups){const p=(await tx.query("select id from person where name=$1 and kind='phd'",[g.leader])).rows;if(p.length!==1){counts.skipped++;continue;}
 await tx.query('insert into hr_group(name,leader_person_id,direction) values($1,$2,$3) on conflict(leader_person_id) do update set name=excluded.name,direction=excluded.direction',[g.name,p[0].id,g.direction]);counts.groups++;}
});await writeFile(resolve(root,'data/roster-import-report.json'),JSON.stringify({counts,issues:payload.issues},null,2));console.log(JSON.stringify(counts));}finally{await local.close();}
