-- Service-role-only per-account generation quota and one-time lifetime invitation.
create table public.pg_generation_usage(user_id uuid primary key references auth.users(id) on delete cascade,used integer not null default 0 check(used between 0 and 30));
create table public.pg_generation_batches(user_id uuid not null references auth.users(id) on delete cascade,batch_id uuid not null,pages integer not null check(pages between 1 and 30),primary key(user_id,batch_id));
create table public.pg_invite_attempts(user_id uuid not null references auth.users(id) on delete cascade,day date not null,attempts integer not null check(attempts between 1 and 5),primary key(user_id,day));
-- Redemption count survives account deletion and license revocation.
create table public.pg_invite_redemptions(user_id uuid primary key,license_id uuid not null unique references public.pg_licenses(id),redeemed_at timestamptz not null default now());
alter table public.pg_generation_usage enable row level security;
alter table public.pg_generation_batches enable row level security;
alter table public.pg_invite_attempts enable row level security;
alter table public.pg_invite_redemptions enable row level security;
revoke all on public.pg_generation_usage,public.pg_generation_batches,public.pg_invite_attempts,public.pg_invite_redemptions from public,anon,authenticated;
grant select on public.pg_generation_usage to service_role;
alter table public.pg_licenses drop constraint pg_licenses_source_check;
alter table public.pg_licenses add constraint pg_licenses_source_check check(source in ('admin','payment','invite'));
create function public.pg_generation_reserve(actor uuid,batch uuid,sheets integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare consumed integer; previous integer;
begin
 if actor is null or batch is null or sheets is null or sheets<1 or sheets>10000 then raise exception 'Invalid batch'; end if;
 if not exists(select 1 from auth.users where id=actor and email_confirmed_at is not null) then raise exception 'Verified account required'; end if;
 if exists(select 1 from public.pmq_admins where user_id=actor) or exists(select 1 from public.pg_seats s join public.pg_licenses l on l.id=s.license_id where s.user_id=actor and s.revoked_at is null and l.revoked_at is null and l.valid_until>now()) then return jsonb_build_object('allowed',true,'pro',true,'remaining',null);end if;
 insert into public.pg_generation_usage(user_id) values(actor) on conflict do nothing;
 select used into consumed from public.pg_generation_usage where user_id=actor for update;
 select pages into previous from public.pg_generation_batches where user_id=actor and batch_id=batch;
 if previous is not null then
  if previous<>sheets then raise exception 'Batch size mismatch';end if;
  return jsonb_build_object('allowed',true,'pro',false,'remaining',30-consumed,'reused',true);
 end if;
 if sheets>30-consumed then return jsonb_build_object('allowed',false,'pro',false,'remaining',30-consumed);end if;
 insert into public.pg_generation_batches values(actor,batch,sheets);
 update public.pg_generation_usage set used=used+sheets where user_id=actor returning used into consumed;
 return jsonb_build_object('allowed',true,'pro',false,'remaining',30-consumed);
end;
$$;
create function public.pg_redeem_invite(actor uuid,code_matches boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n integer; lid uuid;
begin
 if actor is null or not exists(select 1 from auth.users where id=actor and email_confirmed_at is not null) then raise exception 'Verified account required';end if;
 -- Serialize attempt + global count + entitlement creation; never store the supplied code.
 perform pg_catalog.pg_advisory_xact_lock(742919306);
 insert into public.pg_invite_attempts(user_id,day,attempts) values(actor,(now() at time zone 'UTC')::date,1)
 on conflict(user_id,day) do update set attempts=public.pg_invite_attempts.attempts+1 where public.pg_invite_attempts.attempts<5 returning attempts into n;
 if n is null or code_matches is distinct from true then return jsonb_build_object('ok',false);end if;
 if exists(select 1 from public.pg_invite_redemptions where user_id=actor) then return jsonb_build_object('ok',false);end if;
 if exists(select 1 from public.pg_seats s join public.pg_licenses l on l.id=s.license_id where s.user_id=actor and s.revoked_at is null and l.revoked_at is null and l.valid_until>now()) then return jsonb_build_object('ok',false);end if;
 if (select count(*) from public.pg_invite_redemptions)>=10 then return jsonb_build_object('ok',false);end if;
 insert into public.pg_licenses(plan,owner_id,capacity,valid_until,source) values('individual',actor,1,'infinity'::timestamptz,'invite') returning id into lid;
 insert into public.pg_seats(license_id,user_id) values(lid,actor);
 insert into public.pg_invite_redemptions(user_id,license_id) values(actor,lid);
 return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.pg_generation_reserve(uuid,uuid,integer),public.pg_redeem_invite(uuid,boolean) from public,anon,authenticated;
grant execute on function public.pg_generation_reserve(uuid,uuid,integer),public.pg_redeem_invite(uuid,boolean) to service_role;
