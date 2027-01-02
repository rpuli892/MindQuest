grant execute on function public.is_account_active(uuid) to authenticated;

create unique index if not exists player_profiles_one_primary_per_parent_idx
  on public.player_profiles(parent_id)
  where kind = 'primary';

create or replace function public.complete_quest_session(
  p_player_id uuid, p_session_id uuid, p_quest_type text, p_category text,
  p_started_at timestamptz, p_local_activity_date date
)
returns void language plpgsql security definer set search_path = public
as $$
declare
  question_count integer;
  correct_count integer;
  activity_date date;
  activity_streak integer;
begin
  if auth.uid() is null or not public.can_access_player_profile(p_player_id) then
    raise exception 'Unauthorized session completion';
  end if;
  if not exists (select 1 from public.quest_sessions where id = p_session_id and user_id = p_player_id) then
    raise exception 'Session does not belong to this player profile';
  end if;
  if p_quest_type not in ('daily','weekly','math','logic','visual','puzzle','memory') then
    raise exception 'Invalid quest type';
  end if;
  select count(*), count(*) filter (where is_correct)
  into question_count, correct_count
  from public.question_attempts where user_id = p_player_id and session_id = p_session_id;
  if question_count = 0 or (p_quest_type = 'daily' and question_count <> 5)
     or (p_quest_type = 'weekly' and question_count < 5) then
    raise exception 'Session does not meet completion requirements';
  end if;
  if p_quest_type in ('math','logic','visual','puzzle','memory')
     and (p_category is null or lower(p_category) <> p_quest_type) then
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
  where id = p_session_id and user_id = p_player_id;
  with activity_days as (
    select distinct local_activity_date as activity_day from public.quest_sessions
    where user_id = p_player_id and completed_at is not null and local_activity_date is not null
  ), ranked_days as (
    select activity_day, row_number() over (order by activity_day desc) as day_rank from activity_days
  ), latest_day as (select max(activity_day) as activity_day from activity_days)
  select latest_day.activity_day,
    count(*) filter (where ranked_days.activity_day = latest_day.activity_day - (ranked_days.day_rank - 1)::integer)::integer
  into activity_date, activity_streak
  from ranked_days cross join latest_day group by latest_day.activity_day;
  if activity_date is not null then
    insert into public.player_progress(user_id,current_streak,last_activity_date)
    values (p_player_id,activity_streak,activity_date)
    on conflict(user_id) do update set current_streak = activity_streak,
      last_activity_date = activity_date, updated_at = now();
  end if;
end;
$$;
