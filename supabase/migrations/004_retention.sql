-- =====================================================================
-- 004_retention.sql
-- Telemetry is 1 row per second = 86 400 rows per day per device.
-- Keep only the last 14 days. Events and crash waveforms are kept
-- forever (they are small and important).
-- =====================================================================

create or replace function delete_old_telemetry(keep_days int default 14)
returns bigint
language sql
security definer
set search_path = public
as $$
  with gone as (
    delete from telemetry
     where ts < now() - make_interval(days => keep_days)
    returning 1
  )
  select count(*) from gone;
$$;

revoke all on function delete_old_telemetry(int) from public, anon, authenticated;

-- Run it every night at 03:17 UTC (08:47 Sri Lanka time) with pg_cron.
-- pg_cron is available on every Supabase project; if it is missing
-- (some local setups), the migration still succeeds and you can run
--   select delete_old_telemetry();
-- by hand.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('telemetry-retention', '17 3 * * *',
                        'select public.delete_old_telemetry(14)');
exception when others then
  raise notice 'pg_cron not available (%); schedule skipped', sqlerrm;
end;
$$;
