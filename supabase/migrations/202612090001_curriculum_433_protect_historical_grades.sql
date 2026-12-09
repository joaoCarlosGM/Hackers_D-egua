-- Curriculum revision 09 Dec 2026: M1=4, M2=3, M3=3.
-- No writes to grades, attempts, ctf_score_events, public_leaderboard.
-- Preserve frozen 19-team ranking baseline and pre-existing Aula 05 future credit.
begin;

-- Compatible with the isolated CI database, where the historical snapshot
-- migration (which requires production's 19 named teams) is intentionally skipped.
create table if not exists app_private.ranking_baseline_sessions(
 session_id uuid primary key references public.activity_sessions(id) on delete restrict,
 frozen_at timestamptz not null default clock_timestamp()
);
revoke all on app_private.ranking_baseline_sessions from public,anon,authenticated;

-- Freeze the formula used for sessions that existed before this curriculum change.
-- This is an ID registry, not a copy of grades or rankings.
create table app_private.curriculum_433_legacy_sessions(
 session_id uuid primary key references public.activity_sessions(id) on delete restrict,
 registered_at timestamptz not null default clock_timestamp()
);
revoke all on app_private.curriculum_433_legacy_sessions from public,anon,authenticated;
insert into app_private.curriculum_433_legacy_sessions(session_id)
select s.id from public.activity_sessions s
join public.activities a on a.id=s.activity_id
where not s.is_recovery and s.status in ('open','closed')
 and a.revision_of is null;

-- Abort rather than silently moving or regrading any pre-existing activity.
do $validate$
declare
 n integer; wrong integer;
begin
 select count(*) into n from app_private.curriculum_433_legacy_sessions;
 if n not in (0,4) then
   raise exception 'Plano 4/3/3: esperado ambiente vazio de testes ou 4 atividades existentes, localizadas %',n;
 end if;
 if n=4 then
   select count(*) into wrong
   from app_private.curriculum_433_legacy_sessions old
   join public.activity_sessions s on s.id=old.session_id
   join public.activities a on a.id=s.activity_id
   where s.module_number<>1 or a.title not in ('Aula 02','Aula 03','Aula 04','Aula 05');
   if wrong<>0 then raise exception 'Atividades históricas divergentes: migração abortada';end if;
 end if;
end $validate$;

-- Archived revisions and makeup tests remain outside regular curricular capacity.
create or replace function app_private.enforce_module_activity_capacity()
returns trigger language plpgsql security definer set search_path='' as $capacity$
declare regular_total integer; is_revision boolean; max_regular integer;
begin
 if new.is_recovery then
  if new.module_number is null then raise exception 'Informe o módulo da recuperação';end if;
  return new;
 end if;
 if new.module_number is null or new.status='archived' then return new;end if;
 select (a.revision_of is not null) into is_revision
 from public.activities a where a.id=new.activity_id;
 if coalesce(is_revision,false) then return new;end if;
 if new.module_number not between 1 and 3 then
  raise exception 'Módulo precisa estar entre 1 e 3';end if;
 perform pg_advisory_xact_lock(614140,new.module_number::integer);
 max_regular:=case new.module_number when 1 then 4 else 3 end;
 select count(*) into regular_total
 from public.activity_sessions s
 join public.activities a on a.id=s.activity_id
 where s.module_number=new.module_number and not s.is_recovery
   and s.status<>'archived' and a.revision_of is null
   and s.id<>new.id;
 if regular_total>=max_regular then
  raise exception 'Módulo % já possui o limite de % atividades regulares',new.module_number,max_regular;
 end if;
 return new;
end $capacity$;

-- Existing future credit (Aula 05) keeps its 12.5-point scale.
-- Only sessions newly created after migration earn up to 20 points each.
-- Frozen historical scores and CTF points remain unmodified, with the
-- existing 200-point total activity cap still enforced by rankTeams.
create or replace function app_private.refresh_future_activity_points(p_team_id uuid)
returns void language plpgsql security definer set search_path='' as $future$
declare earned numeric:=0; new_points numeric(6,2):=0;
begin
 select coalesce(sum(
  ((round(least(1::numeric,greatest(0::numeric,coalesce(best.ratio,0)))*20)::integer*5)
   / (case when old.session_id is null then 5.0 else 8.0 end))
 ),0) into earned
 from public.teams t
 join public.activity_sessions s on t.class_id=any(s.class_ids)
   and s.status in ('open','closed') and not s.is_recovery
   and not exists (select 1 from app_private.ranking_baseline_sessions b where b.session_id=s.id)
 left join app_private.curriculum_433_legacy_sessions old on old.session_id=s.id
 left join lateral (
  select max(least(1::numeric,greatest(0::numeric,
    g.points::numeric/nullif(g.max_points,0)))) ratio
  from public.attempts a join public.grades g on g.attempt_id=a.id
  where a.team_id=t.id and a.activity_session_id=s.id and a.submitted_at is not null
 ) best on true
 where t.id=p_team_id;
 new_points:=round(least(200::numeric,greatest(0::numeric,earned)),2);
 update public.public_leaderboard
 set future_activity_points=new_points,updated_at=clock_timestamp()
 where team_id=p_team_id and future_activity_points is distinct from new_points;
end $future$;
revoke all on function app_private.enforce_module_activity_capacity(),
 app_private.refresh_future_activity_points(uuid) from public,anon,authenticated;

-- Do NOT backfill or call refresh_* for historical teams in this migration.
notify pgrst,'reload schema';
commit;