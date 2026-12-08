-- =====================================================================
-- 006_history.sql
-- History page helper. 7 days of telemetry = 604 800 rows, far too
-- many to send to a browser (and the API returns max 1000 rows per
-- request). This function groups the rows into time buckets inside
-- Postgres and returns at most ~1000 points:
--   1 h  -> 4 s buckets, 24 h -> 87 s buckets, 7 d -> 605 s buckets.
-- security invoker = runs with the caller's rights, so RLS applies.
-- =====================================================================

create or replace function telemetry_history(
  p_device_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_max_points int default 1000
)
returns table (
  bucket       timestamptz,
  force_avg    int,
  force_max    int,
  peak         int,
  samples      int,
  worst_status char(1)
)
language sql
stable
security invoker
set search_path = public
as $$
  with params as (
    select greatest(1, ceil(extract(epoch from (p_to - p_from)) / greatest(p_max_points, 1)))::int as step
  )
  select date_bin(make_interval(secs => params.step), t.ts, p_from) as bucket,
         round(avg(t.force_g100))::int,
         max(t.max_force_g100)::int,
         max(t.peak_g100)::int,
         count(*)::int,
         -- worst status in the bucket: A > W > S > N
         (array['N','S','W','A'])[max(array_position(array['N','S','W','A'], t.status::text))]::char(1)
    from telemetry t, params
   where t.device_id = p_device_id
     and t.ts >= p_from
     and t.ts < p_to
   group by 1
   order by 1;
$$;

revoke all on function telemetry_history(uuid, timestamptz, timestamptz, int) from public, anon;
grant execute on function telemetry_history(uuid, timestamptz, timestamptz, int) to authenticated;
