-- Execute in an isolated test transaction; no PayPal call, no persisted accounts or charges.
begin;
do $$
declare u uuid:=gen_random_uuid(); o jsonb; lid uuid; oid uuid; terms text; live boolean;
begin
 select exists(select 1 from information_schema.columns where table_schema='public' and table_name='pg_paypal_settings' and column_name='live_enabled') into live;
 terms:=case when live then 'live-lifetime-rollback' else 'sandbox-lifetime-rollback' end;
 if live then execute 'update public.pg_paypal_settings set live_enabled=true where singleton';else execute 'update public.pg_paypal_settings set sandbox_enabled=true where singleton';end if;
 update public.pg_commercial set enabled=true,country='ES',terms_version=terms where singleton;
 update public.pg_plans set approved=true,months=null where code='individual';
 insert into auth.users(id,email,email_confirmed_at) values(u,'pg-fixture-'||u||'@example.invalid',now());
 if has_function_privilege('authenticated','public.pg_paypal_apply(uuid,text,text,text,integer,text)','execute') or has_function_privilege('anon','public.pg_paypal_begin(uuid,text,text)','execute') then raise exception 'Untrusted RPC';end if;
 o:=public.pg_paypal_begin(u,'card',terms);oid:=(o->>'id')::uuid;
 if o->>'months' is not null or (o->>'amount_cents')::integer<>19600 then raise exception 'Not lifetime';end if;
 o:=public.pg_paypal_bind(oid,'TESTLIFEORDER');
 o:=public.pg_paypal_claim(oid,'TESTLIFEORDER');
 o:=public.pg_paypal_apply(oid,'TESTLIFEORDER','TESTLIFECAP','pending',19600,'EUR');
 if o->>'license_id' is not null then raise exception 'Pending granted';end if;
 o:=public.pg_paypal_apply(oid,'TESTLIFEORDER','TESTLIFECAP','paid',19600,'EUR');lid:=(o->>'license_id')::uuid;
 if not exists(select 1 from public.pg_licenses where id=lid and valid_until='infinity'::timestamptz and capacity=1) then raise exception 'Lifetime license missing';end if;
 if not exists(select 1 from public.pg_payments where license_id=lid and months is null and amount_cents=19600) then raise exception 'Lifetime payment missing';end if;
 o:=public.pg_paypal_apply(oid,'TESTLIFEORDER','TESTLIFECAP','paid',19600,'EUR');
 if (o->>'license_id')::uuid<>lid then raise exception 'Duplicate grant';end if;
 o:=public.pg_paypal_apply(oid,'TESTLIFEORDER','TESTLIFECAP','refunded',19600,'EUR');
 if not exists(select 1 from public.pg_licenses where id=lid and revoked_at is not null) then raise exception 'Refund not revoked';end if;
end $$;
rollback;
