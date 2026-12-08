-- ALL MIGRATIONS IN ONE FILE (001-006) for the Supabase SQL Editor.
-- Generated from supabase/migrations/. Run it ONCE on an empty project.

-- >>>>>>>>>> supabase/migrations/001_schema.sql
-- =====================================================================
-- 001_schema.sql
-- FPGA Black Box: database schema.
--
-- The six tables below are copied exactly from section 8.2 of
-- docs/FPGA_BlackBox_Cloud_Plan.md. Everything after them only ADDS
-- things (constraints, indexes, triggers, a view, helper functions).
-- No column is renamed or removed. Every addition is listed in the
-- README under "Schema additions".
--
-- Units: all forces / accelerations are integers in 1/100 g
-- (102 = 1.02 g). delta-V is in cm/s. Timestamps are UTC (timestamptz).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Tables from the plan (section 8.2) - unchanged
-- ---------------------------------------------------------------------

create table devices (
  id            uuid primary key default gen_random_uuid(),
  name          text not null default 'Nexys Black Box',
  key_hash      text not null,                 -- sha256 of the device key
  fw_version    text,
  last_seen     timestamptz,
  rssi          int,
  uptime_s      bigint,
  fpga_ok       boolean,
  mpu_ok        boolean,
  oled_ok       boolean,
  created_at    timestamptz default now()
);

create table device_config (
  device_id         uuid primary key references devices on delete cascade,
  warn_g100         int  not null default 200 check (warn_g100 between 50 and 1600),
  acc_g100          int  not null default 300 check (acc_g100 between 100 and 1600),
  buzzer_enabled    boolean not null default true,
  rollover_enabled  boolean not null default true,
  freefall_enabled  boolean not null default true,
  stream_div        int  not null default 10,
  updated_at        timestamptz default now(),
  applied_at        timestamptz                  -- set when the FPGA confirmed it
);

create table telemetry (                          -- 1 row per second
  id            bigserial primary key,
  device_id     uuid references devices on delete cascade,
  ts            timestamptz not null,
  force_g100    int,
  max_force_g100 int,
  peak_g100     int,
  ax int, ay int, az int,
  status        char(1)                          -- N W A S
);
create index on telemetry (device_id, ts desc);

create table events (
  id            bigserial primary key,
  device_id     uuid references devices on delete cascade,
  fpga_event_id int,
  ts            timestamptz not null,
  type          char(1) check (type in ('A','W','R','F')),
  peak_g100     int,
  delta_v_cms   int,
  duration_ms   int,
  pre_samples   int,
  post_samples  int,
  sample_hz     real,
  acknowledged  boolean default false,
  notes         text,
  created_at    timestamptz default now()
);
create index on events (device_id, ts desc);

create table event_samples (                      -- whole crash waveform in one row
  event_id  bigint primary key references events on delete cascade,
  ax int[], ay int[], az int[], force int[]
);

create table commands (
  id          bigserial primary key,
  device_id   uuid references devices on delete cascade,
  type        text check (type in ('clear','config','buzzer_test','dump','ping')),
  payload     jsonb,
  status      text not null default 'pending'
              check (status in ('pending','sent','done','failed')),
  result      text,
  created_by  uuid references auth.users,
  created_at  timestamptz default now(),
  done_at     timestamptz
);

-- ---------------------------------------------------------------------
-- Additions (see README "Schema additions")
-- ---------------------------------------------------------------------

-- A1. The accident threshold must be above the warning threshold,
--     and the telemetry divider must be a sensible number.
alter table device_config
  add constraint device_config_acc_gt_warn check (acc_g100 > warn_g100),
  add constraint device_config_stream_div_range check (stream_div between 1 and 100);

-- A2. Status letters allowed in telemetry (same codes the FPGA sends).
alter table telemetry
  add constraint telemetry_status_valid check (status in ('N','W','A','S'));

