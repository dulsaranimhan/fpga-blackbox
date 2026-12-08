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
