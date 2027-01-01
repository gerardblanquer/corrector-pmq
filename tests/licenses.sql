-- Run ONLY against a disposable Supabase staging database after both migrations.
-- All rows and commercial flag changes rollback; no outside calls or payments.
begin;
do $$
declare
 a uuid:='10000000-0000-4000-8000-000000000001';
 b uuid:='10000000-0000-4000-8000-000000000002';
 c uuid:='10000000-0000-4000-8000-000000000003';
 l uuid; pay uuid; blocked boolean;
begin
 insert into auth.users(id,email,email_confirmed_at) values
 (a,'admin@example.invalid',now()),(b,'teacher@example.invalid',now()),(c,'teacher2@example.invalid',now());
 insert into public.pmq_admins(user_id) values(a);
 if has_function_privilege('anon','public.pg_act(uuid,text,jsonb)','EXECUTE') or has_function_privilege('authenticated','public.pg_act(uuid,text,jsonb)','EXECUTE') then raise exception 'RPC privilege leak'; end if;
 if has_table_privilege('authenticated','public.pg_seats','SELECT') or has_table_privilege('anon','public.pg_payments','SELECT') then raise exception 'Table privilege leak'; end if;
 blocked:=false;begin perform public.pg_act(b,'create_license',jsonb_build_object('user_id',b,'plan','individual','valid_until',now()+interval '1 year'));exception when others then blocked:=true;end;if not blocked then raise exception 'Non-admin granted license';end if;
 l:=(public.pg_act(a,'create_license',jsonb_build_object('user_id',b,'plan','individual','valid_until',now()+interval '1 year'))->>'id')::uuid;
 blocked:=false;begin perform public.pg_act(a,'assign_seat',jsonb_build_object('user_id',c,'license_id',l));exception when others then blocked:=true;end;if not blocked then raise exception 'Seat limit exceeded';end if;
 perform public.pg_act(a,'revoke_seat',jsonb_build_object('user_id',b,'license_id',l));
 perform public.pg_act(a,'assign_seat',jsonb_build_object('user_id',c,'license_id',l));
 if (select count(*) from public.pg_seats where license_id=l and revoked_at is null)<>1 then raise exception 'Incorrect seat count';end if;
 perform public.pg_act(a,'revoke_license',jsonb_build_object('license_id',l));
 blocked:=false;begin perform public.pg_act(a,'assign_seat',jsonb_build_object('user_id',b,'license_id',l));exception when others then blocked:=true;end;if not blocked then raise exception 'Revoked license gained seat';end if;
 blocked:=false;begin perform public.pg_act(b,'request_payment',jsonb_build_object('plan','individual','method','bank','terms_version','test'));exception when others then blocked:=true;end;if not blocked then raise exception 'Inactive billing accepted';end if;
 -- Temporary fictional payment in transaction only.
 update public.pg_commercial set enabled=true,country='ES',terms_version='test';
 update public.pg_plans set approved=true where code='individual';
 pay:=(public.pg_act(b,'request_payment',jsonb_build_object('plan','individual','method','bank','terms_version','test'))->>'id')::uuid;
 blocked:=false;begin perform public.pg_act(a,'confirm_payment',jsonb_build_object('payment_id',pay,'verified',true,'reference','TEST-REF-001','amount_cents',1,'currency','EUR'));exception when others then blocked:=true;end;if not blocked then raise exception 'Incorrect amount accepted';end if;
 perform public.pg_act(a,'confirm_payment',jsonb_build_object('payment_id',pay,'verified',true,'reference','TEST-REF-001','amount_cents',19600,'currency','EUR'));
 if not exists(select 1 from public.pg_payments where id=pay and state='confirmed' and license_id is not null) then raise exception 'Missing confirmed license';end if;
 blocked:=false;begin perform public.pg_act(a,'confirm_payment',jsonb_build_object('payment_id',pay,'verified',true,'reference','TEST-REF-001','amount_cents',19600,'currency','EUR'));exception when others then blocked:=true;end;if not blocked then raise exception 'Payment replay';end if;
end $$;
rollback;
