create table if not exists public.parent_learning_settings (
  parent_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.parent_learning_settings enable row level security;

grant execute on function public.is_account_active(uuid) to authenticated;

drop policy if exists "family learning settings read" on public.parent_learning_settings;
create policy "family learning settings read" on public.parent_learning_settings
for select to authenticated
using (
  public.is_account_active(auth.uid())
  and (
    parent_id = auth.uid()
    or exists (
      select 1
      from public.child_accounts c
      join public.player_profiles p on p.id = c.player_profile_id
      where c.auth_user_id = auth.uid()
        and c.is_active
        and p.parent_id = parent_learning_settings.parent_id
        and public.is_account_active(p.parent_id)
    )
  )
);

drop policy if exists "parent manages own learning settings" on public.parent_learning_settings;
create policy "parent manages own learning settings" on public.parent_learning_settings
for all to authenticated
using (parent_id = auth.uid() and public.is_account_active(auth.uid()))
with check (parent_id = auth.uid() and public.is_account_active(auth.uid()));

grant select, insert, update on public.parent_learning_settings to authenticated;
