alter table public.question_banks
  add column if not exists is_active boolean not null default true,
  add column if not exists deactivated_at timestamptz;

update public.question_banks
set is_active = false,
    deactivated_at = coalesce(deactivated_at, updated_at, created_at, now())
where bank_id = 'brain-quest-core';

alter table public.quest_sessions
  add column if not exists local_activity_date date;

update public.quest_sessions
set local_activity_date = (completed_at at time zone 'UTC')::date
where completed_at is not null and local_activity_date is null;

with activity_days as (
  select distinct user_id, local_activity_date as activity_day
  from public.quest_sessions
  where completed_at is not null and local_activity_date is not null
),
ranked_days as (
  select user_id, activity_day,
    row_number() over (partition by user_id order by activity_day desc) as day_rank
  from activity_days
),
latest_days as (
  select user_id, max(activity_day) as activity_day
  from activity_days
  group by user_id
),
streaks as (
  select ranked_days.user_id, latest_days.activity_day,
    count(*) filter (
      where ranked_days.activity_day = latest_days.activity_day - (ranked_days.day_rank - 1)::integer
    )::integer as current_streak
  from ranked_days
  join latest_days using (user_id)
  group by ranked_days.user_id, latest_days.activity_day
)
update public.player_progress progress
set current_streak = streaks.current_streak,
    last_activity_date = streaks.activity_day,
    updated_at = now()
from streaks
where progress.user_id = streaks.user_id;

create index if not exists question_attempts_user_question_idx
  on public.question_attempts(user_id, question_id);

create or replace function public.record_question_attempt(
  p_id uuid,
  p_session_id uuid,
  p_bank_id text,
  p_question_id text,
  p_answer jsonb,
  p_category text,
  p_subcategory text,
  p_difficulty text,
  p_is_correct boolean,
  p_elapsed_seconds integer,
  p_attempted_at timestamptz
)
returns boolean language plpgsql security definer set search_path = public
as $$
declare
  found_question uuid;
  expected_answer jsonb;
  expected_difficulty text;
  answer_is_correct boolean;