-- A3. Duplicate protection. The ESP32 offline queue may send the same
--     data twice; these unique indexes let the API ignore repeats.
create unique index telemetry_device_ts_uniq on telemetry (device_id, ts);
create unique index events_device_fpga_ts_uniq on events (device_id, fpga_event_id, ts);

-- A4. Fast lookups for the command queue and the command log.
create index commands_device_status_idx on commands (device_id, status, created_at);
create index commands_device_created_idx on commands (device_id, created_at desc);

-- A5. When a web user inserts a command, remember who did it.
alter table commands alter column created_by set default auth.uid();

-- ---------------------------------------------------------------------
-- A6. device_config.updated_at trigger
-- updated_at changes ONLY when a setting the user can edit changes.
-- (If it also changed when the device sets applied_at, the web page
-- would never show "Applied on device".)
-- ---------------------------------------------------------------------
create or replace function device_config_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.warn_g100, new.acc_g100, new.buzzer_enabled, new.rollover_enabled,
      new.freefall_enabled, new.stream_div)
     is distinct from
     (old.warn_g100, old.acc_g100, old.buzzer_enabled, old.rollover_enabled,
      old.freefall_enabled, old.stream_div) then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger device_config_touch_updated_at
  before update on device_config
  for each row execute function device_config_touch_updated_at();

-- ---------------------------------------------------------------------
-- A7. View: latest telemetry row per device (used by the Live page).
-- security_invoker = the caller's RLS rules apply to the view too.
-- ---------------------------------------------------------------------
create view latest_telemetry
with (security_invoker = true) as
select distinct on (device_id) *
from telemetry
order by device_id, ts desc;

-- ---------------------------------------------------------------------
-- A8. View: accident count since the last CLEAR.
-- "Last clear" = the newest 'clear' command the device confirmed (done).
-- Note: a clear done with the BTNC button on the board is not known to
-- the cloud, so the count resets only on a web CLEAR.
-- ---------------------------------------------------------------------
create view device_accident_count
with (security_invoker = true) as
select d.id as device_id,
       lc.last_clear_at,
       (select count(*)
          from events e
         where e.device_id = d.id
           and e.type = 'A'
           and (lc.last_clear_at is null or e.ts > lc.last_clear_at))::int as accidents_since_clear
from devices d
left join lateral (
  select max(c.done_at) as last_clear_at
    from commands c
   where c.device_id = d.id and c.type = 'clear' and c.status = 'done'
) lc on true;

-- >>>>>>>>>> supabase/migrations/002_rls.sql
-- =====================================================================
-- 002_rls.sql
-- Security: Row Level Security (RLS) + column privileges.
--
-- Who can do what:
--   anon (not logged in) ...... nothing at all
--   authenticated (logged in) . read every table (except devices.key_hash)
--                               update device_config settings
--                               insert commands (always as 'pending')
--                               update events.notes / events.acknowledged
--   service_role .............. everything (used ONLY inside the
--                               device-api Edge Function, never in the
--                               web app or on the ESP32)
--
-- Why both RLS and GRANTs?
--   RLS decides WHICH ROWS a user may touch.
--   GRANT decides WHICH COLUMNS a user may touch.
--   RLS alone cannot say "only the notes column", so we use both.
-- =====================================================================

-- 1. Turn RLS on for every table.
alter table devices        enable row level security;
alter table device_config  enable row level security;
alter table telemetry      enable row level security;
alter table events         enable row level security;
alter table event_samples  enable row level security;
alter table commands       enable row level security;

-- 2. Start from zero: remove the default Supabase privileges.
revoke all on devices, device_config, telemetry, events, event_samples, commands
  from anon, authenticated;
revoke all on latest_telemetry, device_accident_count from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- 3. Column / table privileges for logged-in users.

-- devices: everything except the key hash.
grant select (id, name, fw_version, last_seen, rssi, uptime_s,
              fpga_ok, mpu_ok, oled_ok, created_at)
  on devices to authenticated;

