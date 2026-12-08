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
