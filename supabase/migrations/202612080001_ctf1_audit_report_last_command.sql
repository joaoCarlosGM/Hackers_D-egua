-- Audit export: staff-only immutable reconstruction. Preserve historic complete CTF times.
begin;
create or replace function public.ctf1_staff_challenge_results(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $staff$
begin
 perform app_private.require_staff();
 if not exists(select 1 from public.ctf1_official_rounds where id=p_round)
 then raise exception 'Rodada inexistente' using errcode='42501';end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
  'team_id',p.team_id,
  'delivered',coalesce((select jsonb_agg(w.challenge_no order by w.challenge_no)
     from public.ctf1_official_writeups w where w.round_id=p_round and w.team_id=p.team_id),'[]'::jsonb),
  'correct',coalesce((select jsonb_agg(w.challenge_no order by w.challenge_no)
     from public.ctf1_official_writeups w where w.round_id=p_round and w.team_id=p.team_id
       and w.flag_accepted=true),'[]'::jsonb),
  'challenge_times',coalesce((select jsonb_agg(jsonb_build_object(
   'challenge',w.challenge_no,'seconds',w.elapsed_seconds,'started_at',w.started_at,'submitted_at',w.saved_at,
   'flag_accepted',w.flag_accepted) order by w.challenge_no)
    from public.ctf1_official_writeups w where w.round_id=p_round and w.team_id=p.team_id),'[]'::jsonb),
  'total_seconds',coalesce(
    -- Historic complete deliveries retain their previously calculated duration.
    (select case when count(*)=3
     then greatest(0,floor(extract(epoch from max(w.saved_at)-min(w.started_at)))::integer)
     else null end
     from public.ctf1_official_writeups w where w.round_id=p_round and w.team_id=p.team_id),
    -- Incomplete teams: time between earliest and LAST RECEIVED terminal command.
    (select case when count(*)>=1
      then greatest(0,floor(extract(epoch from max(a.at)-min(a.at)))::integer)
      else null end from public.ctf1_official_audit a
     where a.round_id=p_round and a.team_id=p.team_id and a.kind='terminal_event')),
  'time_source',(select case when count(*)=3 then 'completed_writeups' else
    (select case when count(*)>=1 then 'last_command' else 'unavailable' end
     from public.ctf1_official_audit a
     where a.round_id=p_round and a.team_id=p.team_id and a.kind='terminal_event')
   end from public.ctf1_official_writeups w
   where w.round_id=p_round and w.team_id=p.team_id),
  'first_command_at',(select min(a.at) from public.ctf1_official_audit a
     where a.round_id=p_round and a.team_id=p.team_id and a.kind='terminal_event'),
  'last_command_at',(select max(a.at) from public.ctf1_official_audit a
     where a.round_id=p_round and a.team_id=p.team_id and a.kind='terminal_event')
  ) order by p.team_id)
  from public.ctf1_official_participations p where p.round_id=p_round),'[]'::jsonb);
end $staff$;


-- Export all retained events without the 1000-event limit of the interactive audit.
-- The submitted FLAG TEXT was intentionally never retained: only acceptance is available.
create function public.ctf1_staff_export_round(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $export$
declare r public.ctf1_official_rounds;
begin
 perform app_private.require_staff();
 select * into r from public.ctf1_official_rounds where id=p_round;
 if r.id is null then raise exception 'Rodada inexistente' using errcode='42501';end if;
 return jsonb_build_object(
  'round',jsonb_build_object(
    'id',r.id,'title',r.title,'assessment_kind',r.assessment_kind,
    'state',case when r.state='running' and clock_timestamp()>=r.ends_at then 'ended' else r.state end,
    'started_at',r.started_at,'ends_at',r.ends_at,'exported_at',clock_timestamp()),
  'teams',coalesce((select jsonb_agg(jsonb_build_object(
   'team_id',t.id,'public_name',t.public_name,'class_id',t.class_id,
   'class_name',c.name,
   'excluded_at',p.excluded_at,
   'score',p.score,'audited_at',p.audited_at,'score_reason',p.score_reason,
   'time', (select z.value from jsonb_array_elements(public.ctf1_staff_challenge_results(r.id)) as z(value)
             where z.value->>'team_id'=t.id::text limit 1),
   'submissions',coalesce((select jsonb_agg(jsonb_build_object(
     'challenge',s.challenge_no,'accepted',s.accepted,'submitted_at',s.submitted_at)
     order by s.submitted_at,s.id)
     from public.ctf1_official_submissions s
     where s.round_id=r.id and s.team_id=t.id),'[]'::jsonb),
   'writeups',coalesce((select jsonb_agg(jsonb_build_object(
     'challenge',w.challenge_no,'content',w.content,'submitted_at',w.saved_at,
     'flag_accepted',w.flag_accepted)
     order by w.challenge_no)
     from public.ctf1_official_writeups w
     where w.round_id=r.id and w.team_id=t.id),'[]'::jsonb),
   'events',coalesce((select jsonb_agg(jsonb_build_object(
     'kind',a.kind,'at',a.at,'detail',a.detail)
     order by a.at,a.id)
     from public.ctf1_official_audit a
     where a.round_id=r.id and a.team_id=t.id),'[]'::jsonb)
  ) order by c.name,t.public_name,t.id)
  from public.ctf1_official_participations p
  join public.teams t on t.id=p.team_id
  join public.classes c on c.id=t.class_id
  where p.round_id=r.id),'[]'::jsonb));
end $export$;

revoke all on function public.ctf1_staff_export_round(uuid) from public,anon,authenticated;
grant execute on function public.ctf1_staff_export_round(uuid) to authenticated;
notify pgrst,'reload schema';
commit;