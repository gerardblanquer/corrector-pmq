-- Staging-only commercial configuration; production remains disabled.
create table public.pg_stripe_attempts(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('subscription','setup')), state text not null default 'creating' check(state in ('creating','open','verified','paid','expired','cancelled','blocked')),
 session_id text unique, subscription_id text unique, customer_id text,
 license_id uuid unique references public.pg_licenses(id), paid_until timestamptz, invoice_id text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(user_id,kind)
);
alter table public.pg_stripe_attempts enable row level security;
revoke all on public.pg_stripe_attempts from public,anon,authenticated;
grant select,insert,update on public.pg_stripe_attempts to service_role;
-- Do not convert a past customer's rights. Reject migration if a lifetime checkout is outstanding.
do $$ begin if exists(select from public.pg_paypal_orders where state in ('creating','open','pending')) then raise exception 'Reconcile outstanding PayPal orders first'; end if; end $$;
update public.pg_paypal_settings set sandbox_enabled=false where singleton;
update public.pg_plans set months=12,approved=true where code='individual';
update public.pg_commercial set terms_version='sandbox-stripe-annual-v1',enabled=true where singleton;
create function public.pg_stripe_grant(attempt uuid, sub text, cust text, inv text, period_end timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.pg_stripe_attempts; lid uuid;
begin
 select * into a from public.pg_stripe_attempts where id=attempt for update;
 if not found or a.kind<>'subscription' or a.subscription_id is distinct from sub or a.customer_id is distinct from cust or a.state in ('blocked','cancelled','expired') then raise exception 'Stripe binding rejected'; end if;
 if period_end<=now() or period_end>now()+interval '370 days' then raise exception 'Invalid paid period'; end if;
 if a.paid_until is not null and period_end<=a.paid_until then return to_jsonb(a); end if;
 if a.license_id is null then
  insert into public.pg_licenses(plan,owner_id,capacity,valid_until,source) values('individual',a.user_id,1,period_end,'payment') returning id into lid;
  insert into public.pg_seats(license_id,user_id) values(lid,a.user_id);
 else
  lid=a.license_id;
  update public.pg_licenses set valid_until=period_end where id=lid and revoked_at is null;
 end if;
 update public.pg_stripe_attempts set license_id=lid, paid_until=period_end,invoice_id=inv,state='paid',updated_at=now() where id=a.id returning * into a;
 return to_jsonb(a);
end $$;
create function public.pg_stripe_block(attempt uuid, sub text, reason text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.pg_stripe_attempts;
begin
 select * into a from public.pg_stripe_attempts where id=attempt for update;
 if not found or a.subscription_id is distinct from sub or reason not in ('blocked','cancelled') then raise exception 'Stripe binding rejected'; end if;
 update public.pg_licenses set revoked_at=coalesce(revoked_at,now()) where id=a.license_id;
 update public.pg_stripe_attempts set state=reason,updated_at=now() where id=a.id returning * into a;
 return to_jsonb(a);
end $$;
revoke all on function public.pg_stripe_grant(uuid,text,text,text,timestamptz),public.pg_stripe_block(uuid,text,text) from public,anon,authenticated;
grant execute on function public.pg_stripe_grant(uuid,text,text,text,timestamptz),public.pg_stripe_block(uuid,text,text) to service_role;
