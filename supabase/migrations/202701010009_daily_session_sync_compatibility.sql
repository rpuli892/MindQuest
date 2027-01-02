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
  if question_count = 0
     or (p_quest_type in ('daily','weekly') and question_count < 5) then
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
    on conflict(user_id) do update set
      current_streak = activity_streak,
      last_activity_date = activity_date,
      updated_at = now();
  end if;
end;
$$;

create or replace function public.award_xp(p_player_id uuid, p_event_id uuid, p_source text, p_xp integer)
returns bigint language plpgsql security definer set search_path = public
as $$
declare
  new_total bigint;
  expected_xp integer;
  reward_category text;
  reward_node text;
  reward_achievement text;
begin
  if auth.uid() is null or p_xp <= 0 or not public.can_access_player_profile(p_player_id) then
    raise exception 'Unauthorized reward request';
  end if;
  if p_source like 'answer:%:%' then
    select case difficulty
      when 'Explorer' then 10 when 'Challenger' then 15 when 'Master' then 20 when 'Genius' then 30 end
    into expected_xp
    from public.question_attempts
    where user_id = p_player_id
      and question_bank_id = split_part(p_source, ':', 2)
      and question_id = substring(p_source from length(split_part(p_source, ':', 1)) + length(split_part(p_source, ':', 2)) + 3)
      and is_correct
    order by created_at desc limit 1;
    if expected_xp is null or expected_xp <> p_xp then
      raise exception 'Answer reward does not match a correct attempt';
    end if;
  elsif p_source like 'daily:%' then
    if p_xp <> 25 or not exists (
      select 1 from public.quest_sessions
      where user_id = p_player_id and quest_type = 'daily'
        and local_activity_date = substring(p_source from 7)::date and questions_attempted >= 5
    ) then
      raise exception 'Daily completion reward is not earned';
    end if;
  elsif p_source like 'weekly:%' then
    if p_xp <> 75 or not exists (
      select 1 from public.quest_sessions
      where user_id = p_player_id and quest_type = 'weekly' and questions_attempted >= 5
        and to_char(completed_at at time zone 'UTC', 'IYYY-"W"IW') = substring(p_source from 8)
    ) then
      raise exception 'Weekly completion reward is not earned';
    end if;
  elsif p_source like 'category-first:%' then
    reward_category := substring(p_source from 16);
    if p_xp <> 30 or reward_category not in ('Math','Logic','Visual','Puzzle','Memory') or not exists (
      select 1 from public.quest_sessions
      where user_id = p_player_id and lower(quest_type) = lower(reward_category) and completed_at is not null
    ) then
      raise exception 'Category completion reward is not earned';
    end if;
  elsif p_source like 'node-complete:%' then
    reward_node := substring(p_source from 15);
    select n.xp_reward into expected_xp
    from public.quest_nodes n join public.player_quest_progress p on p.node_id = n.id
    where p.user_id = p_player_id and p.node_id = reward_node and p.status in ('completed','mastered');
    if expected_xp is null or expected_xp <> p_xp then
      raise exception 'Checkpoint reward is not earned';
    end if;
  elsif p_source like 'achievement:%' then
    reward_achievement := substring(p_source from 13);
    select a.xp_bonus into expected_xp
    from public.achievements a join public.player_achievements p on p.achievement_id = a.id
    where p.user_id = p_player_id and a.id = reward_achievement;
    if expected_xp is null or expected_xp <= 0 or expected_xp <> p_xp then
      raise exception 'Achievement reward is not earned';
    end if;
  else
    raise exception 'Unknown reward source';
  end if;
  insert into public.reward_events(event_id, user_id, source, xp)
  values (p_event_id, p_player_id, p_source, p_xp)
  on conflict (user_id, source) do nothing;
  if not found then
    select lifetime_xp into new_total from public.player_progress where user_id = p_player_id;
    return coalesce(new_total, 0);
  end if;
  insert into public.player_progress(user_id, lifetime_xp, seasonal_xp)
  values (p_player_id, p_xp, p_xp)
  on conflict (user_id) do update set
    lifetime_xp = public.player_progress.lifetime_xp + excluded.lifetime_xp,
    seasonal_xp = public.player_progress.seasonal_xp + excluded.seasonal_xp,
    updated_at = now()
  returning lifetime_xp into new_total;
  return new_total;
end;
$$;
