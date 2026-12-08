-- RESET: removes everything all_migrations.sql creates, so it can be run again
-- on a clean state. DELETES ALL BLACK BOX DATA. Use only on a new / test project.
do $$ begin perform cron.unschedule('telemetry-retention'); exception when others then null; end $$;
drop view if exists latest_telemetry, device_accident_count cascade;
drop table if exists event_samples, events, telemetry, commands, device_config, devices cascade;
drop function if exists device_config_touch_updated_at() cascade;
drop function if exists command_max_age() cascade;
drop function if exists device_auth(uuid, text) cascade;
drop function if exists device_ingest_event(uuid, int, timestamptz, char, int, int, int, int, int, real, int[], int[], int[], int[]) cascade;
drop function if exists device_claim_commands(uuid) cascade;
drop function if exists device_complete_command(uuid, bigint, text, text) cascade;
drop function if exists save_device_config(uuid, int, int, boolean, boolean, boolean, int) cascade;
drop function if exists commands_check_payload() cascade;
drop function if exists delete_old_telemetry(int) cascade;
drop function if exists telemetry_history(uuid, timestamptz, timestamptz, int) cascade;
