-- Production metadata only. No payments activated and no existing rights changed.
update public.pg_paypal_settings set live_enabled=false where singleton;
update public.pg_commercial set enabled=false where singleton;
update public.pg_plans set months=12,approved=false where code='individual';
