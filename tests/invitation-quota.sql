begin;
do $$
declare u uuid; b uuid; r jsonb; i integer;
begin
 if has_function_privilege('authenticated','public.pg_redeem_invite(uuid,boolean)','execute') or has_function_privilege('anon','public.pg_generation_reserve(uuid,uuid,integer)','execute') then raise exception 'Direct client RPC exposed';end if;
 if exists(select 1 from public.pg_invite_redemptions) then raise exception 'Use a fresh synthetic test database';end if;
 for i in 1..11 loop
  u=gen_random_uuid(); b=gen_random_uuid();
  insert into auth.users(id,email,email_confirmed_at) values(u,'pg-fiction-'||u||'@example.invalid',now());
  if i=1 then
   r=public.pg_generation_reserve(u,b,30);if not (r->>'allowed')::boolean or (r->>'remaining')::int<>0 then raise exception 'Generation quota';end if;
   r=public.pg_generation_reserve(u,b,30);if not (r->>'reused')::boolean then raise exception 'Reservation idempotency';end if;
   r=public.pg_generation_reserve(u,gen_random_uuid(),1);if (r->>'allowed')::boolean then raise exception 'Quota bypass';end if;
   r=public.pg_redeem_invite(u,false);if (r->>'ok')::boolean then raise exception 'Bad code accepted';end if;
  end if;
  r=public.pg_redeem_invite(u,true);
  if (r->>'ok')::boolean is distinct from (i<=10) then raise exception 'Redemption cap mismatch';end if;
  if i<=10 then
   if not exists(select 1 from public.pg_seats s join public.pg_licenses l on l.id=s.license_id where s.user_id=u and l.valid_until='infinity'::timestamptz and l.source='invite' and l.capacity=1) then raise exception 'Lifetime license missing';end if;
   r=public.pg_redeem_invite(u,true);if (r->>'ok')::boolean then raise exception 'Repeat redemption';end if;
   r=public.pg_generation_reserve(u,gen_random_uuid(),100);if not (r->>'pro')::boolean then raise exception 'Pro entitlement';end if;
  end if;
 end loop;
end $$;
rollback;
