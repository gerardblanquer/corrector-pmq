-- Private license and payment registry. Apply after 001_access.sql.
-- Commercial switches are OFF by default; approval is an explicit operator task.
create table public.pg_plans (
  code text primary key check(code in ('individual','group','entity')),
  seats integer not null check(seats between 1 and 100),
  price_cents integer not null check(price_cents > 0),
  months integer check(months between 1 and 120),
  approved boolean not null default false
);
insert into public.pg_plans(code,seats,price_cents,months) values
 ('individual',1,19600,12),('group',6,60000,null),('entity',100,300000,null);
create table public.pg_commercial (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  country text check(country in ('ES','SG')),
  terms_version text,
  check(not enabled or (country is not null and terms_version is not null and length(trim(terms_version))>0))
);
insert into public.pg_commercial(singleton) values(true);
create table public.pg_licenses (
  id uuid primary key default gen_random_uuid(),
  plan text not null references public.pg_plans(code),
  owner_id uuid references auth.users(id) on delete set null,
  capacity integer not null check(capacity between 1 and 100),
  valid_until timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  source text not null check(source in ('admin','payment'))
);
create table public.pg_seats (
  license_id uuid not null references public.pg_licenses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key(license_id,user_id)
);
create index pg_seats_by_user on public.pg_seats(user_id);
create table public.pg_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  plan text not null references public.pg_plans(code),
  method text not null check(method in ('bank','paypal')),
  amount_cents integer not null check(amount_cents>0),
  currency text not null default 'EUR' check(currency='EUR'),
  capacity integer not null check(capacity between 1 and 100),
  months integer not null check(months between 1 and 120),
  terms_version text not null,
  state text not null default 'pending' check(state in ('pending','confirmed','rejected')),
  external_reference text,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  license_id uuid unique references public.pg_licenses(id),
  unique(method,external_reference)
);
create unique index pg_one_pending on public.pg_payments(user_id,plan,method) where state='pending';
create table public.pg_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid references auth.users(id) on delete set null,
  action text not null,
  target uuid not null,
  context jsonb not null default '{}'::jsonb
);
alter table public.pg_plans enable row level security;
alter table public.pg_commercial enable row level security;
alter table public.pg_licenses enable row level security;
alter table public.pg_seats enable row level security;
alter table public.pg_payments enable row level security;
alter table public.pg_audit enable row level security;
revoke all on public.pg_plans,public.pg_commercial,public.pg_licenses,public.pg_seats,public.pg_payments,public.pg_audit from public,anon,authenticated;
grant select on public.pg_plans,public.pg_commercial,public.pg_licenses,public.pg_seats,public.pg_payments,public.pg_audit to service_role;
-- All writes via the RPC. Check the actor AGAIN here; lock the license to serialize concurrent seat assignments.
create function public.pg_act(actor uuid, operation text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.pg_plans%rowtype;
  l public.pg_licenses%rowtype;
  pay public.pg_payments%rowtype;
  commercial public.pg_commercial%rowtype;
  target uuid; lid uuid; ref text; until_date timestamptz; is_admin boolean;
begin
  if actor is null or not exists(select 1 from auth.users where id=actor and email_confirmed_at is not null) then raise exception 'Verified account required'; end if;
  select exists(select 1 from public.pmq_admins where user_id=actor) into is_admin;
  if operation='request_payment' then
    select * into commercial from public.pg_commercial where singleton;
    select * into p from public.pg_plans where code=args->>'plan';
    if not coalesce(commercial.enabled,false) or not coalesce(p.approved,false) or p.months is null then raise exception 'Payments disabled'; end if;
    if args->>'terms_version' is distinct from commercial.terms_version then raise exception 'Unaccepted terms'; end if;
    insert into public.pg_payments(user_id,plan,method,amount_cents,capacity,months,terms_version)
      values(actor,p.code,args->>'method',p.price_cents,p.seats,p.months,commercial.terms_version) returning id into target;
    insert into public.pg_audit(actor,action,target) values(actor,operation,target);
    return jsonb_build_object('id',target);
  end if;
  if not is_admin then raise exception 'Forbidden'; end if;
  if operation='create_license' then
    target:=(args->>'user_id')::uuid; until_date:=(args->>'valid_until')::timestamptz;
    select * into p from public.pg_plans where code=args->>'plan';
    if p.code is null or until_date is null or until_date<=now() or until_date>now()+interval '10 years' then raise exception 'Invalid license'; end if;
    if not exists(select 1 from auth.users where id=target and email_confirmed_at is not null) then raise exception 'Verified account required'; end if;
    insert into public.pg_licenses(plan,owner_id,capacity,valid_until,source) values(p.code,target,p.seats,until_date,'admin') returning id into lid;
    insert into public.pg_seats(license_id,user_id) values(lid,target);
  elsif operation in ('assign_seat','revoke_seat','revoke_license') then
    lid:=(args->>'license_id')::uuid;
    select * into l from public.pg_licenses where id=lid for update;
    if l.id is null then raise exception 'Unknown license'; end if;
    if operation='revoke_license' then
      update public.pg_licenses set revoked_at=now() where id=lid and revoked_at is null;
    else
      target:=(args->>'user_id')::uuid;
      if target is null then raise exception 'Account required'; end if;
      if operation='assign_seat' then
        if l.revoked_at is not null or l.valid_until<=now() then raise exception 'Inactive license'; end if;
        if not exists(select 1 from auth.users where id=target and email_confirmed_at is not null) then raise exception 'Verified account required'; end if;
        if not exists(select 1 from public.pg_seats where license_id=lid and user_id=target and revoked_at is null) and
           (select count(*) from public.pg_seats where license_id=lid and revoked_at is null)>=l.capacity then raise exception 'Seat limit reached'; end if;
        insert into public.pg_seats(license_id,user_id) values(lid,target)
          on conflict(license_id,user_id) do update set revoked_at=null,assigned_at=now();
      else
        update public.pg_seats set revoked_at=now() where license_id=lid and user_id=target and revoked_at is null;
      end if;
    end if;
  elsif operation in ('confirm_payment','reject_payment') then
    target:=(args->>'payment_id')::uuid;
    select * into pay from public.pg_payments where id=target for update;
    if pay.id is null or pay.state<>'pending' then raise exception 'Payment not pending'; end if;
    if operation='reject_payment' then
      update public.pg_payments set state='rejected',reviewed_by=actor where id=target;
    else
      select * into commercial from public.pg_commercial where singleton;
      if not coalesce(commercial.enabled,false) then raise exception 'Payments disabled'; end if;
      ref:=upper(trim(args->>'reference'));
      if args->>'verified' is distinct from 'true' or ref is null or length(ref)<4 or length(ref)>160
          or (args->>'amount_cents')::integer is distinct from pay.amount_cents or args->>'currency' is distinct from pay.currency
          or pay.user_id is null or not exists(select 1 from auth.users where id=pay.user_id and email_confirmed_at is not null) then raise exception 'Verify received funds, currency, reference and account'; end if;
      insert into public.pg_licenses(plan,owner_id,capacity,valid_until,source)
        values(pay.plan,pay.user_id,pay.capacity,now()+make_interval(months=>pay.months),'payment') returning id into lid;
      insert into public.pg_seats(license_id,user_id) values(lid,pay.user_id);
      update public.pg_payments set state='confirmed',external_reference=ref,confirmed_at=now(),reviewed_by=actor,license_id=lid where id=target;
    end if;
  else raise exception 'Unknown operation'; end if;
  insert into public.pg_audit(actor,action,target,context) values(actor,operation,coalesce(lid,target),jsonb_strip_nulls(jsonb_build_object('user_id',args->>'user_id','payment_id',args->>'payment_id')));
  return jsonb_build_object('id',coalesce(lid,target));
end;
$$;
revoke all on function public.pg_act(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.pg_act(uuid,text,jsonb) to service_role;
