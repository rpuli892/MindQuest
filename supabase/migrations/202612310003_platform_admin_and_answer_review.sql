create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
create policy "platform admins can read their own role" on public.platform_admins
  for select to authenticated using (user_id = auth.uid());
revoke all on table public.platform_admins from public, anon, authenticated;
grant select on table public.platform_admins to authenticated;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.platform_admins where user_id = auth.uid()
  );
$$;

revoke all on function public.is_platform_admin() from public;
grant execute on function public.is_platform_admin() to authenticated;

create or replace function public.reset_player_progress(p_player_id uuid, p_confirmation text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null or p_confirmation <> 'RESET PLAYER PROGRESS' then
    raise exception 'Progress reset confirmation is invalid';
  end if;
  if not exists (select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid()) then
    raise exception 'Player profile is not owned by this account';
  end if;
  if public.is_platform_admin() and not exists (
    select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid() and kind = 'test'
  ) then
    raise exception 'Platform admins can reset only their own test profiles';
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

revoke all on function public.reset_player_progress(uuid, text) from public;
grant execute on function public.reset_player_progress(uuid, text) to authenticated;

alter table public.question_banks
  add column if not exists is_shared boolean not null default false;
create unique index question_banks_one_active_shared_bank_idx
  on public.question_banks(bank_id) where is_shared and is_active;

drop policy if exists "bank owner access" on public.question_banks;
create policy "parent question bank access" on public.question_banks
  for select to authenticated using (owner_id = auth.uid() or is_shared);
create policy "parent question bank insert" on public.question_banks
  for insert to authenticated with check (owner_id = auth.uid() and not is_shared);
create policy "parent question bank update" on public.question_banks
  for update to authenticated using (owner_id = auth.uid() and not is_shared)
  with check (owner_id = auth.uid() and not is_shared);
create policy "parent question bank delete" on public.question_banks
  for delete to authenticated using (owner_id = auth.uid() and not is_shared);
create policy "platform admin question bank access" on public.question_banks
  for all to authenticated using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists "question bank owner access" on public.questions;
create policy "parent question read" on public.questions
  for select to authenticated using (exists (
    select 1 from public.question_banks b
    where b.id = public.questions.bank_id and (b.owner_id = auth.uid() or b.is_shared)
  ));
create policy "parent question insert" on public.questions
  for insert to authenticated with check (exists (
    select 1 from public.question_banks b
    where b.id = public.questions.bank_id and b.owner_id = auth.uid() and not b.is_shared
  ));
create policy "parent question update" on public.questions
  for update to authenticated using (exists (
    select 1 from public.question_banks b
    where b.id = public.questions.bank_id and b.owner_id = auth.uid() and not b.is_shared
  )) with check (exists (
    select 1 from public.question_banks b
    where b.id = public.questions.bank_id and b.owner_id = auth.uid() and not b.is_shared
  ));
create policy "parent question delete" on public.questions
  for delete to authenticated using (exists (
    select 1 from public.question_banks b
    where b.id = public.questions.bank_id and b.owner_id = auth.uid() and not b.is_shared
  ));
create policy "platform admin question access" on public.questions
  for all to authenticated using (public.is_platform_admin())
  with check (public.is_platform_admin());

create policy "shared question bank object read" on storage.objects
  for select to authenticated using (bucket_id = 'question-banks' and exists (
    select 1 from public.question_banks b
    where b.storage_path = storage.objects.name and b.is_shared and b.is_active
  ));
create policy "platform admin bank object access" on storage.objects
  for all to authenticated using (bucket_id = 'question-banks' and public.is_platform_admin())
  with check (bucket_id = 'question-banks' and public.is_platform_admin());

alter table public.question_attempts
  add column if not exists submitted_answer jsonb;
alter table public.question_attempts
  add column if not exists question_text text,
  add column if not exists question_explanation text;

create or replace function public.record_question_attempt(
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
  question_prompt text;
  question_explanation text;
  answer_is_correct boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.player_profiles where id = p_player_id and parent_id = auth.uid()
  ) then raise exception 'Unauthorized attempt'; end if;
  select q.id, coalesce(q.question_data->'correctAnswer', q.question_data->'answer'), q.difficulty,
    coalesce(q.question_data->>'question', q.question_data->>'text'), q.question_data->>'explanation'
  into found_question, expected_answer, expected_difficulty, question_prompt, question_explanation
  from public.question_banks b
  join public.questions q on q.bank_id = b.id
  where (b.owner_id = auth.uid() or b.is_shared)
    and b.bank_id = p_bank_id and q.question_id = p_question_id
    and (b.is_active or p_attempted_at <= b.deactivated_at)
  order by (b.owner_id = auth.uid()) desc, b.version desc
  limit 1;
  if found_question is null then raise exception 'Question is not in an active question bank'; end if;
  if expected_answer is null or p_answer is null then raise exception 'Question answer is missing'; end if;
  if jsonb_typeof(expected_answer) = 'array' then
    answer_is_correct := p_answer = expected_answer;
  else
    answer_is_correct := lower(trim(p_answer #>> '{}')) = lower(trim(expected_answer #>> '{}'));
  end if;
  if p_is_correct <> answer_is_correct
     or p_category not in ('Math','Logic','Visual','Puzzle','Memory')
     or p_difficulty <> expected_difficulty then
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
  insert into public.question_attempts(
    id,user_id,session_id,question_uuid,question_bank_id,question_id,category,subcategory,
    difficulty,submitted_answer,question_text,question_explanation,is_correct,elapsed_seconds,created_at
  )
  values (
    p_id,p_player_id,p_session_id,found_question,p_bank_id,p_question_id,p_category,p_subcategory,
    p_difficulty,p_answer,question_prompt,question_explanation,p_is_correct,greatest(0,p_elapsed_seconds),coalesce(p_attempted_at,now())
  )
  on conflict (session_id, question_uuid) do nothing;
  return found;
end;
$$;

revoke all on function public.record_question_attempt(uuid, uuid, uuid, text, text, jsonb, text, text, text, boolean, integer, timestamptz) from public;
grant execute on function public.record_question_attempt(uuid, uuid, uuid, text, text, jsonb, text, text, text, boolean, integer, timestamptz) to authenticated;
