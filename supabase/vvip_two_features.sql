-- CarrClerek: two VVIP features with per-user access control
-- Run once in Supabase SQL Editor. Keep existing profiles/auth/device tables.

begin;

create table if not exists public.vvip_feature_settings (
  feature_key text primary key check (feature_key in ('vvip1','vvip2')),
  title text not null default 'VVIP',
  url text,
  is_enabled boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint vvip_feature_url_https check (url is null or url ~* '^https://[^[:space:]]+$')
);

create table if not exists public.vvip_user_access (
  user_id uuid not null references auth.users(id) on delete cascade,
  feature_key text not null references public.vvip_feature_settings(feature_key) on delete cascade,
  is_enabled boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (user_id, feature_key)
);

insert into public.vvip_feature_settings(feature_key,title,url,is_enabled)
values ('vvip1','VVIP 1',null,false),('vvip2','VVIP 2',null,false)
on conflict (feature_key) do nothing;

alter table public.vvip_feature_settings enable row level security;
alter table public.vvip_user_access enable row level security;

grant select on public.vvip_feature_settings to authenticated;
grant insert, update on public.vvip_feature_settings to authenticated;
grant select on public.vvip_user_access to authenticated;
grant insert, update on public.vvip_user_access to authenticated;

drop policy if exists "Authenticated users can read VVIP settings" on public.vvip_feature_settings;
drop policy if exists "Users read VVIP settings when assigned" on public.vvip_feature_settings;
create policy "Users read VVIP settings when assigned"
on public.vvip_feature_settings for select to authenticated
using (
  exists (select 1 from public.profiles p
          where p.id = auth.uid()
            and lower(coalesce(p.role,'')) = 'admin'
            and coalesce(p.is_active,true) = true)
  or exists (select 1 from public.vvip_user_access a
             where a.user_id = auth.uid()
               and a.feature_key = vvip_feature_settings.feature_key
               and a.is_enabled = true)
);

drop policy if exists "Admins manage VVIP settings" on public.vvip_feature_settings;
create policy "Admins manage VVIP settings"
on public.vvip_feature_settings for all to authenticated
using (
  exists (select 1 from public.profiles p
          where p.id = auth.uid()
            and lower(coalesce(p.role,'')) = 'admin'
            and coalesce(p.is_active,true) = true)
)
with check (
  exists (select 1 from public.profiles p
          where p.id = auth.uid()
            and lower(coalesce(p.role,'')) = 'admin'
            and coalesce(p.is_active,true) = true)
);

drop policy if exists "Users read own VVIP access or admin reads all" on public.vvip_user_access;
create policy "Users read own VVIP access or admin reads all"
on public.vvip_user_access for select to authenticated
using (
  user_id = auth.uid()
  or exists (select 1 from public.profiles p
             where p.id = auth.uid()
               and lower(coalesce(p.role,'')) = 'admin'
               and coalesce(p.is_active,true) = true)
);

drop policy if exists "Admins manage VVIP user access" on public.vvip_user_access;
create policy "Admins manage VVIP user access"
on public.vvip_user_access for all to authenticated
using (
  exists (select 1 from public.profiles p
          where p.id = auth.uid()
            and lower(coalesce(p.role,'')) = 'admin'
            and coalesce(p.is_active,true) = true)
)
with check (
  exists (select 1 from public.profiles p
          where p.id = auth.uid()
            and lower(coalesce(p.role,'')) = 'admin'
            and coalesce(p.is_active,true) = true)
);

create or replace function public.set_vvip_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_vvip_feature_settings_updated_at on public.vvip_feature_settings;
create trigger trg_vvip_feature_settings_updated_at
before update on public.vvip_feature_settings
for each row execute function public.set_vvip_updated_at();

drop trigger if exists trg_vvip_user_access_updated_at on public.vvip_user_access;
create trigger trg_vvip_user_access_updated_at
before update on public.vvip_user_access
for each row execute function public.set_vvip_updated_at();

commit;
