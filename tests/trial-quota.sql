-- Disposable staging only; all synthetic users and usage roll back.
begin;
do $$
declare a uuid:='30000000-0000-4000-8000-000000000001'; b uuid:='30000000-0000-4000-8000-000000000002'; c uuid:='30000000-0000-4000-8000-000000000003'; d uuid:='30000000-0000-4000-8000-000000000004'; x uuid:='30000000-0000-4000-8000-000000000011'; y uuid:='30000000-0000-4000-8000-000000000012'; v jsonb; blocked boolean;
begin
 insert into auth.users(id,email,email_confirmed_at) values(a,'trial-a@example.invalid',now()),(b,'trial-b@example.invalid',null),(c,'trial-c@example.invalid',now()),(d,'trial-admin@example.invalid',now());
 if has_function_privilege('authenticated','public.pg_trial_reserve(uuid,uuid,integer)','EXECUTE') or has_function_privilege('anon','public.pg_trial_reserve(uuid,uuid,integer)','EXECUTE') or has_table_privilege('authenticated','public.pg_trial_usage','SELECT') then raise exception 'Trial access leak'; end if;
 blocked:=false;begin perform public.pg_trial_reserve(b,x,1);exception when others then blocked:=true;end;if not blocked then raise exception 'Unverified trial accepted';end if;
 v:=public.pg_trial_reserve(a,x,20);if not (v->>'allowed')::boolean or (v->>'remaining')::int<>10 then raise exception 'Incorrect trial reservation';end if;
 v:=public.pg_trial_reserve(a,x,20);if (v->>'remaining')::int<>10 then raise exception 'Retry double counted';end if;
 blocked:=false;begin perform public.pg_trial_reserve(a,x,19);exception when others then blocked:=true;end;if not blocked then raise exception 'Changed batch size accepted';end if;
 v:=public.pg_trial_reserve(a,y,11);if (v->>'allowed')::boolean or (v->>'remaining')::int<>10 then raise exception 'Over quota permitted';end if;
 v:=public.pg_trial_reserve(a,y,10);if not (v->>'allowed')::boolean or (v->>'remaining')::int<>0 then raise exception 'Exact quota failed';end if;
 v:=public.pg_trial_reserve(a,gen_random_uuid(),1);if (v->>'allowed')::boolean then raise exception 'Exhausted quota granted';end if;
 v:=public.pg_trial_reserve(c,x,1);if (v->>'remaining')::int<>29 then raise exception 'Cross account quota';end if;
 insert into public.pmq_admins(user_id) values(d);
 v:=public.pg_trial_reserve(d,x,150);if not (v->>'pro')::boolean then raise exception 'Admin blocked';end if;
 perform public.pg_act(d,'create_license',jsonb_build_object('user_id',a,'plan','individual','valid_until',now()+interval '1 year'));
 v:=public.pg_trial_reserve(a,gen_random_uuid(),150);if not (v->>'pro')::boolean or not (v->>'allowed')::boolean then raise exception 'Paid access blocked';end if;
 if (select used from public.pg_trial_usage where user_id=a)<>30 then raise exception 'Pro usage consumed trial';end if;
end $$;
rollback;