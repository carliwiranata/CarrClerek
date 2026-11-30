-- CarrClerek VVIP link configuration
-- Run this script once in Supabase SQL Editor.

create table if not exists public.app_feature_links (
  feature_key text primary key,
  url text not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint app_feature_links_feature_key_check check (feature_key ~ '^[a-z0-9_-]{1,40}$'),
  constraint app_feature_links_https_check check (url ~* '^https://[^[:space:]]+$')
);

alter table public.app_feature_links enable row level security;

grant select on public.app_feature_links to authenticated;
grant insert, update on public.app_feature_links to authenticated;

drop policy if exists "Authenticated users can read feature links" on public.app_feature_links;
create policy "Authenticated users can read feature links"
on public.app_feature_links
for select
to authenticated
using (true);

drop policy if exists "Admins can insert feature links" on public.app_feature_links;
create policy "Admins can insert feature links"
on public.app_feature_links
for insert
to authenticated
with check (
  updated_by = auth.uid()
  and exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and lower(coalesce(p.role, '')) = 'admin'
      and coalesce(p.is_active, true) = true
  )
);

drop policy if exists "Admins can update feature links" on public.app_feature_links;
create policy "Admins can update feature links"
on public.app_feature_links
for update
to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and lower(coalesce(p.role, '')) = 'admin'
      and coalesce(p.is_active, true) = true
  )
)
with check (
  updated_by = auth.uid()
  and exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and lower(coalesce(p.role, '')) = 'admin'
      and coalesce(p.is_active, true) = true
  )
);

create or replace function public.set_app_feature_links_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_app_feature_links_updated_at on public.app_feature_links;
create trigger trg_app_feature_links_updated_at
before update on public.app_feature_links
for each row execute function public.set_app_feature_links_updated_at();
