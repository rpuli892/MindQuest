create table public.player_profiles (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 40),
  kind text not null default 'test' check (kind in ('primary','test')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.player_profiles(id, parent_id, name, kind)
select id, id, coalesce(nullif(nullif(trim(display_name), ''), 'Brain Explorer'), 'Adhwith'), 'primary'
from public.profiles
on conflict (id) do nothing;

alter table public.quest_sessions drop constraint quest_sessions_user_id_fkey;
alter table public.quest_sessions add constraint quest_sessions_user_id_fkey
  foreign key (user_id) references public.player_profiles(id) on delete cascade;
alter table public.question_attempts drop constraint question_attempts_user_id_fkey;
alter table public.question_attempts add constraint question_attempts_user_id_fkey
  foreign key (user_id) references public.player_profiles(id) on delete cascade;
alter table public.player_progress drop constraint player_progress_user_id_fkey;
alter table public.player_progress add constraint player_progress_user_id_fkey
  foreign key (user_id) references public.player_profiles(id) on delete cascade;
alter table public.player_achievements drop constraint player_achievements_user_id_fkey;
alter table public.player_achievements add constraint player_achievements_user_id_fkey
  foreign key (user_id) references public.player_profiles(id) on delete cascade;
alter table public.player_quest_progress drop constraint player_quest_progress_user_id_fkey;
alter table public.player_quest_progress add constraint player_quest_progress_user_id_fkey
  foreign key (user_id) references public.player_profiles(id) on delete cascade;
alter table public.reward_events drop constraint reward_events_user_id_fkey;
alter table public.reward_events add constraint reward_events_user_id_fkey
  foreign key (user_id) references public.player_profiles(id) on delete cascade;

create index player_profiles_parent_id_idx on public.player_profiles(parent_id);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id) values (new.id) on conflict do nothing;
  insert into public.player_profiles(id, parent_id, name, kind)
  values (new.id, new.id, 'Adhwith', 'primary') on conflict do nothing;
  insert into public.player_progress(user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

alter table public.player_profiles enable row level security;
drop policy if exists "player profile owner access" on public.player_profiles;
create policy "player profile owner read" on public.player_profiles
  for select using (parent_id = auth.uid());
create policy "parent creates test profiles" on public.player_profiles
  for insert with check (parent_id = auth.uid() and kind = 'test');

drop policy if exists "session owner read" on public.quest_sessions;
create policy "session owner read" on public.quest_sessions for select using (
  exists (select 1 from public.player_profiles p where p.id = user_id and p.parent_id = auth.uid())
);
drop policy if exists "attempt owner read" on public.question_attempts;
create policy "attempt owner read" on public.question_attempts for select using (
  exists (select 1 from public.player_profiles p where p.id = user_id and p.parent_id = auth.uid())
);
drop policy if exists "progress owner read" on public.player_progress;
create policy "progress owner read" on public.player_progress for select using (
  exists (select 1 from public.player_profiles p where p.id = user_id and p.parent_id = auth.uid())
);
drop policy if exists "player achievement owner read" on public.player_achievements;
create policy "player achievement owner read" on public.player_achievements for select using (
  exists (select 1 from public.player_profiles p where p.id = user_id and p.parent_id = auth.uid())
);
drop policy if exists "quest progress owner read" on public.player_quest_progress;
create policy "quest progress owner read" on public.player_quest_progress for select using (
  exists (select 1 from public.player_profiles p where p.id = user_id and p.parent_id = auth.uid())
);
drop policy if exists "reward owner read" on public.reward_events;
create policy "reward owner read" on public.reward_events for select using (
  exists (select 1 from public.player_profiles p where p.id = user_id and p.parent_id = auth.uid())
);

drop function public.award_xp(uuid, text, integer);
create function public.award_xp(p_player_id uuid, p_event_id uuid, p_source text, p_xp integer)
returns bigint language plpgsql security definer set search_path = public
as $$
declare
  new_total bigint;
  expected_xp integer;
  reward_category text;
  reward_node text;
  reward_achievement text;
begin
  if auth.uid() is null or p_xp <= 0 or not exists (
    select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid()
  ) then raise exception 'Unauthorized reward request'; end if;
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
    if expected_xp is null or expected_xp <> p_xp then raise exception 'Answer reward does not match a correct attempt'; end if;
  elsif p_source like 'daily:%' then
    if p_xp <> 25 or not exists (
      select 1 from public.quest_sessions
      where user_id = p_player_id and quest_type = 'daily' and local_activity_date = substring(p_source from 7)::date and questions_attempted = 5
    ) then raise exception 'Daily completion reward is not earned'; end if;
  elsif p_source like 'weekly:%' then
    if p_xp <> 75 or not exists (
      select 1 from public.quest_sessions
      where user_id = p_player_id and quest_type = 'weekly' and questions_attempted >= 5
        and to_char(completed_at at time zone 'UTC', 'IYYY-"W"IW') = substring(p_source from 8)
    ) then raise exception 'Weekly completion reward is not earned'; end if;
  elsif p_source like 'category-first:%' then
    reward_category := substring(p_source from 16);
    if p_xp <> 30 or reward_category not in ('Math','Logic','Visual','Puzzle','Memory') or not exists (
      select 1 from public.quest_sessions
      where user_id = p_player_id and lower(quest_type) = lower(reward_category) and completed_at is not null
    ) then raise exception 'Category completion reward is not earned'; end if;
  elsif p_source like 'node-complete:%' then
    reward_node := substring(p_source from 15);
    select n.xp_reward into expected_xp
    from public.quest_nodes n join public.player_quest_progress p on p.node_id = n.id
    where p.user_id = p_player_id and p.node_id = reward_node and p.status in ('completed','mastered');
    if expected_xp is null or expected_xp <> p_xp then raise exception 'Checkpoint reward is not earned'; end if;
  elsif p_source like 'achievement:%' then
    reward_achievement := substring(p_source from 13);
    select a.xp_bonus into expected_xp
    from public.achievements a join public.player_achievements p on p.achievement_id = a.id
    where p.user_id = p_player_id and a.id = reward_achievement;
    if expected_xp is null or expected_xp <= 0 or expected_xp <> p_xp then raise exception 'Achievement reward is not earned'; end if;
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

drop function public.record_question_attempt(uuid, uuid, text, text, jsonb, text, text, text, boolean, integer, timestamptz);
create function public.record_question_attempt(
  p_player_id uuid,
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
  if auth.uid() is null or not exists (
    select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid()
  ) then raise exception 'Unauthorized attempt'; end if;
  select q.id, coalesce(q.question_data->'correctAnswer', q.question_data->'answer'), q.difficulty
  into found_question, expected_answer, expected_difficulty
  from public.question_banks b
  join public.questions q on q.bank_id = b.id
  where b.owner_id = auth.uid() and b.bank_id = p_bank_id and q.question_id = p_question_id
    and (b.is_active or (b.bank_id = 'brain-quest-core' and p_attempted_at <= b.deactivated_at))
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
  values (p_session_id, p_player_id, 'quest', now())
  on conflict(id) do nothing;
  if not exists (select 1 from public.quest_sessions where id = p_session_id and user_id = p_player_id) then
    raise exception 'Session does not belong to this player profile';
  end if;
  if exists (select 1 from public.quest_sessions where id = p_session_id and completed_at is not null)
     and not exists (
       select 1 from public.question_attempts
       where user_id = p_player_id and session_id = p_session_id and question_uuid = found_question
     ) then
    raise exception 'A completed quest session cannot accept new attempts';
  end if;
  insert into public.question_attempts(id,user_id,session_id,question_uuid,question_bank_id,question_id,category,subcategory,difficulty,is_correct,elapsed_seconds,created_at)
  values(p_id,p_player_id,p_session_id,found_question,p_bank_id,p_question_id,p_category,p_subcategory,p_difficulty,p_is_correct,greatest(0,p_elapsed_seconds),coalesce(p_attempted_at,now()))
  on conflict (session_id, question_uuid) do nothing;
  return found;
end;
$$;

drop function public.complete_quest_session(uuid, text, text, timestamptz, date);
create function public.complete_quest_session(
  p_player_id uuid,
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
  if auth.uid() is null or not exists (
    select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid()
  ) then raise exception 'Unauthorized session completion'; end if;
  if not exists (select 1 from public.quest_sessions where id = p_session_id and user_id = p_player_id) then
    raise exception 'Session does not belong to this player profile';
  end if;
  if p_quest_type not in ('daily','weekly','math','logic','visual','puzzle','memory') then
    raise exception 'Invalid quest type';
  end if;
  select count(*), count(*) filter (where is_correct)
  into question_count, correct_count
  from public.question_attempts where user_id = p_player_id and session_id = p_session_id;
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
  where id = p_session_id and user_id = p_player_id;

  with activity_days as (
    select distinct local_activity_date as activity_day
    from public.quest_sessions
    where user_id = p_player_id and completed_at is not null and local_activity_date is not null
  ),
  ranked_days as (
    select activity_day, row_number() over (order by activity_day desc) as day_rank
    from activity_days
  ),
  latest_day as (select max(activity_day) as activity_day from activity_days)
  select latest_day.activity_day,
    count(*) filter (where ranked_days.activity_day = latest_day.activity_day - (ranked_days.day_rank - 1)::integer)::integer
  into activity_date, activity_streak
  from ranked_days cross join latest_day
  group by latest_day.activity_day;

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

drop function public.save_player_quest_progress(text, text);
create function public.save_player_quest_progress(p_player_id uuid, p_node_id text, p_status text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  node_row public.quest_nodes%rowtype;
  world_category text;
  previous_id text;
  previous_world_id text;
  mastery_attempts integer;
  mastery_correct integer;
  mastery_sessions integer;
  has_challenging boolean;
begin
  if auth.uid() is null or p_status not in ('in_progress','completed','mastered') or not exists (
    select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid()
  ) then raise exception 'Invalid quest progress update'; end if;
  select n.* into node_row from public.quest_nodes n where n.id = p_node_id;
  if node_row.id is null then raise exception 'Unknown quest checkpoint'; end if;
  if exists (
    select 1 from public.player_quest_progress
    where user_id = p_player_id and node_id = p_node_id and status = p_status
  ) then return; end if;
  select category into world_category from public.quest_worlds where id = node_row.world_id;
  if node_row.node_order > 1 then
    select id into previous_id from public.quest_nodes where world_id = node_row.world_id and node_order = node_row.node_order - 1;
    if not exists (select 1 from public.player_quest_progress where user_id = p_player_id and node_id = previous_id and status in ('completed','mastered')) then
      raise exception 'Previous checkpoint is not complete';
    end if;
  elsif (select sort_order from public.quest_worlds where id = node_row.world_id) > 1 then
    select id, category into previous_world_id, previous_id
    from public.quest_worlds
    where sort_order = (select sort_order - 1 from public.quest_worlds where id = node_row.world_id);
    if exists (
      select 1 from public.quest_nodes n
      left join public.player_quest_progress p on p.node_id = n.id and p.user_id = p_player_id
      where n.world_id = previous_world_id and coalesce(p.status, 'locked') not in ('completed','mastered')
    ) then raise exception 'Complete every checkpoint, including the boss, in the previous world first'; end if;
    select count(*), count(*) filter (where is_correct), count(distinct session_id),
      bool_or(difficulty in ('Challenger','Master','Genius'))
    into mastery_attempts, mastery_correct, mastery_sessions, has_challenging
    from public.question_attempts where user_id = p_player_id and category = previous_id;
    if mastery_attempts < 5 or mastery_correct::numeric / greatest(mastery_attempts,1) < 0.8 or mastery_sessions < 2 or not has_challenging then
      raise exception 'The previous learning world is not mastered';
    end if;
  end if;
  if p_status = 'completed' and not exists (
    select 1 from public.quest_sessions where user_id = p_player_id and lower(quest_type) = lower(world_category)
      and completed_at is not null and category = world_category
  ) then raise exception 'Complete a quest in this world before completing its checkpoint'; end if;
  if p_status = 'mastered' then
    select count(*), count(*) filter (where is_correct), count(distinct session_id),
      bool_or(difficulty in ('Challenger','Master','Genius'))
    into mastery_attempts, mastery_correct, mastery_sessions, has_challenging
    from public.question_attempts where user_id = p_player_id and category = world_category;
    if mastery_attempts < 5 or mastery_correct::numeric / greatest(mastery_attempts,1) < 0.8 or mastery_sessions < 2 or not has_challenging then
      raise exception 'Mastery evidence is not sufficient';
    end if;
  end if;
  insert into public.player_quest_progress(user_id,node_id,status,completed_at,mastered_at)
  values (p_player_id,p_node_id,p_status,case when p_status in ('completed','mastered') then now() end,case when p_status = 'mastered' then now() end)
  on conflict (user_id,node_id) do update set
    status = case
      when array_position(array['locked','available','in_progress','completed','mastered'],excluded.status)
        > array_position(array['locked','available','in_progress','completed','mastered'],public.player_quest_progress.status)
      then excluded.status else public.player_quest_progress.status end,
    completed_at = coalesce(public.player_quest_progress.completed_at,excluded.completed_at),
    mastered_at = coalesce(public.player_quest_progress.mastered_at,excluded.mastered_at),
    updated_at = now();
end;
$$;

drop function public.unlock_player_achievement(text);
create function public.unlock_player_achievement(p_player_id uuid, p_achievement_id text)
returns boolean language plpgsql security definer set search_path = public
as $$
declare eligible boolean := false;
begin
  if auth.uid() is null or not exists (
    select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid()
  ) then raise exception 'Unauthorized achievement update'; end if;
  if exists (select 1 from public.player_achievements where user_id = p_player_id and achievement_id = p_achievement_id) then return false; end if;
  case p_achievement_id
    when 'first-star' then select exists(select 1 from public.question_attempts where user_id = p_player_id and is_correct) into eligible;
    when 'brain-power' then select count(*) >= 25 into eligible from public.question_attempts where user_id = p_player_id and is_correct;
    when 'speed-thinker' then select count(*) >= 10 into eligible from public.question_attempts where user_id = p_player_id and is_correct;
    when 'puzzle-master' then select count(*) >= 10 into eligible from public.question_attempts where user_id = p_player_id and category = 'Puzzle' and is_correct;
    when 'quest-champion' then select count(*) >= 10 into eligible from public.quest_sessions where user_id = p_player_id and completed_at is not null;
    when 'math-explorer' then select count(*) >= 10 into eligible from public.question_attempts where user_id = p_player_id and category = 'Math' and is_correct;
    when 'logic-legend' then select count(*) >= 10 into eligible from public.question_attempts where user_id = p_player_id and category = 'Logic' and is_correct;
    when 'visual-genius' then select count(*) >= 10 into eligible from public.question_attempts where user_id = p_player_id and category = 'Visual' and is_correct;
    when 'consistent-learner' then select count(distinct created_at::date) >= 5 into eligible from public.question_attempts where user_id = p_player_id;
    when 'never-give-up' then
      with ordered_attempts as (
        select is_correct,
          lag(is_correct,1) over (order by created_at) as prior_1,
          lag(is_correct,2) over (order by created_at) as prior_2,
          lag(is_correct,3) over (order by created_at,id) as prior_3
        from public.question_attempts where user_id = p_player_id
      )
      select exists(select 1 from ordered_attempts where is_correct and prior_1 = false and prior_2 = false and prior_3 = false) into eligible;
    else eligible := false;
  end case;
  if not eligible then raise exception 'Achievement conditions are not met'; end if;
  insert into public.player_achievements(user_id,achievement_id) values(p_player_id,p_achievement_id);
  return true;
end;
$$;

create or replace function public.reset_player_progress(p_player_id uuid, p_confirmation text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null or p_confirmation <> 'RESET PLAYER PROGRESS' then
    raise exception 'Progress reset confirmation is invalid';
  end if;
  if not exists (select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid()) then
    raise exception 'Player profile is not owned by this parent account';
  end if;
  delete from public.question_attempts where user_id = p_player_id;
  delete from public.quest_sessions where user_id = p_player_id;
  delete from public.player_achievements where user_id = p_player_id;
  delete from public.player_quest_progress where user_id = p_player_id;
  delete from public.reward_events where user_id = p_player_id;
  delete from public.player_progress where user_id = p_player_id;
  insert into public.player_progress(user_id) values (p_player_id);
end;
$$;

revoke all on function public.award_xp(uuid, uuid, text, integer) from public;
grant execute on function public.award_xp(uuid, uuid, text, integer) to authenticated;
revoke all on function public.record_question_attempt(uuid, uuid, uuid, text, text, jsonb, text, text, text, boolean, integer, timestamptz) from public;
grant execute on function public.record_question_attempt(uuid, uuid, uuid, text, text, jsonb, text, text, text, boolean, integer, timestamptz) to authenticated;
revoke all on function public.complete_quest_session(uuid, uuid, text, text, timestamptz, date) from public;
grant execute on function public.complete_quest_session(uuid, uuid, text, text, timestamptz, date) to authenticated;
revoke all on function public.save_player_quest_progress(uuid, text, text) from public;
grant execute on function public.save_player_quest_progress(uuid, text, text) to authenticated;
revoke all on function public.unlock_player_achievement(uuid, text) from public;
grant execute on function public.unlock_player_achievement(uuid, text) to authenticated;
revoke all on function public.reset_player_progress(uuid, text) from public;
grant execute on function public.reset_player_progress(uuid, text) to authenticated;
