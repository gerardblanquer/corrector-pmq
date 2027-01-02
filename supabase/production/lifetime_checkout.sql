-- Lifetime access: NULL duration is perpetual; retain duration of historical orders.
alter table public.pg_paypal_orders alter column months drop not null, alter column months drop default;
alter table public.pg_payments alter column months drop not null;
update public.pg_plans set months=null where code='individual';
create or replace function public.pg_paypal_begin(actor uuid, method_choice text, accepted_terms text) returns jsonb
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
  if not coalesce(c.enabled,false) or (c.country is null or c.country not in ('ES','SG')) or c.terms_version is null or c.terms_version !~ '^live-lifetime-[a-zA-Z0-9._-]{1,100}$' or accepted_terms is distinct from c.terms_version
    or not coalesce(p.approved,false) or p.price_cents<>19600 or p.months is not null or p.seats<>1 then raise exception 'Plan or terms not approved'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
  select * into o from public.pg_paypal_orders where user_id=actor and state in ('creating','open','pending') for update;
  if o.id is not null then
    if o.months is not null or o.terms_version is distinct from accepted_terms then raise exception 'Open checkout uses different terms; cancel or contact support'; end if;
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
create or replace function public.pg_paypal_apply(checkout uuid, provider_order text, provider_capture text, verdict text, paid_cents integer, paid_currency text) returns jsonb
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
    values('individual',o.user_id,1,case when o.months is null then 'infinity'::timestamptz else now()+make_interval(months=>o.months) end,'payment') returning id into lid;
  insert into public.pg_seats(license_id,user_id) values(lid,o.user_id);
  insert into public.pg_payments(user_id,plan,method,amount_cents,currency,capacity,months,terms_version,state,external_reference,confirmed_at,license_id)
    values(o.user_id,'individual','paypal',o.amount_cents,o.currency,1,o.months,o.terms_version,'confirmed',provider_capture,now(),lid) returning id into pid;
  update public.pg_paypal_orders set state='paid',capture_id=provider_capture,license_id=lid,payment_id=pid,updated_at=now() where id=o.id returning * into o;
  insert into public.pg_audit(actor,action,target,context) values(null,'paypal_paid',o.id,jsonb_build_object('capture_id',provider_capture,'license_id',lid));
  return to_jsonb(o);
end;
$$;
-- Production inherits no authorization from the former annual offer.
update public.pg_paypal_settings set live_enabled=false where singleton;
update public.pg_commercial set enabled=false where singleton;
update public.pg_plans set approved=false where code='individual';
