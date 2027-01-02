-- ONLY on an isolated disposable Supabase Sandbox database after migrations 001-003.
-- Exercises real database constraints and transactions, no PayPal calls. Roll back all fixtures.
begin;
do $$
declare
  a uuid:='20000000-0000-4000-8000-000000000001';
  b uuid:='20000000-0000-4000-8000-000000000002';
  x uuid; y uuid; l uuid; v jsonb; blocked boolean;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (a,'paypal-test-a@example.invalid',now()),(b,'paypal-test-b@example.invalid',null);
  if has_table_privilege('authenticated','public.pg_paypal_orders','SELECT') or has_table_privilege('anon','public.pg_paypal_settings','SELECT')
   or has_function_privilege('authenticated','public.pg_paypal_apply(uuid,text,text,text,integer,text)','EXECUTE')
   or has_function_privilege('anon','public.pg_paypal_begin(uuid,text,text)','EXECUTE') then raise exception 'Checkout permission leak'; end if;
  update public.pg_paypal_settings set sandbox_enabled=false;
  blocked:=false;begin perform public.pg_paypal_begin(a,'card','sandbox-test');exception when others then blocked:=true;end;if not blocked then raise exception 'Sandbox disabled accepted';end if;
  update public.pg_paypal_settings set sandbox_enabled=true;
  update public.pg_commercial set enabled=true,country='ES',terms_version='sandbox-test';
  update public.pg_plans set approved=true where code='individual';
  blocked:=false;begin perform public.pg_paypal_begin(b,'card','sandbox-test');exception when others then blocked:=true;end;if not blocked then raise exception 'Unverified user accepted';end if;
  blocked:=false;begin perform public.pg_paypal_begin(a,'card','wrong-terms');exception when others then blocked:=true;end;if not blocked then raise exception 'Terms bypassed';end if;
  x:=(public.pg_paypal_begin(a,'card','sandbox-test')->>'id')::uuid;
  y:=(public.pg_paypal_begin(a,'paypal','sandbox-test')->>'id')::uuid;
  if x<>y then raise exception 'Two open orders';end if;
  perform public.pg_paypal_bind(x,'ORDERTEST1');
  blocked:=false;begin perform public.pg_paypal_bind(x,'ORDERTEST2');exception when others then blocked:=true;end;if not blocked then raise exception 'Order changed after binding';end if;
  perform public.pg_paypal_claim(x,'ORDERTEST1');
  perform public.pg_paypal_apply(x,'ORDERTEST1','CAPTURETEST1','pending',19600,'EUR');
  if exists(select 1 from public.pg_licenses where owner_id=a) then raise exception 'Pending order granted access';end if;
  blocked:=false;begin perform public.pg_paypal_apply(x,'ORDERTEST1','CAPTURETEST1','paid',1,'EUR');exception when others then blocked:=true;end;if not blocked then raise exception 'Low amount accepted';end if;
  blocked:=false;begin perform public.pg_paypal_apply(x,'ORDERTEST1','CAPTURETEST1','paid',19600,'USD');exception when others then blocked:=true;end;if not blocked then raise exception 'Wrong currency accepted';end if;
  v:=public.pg_paypal_apply(x,'ORDERTEST1','CAPTURETEST1','paid',19600,'EUR');l:=(v->>'license_id')::uuid;
  if l is null or not exists(select 1 from public.pg_seats where license_id=l and user_id=a and revoked_at is null) then raise exception 'No paid access';end if;
  if not exists(select 1 from public.pg_licenses where id=l and valid_until>=now()+interval '12 months'-interval '1 second') then raise exception 'Incorrect annual expiry';end if;
  v:=public.pg_paypal_apply(x,'ORDERTEST1','CAPTURETEST1','paid',19600,'EUR');
  if (v->>'license_id')::uuid<>l or (select count(*) from public.pg_payments where external_reference='CAPTURETEST1')<>1 then raise exception 'Duplicate capture granted another license';end if;
  perform public.pg_paypal_apply(x,'ORDERTEST1','CAPTURETEST1','refunded',19600,'EUR');
  if not exists(select 1 from public.pg_licenses where id=l and revoked_at is not null) then raise exception 'Refund did not revoke';end if;
  perform public.pg_paypal_apply(x,'ORDERTEST1','CAPTURETEST1','paid',19600,'EUR');
  if (select count(*) from public.pg_licenses where owner_id=a)<>1 then raise exception 'Refund replay created another license';end if;
  y:=(public.pg_paypal_begin(a,'paypal','sandbox-test')->>'id')::uuid;
  perform public.pg_paypal_bind(y,'ORDERTEST3');
  perform public.pg_paypal_abandon(y,'ORDERTEST3');
  blocked:=false;begin perform public.pg_paypal_claim(y,'ORDERTEST3');exception when others then blocked:=true;end;if not blocked then raise exception 'Cancelled order captured';end if;
end $$;
rollback;
