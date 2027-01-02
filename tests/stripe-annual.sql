begin;
do $$
declare u uuid:=gen_random_uuid(); a uuid; lid uuid; first_end timestamptz:=now()+interval '10 days'; renewed_end timestamptz:=now()+interval '365 days'; r jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at) values(u,'stripe-fixture-'||u||'@example.invalid',now());
 insert into pg_stripe_attempts(user_id,kind,state,subscription_id,customer_id) values(u,'subscription','open','sub_fixture','cus_fixture') returning id into a;
 if has_function_privilege('authenticated','public.pg_stripe_grant(uuid,text,text,text,timestamptz)','execute') or has_table_privilege('anon','public.pg_stripe_attempts','select') then raise exception 'Untrusted access';end if;
 r:=pg_stripe_grant(a,'sub_fixture','cus_fixture','in_first',first_end);lid:=(r->>'license_id')::uuid;
 if not exists(select from pg_licenses where id=lid and valid_until=first_end and capacity=1) then raise exception 'Annual validity missing';end if;
 r:=pg_stripe_grant(a,'sub_fixture','cus_fixture','in_first',first_end);
 if (r->>'license_id')::uuid<>lid then raise exception 'Duplicate license';end if;
 r:=pg_stripe_grant(a,'sub_fixture','cus_fixture','in_renew',renewed_end);
 if not exists(select from pg_licenses where id=lid and valid_until=renewed_end) then raise exception 'Cannot renew';end if;
 r:=pg_stripe_block(a,'sub_fixture','blocked');
 if not exists(select from pg_licenses where id=lid and revoked_at is not null) then raise exception 'Refund not revoked';end if;
end $$;
rollback;
