begin;
-- Production-only bootstrap for a NEW, separate database: apply after 001_access.sql and 002_licenses.sql INSTEAD OF 003_paypal_checkout.sql.
-- Do not apply to staging or import sandbox accounts, orders or licenses. Live is disabled by default.
create table public.pg_paypal_settings (
  singleton boolean primary key default true check(singleton),
  live_enabled boolean not null default false
);
insert into public.pg_paypal_settings(singleton) values(true);
create table public.pg_paypal_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  plan text not null default 'individual' references public.pg_plans(code) check(plan='individual'),
  choice text not null check(choice in ('paypal','card')),
  amount_cents integer not null check(amount_cents=19600),
  currency text not null default 'EUR' check(currency='EUR'),
  months integer not null default 12 check(months=12),
  terms_version text not null,
  mode text not null default 'live' check(mode='live'),
  state text not null default 'creating' check(state in ('creating','open','pending','paid','cancelled','failed','refunded','reversed')),
  order_id text unique check(order_id is null or order_id ~ '^[A-Z0-9]{1,20}$'),
  capture_id text unique check(capture_id is null or capture_id ~ '^[A-Z0-9]{1,20}$'),
  license_id uuid unique references public.pg_licenses(id),
  payment_id uuid unique references public.pg_payments(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index pg_paypal_one_open on public.pg_paypal_orders(user_id) where state in ('creating','open','pending');
alter table public.pg_paypal_settings enable row level security;
alter table public.pg_paypal_orders enable row level security;
revoke all on public.pg_paypal_settings,public.pg_paypal_orders from public,anon,authenticated;
grant select on public.pg_paypal_settings,public.pg_paypal_orders to service_role;
-- Begin/reuse one checkout per verified account. No client-supplied amount, plan or expiry.
create function public.pg_paypal_begin(actor uuid, method_choice text, accepted_terms text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  p public.pg_plans%rowtype;
  c public.pg_commercial%rowtype;
  o public.pg_paypal_orders%rowtype;
begin
  if actor is null or not exists(select 1 from auth.users where id=actor and email_confirmed_at is not null) then raise exception 'Verified account required'; end if;
  if method_choice is null or method_choice not in ('paypal','card') then raise exception 'Invalid funding choice'; end if;
  if not exists(select 1 from public.pg_paypal_settings where singleton and live_enabled) then raise exception 'Live checkout paused'; end if;
  select * into c from public.pg_commercial where singleton;
  select * into p from public.pg_plans where code='individual';
  if not coalesce(c.enabled,false) or (c.country is null or c.country not in ('ES','SG')) or c.terms_version is null or c.terms_version !~ '^live-[a-zA-Z0-9._-]{3,100}$' or accepted_terms is distinct from c.terms_version
    or not coalesce(p.approved,false) or p.price_cents<>19600 or p.months is distinct from 12 or p.seats<>1 then raise exception 'Plan or terms not approved'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
  select * into o from public.pg_paypal_orders where user_id=actor and state in ('creating','open','pending') for update;
  if o.id is not null then
    if o.terms_version is distinct from accepted_terms then raise exception 'Open checkout uses different terms; cancel or contact support'; end if;
    return to_jsonb(o);
  end if;
  if exists(select 1 from public.pg_seats s join public.pg_licenses l on l.id=s.license_id
    where s.user_id=actor and s.revoked_at is null and l.revoked_at is null and l.valid_until>now()) then raise exception 'Active license already exists'; end if;
  if exists(select 1 from public.pg_payments where user_id=actor and plan='individual' and state='pending') then raise exception 'Resolve previous payment first'; end if;
  insert into public.pg_paypal_orders(user_id,choice,amount_cents,terms_version)
    values(actor,method_choice,19600,accepted_terms) returning * into o;
  return to_jsonb(o);
end;
$$;
-- Only the trusted service may bind an order returned by PayPal.
create function public.pg_paypal_bind(checkout uuid, provider_order text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.pg_paypal_orders%rowtype;
begin
  select * into o from public.pg_paypal_orders where id=checkout for update;
  if o.id is null or provider_order is null or provider_order !~ '^[A-Z0-9]{1,20}$' then raise exception 'Invalid checkout'; end if;
  if o.order_id is not null then
    if o.order_id is distinct from provider_order then raise exception 'Order mismatch'; end if;
    return to_jsonb(o);
  end if;
  if o.state<>'creating' then raise exception 'Checkout closed'; end if;
  update public.pg_paypal_orders set order_id=provider_order,state='open',updated_at=now() where id=checkout returning * into o;
  return to_jsonb(o);
end;
$$;
-- Claim capture before calling PayPal; the same request ID makes retries safe.
create function public.pg_paypal_claim(checkout uuid, provider_order text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.pg_paypal_orders%rowtype;
begin
  select * into o from public.pg_paypal_orders where id=checkout and order_id=provider_order for update;
  if o.id is null or o.state not in ('open','pending') then raise exception 'Order not capturable'; end if;
  if not exists(select 1 from public.pg_paypal_settings where singleton and live_enabled) or not exists(select 1 from public.pg_commercial where singleton and enabled and country in ('ES','SG')) then raise exception 'Live checkout paused'; end if;
  update public.pg_paypal_orders set state='pending',updated_at=now() where id=checkout returning * into o;
  return to_jsonb(o);
end;
$$;
-- Cancellation cannot race a capture that has already been claimed.
create function public.pg_paypal_abandon(checkout uuid, provider_order text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.pg_paypal_orders%rowtype;
begin
  select * into o from public.pg_paypal_orders where id=checkout and order_id=provider_order for update;
  if o.id is null then raise exception 'Unknown checkout'; end if;
  if o.state='open' then
    update public.pg_paypal_orders set state='cancelled',updated_at=now() where id=checkout returning * into o;
  end if;
  return to_jsonb(o);
end;
$$;
-- Apply verified, independently queried payment evidence. Atomic and idempotent.
-- A client cannot call this RPC; service_role is granted only below.
create function public.pg_paypal_apply(checkout uuid, provider_order text, provider_capture text, verdict text, paid_cents integer, paid_currency text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  o public.pg_paypal_orders%rowtype;
  lid uuid; pid uuid;
begin
  select * into o from public.pg_paypal_orders where id=checkout and order_id=provider_order for update;
  if o.id is null or provider_capture is null or provider_capture !~ '^[A-Z0-9]{1,20}$'
    or verdict is null or verdict not in ('paid','pending','failed','refunded','reversed')
    or paid_cents is distinct from o.amount_cents or paid_currency is distinct from o.currency
    or (o.capture_id is not null and o.capture_id is distinct from provider_capture) then raise exception 'Capture evidence mismatch'; end if;
  if o.state in ('refunded','reversed') then return to_jsonb(o); end if;
  if o.state='cancelled' then raise exception 'Unexpected capture on cancelled order; investigate'; end if;
  if verdict in ('refunded','reversed') then
    if o.license_id is not null then update public.pg_licenses set revoked_at=coalesce(revoked_at,now()) where id=o.license_id; end if;
    update public.pg_paypal_orders set state=verdict,capture_id=provider_capture,updated_at=now() where id=o.id returning * into o;
    insert into public.pg_audit(actor,action,target,context) values(null,'paypal_'||verdict,o.id,jsonb_build_object('capture_id',provider_capture));
    return to_jsonb(o);
  end if;
  if o.state='paid' then return to_jsonb(o); end if;
  if o.state='failed' and verdict='paid' then raise exception 'Unexpected late settlement; investigate'; end if;
  if verdict<>'paid' then
    if o.state='failed' then return to_jsonb(o); end if;
    update public.pg_paypal_orders set state=verdict,capture_id=provider_capture,updated_at=now() where id=o.id returning * into o;
    return to_jsonb(o);
  end if;
  if o.state not in ('open','pending') or o.user_id is null or not exists(select 1 from auth.users where id=o.user_id and email_confirmed_at is not null) then raise exception 'Verified account required'; end if;
  -- Apply capture evidence only in the isolated live database; the order mode is constrained to live.
  insert into public.pg_licenses(plan,owner_id,capacity,valid_until,source)
    values('individual',o.user_id,1,now()+make_interval(months=>o.months),'payment') returning id into lid;
  insert into public.pg_seats(license_id,user_id) values(lid,o.user_id);
  insert into public.pg_payments(user_id,plan,method,amount_cents,currency,capacity,months,terms_version,state,external_reference,confirmed_at,license_id)
    values(o.user_id,'individual','paypal',o.amount_cents,o.currency,1,o.months,o.terms_version,'confirmed',provider_capture,now(),lid) returning id into pid;
  update public.pg_paypal_orders set state='paid',capture_id=provider_capture,license_id=lid,payment_id=pid,updated_at=now() where id=o.id returning * into o;
  insert into public.pg_audit(actor,action,target,context) values(null,'paypal_paid',o.id,jsonb_build_object('capture_id',provider_capture,'license_id',lid));
  return to_jsonb(o);
end;
$$;
revoke all on function public.pg_paypal_begin(uuid,text,text),public.pg_paypal_bind(uuid,text),public.pg_paypal_claim(uuid,text),public.pg_paypal_abandon(uuid,text),public.pg_paypal_apply(uuid,text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.pg_paypal_begin(uuid,text,text),public.pg_paypal_bind(uuid,text),public.pg_paypal_claim(uuid,text),public.pg_paypal_abandon(uuid,text),public.pg_paypal_apply(uuid,text,text,text,integer,text) to service_role;

commit;
