-- =====================================================================
-- 003_realtime.sql
-- Realtime: the web app gets a live message whenever a row in these
-- tables is inserted / updated. Realtime still respects RLS and column
-- privileges, so only logged-in users receive anything, and
-- devices.key_hash is never sent.
-- =====================================================================

alter publication supabase_realtime
  add table telemetry, events, commands, devices, device_config;
