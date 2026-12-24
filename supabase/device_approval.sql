-- CarrClerek Multi-Device Admin Approval
-- Jalankan satu kali di Supabase SQL Editor.
-- Semua akses tabel dilakukan melalui Edge Function device-approval.

begin;

create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null,
  device_name text not null default 'Android',
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','blocked')),
  registered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  unique (user_id, device_id)
);

create index if not exists user_devices_user_status_idx
  on public.user_devices(user_id, status);
create index if not exists user_devices_status_registered_idx
  on public.user_devices(status, registered_at desc);

alter table public.user_devices enable row level security;
revoke all on public.user_devices from anon, authenticated;
grant all on public.user_devices to service_role;

commit;