begin
  if auth.uid() is null then raise exception 'Unauthorized attempt'; end if;
  select q.id, coalesce(q.question_data->'correctAnswer', q.question_data->'answer'), q.difficulty
  into found_question, expected_answer, expected_difficulty
  from public.question_banks b
  join public.questions q on q.bank_id = b.id
  where b.owner_id = auth.uid() and b.bank_id = p_bank_id and q.question_id = p_question_id
    and (
      b.is_active
      or (b.bank_id = 'brain-quest-core' and p_attempted_at <= b.deactivated_at)
    )
  order by b.version desc
  limit 1;
  if found_question is null then raise exception 'Question is not in an active parent-owned bank'; end if;
  if expected_answer is null or p_answer is null then raise exception 'Question answer is missing'; end if;
  if jsonb_typeof(expected_answer) = 'array' then
    answer_is_correct := p_answer = expected_answer;
  else
    answer_is_correct := lower(trim(p_answer #>> '{}')) = lower(trim(expected_answer #>> '{}'));
  end if;
  if p_is_correct <> answer_is_correct or p_category not in ('Math','Logic','Visual','Puzzle','Memory') or p_difficulty <> expected_difficulty then
    raise exception 'Attempt does not match the stored question';
  end if;
  insert into public.quest_sessions(id, user_id, quest_type, started_at)
  values (p_session_id, auth.uid(), 'quest', now())
  on conflict(id) do nothing;
  if not exists (select 1 from public.quest_sessions where id = p_session_id and user_id = auth.uid()) then
    raise exception 'Session does not belong to this parent account';
  end if;
  if exists (select 1 from public.quest_sessions where id = p_session_id and completed_at is not null)
     and not exists (
       select 1 from public.question_attempts
       where user_id = auth.uid() and session_id = p_session_id and question_uuid = found_question
     ) then
    raise exception 'A completed quest session cannot accept new attempts';
  end if;
  insert into public.question_attempts(id,user_id,session_id,question_uuid,question_bank_id,question_id,category,subcategory,difficulty,is_correct,elapsed_seconds,created_at)
  values(p_id,auth.uid(),p_session_id,found_question,p_bank_id,p_question_id,p_category,p_subcategory,p_difficulty,p_is_correct,greatest(0,p_elapsed_seconds),coalesce(p_attempted_at,now()))
  on conflict (session_id, question_uuid) do nothing;
  return found;
end;
$$;

create or replace function public.update_progress_from_attempt()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.player_progress(user_id,total_attempted,total_correct,category_stats)
  values (new.user_id,1,case when new.is_correct then 1 else 0 end,
    jsonb_build_object(new.category,jsonb_build_object(
      'attempted',1,'correct',case when new.is_correct then 1 else 0 end,
      'skills',jsonb_build_object(new.subcategory,jsonb_build_object('attempted',1,'correct',case when new.is_correct then 1 else 0 end))
    )))
  on conflict(user_id) do update set
    total_attempted = public.player_progress.total_attempted + 1,
    total_correct = public.player_progress.total_correct + case when new.is_correct then 1 else 0 end,
    category_stats = jsonb_set(
      public.player_progress.category_stats,
      array[new.category],
      jsonb_build_object(
        'attempted',coalesce((public.player_progress.category_stats->new.category->>'attempted')::integer,0)+1,
        'correct',coalesce((public.player_progress.category_stats->new.category->>'correct')::integer,0)+case when new.is_correct then 1 else 0 end,
        'skills',jsonb_set(
          coalesce(public.player_progress.category_stats->new.category->'skills','{}'::jsonb),
          array[new.subcategory],
          jsonb_build_object(
            'attempted',coalesce((public.player_progress.category_stats->new.category->'skills'->new.subcategory->>'attempted')::integer,0)+1,
            'correct',coalesce((public.player_progress.category_stats->new.category->'skills'->new.subcategory->>'correct')::integer,0)+case when new.is_correct then 1 else 0 end
          ),
          true
        )
      ),
      true
    ),
    updated_at = now();
  return new;
end;
$$;

drop function public.complete_quest_session(uuid, text, text, timestamptz);

create function public.complete_quest_session(
  p_session_id uuid,
  p_quest_type text,
  p_category text,
  p_started_at timestamptz,
  p_local_activity_date date
)
returns void language plpgsql security definer set search_path = public
as $$
declare
  question_count integer;
  correct_count integer;
  activity_date date;
  activity_streak integer;
begin
  if auth.uid() is null then raise exception 'Unauthorized session completion'; end if;
  if not exists (select 1 from public.quest_sessions where id = p_session_id and user_id = auth.uid()) then
    raise exception 'Session does not belong to this parent account';
  end if;
  if p_quest_type not in ('daily','weekly','math','logic','visual','puzzle','memory') then
    raise exception 'Invalid quest type';
  end if;
  select count(*), count(*) filter (where is_correct)
  into question_count, correct_count
  from public.question_attempts where user_id = auth.uid() and session_id = p_session_id;
  if question_count = 0 or (p_quest_type = 'daily' and question_count <> 5) or (p_quest_type = 'weekly' and question_count <> 20) then
    raise exception 'Session does not meet completion requirements';
  end if;
  if p_quest_type in ('math','logic','visual','puzzle','memory') and (p_category is null or lower(p_category) <> p_quest_type) then
    raise exception 'Category quest type does not match its category';
  end if;
  update public.quest_sessions set
    quest_type = p_quest_type,
    category = case when p_category in ('Math','Logic','Visual','Puzzle','Memory') then p_category else null end,
    started_at = least(started_at,coalesce(p_started_at,started_at)),
    completed_at = coalesce(completed_at, now()),
    local_activity_date = coalesce(p_local_activity_date, local_activity_date, (coalesce(completed_at, now()) at time zone 'UTC')::date),
    questions_attempted = question_count,
    correct_answers = correct_count
  where id = p_session_id and user_id = auth.uid();

  with activity_days as (
    select distinct local_activity_date as activity_day
    from public.quest_sessions
    where user_id = auth.uid() and completed_at is not null and local_activity_date is not null
  ),
  ranked_days as (
    select activity_day, row_number() over (order by activity_day desc) as day_rank
    from activity_days
  ),
  latest_day as (
    select max(activity_day) as activity_day from activity_days
  )
  select latest_day.activity_day,
    count(*) filter (where ranked_days.activity_day = latest_day.activity_day - (ranked_days.day_rank - 1)::integer)::integer
  into activity_date, activity_streak
  from ranked_days cross join latest_day
  group by latest_day.activity_day;

  if activity_date is not null then
    insert into public.player_progress(user_id,current_streak,last_activity_date)
    values (auth.uid(),activity_streak,activity_date)
    on conflict(user_id) do update set
      current_streak = activity_streak,
      last_activity_date = activity_date,
      updated_at = now();
  end if;
end;
$$;

revoke all on function public.complete_quest_session(uuid, text, text, timestamptz, date) from public;
grant execute on function public.complete_quest_session(uuid, text, text, timestamptz, date) to authenticated;
