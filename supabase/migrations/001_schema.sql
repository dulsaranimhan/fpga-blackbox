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
