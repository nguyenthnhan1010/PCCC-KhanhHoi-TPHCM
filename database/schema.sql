-- Supabase SQL Editor: run this once before using the application.
-- Public signup creates a pending profile; an administrator must activate it.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  role text not null default 'member' check (role in ('admin', 'dispatcher', 'member')),
  is_active boolean not null default false,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists must_change_password boolean not null default false;

create table if not exists public.facilities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  facility_type text not null,
  address text not null,
  phone text,
  risk_level text not null default 'medium' check (risk_level in ('low', 'medium', 'high')),
  status text not null default 'needs_inspection' check (status in ('compliant', 'needs_inspection', 'non_compliant')),
  last_inspected_at date,
  latitude double precision,
  longitude double precision,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((latitude is null) = (longitude is null)),
  check (latitude is null or latitude between -90 and 90),
  check (longitude is null or longitude between -180 and 180)
);

create table if not exists public.infrastructure (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'hydrant' check (kind in ('hydrant', 'water_source', 'equipment', 'other')),
  address text not null,
  description text,
  status text not null default 'operational' check (status in ('operational', 'maintenance', 'unavailable')),
  last_inspected_at date,
  latitude double precision,
  longitude double precision,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((latitude is null) = (longitude is null)),
  check (latitude is null or latitude between -90 and 90),
  check (longitude is null or longitude between -180 and 180)
);

create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  incident_code text not null unique default (
    'KH-' || to_char(now() at time zone 'Asia/Ho_Chi_Minh', 'YYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))
  ),
  kind text not null default 'fire' check (kind in ('fire', 'smoke', 'rescue', 'other')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  status text not null default 'received' check (status in ('received', 'dispatching', 'resolved', 'false_alarm')),
  location text not null,
  description text,
  reporter_id uuid not null references public.profiles (id),
  reporter_name text not null default '',
  contact_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.set_incident_reporter_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select full_name into new.reporter_name
  from public.profiles
  where id = new.reporter_id;
  return new;
end;
$$;

drop trigger if exists incidents_set_reporter_name on public.incidents;
create trigger incidents_set_reporter_name
before insert on public.incidents
for each row execute function public.set_incident_reporter_name();

create index if not exists facilities_updated_at_idx on public.facilities (updated_at desc);
create index if not exists infrastructure_updated_at_idx on public.infrastructure (updated_at desc);
create index if not exists incidents_created_at_idx on public.incidents (created_at desc);
create index if not exists incidents_status_idx on public.incidents (status);

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists facilities_touch_updated_at on public.facilities;
create trigger facilities_touch_updated_at
before update on public.facilities
for each row execute function public.touch_updated_at();

drop trigger if exists infrastructure_touch_updated_at on public.infrastructure;
create trigger infrastructure_touch_updated_at
before update on public.infrastructure
for each row execute function public.touch_updated_at();

drop trigger if exists incidents_touch_updated_at on public.incidents;
create trigger incidents_touch_updated_at
before update on public.incidents
for each row execute function public.touch_updated_at();

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.create_profile_for_new_user();

create or replace function public.current_user_is_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and is_active and not must_change_password
  );
$$;

create or replace function public.current_user_can_manage()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and is_active and not must_change_password and role in ('admin', 'dispatcher')
  );
$$;

create or replace function public.current_user_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and is_active and not must_change_password and role = 'admin'
  );
$$;

alter table public.profiles enable row level security;
alter table public.facilities enable row level security;
alter table public.infrastructure enable row level security;
alter table public.incidents enable row level security;

drop policy if exists "profiles_read_self_or_manager" on public.profiles;
drop policy if exists "profiles_read_self_or_admin" on public.profiles;
create policy "profiles_read_self_or_admin"
on public.profiles for select to authenticated
using (id = (select auth.uid()) or (select public.current_user_is_admin()));

drop policy if exists "managers_update_profiles" on public.profiles;
create policy "managers_update_profiles"
on public.profiles for update to authenticated
using ((select public.current_user_is_admin()))
with check ((select public.current_user_is_admin()));

drop policy if exists "active_users_read_facilities" on public.facilities;
create policy "active_users_read_facilities"
on public.facilities for select to authenticated
using ((select public.current_user_is_active()));

drop policy if exists "managers_insert_facilities" on public.facilities;
create policy "managers_insert_facilities"
on public.facilities for insert to authenticated
with check ((select public.current_user_can_manage()));

drop policy if exists "managers_update_facilities" on public.facilities;
create policy "managers_update_facilities"
on public.facilities for update to authenticated
using ((select public.current_user_can_manage()))
with check ((select public.current_user_can_manage()));

drop policy if exists "managers_delete_facilities" on public.facilities;
create policy "managers_delete_facilities"
on public.facilities for delete to authenticated
using ((select public.current_user_can_manage()));

drop policy if exists "active_users_read_infrastructure" on public.infrastructure;
create policy "active_users_read_infrastructure"
on public.infrastructure for select to authenticated
using ((select public.current_user_is_active()));

drop policy if exists "managers_insert_infrastructure" on public.infrastructure;
create policy "managers_insert_infrastructure"
on public.infrastructure for insert to authenticated
with check ((select public.current_user_can_manage()));

drop policy if exists "managers_update_infrastructure" on public.infrastructure;
create policy "managers_update_infrastructure"
on public.infrastructure for update to authenticated
using ((select public.current_user_can_manage()))
with check ((select public.current_user_can_manage()));

drop policy if exists "managers_delete_infrastructure" on public.infrastructure;
create policy "managers_delete_infrastructure"
on public.infrastructure for delete to authenticated
using ((select public.current_user_can_manage()));

drop policy if exists "active_users_read_incidents" on public.incidents;
create policy "active_users_read_incidents"
on public.incidents for select to authenticated
using ((select public.current_user_is_active()));

drop policy if exists "active_users_report_incidents" on public.incidents;
create policy "active_users_report_incidents"
on public.incidents for insert to authenticated
with check (
  (select public.current_user_is_active())
  and reporter_id = (select auth.uid())
);

drop policy if exists "managers_update_incidents" on public.incidents;
create policy "managers_update_incidents"
on public.incidents for update to authenticated
using ((select public.current_user_can_manage()))
with check ((select public.current_user_can_manage()));

-- Only expose the listed tables to logged-in clients.
grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.facilities to authenticated;
grant select, insert, update, delete on public.infrastructure to authenticated;
grant select, insert, update on public.incidents to authenticated;
revoke all on function public.current_user_is_active() from public, anon;
revoke all on function public.current_user_can_manage() from public, anon;
revoke all on function public.current_user_is_admin() from public, anon;
grant execute on function public.current_user_is_active() to authenticated;
grant execute on function public.current_user_can_manage() to authenticated;
grant execute on function public.current_user_is_admin() to authenticated;
