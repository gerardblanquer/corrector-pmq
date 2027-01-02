-- Per-account 30-sheet trial; only service-role requests may reserve a batch.
-- This is an application quota, not DRM for the publicly distributed OMR engine.
create table public.pg_trial_usage (
  user_id uuid primary key references auth.users(id) on delete cascade,
  used integer not null default 0 check(used between 0 and 30),
  updated_at timestamptz not null default now()
);
create table public.pg_trial_batches (
  user_id uuid not null references auth.users(id) on delete cascade,
  batch_id uuid not null,
  pages integer not null check(pages between 1 and 30),
  created_at timestamptz not null default now(),
  primary key(user_id,batch_id)
);
alter table public.pg_trial_usage enable row level security;
alter table public.pg_trial_batches enable row level security;
revoke all on public.pg_trial_usage,public.pg_trial_batches from public,anon,authenticated;
grant select on public.pg_trial_usage to service_role;
create function public.pg_trial_reserve(actor uuid,batch uuid,sheets integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare consumed integer; previous integer;
begin
  if actor is null or batch is null or sheets is null or sheets<1 or sheets>10000 then raise exception 'Invalid batch'; end if;
  if not exists(select 1 from auth.users where id=actor and email_confirmed_at is not null) then raise exception 'Verified account required'; end if;
  if exists(select 1 from public.pmq_admins where user_id=actor)
    or exists(select 1 from public.pg_seats s join public.pg_licenses l on l.id=s.license_id where s.user_id=actor and s.revoked_at is null and l.revoked_at is null and l.valid_until>now()) then
    return jsonb_build_object('allowed',true,'pro',true,'remaining',null);
  end if;
  insert into public.pg_trial_usage(user_id) values(actor) on conflict do nothing;
  select used into consumed from public.pg_trial_usage where user_id=actor for update;
  select pages into previous from public.pg_trial_batches where user_id=actor and batch_id=batch;
  if previous is not null then
    if previous<>sheets then raise exception 'Batch size mismatch'; end if;
    return jsonb_build_object('allowed',true,'pro',false,'remaining',30-consumed,'reused',true);
  end if;
  if sheets>30-consumed then return jsonb_build_object('allowed',false,'pro',false,'remaining',30-consumed); end if;
  insert into public.pg_trial_batches(user_id,batch_id,pages) values(actor,batch,sheets);
  update public.pg_trial_usage set used=used+sheets,updated_at=now() where user_id=actor returning used into consumed;
  return jsonb_build_object('allowed',true,'pro',false,'remaining',30-consumed);
end;
$$;
revoke all on function public.pg_trial_reserve(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.pg_trial_reserve(uuid,uuid,integer) to service_role;
