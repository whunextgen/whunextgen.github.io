-- Source structure only; actual roster records are never migration seeds.
create table hr_roster_source(person_id uuid primary key references person,source text not null,data jsonb not null,review_notes jsonb not null default '[]',imported_at timestamptz not null default now());
select seal('hr_roster_source');
create view api.hr_roster_source as select * from hr_roster_source where has_perm('people.manage');
grant select on api.hr_roster_source to app_api;