-- device_config: read all; change only the settings.
grant select on device_config to authenticated;
grant update (warn_g100, acc_g100, buzzer_enabled, rollover_enabled,
              freefall_enabled, stream_div)
  on device_config to authenticated;

-- telemetry, event_samples: read only.
grant select on telemetry     to authenticated;
grant select on event_samples to authenticated;

-- events: read all; change only notes and acknowledged.
grant select on events to authenticated;
grant update (notes, acknowledged) on events to authenticated;

-- commands: read all; insert only device_id, type and payload.
-- (status starts as 'pending', created_by is filled in automatically.)
grant select on commands to authenticated;
grant insert (device_id, type, payload) on commands to authenticated;
grant usage on sequence commands_id_seq to authenticated;

-- views
grant select on latest_telemetry      to authenticated;
grant select on device_accident_count to authenticated;

-- 4. RLS policies (rows). Only the 'authenticated' role gets policies,
--    so 'anon' sees and changes nothing.

create policy "logged-in users read devices"
  on devices for select to authenticated using (true);

create policy "logged-in users read config"
  on device_config for select to authenticated using (true);
create policy "logged-in users change config"
  on device_config for update to authenticated using (true) with check (true);

create policy "logged-in users read telemetry"
  on telemetry for select to authenticated using (true);

create policy "logged-in users read events"
  on events for select to authenticated using (true);
create policy "logged-in users annotate events"
  on events for update to authenticated using (true) with check (true);

create policy "logged-in users read samples"
  on event_samples for select to authenticated using (true);

create policy "logged-in users read commands"
  on commands for select to authenticated using (true);
create policy "logged-in users queue commands"
  on commands for insert to authenticated
  with check (status = 'pending'
              and created_by = auth.uid()
              and result is null
              and done_at is null);

-- >>>>>>>>>> supabase/migrations/003_realtime.sql
-- =====================================================================
-- 003_realtime.sql
-- Realtime: the web app gets a live message whenever a row in these
-- tables is inserted / updated. Realtime still respects RLS and column
-- privileges, so only logged-in users receive anything, and
-- devices.key_hash is never sent.
-- =====================================================================

alter publication supabase_realtime
  add table telemetry, events, commands, devices, device_config;

-- >>>>>>>>>> supabase/migrations/004_retention.sql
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

-- >>>>>>>>>> supabase/migrations/005_functions.sql
-- =====================================================================
-- 005_functions.sql
-- Database functions used by the device-api Edge Function and the
-- web app. Doing these steps inside Postgres makes each one a single
-- transaction (all-or-nothing), which avoids half-saved data.
--
-- device_* functions: callable ONLY by service_role (the Edge Function).
-- save_device_config: callable by logged-in users (runs with THEIR
--                     rights, so RLS + column privileges still apply).
-- =====================================================================

-- How long a command may wait before it is considered too old to run.
-- (Agreed rule: a CLEAR or BUZZER TEST from long ago must not suddenly
-- run when the device comes back online.)
create or replace function command_max_age()
returns interval language sql immutable as $$ select interval '2 minutes' $$;

