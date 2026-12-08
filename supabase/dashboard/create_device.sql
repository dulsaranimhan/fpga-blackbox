-- Create a device from the SQL Editor (same as tools/create-device).
-- Change the name below, run it ONCE, and copy device_id + device_key from the result.
-- Only the SHA-256 hash of the key is stored; the key cannot be shown again.
with k as (
  select translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_') as device_key
), d as (
  insert into devices (name, key_hash)
  select 'Simulator', encode(extensions.digest(device_key, 'sha256'), 'hex') from k
  returning id
), c as (
  insert into device_config (device_id) select id from d returning device_id
)
select c.device_id, k.device_key from c, k;
