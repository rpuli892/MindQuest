create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Brain Explorer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.question_banks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  bank_id text not null,
  title text not null,
  description text not null,
  category text not null check (category in ('Math','Logic','Visual','Puzzle','Memory')),
  difficulty text not null check (difficulty in ('Explorer','Challenger','Master','Genius')),
  version integer not null default 1 check (version > 0),
  storage_path text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id, bank_id, version)
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  bank_id uuid not null references public.question_banks(id) on delete cascade,
  question_id text not null,
  category text not null check (category in ('Math','Logic','Visual','Puzzle','Memory')),
  difficulty text not null check (difficulty in ('Explorer','Challenger','Master','Genius')),
  skill text not null,
  question_type text not null,
  question_data jsonb not null,
  created_at timestamptz not null default now(),
  unique(bank_id, question_id)
);

create table public.quest_sessions (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  quest_type text not null,
  category text check (category in ('Math','Logic','Visual','Puzzle','Memory')),
  started_at timestamptz not null,
  completed_at timestamptz,
  questions_attempted integer not null default 0 check (questions_attempted >= 0),
  correct_answers integer not null default 0 check (correct_answers >= 0),
  xp_earned integer not null default 0 check (xp_earned >= 0),
  created_at timestamptz not null default now()
);

create table public.question_attempts (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  session_id uuid references public.quest_sessions(id) on delete set null,
  question_uuid uuid not null references public.questions(id) on delete cascade,
  question_bank_id text not null,
  question_id text not null,
  category text not null check (category in ('Math','Logic','Visual','Puzzle','Memory')),
  subcategory text not null,
  difficulty text not null check (difficulty in ('Explorer','Challenger','Master','Genius')),
  is_correct boolean not null,
  elapsed_seconds integer not null default 0 check (elapsed_seconds >= 0),
  created_at timestamptz not null default now(),
  unique(session_id, question_uuid)
);

