-- Exact flag evidence for future submissions; historical raw input is NOT recoverable.
-- Only authorized staff RPC exposes the comparison. Students never receive expected
-- flags or raw attempts through their API response.
begin;
create table app_private.ctf1_flag_evidence(
 submission_id bigint primary key references public.ctf1_official_submissions(id) on delete restrict,
 round_id uuid not null references public.ctf1_official_rounds(id),
 team_id uuid not null references public.teams(id),
 challenge_no smallint not null check(challenge_no between 1 and 3),
 expected_flag text not null check(char_length(expected_flag) between 1 and 140),
 submitted_flag text not null check(char_length(submitted_flag) between 1 and 140),
 captured_at timestamptz not null default clock_timestamp()
);
create index ctf1_flag_evidence_lookup on app_private.ctf1_flag_evidence(round_id,team_id,challenge_no,submission_id);
alter table app_private.ctf1_flag_evidence enable row level security;
revoke all on app_private.ctf1_flag_evidence from public,anon,authenticated;
create or replace function public.ctf1_student_complete_challenge(
 p_token text,p_round uuid,p_challenge smallint,p_flag text,p_content jsonb)
returns jsonb language plpgsql security definer set search_path='' as $ctf$
declare
 tid uuid:=app_private.team_for_token(p_token);
 r public.ctf1_official_rounds;
 p public.ctf1_official_participations;
 k integer; done integer[]:=array[]::integer[];
 correct boolean; started timestamptz; now_at timestamptz:=clock_timestamp();
 seconds_taken integer; submitted_id bigint;
begin
 if p_challenge not between 1 and 3 or char_length(btrim(coalesce(p_flag,''))) not between 1 and 140
  or p_content is null or jsonb_typeof(p_content)<>'object' or pg_column_size(p_content)>=5000
 then raise exception 'Entrega inválida' using errcode='22023';end if;
 if jsonb_typeof(p_content->'command')<>'string'
  or jsonb_typeof(p_content->'reason')<>'string'
  or jsonb_typeof(p_content->'evidence')<>'string'
  or length(btrim(coalesce(p_content->>'command','')))=0
  or length(btrim(coalesce(p_content->>'reason','')))=0
  or length(btrim(coalesce(p_content->>'evidence','')))=0
 then raise exception 'Preencha todos os campos do write-up' using errcode='22023';end if;
 select * into r from public.ctf1_official_rounds where id=p_round for share;
 select * into p from public.ctf1_official_participations
  where round_id=p_round and team_id=tid for update;
 if r.id is null or p.id is null or p.excluded_at is not null or r.mode<>'test'
  or r.state<>'running' or now_at<r.started_at or now_at>=r.ends_at
 then raise exception 'Rodada não disponível' using errcode='42501';end if;
 select coalesce(array_agg(challenge_no order by challenge_no),array[]::integer[])
  into done from public.ctf1_official_writeups
  where round_id=p_round and team_id=tid;
 if p_challenge=any(done) then
  raise exception 'Desafio já entregue; não pode ser refeito' using errcode='23505';end if;
 if p_challenge<>coalesce((select min(n) from generate_series(1,3) n where not (n=any(done))),4)
 then raise exception 'Entregue o desafio anterior primeiro' using errcode='42501';end if;
 if not app_private.allow_request('ctf1:flag:'||tid::text||':'||p_round::text,20,300)
 then raise exception 'Tentativas em excesso' using errcode='42901';end if;
 if p_challenge=1 then
  select coalesce(min(a.at),r.started_at) into started
   from public.ctf1_official_audit a
   where a.round_id=p_round and a.team_id=tid and a.kind='terminal_event'
     and a.at<=now_at;
 else
  select saved_at into started from public.ctf1_official_writeups
   where round_id=p_round and team_id=tid and challenge_no=p_challenge-1;
 end if;
 started:=coalesce(started,r.started_at);
 seconds_taken:=greatest(0,floor(extract(epoch from now_at-started))::integer);
 correct:=p_flag=app_private.ctf1_flag_value(p_round,tid,p_challenge);
 insert into public.ctf1_official_submissions(round_id,team_id,challenge_no,accepted,submitted_at)
 values(p_round,tid,p_challenge,correct,now_at) returning id into submitted_id;
 insert into app_private.ctf1_flag_evidence(submission_id,round_id,team_id,challenge_no,expected_flag,submitted_flag)
 values(submitted_id,p_round,tid,p_challenge,app_private.ctf1_flag_value(p_round,tid,p_challenge),p_flag);
 insert into public.ctf1_official_writeups(round_id,team_id,challenge_no,content,saved_at,flag_accepted,started_at,elapsed_seconds)
 values(p_round,tid,p_challenge,p_content,now_at,correct,started,seconds_taken);
 insert into public.ctf1_official_audit(round_id,team_id,kind,detail)
 values(p_round,tid,'flag_attempt',jsonb_build_object('challenge_no',p_challenge,'accepted',correct));
 insert into public.ctf1_official_audit(round_id,team_id,kind,detail)
 values(p_round,tid,'writeup_saved',jsonb_build_object(
  'challenge_no',p_challenge,'completed',true,'flag_accepted',correct,'elapsed_seconds',seconds_taken));
 done:=array_append(done,p_challenge);
 return jsonb_build_object('accepted',correct,'completed',to_jsonb(done),
  'next_challenge',case when p_challenge=3 then null else p_challenge+1 end,
  'elapsed_seconds',seconds_taken);
end $ctf$;


-- All flags produced per team are reproducible by the server-side HMAC, including
-- old rounds. Old submitted text remains NULL, rather than guessed from writeups.
create function public.ctf1_staff_flag_comparisons(p_round uuid,p_team uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $staff$
begin
 perform app_private.require_staff();
 if not exists(select 1 from public.ctf1_official_rounds where id=p_round)
 then raise exception 'Rodada não encontrada' using errcode='42501';end if;
 if p_team is not null and not exists(
 select 1 from public.ctf1_official_participations
 where round_id=p_round and team_id=p_team)
 then raise exception 'Dupla não pertence à rodada' using errcode='42501';end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
  'team_id',p.team_id,
  'team_name',t.public_name,
  'challenge',n,
  'expected_flag',app_private.ctf1_flag_value(p_round,p.team_id,n::smallint),
  'attempts',coalesce((select jsonb_agg(jsonb_build_object(
    'submission_id',s.id,'submitted_flag',e.submitted_flag,
    'accepted',s.accepted,'submitted_at',s.submitted_at,
    'record_state',case when e.submission_id is null then 'legacy_unavailable' else 'exact' end)
    order by s.submitted_at,s.id)
  from public.ctf1_official_submissions s
  left join app_private.ctf1_flag_evidence e on e.submission_id=s.id
  where s.round_id=p_round and s.team_id=p.team_id and s.challenge_no=n),'[]'::jsonb)
 ) order by t.public_name,p.team_id,n)
 from public.ctf1_official_participations p
 join public.teams t on t.id=p.team_id
 cross join generate_series(1,3) n
 where p.round_id=p_round and (p_team is null or p.team_id=p_team)),'[]'::jsonb);
end $staff$;
revoke all on function public.ctf1_staff_flag_comparisons(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ctf1_staff_flag_comparisons(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;