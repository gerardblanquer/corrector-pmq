create table if not exists public.pmq_admins (user_id uuid primary key references auth.users(id) on delete cascade);
create table if not exists public.pmq_grants (email text primary key check(email=lower(trim(email))), expires_at timestamptz, created_at timestamptz not null default now());
create table if not exists public.pmq_subscriptions (provider text not null check(provider in ('stripe','paypal')), external_id text not null, user_id uuid not null references auth.users(id) on delete cascade, valid_until timestamptz not null, active boolean not null default false, primary key(provider,external_id));
alter table public.pmq_admins enable row level security;
alter table public.pmq_grants enable row level security;
alter table public.pmq_subscriptions enable row level security;
revoke all on public.pmq_admins,public.pmq_grants,public.pmq_subscriptions from anon,authenticated;
grant all on public.pmq_admins,public.pmq_grants,public.pmq_subscriptions to service_role;