create table public.player_progress (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  lifetime_xp bigint not null default 0 check (lifetime_xp >= 0),
  seasonal_xp bigint not null default 0 check (seasonal_xp >= 0),
  current_streak integer not null default 0 check (current_streak >= 0),
  last_activity_date date,
  total_attempted bigint not null default 0,
  total_correct bigint not null default 0,
  category_stats jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.achievements (
  id text primary key,
  title text not null,
  description text not null,
  icon text not null,
  xp_bonus integer not null default 0 check (xp_bonus >= 0),
  unlock_condition jsonb not null default '{}'::jsonb
);

create table public.player_achievements (
  user_id uuid not null references public.profiles(id) on delete cascade,
  achievement_id text not null references public.achievements(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key(user_id, achievement_id)
);

create table public.quest_worlds (
  id text primary key,
  title text not null,
  category text not null unique check (category in ('Math','Logic','Visual','Puzzle','Memory')),
  description text not null,
  sort_order integer not null unique
);

create table public.quest_nodes (
  id text primary key,
  world_id text not null references public.quest_worlds(id) on delete cascade,
  title text not null,
  description text not null,
  difficulty text not null check (difficulty in ('Explorer','Challenger','Master','Genius')),
  xp_reward integer not null default 0 check (xp_reward >= 0),
  node_order integer not null,
  is_boss boolean not null default false,
  unlock_requirements jsonb not null default '{}'::jsonb,
  achievement_id text references public.achievements(id) on delete set null,
  unique(world_id, node_order)
);

create table public.player_quest_progress (
  user_id uuid not null references public.profiles(id) on delete cascade,
  node_id text not null references public.quest_nodes(id) on delete cascade,
  status text not null default 'locked' check (status in ('locked','available','in_progress','completed','mastered')),
  completed_at timestamptz,
  mastered_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key(user_id, node_id)
);

create table public.reward_events (
  event_id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  source text not null,
  xp integer not null check (xp > 0),
  created_at timestamptz not null default now(),
  unique(user_id, source)
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id) values (new.id) on conflict do nothing;
  insert into public.player_progress(user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

create or replace function public.award_xp(p_event_id uuid, p_source text, p_xp integer)
returns bigint language plpgsql security definer set search_path = public
as $$
declare
  new_total bigint;
  expected_xp integer;
  reward_category text;
  reward_node text;
  reward_achievement text;
begin
  if auth.uid() is null or p_xp <= 0 then raise exception 'Unauthorized reward request'; end if;
  if p_source like 'answer:%:%' then
    select case difficulty
      when 'Explorer' then 10 when 'Challenger' then 15 when 'Master' then 20 when 'Genius' then 30 end
      into expected_xp
    from public.question_attempts
    where user_id = auth.uid()
      and question_bank_id = split_part(p_source, ':', 2)
      and question_id = substring(p_source from length(split_part(p_source, ':', 1)) + length(split_part(p_source, ':', 2)) + 3)
      and is_correct
    order by created_at desc limit 1;
    if expected_xp is null or expected_xp <> p_xp then raise exception 'Answer reward does not match a correct attempt'; end if;
  elsif p_source like 'daily:%' then
    if p_xp <> 25 or not exists (
      select 1 from public.quest_sessions
      where user_id = auth.uid() and quest_type = 'daily' and completed_at::date = substring(p_source from 7)::date and questions_attempted = 5
    ) then raise exception 'Daily completion reward is not earned'; end if;
  elsif p_source like 'weekly:%' then
    if p_xp <> 75 or not exists (
      select 1 from public.quest_sessions
      where user_id = auth.uid() and quest_type = 'weekly' and questions_attempted >= 5
        and to_char(completed_at at time zone 'UTC', 'IYYY-"W"IW') = substring(p_source from 8)
    ) then raise exception 'Weekly completion reward is not earned'; end if;
  elsif p_source like 'category-first:%' then
    reward_category := substring(p_source from 16);
    if p_xp <> 30 or reward_category not in ('Math','Logic','Visual','Puzzle','Memory') or not exists (
      select 1 from public.quest_sessions
      where user_id = auth.uid() and lower(quest_type) = lower(reward_category) and completed_at is not null
    ) then raise exception 'Category completion reward is not earned'; end if;
  elsif p_source like 'node-complete:%' then
    reward_node := substring(p_source from 15);
    select n.xp_reward into expected_xp
    from public.quest_nodes n join public.player_quest_progress p on p.node_id = n.id
    where p.user_id = auth.uid() and p.node_id = reward_node and p.status in ('completed','mastered');
    if expected_xp is null or expected_xp <> p_xp then raise exception 'Checkpoint reward is not earned'; end if;
  elsif p_source like 'achievement:%' then
    reward_achievement := substring(p_source from 13);
    select a.xp_bonus into expected_xp
    from public.achievements a join public.player_achievements p on p.achievement_id = a.id
    where p.user_id = auth.uid() and a.id = reward_achievement;
    if expected_xp is null or expected_xp <= 0 or expected_xp <> p_xp then raise exception 'Achievement reward is not earned'; end if;
  else
    raise exception 'Unknown reward source';
  end if;
  insert into public.reward_events(event_id, user_id, source, xp)
  values (p_event_id, auth.uid(), p_source, p_xp)
  on conflict (user_id, source) do nothing;
  if not found then
    select lifetime_xp into new_total from public.player_progress where user_id = auth.uid();
    return coalesce(new_total, 0);
  end if;
  insert into public.player_progress(user_id, lifetime_xp, seasonal_xp)
  values (auth.uid(), p_xp, p_xp)
  on conflict (user_id) do update set
    lifetime_xp = public.player_progress.lifetime_xp + excluded.lifetime_xp,
    seasonal_xp = public.player_progress.seasonal_xp + excluded.seasonal_xp,
    updated_at = now()
  returning lifetime_xp into new_total;
  return new_total;
end;
$$;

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
  limit 1;
  if found_question is null then raise exception 'Question is not in a parent-owned bank'; end if;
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
declare activity_date date := (new.created_at at time zone 'UTC')::date;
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
    current_streak = case
      when public.player_progress.last_activity_date = activity_date then public.player_progress.current_streak
      when public.player_progress.last_activity_date = activity_date - 1 then public.player_progress.current_streak + 1
      when public.player_progress.last_activity_date is null or activity_date > public.player_progress.last_activity_date then 1
      else public.player_progress.current_streak end,
    last_activity_date = greatest(public.player_progress.last_activity_date,activity_date),
    updated_at = now();
  return new;
end;
$$;

create trigger on_question_attempt_insert
after insert on public.question_attempts
for each row execute procedure public.update_progress_from_attempt();

create or replace function public.complete_quest_session(p_session_id uuid, p_quest_type text, p_category text, p_started_at timestamptz)
returns void language plpgsql security definer set search_path = public
as $$
declare
  question_count integer;
  correct_count integer;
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
  if question_count = 0 or (p_quest_type = 'daily' and question_count <> 5) or (p_quest_type = 'weekly' and question_count < 5) then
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
    questions_attempted = question_count,
    correct_answers = correct_count
  where id = p_session_id and user_id = auth.uid();
end;
$$;

create or replace function public.save_player_quest_progress(p_node_id text, p_status text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  node_row public.quest_nodes%rowtype;
  world_category text;
  previous_id text;
  mastery_attempts integer;
  mastery_correct integer;
  mastery_sessions integer;
  has_challenging boolean;
begin
  if auth.uid() is null or p_status not in ('in_progress','completed','mastered') then
    raise exception 'Invalid quest progress update';
  end if;
  select n.* into node_row from public.quest_nodes n where n.id = p_node_id;
  if node_row.id is null then raise exception 'Unknown quest checkpoint'; end if;
  select category into world_category from public.quest_worlds where id = node_row.world_id;
  if node_row.node_order > 1 then
    select id into previous_id from public.quest_nodes where world_id = node_row.world_id and node_order = node_row.node_order - 1;
    if not exists (select 1 from public.player_quest_progress where user_id = auth.uid() and node_id = previous_id and status in ('completed','mastered')) then
      raise exception 'Previous checkpoint is not complete';
    end if;
  elsif (select sort_order from public.quest_worlds where id = node_row.world_id) > 1 then
    select category into previous_id from public.quest_worlds where sort_order = (select sort_order - 1 from public.quest_worlds where id = node_row.world_id);
    select count(*), count(*) filter (where is_correct), count(distinct session_id),
      bool_or(difficulty in ('Challenger','Master','Genius'))
    into mastery_attempts, mastery_correct, mastery_sessions, has_challenging
    from public.question_attempts where user_id = auth.uid() and category = previous_id;
    if mastery_attempts < 5 or mastery_correct::numeric / greatest(mastery_attempts,1) < 0.8 or mastery_sessions < 2 or not has_challenging then
      raise exception 'The previous learning world is not mastered';
    end if;
  end if;
  if p_status = 'completed' and not exists (
    select 1 from public.quest_sessions where user_id = auth.uid() and lower(quest_type) = lower(world_category)
      and completed_at is not null and category = world_category
  ) then raise exception 'Complete a quest in this world before completing its checkpoint'; end if;
  if p_status = 'mastered' then
    select count(*), count(*) filter (where is_correct), count(distinct session_id),
      bool_or(difficulty in ('Challenger','Master','Genius'))
    into mastery_attempts, mastery_correct, mastery_sessions, has_challenging
    from public.question_attempts where user_id = auth.uid() and category = world_category;
    if mastery_attempts < 5 or mastery_correct::numeric / greatest(mastery_attempts,1) < 0.8 or mastery_sessions < 2 or not has_challenging then
      raise exception 'Mastery evidence is not sufficient';
    end if;
  end if;
  insert into public.player_quest_progress(user_id,node_id,status,completed_at,mastered_at)
  values (auth.uid(),p_node_id,p_status,case when p_status in ('completed','mastered') then now() end,case when p_status = 'mastered' then now() end)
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

create or replace function public.unlock_player_achievement(p_achievement_id text)
returns boolean language plpgsql security definer set search_path = public
as $$
declare eligible boolean := false;
begin
  if auth.uid() is null then raise exception 'Unauthorized achievement update'; end if;
  if exists (select 1 from public.player_achievements where user_id = auth.uid() and achievement_id = p_achievement_id) then return false; end if;
  case p_achievement_id
    when 'first-star' then select exists(select 1 from public.question_attempts where user_id = auth.uid() and is_correct) into eligible;
    when 'brain-power' then select count(*) >= 25 into eligible from public.question_attempts where user_id = auth.uid() and is_correct;
    when 'speed-thinker' then select count(*) >= 10 into eligible from public.question_attempts where user_id = auth.uid() and is_correct;
    when 'puzzle-master' then select count(*) >= 10 into eligible from public.question_attempts where user_id = auth.uid() and category = 'Puzzle' and is_correct;
    when 'quest-champion' then select count(*) >= 10 into eligible from public.quest_sessions where user_id = auth.uid() and completed_at is not null;
    when 'math-explorer' then select count(*) >= 10 into eligible from public.question_attempts where user_id = auth.uid() and category = 'Math' and is_correct;
    when 'logic-legend' then select count(*) >= 10 into eligible from public.question_attempts where user_id = auth.uid() and category = 'Logic' and is_correct;
    when 'visual-genius' then select count(*) >= 10 into eligible from public.question_attempts where user_id = auth.uid() and category = 'Visual' and is_correct;
    when 'consistent-learner' then select count(distinct created_at::date) >= 5 into eligible from public.question_attempts where user_id = auth.uid();
    when 'never-give-up' then
      with ordered_attempts as (
        select is_correct,
          lag(is_correct,1) over (order by created_at) as prior_1,
          lag(is_correct,2) over (order by created_at) as prior_2,
          lag(is_correct,3) over (order by created_at,id) as prior_3
        from public.question_attempts where user_id = auth.uid()
      )
      select exists(select 1 from ordered_attempts where is_correct and prior_1 = false and prior_2 = false and prior_3 = false) into eligible;
    else eligible := false;
  end case;
  if not eligible then raise exception 'Achievement conditions are not met'; end if;
  insert into public.player_achievements(user_id,achievement_id) values(auth.uid(),p_achievement_id);
  return true;
end;
$$;

alter table public.profiles enable row level security;
alter table public.question_banks enable row level security;
alter table public.questions enable row level security;
alter table public.quest_sessions enable row level security;
alter table public.question_attempts enable row level security;
alter table public.player_progress enable row level security;
alter table public.achievements enable row level security;
alter table public.player_achievements enable row level security;
alter table public.quest_worlds enable row level security;
alter table public.quest_nodes enable row level security;
alter table public.player_quest_progress enable row level security;
alter table public.reward_events enable row level security;

create policy "profile owner read" on public.profiles for select using (id = auth.uid());
create policy "bank owner access" on public.question_banks for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "question bank owner access" on public.questions for all using (
  exists (select 1 from public.question_banks b where b.id = public.questions.bank_id and b.owner_id = auth.uid())
) with check (
  exists (select 1 from public.question_banks b where b.id = public.questions.bank_id and b.owner_id = auth.uid())
);
create policy "session owner read" on public.quest_sessions for select using (user_id = auth.uid());
create policy "attempt owner read" on public.question_attempts for select using (user_id = auth.uid());
create policy "progress owner read" on public.player_progress for select using (user_id = auth.uid());
create policy "achievement definitions readable" on public.achievements for select using (true);
create policy "player achievement owner read" on public.player_achievements for select using (user_id = auth.uid());
create policy "world definitions readable" on public.quest_worlds for select using (true);
create policy "node definitions readable" on public.quest_nodes for select using (true);
create policy "quest progress owner read" on public.player_quest_progress for select using (user_id = auth.uid());
create policy "reward owner read" on public.reward_events for select using (user_id = auth.uid());

revoke all on function public.award_xp(uuid, text, integer) from public;
grant execute on function public.award_xp(uuid, text, integer) to authenticated;
revoke all on function public.record_question_attempt(uuid, uuid, text, text, jsonb, text, text, text, boolean, integer, timestamptz) from public;
grant execute on function public.record_question_attempt(uuid, uuid, text, text, jsonb, text, text, text, boolean, integer, timestamptz) to authenticated;
revoke all on function public.complete_quest_session(uuid, text, text, timestamptz) from public;
grant execute on function public.complete_quest_session(uuid, text, text, timestamptz) to authenticated;
revoke all on function public.save_player_quest_progress(text, text) from public;
grant execute on function public.save_player_quest_progress(text, text) to authenticated;
revoke all on function public.unlock_player_achievement(text) from public;
grant execute on function public.unlock_player_achievement(text) to authenticated;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('question-banks', 'question-banks', false, 10485760, array['application/json'])
on conflict (id) do nothing;

create policy "private bank objects owner access" on storage.objects for all
using (bucket_id = 'question-banks' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'question-banks' and (storage.foldername(name))[1] = auth.uid()::text);

insert into public.achievements(id,title,description,icon,xp_bonus,unlock_condition) values
('first-star','First Star','Answer your first question correctly.','star',0,'{"correctAnswers":1}'),
('brain-power','Brain Power','Answer 25 questions correctly.','brain',25,'{"correctAnswers":25}'),
('speed-thinker','Speed Thinker','Solve 10 questions accurately. Careful thinking comes first.','sparkles',20,'{"correctAnswers":10}'),
('puzzle-master','Puzzle Master','Complete 10 puzzle challenges.','puzzle',30,'{"category":"Puzzle","completed":10}'),
('never-give-up','Never Give Up','Keep trying after three incorrect answers.','heart',20,'{"persistence":true}'),
('quest-champion','Quest Champion','Complete 10 quests.','trophy',50,'{"questsCompleted":10}'),
('math-explorer','Math Explorer','Answer 10 math questions correctly.','calculator',25,'{"category":"Math","correctAnswers":10}'),
('logic-legend','Logic Legend','Answer 10 logic questions correctly.','lightbulb',25,'{"category":"Logic","correctAnswers":10}'),
('visual-genius','Visual Genius','Answer 10 visual questions correctly.','eye',25,'{"category":"Visual","correctAnswers":10}'),
('consistent-learner','Consistent Learner','Learn on five different days.','calendar',30,'{"activeDays":5}')
on conflict(id) do nothing;

insert into public.quest_worlds(id,title,category,description,sort_order) values
('forest-of-numbers','Forest of Numbers','Math','Follow number trails and discover clever patterns.',1),
('castle-of-logic','Castle of Logic','Logic','Unlock gates with careful reasoning.',2),
('islands-of-imagination','Islands of Imagination','Visual','Explore shapes, space, and visual ideas.',3),
('mystery-mountain','Mystery Mountain','Puzzle','Climb through riddles and curious mysteries.',4),
('memory-galaxy','Memory Galaxy','Memory','Navigate constellations of sequences and details.',5)
on conflict(id) do nothing;

insert into public.quest_nodes(id,world_id,title,description,difficulty,xp_reward,node_order,is_boss,unlock_requirements,achievement_id)
select
  w.id || '-' || lpad(n::text,2,'0'),
  w.id,
  case w.id
    when 'forest-of-numbers' then (array['Number Nook','Pattern Path','Multiply Meadow','Fraction Falls','Logic Grove','Forest Guardian'])[n]
    when 'castle-of-logic' then (array['Riddle Bridge','Clue Courtyard','Deduction Hall','Secret Passage','Royal Riddle','Logic Guardian'])[n]
    when 'islands-of-imagination' then (array['Shape Shore','Mirror Bay','Pattern Palm','Rotation Reef','Hidden Harbor','Island Guardian'])[n]
    when 'mystery-mountain' then (array['Riddle Ridge','Cipher Cave','Lateral Lookout','Maze Pass','Puzzle Peak','Mountain Guardian'])[n]
    else (array['Comet Sequence','Moonlight Match','Star Recall','Orbit Order','Nebula Notice','Galaxy Guardian'])[n]
  end,
  case w.id
    when 'forest-of-numbers' then (array['Find friendly number patterns.','Spot the rule hiding in sequences.','Use multiplication in a new way.','Reason about parts and wholes.','Combine steps to solve a puzzle.','A final challenge through the forest.'])[n]
    when 'castle-of-logic' then (array['Start with a simple clue.','Sort clues to find the answer.','Follow a chain of reasoning.','Eliminate possibilities.','Solve a multi-clue mystery.','The castle guardian has one last puzzle.'])[n]
    when 'islands-of-imagination' then (array['Notice shapes and their features.','Think about reflections.','Complete a visual pattern.','Imagine a shape turning.','Look closely for what is hidden.','Connect visual clues across the islands.'])[n]
    when 'mystery-mountain' then (array['Warm up with a brain teaser.','Decode a secret message.','Try a surprising point of view.','Choose a path through a maze.','Bring several clues together.','Solve the mountain’s final mystery.'])[n]
    else (array['Remember a short sequence.','Match details that belong together.','Recall what you observed.','Put events in the right order.','Notice small changes.','Use your memory skills in a final quest.'])[n]
  end,
  case when n < 3 then 'Explorer' when n < 5 then 'Challenger' else 'Master' end,
  case when n = 6 then 75 else 20 end,
  n,
  n = 6,
  jsonb_build_object('previousNode', case when n = 1 then null else w.id || '-' || lpad((n-1)::text,2,'0') end),
  case when n = 6 and w.category = 'Puzzle' then 'puzzle-master' else null end
from public.quest_worlds w cross join generate_series(1,6) n
on conflict(id) do nothing;