-- ---------------------------------------------------------------------
-- device_auth: check the device key hash, update last_seen.
-- Returns true if the device exists and the hash matches.
-- ---------------------------------------------------------------------
create or replace function device_auth(p_device_id uuid, p_key_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  ok boolean;
begin
  update devices
     set last_seen = now()
   where id = p_device_id
     and key_hash = p_key_hash
  returning true into ok;
  return coalesce(ok, false);
end;
$$;

-- ---------------------------------------------------------------------
-- device_ingest_event: save the event header + waveform in one go.
-- Idempotent: the same (device, fpga_event_id, ts) returns the same id.
-- A second upload of the same event (e.g. after a "dump" command)
-- replaces the stored waveform.
-- ---------------------------------------------------------------------
create or replace function device_ingest_event(
  p_device_id     uuid,
  p_fpga_event_id int,
  p_ts            timestamptz,
  p_type          char(1),
  p_peak_g100     int,
  p_delta_v_cms   int,
  p_duration_ms   int,
  p_pre_samples   int,
  p_post_samples  int,
  p_sample_hz     real,
  p_ax            int[],
  p_ay            int[],
  p_az            int[],
  p_force         int[]
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  insert into events (device_id, fpga_event_id, ts, type, peak_g100,
                      delta_v_cms, duration_ms, pre_samples, post_samples, sample_hz)
  values (p_device_id, p_fpga_event_id, p_ts, p_type, p_peak_g100,
          p_delta_v_cms, p_duration_ms, p_pre_samples, p_post_samples, p_sample_hz)
  on conflict (device_id, fpga_event_id, ts) do update
     set type         = excluded.type,
         peak_g100    = excluded.peak_g100,
         delta_v_cms  = excluded.delta_v_cms,
         duration_ms  = excluded.duration_ms,
         pre_samples  = excluded.pre_samples,
         post_samples = excluded.post_samples,
         sample_hz    = excluded.sample_hz
  returning id into v_id;

  insert into event_samples (event_id, ax, ay, az, force)
  values (v_id, p_ax, p_ay, p_az, p_force)
  on conflict (event_id) do update
     set ax = excluded.ax, ay = excluded.ay, az = excluded.az, force = excluded.force;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- device_claim_commands: give the device its pending commands and mark
-- them 'sent'.
--   * pending commands older than 2 minutes -> failed, result 'expired'
--   * sent commands with no answer for 2 minutes -> failed, 'timeout'
-- ---------------------------------------------------------------------
create or replace function device_claim_commands(p_device_id uuid)
returns table (id bigint, type text, payload jsonb)
language plpgsql
security definer
set search_path = public
as $$
begin
  update commands c
     set status = 'failed', result = 'expired', done_at = now()
   where c.device_id = p_device_id
     and c.status = 'pending'
     and c.created_at < now() - command_max_age();

  update commands c
     set status = 'failed', result = 'timeout', done_at = now()
   where c.device_id = p_device_id
     and c.status = 'sent'
     and c.created_at < now() - command_max_age();

  return query
  with picked as (
    select c.id
      from commands c
     where c.device_id = p_device_id
       and c.status = 'pending'
     order by c.id
     limit 20
     for update skip locked
  )
  update commands c
     set status = 'sent'
    from picked
   where c.id = picked.id
  returning c.id, c.type, coalesce(c.payload, '{}'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- device_complete_command: store the device's answer.
-- If a 'config' command is done AND it is the newest config command for
-- this device, set device_config.applied_at = now().
-- (Checking "newest" stops an old command from marking newer settings
-- as applied when the user saves twice quickly.)
-- Returns: 'ok', 'not_found'.
-- ---------------------------------------------------------------------
create or replace function device_complete_command(
  p_device_id uuid,
  p_command_id bigint,
  p_status text,
  p_result text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text;
  v_latest_config bigint;
begin
  update commands
     set status = p_status, result = p_result, done_at = now()
   where id = p_command_id
     and device_id = p_device_id
  returning type into v_type;

  if v_type is null then
    return 'not_found';
  end if;

  if v_type = 'config' and p_status = 'done' then
    select max(id) into v_latest_config
      from commands
     where device_id = p_device_id and type = 'config';

    if v_latest_config = p_command_id then
      update device_config set applied_at = now() where device_id = p_device_id;
    end if;
  end if;

  return 'ok';
end;
$$;

-- Only the Edge Function (service_role) may call the device_* functions.
revoke all on function device_auth(uuid, text) from public, anon, authenticated;
revoke all on function device_ingest_event(uuid, int, timestamptz, char, int, int, int, int, int, real, int[], int[], int[], int[]) from public, anon, authenticated;
revoke all on function device_claim_commands(uuid) from public, anon, authenticated;
revoke all on function device_complete_command(uuid, bigint, text, text) from public, anon, authenticated;
grant execute on function device_auth(uuid, text) to service_role;
grant execute on function device_ingest_event(uuid, int, timestamptz, char, int, int, int, int, int, real, int[], int[], int[], int[]) to service_role;
grant execute on function device_claim_commands(uuid) to service_role;
grant execute on function device_complete_command(uuid, bigint, text, text) to service_role;

-- ---------------------------------------------------------------------
-- save_device_config (web app, Settings -> Save):
-- update device_config AND queue a 'config' command in one transaction.
-- security invoker = runs as the logged-in user, so RLS applies.
-- ---------------------------------------------------------------------
create or replace function save_device_config(
  p_device_id        uuid,
  p_warn_g100        int,
  p_acc_g100         int,
  p_buzzer_enabled   boolean,
  p_rollover_enabled boolean,
  p_freefall_enabled boolean,
  p_stream_div       int
)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_cmd bigint;
begin
  update device_config
     set warn_g100 = p_warn_g100,
         acc_g100 = p_acc_g100,
         buzzer_enabled = p_buzzer_enabled,
         rollover_enabled = p_rollover_enabled,
         freefall_enabled = p_freefall_enabled,
         stream_div = p_stream_div
   where device_id = p_device_id;

  if not found then
    raise exception 'device % has no config row', p_device_id using errcode = 'P0002';
  end if;

  insert into commands (device_id, type, payload)
  values (p_device_id, 'config', jsonb_build_object(
            'warn_g100', p_warn_g100,
            'acc_g100', p_acc_g100,
            'buzzer_enabled', p_buzzer_enabled,
            'rollover_enabled', p_rollover_enabled,
            'freefall_enabled', p_freefall_enabled,
            'stream_div', p_stream_div))
  returning id into v_cmd;

  return v_cmd;
end;
$$;

revoke all on function save_device_config(uuid, int, int, boolean, boolean, boolean, int) from public, anon;
grant execute on function save_device_config(uuid, int, int, boolean, boolean, boolean, int) to authenticated;

-- ---------------------------------------------------------------------
-- Command payload check (runs for every new command).
-- Makes sure the ESP32 never receives a malformed payload.
-- ---------------------------------------------------------------------
create or replace function commands_check_payload()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  p jsonb := coalesce(new.payload, '{}'::jsonb);
begin
  new.payload := p;
  if new.type = 'config' then
    if jsonb_typeof(p->'warn_g100') is distinct from 'number' or jsonb_typeof(p->'acc_g100') is distinct from 'number'
       or jsonb_typeof(p->'stream_div') is distinct from 'number'
       or jsonb_typeof(p->'buzzer_enabled') is distinct from 'boolean'
       or jsonb_typeof(p->'rollover_enabled') is distinct from 'boolean'
       or jsonb_typeof(p->'freefall_enabled') is distinct from 'boolean' then
      raise exception 'config payload needs warn_g100, acc_g100, stream_div (numbers) and buzzer_enabled, rollover_enabled, freefall_enabled (booleans)';
    end if;
    if not ((p->>'warn_g100')::numeric between 50 and 1600
            and (p->>'acc_g100')::numeric between 100 and 1600
            and (p->>'acc_g100')::numeric > (p->>'warn_g100')::numeric
            and (p->>'stream_div')::numeric between 1 and 100) then
      raise exception 'config payload values out of range';
    end if;
  elsif new.type = 'dump' then
    if jsonb_typeof(p->'fpga_event_id') is distinct from 'number' or (p->>'fpga_event_id')::numeric < 0 then
      raise exception 'dump payload needs fpga_event_id (number >= 0)';
    end if;
  end if;
  return new;
end;
$$;

create trigger commands_check_payload
  before insert on commands
  for each row execute function commands_check_payload();

-- >>>>>>>>>> supabase/migrations/006_history.sql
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
